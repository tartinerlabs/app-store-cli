import { basename } from "node:path";
import { InvalidInputError, UnexpectedResponseError } from "../utils/errors.ts";
import type { AscClient, UploadOperation } from "./client.ts";

/** The file's MD5, read as a stream so a large binary is never held in memory. */
export async function md5(path: string): Promise<string> {
  const hash = new Bun.CryptoHasher("md5");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
}

/** How many parts are sent, and held in memory, at once. The client's upload timeout allows for this many. */
const PARALLEL_PARTS = 4;

/**
 * Sends the parts Apple asked for, a few at a time, reading only those parts
 * of the file. Apple takes them in any order. After a failure no new part
 * starts, and the error is thrown once the parts already on their way end.
 */
export async function sendParts(
  client: AscClient,
  path: string,
  fileSize: number,
  operations: UploadOperation[],
) {
  const file = Bun.file(path);
  let next = 0;
  let failure: { error: unknown } | undefined;
  async function sendPart(operation: UploadOperation) {
    const { offset = 0, length = 0 } = operation;
    if (offset < 0 || length <= 0 || offset + length > fileSize) {
      throw new UnexpectedResponseError(
        "App Store Connect asked for a part outside the file.",
      );
    }
    const part = await file.slice(offset, offset + length).bytes();
    if (part.length !== length) {
      throw new InvalidInputError(
        `${basename(path)} changed while it was being uploaded.`,
      );
    }
    await client.upload(operation, part);
  }
  async function sendNext() {
    while (!failure) {
      const operation = operations[next++];
      if (!operation) return;
      try {
        await sendPart(operation);
      } catch (error) {
        failure ??= { error };
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_PARTS }, sendNext));
  if (failure) throw failure.error;
}
