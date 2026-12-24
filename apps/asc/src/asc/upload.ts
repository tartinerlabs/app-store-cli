import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { basename } from "node:path";
import { InvalidInputError, UnexpectedResponseError } from "../utils/errors.ts";
import type { AscClient, UploadOperation } from "./client.ts";

/** The file's MD5, read as a stream so a large binary is never held in memory. */
export async function md5(path: string): Promise<string> {
  const hash = createHash("md5");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Sends each part Apple asked for, reading only that part of the file. */
export async function sendParts(
  client: AscClient,
  path: string,
  fileSize: number,
  operations: UploadOperation[],
) {
  const file = await open(path, "r");
  try {
    for (const operation of operations) {
      const { offset = 0, length = 0 } = operation;
      if (offset < 0 || length <= 0 || offset + length > fileSize) {
        throw new UnexpectedResponseError(
          "App Store Connect asked for a part outside the file.",
        );
      }
      const part = new Uint8Array(length);
      const { bytesRead } = await file.read(part, 0, length, offset);
      if (bytesRead !== length) {
        throw new InvalidInputError(
          `${basename(path)} changed while it was being uploaded.`,
        );
      }
      await client.upload(operation, part);
    }
  } finally {
    await file.close();
  }
}
