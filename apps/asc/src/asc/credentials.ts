import { readFile } from "node:fs/promises";
import { type AscKey, keySchema } from "../schemas/common.ts";
import { CredentialsError } from "../utils/errors.ts";

/** The global options that choose a key; each falls back to an environment variable. */
export interface CredentialOptions {
  keyId?: string;
  issuerId?: string;
  /** Path to the `.p8` file. */
  privateKey?: string;
  /** The key `asc login` stored, set only when no option or variable gives one. */
  stored?: AscKey;
}

/**
 * Whether an option or variable gives any part of a key. The stored key is
 * then left out altogether, so two keys are never mixed.
 * An empty option counts: it is often an unset shell variable, and a write
 * must then stop instead of changing the stored key's account.
 */
export function givesCredentials(
  options: CredentialOptions,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(
    options.keyId !== undefined ||
    options.issuerId !== undefined ||
    options.privateKey !== undefined ||
    env.ASC_KEY_ID ||
    env.ASC_ISSUER_ID ||
    env.ASC_PRIVATE_KEY_PATH,
  );
}

/** The ID of the key a command uses, if one is given. */
export function chosenKeyId(
  options: CredentialOptions,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return options.stored?.keyId ?? options.keyId ?? env.ASC_KEY_ID;
}

/**
 * Reads the key from the options, else from ASC_KEY_ID, ASC_ISSUER_ID and
 * ASC_PRIVATE_KEY_PATH, reading the `.p8` file on each run. A stored key is
 * complete, so it is used as it is.
 */
export async function readCredentials(
  options: CredentialOptions,
  env: Record<string, string | undefined> = process.env,
): Promise<AscKey> {
  if (options.stored) return options.stored;
  const keyId = chosenKeyId(options, env);
  const path = options.privateKey ?? env.ASC_PRIVATE_KEY_PATH;
  if (!keyId) {
    throw new CredentialsError(
      "No App Store Connect key ID. Run asc login, pass --key-id or set ASC_KEY_ID.",
    );
  }
  if (!path) {
    throw new CredentialsError(
      "No App Store Connect private key. Run asc login with no ASC_* key variables set, pass --private-key with the path to the .p8 file, or set ASC_PRIVATE_KEY_PATH.",
    );
  }
  const privateKey = await readFile(path, "utf8").catch(() => {
    throw new CredentialsError(
      `The private key file could not be read: ${path}`,
    );
  });
  const parsed = keySchema.safeParse({
    keyId,
    issuerId: options.issuerId ?? env.ASC_ISSUER_ID,
    privateKey,
  });
  if (!parsed.success) {
    throw new CredentialsError(
      parsed.error.issues.map((issue) => issue.message).join(" "),
    );
  }
  return parsed.data;
}
