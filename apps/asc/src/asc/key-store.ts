import { type AscKey, keySchema } from "../schemas/common.ts";
import {
  CredentialsError,
  InvalidInputError,
  LocalCommandError,
} from "../utils/errors.ts";
import { runSecurity } from "./security.ts";

/** Where `asc login` keeps its one key. */
export interface KeyStore {
  /** The stored key, or undefined when there is none. */
  read(): Promise<AscKey | undefined>;
  /** Stores the key in place of any earlier one. */
  save(key: AscKey): Promise<void>;
  remove(): Promise<void>;
}

const ACCOUNT = "default";

/**
 * Keeps the key as one generic password in the user's default keychain,
 * normally the login keychain. The value is base64, because a `.p8` file has
 * line breaks and `security -i` reads one line per command.
 */
export function keychainStore(
  service = "asc-cli",
  security: typeof runSecurity = runSecurity,
): KeyStore {
  const item = ["-a", ACCOUNT, "-s", service];
  return {
    async read() {
      if (process.platform !== "darwin") return undefined;
      let output: string;
      try {
        output = await security(["find-generic-password", ...item, "-w"]);
      } catch (error) {
        if (
          error instanceof LocalCommandError &&
          error.message.includes("could not be found")
        ) {
          return undefined;
        }
        throw error;
      }
      try {
        return keySchema.parse(
          JSON.parse(Buffer.from(output.trim(), "base64").toString("utf8")),
        );
      } catch {
        // No cause: it could quote the key.
        throw new CredentialsError(
          "The key in the macOS Keychain could not be understood. Run asc login again.",
        );
      }
    },
    async save(key) {
      if (process.platform !== "darwin") {
        throw new InvalidInputError(
          "asc login needs macOS, because it stores the key in the Keychain. Elsewhere, set ASC_KEY_ID, ASC_ISSUER_ID and ASC_PRIVATE_KEY_PATH.",
        );
      }
      const value = Buffer.from(JSON.stringify(key)).toString("base64");
      await security(
        [
          "add-generic-password",
          "-U",
          ...item,
          "-l",
          "asc: App Store Connect API key",
          "-w",
          value,
        ],
        [value],
      );
    },
    async remove() {
      await security(["delete-generic-password", ...item]);
    },
  };
}
