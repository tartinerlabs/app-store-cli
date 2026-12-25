import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import type { AscClient, UploadOperation } from "../src/asc/client.ts";
import { md5, sendParts } from "../src/asc/upload.ts";
import { mockClient } from "./team-harness.ts";

const content = "abcdefghij";

async function file() {
  const path = join(await mkdtemp(join(tmpdir(), "asc-upload-")), "file.bin");
  await writeFile(path, content);
  return path;
}

/** One part for each byte of `content`. */
const operations: UploadOperation[] = [...content].map((_, offset) => ({
  method: "PUT",
  url: `https://upload.example/${offset}`,
  offset,
  length: 1,
}));

/** A client whose uploads stay open until the test ends them. */
function heldClient() {
  const open: { offset?: number; end: (error?: Error) => void }[] = [];
  const upload = vi.fn(
    ({ offset }: UploadOperation, _part: Uint8Array) =>
      new Promise<void>((resolve, reject) => {
        open.push({
          offset,
          end: (error) => (error ? reject(error) : resolve()),
        });
      }),
  );
  const client = mockClient({ upload: upload as AscClient["upload"] });
  return { client, upload, open };
}

describe("md5", () => {
  it("should hash a file larger than one chunk", async () => {
    const path = await file();
    const bytes = new Uint8Array(3_000_000).map((_, index) => index % 251);
    await Bun.write(path, bytes);
    expect(await md5(path)).toBe(Bun.CryptoHasher.hash("md5", bytes, "hex"));
  });
});

describe("sendParts", () => {
  it("should send every part once, four at a time", async () => {
    const { client, upload, open } = heldClient();
    const sent = sendParts(client, await file(), content.length, operations);
    let most = 0;
    for (let ended = 0; ended < operations.length; ended++) {
      const expected = Math.min(4, operations.length - ended);
      await vi.waitFor(() => expect(open).toHaveLength(expected));
      most = Math.max(most, open.length);
      open.pop()?.end();
    }
    await sent;
    expect(most).toBe(4);
    const parts = upload.mock.calls
      .map(([{ offset }, part]) => [offset, new TextDecoder().decode(part)])
      .toSorted(([a], [b]) => Number(a) - Number(b));
    expect(parts).toEqual([...content].map((byte, offset) => [offset, byte]));
  });

  it("should start no part after a failure and wait for those on their way", async () => {
    const { client, upload, open } = heldClient();
    let settled = false;
    const sent = sendParts(client, await file(), content.length, operations)
      .then(
        () => undefined,
        (error: unknown) => error,
      )
      .finally(() => {
        settled = true;
      });
    await vi.waitFor(() => expect(open).toHaveLength(4));
    open[0]?.end(new Error("first"));
    open[1]?.end(new Error("second"));
    open[2]?.end();
    await Bun.sleep(10);
    expect(settled).toBe(false);
    open[3]?.end();
    expect(await sent).toEqual(new Error("first"));
    expect(upload).toHaveBeenCalledTimes(4);
  });

  it("should refuse a file that got shorter during the upload", async () => {
    const { client, upload } = heldClient();
    const path = await file();
    await writeFile(path, "abc");
    const sent = sendParts(client, path, content.length, [
      { url: "https://upload.example/1", offset: 0, length: 10 },
    ]);
    await expect(sent).rejects.toThrow("changed while it was being uploaded");
    expect(upload).not.toHaveBeenCalled();
  });

  it("should refuse a part outside the file", async () => {
    const { client, upload } = heldClient();
    const sent = sendParts(client, await file(), content.length, [
      { url: "https://upload.example/1", offset: 8, length: 3 },
    ]);
    await expect(sent).rejects.toThrow("a part outside the file");
    expect(upload).not.toHaveBeenCalled();
  });
});
