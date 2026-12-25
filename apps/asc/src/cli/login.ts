import { homedir } from "node:os";
import { basename } from "node:path";
import { createInterface } from "node:readline/promises";
import type { Command } from "commander";
import * as z from "zod";
import {
  type CredentialOptions,
  givesCredentials,
  readCredentials,
} from "../asc/credentials.ts";
import type { KeyStore } from "../asc/key-store.ts";
import type { AscKey } from "../schemas/common.ts";
import {
  AscApiError,
  CredentialsError,
  InvalidInputError,
  NotFoundError,
} from "../utils/errors.ts";
import { type CliContext, stderr } from "./context.ts";
import { DRY_RUN } from "./options.ts";

const KEYS_URL = "https://appstoreconnect.apple.com/access/integrations/api";

/** Asks the person at the terminal; left out when there is none. */
export interface LoginPrompt {
  ask(question: string): Promise<string>;
  open(url: string): void;
}

export const terminalPrompt: LoginPrompt = {
  async ask(question) {
    // On stderr, so stdout holds only the JSON result.
    const terminal = createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    const cancelled = new Promise<never>((_, reject) => {
      terminal.once("close", () =>
        reject(
          new InvalidInputError("Login was cancelled. Nothing was changed."),
        ),
      );
    });
    try {
      return await Promise.race([terminal.question(question), cancelled]);
    } finally {
      terminal.close();
    }
  },
  open(url) {
    try {
      Bun.spawn(["/usr/bin/open", url], {
        stdio: ["ignore", "ignore", "ignore"],
      });
    } catch {
      // The URL is printed too, so a browser that does not open is no error.
    }
  },
};

/** A path as typed, or as Terminal writes it when a file is dragged in: quoted or with backslashes. */
function typedPath(text: string): string {
  const path = text.trim();
  const quoted = /^(['"])(.*)\1$/.exec(path)?.[2];
  return (quoted ?? path.replaceAll(/\\(.)/g, "$1")).replace(
    /^~(?=\/)/,
    homedir(),
  );
}

/** Takes the key from the options, asking for what is missing. */
async function collectKey(
  options: CredentialOptions,
  prompt: LoginPrompt | undefined,
  note: (text: string) => void,
): Promise<AscKey> {
  let { privateKey, keyId, issuerId } = options;
  if (!privateKey) {
    if (!prompt) {
      throw new InvalidInputError(
        "Give the .p8 file with --private-key, or run asc login in a terminal to be asked for it.",
      );
    }
    note(
      `Opening ${KEYS_URL}\nCreate or choose a key there and download its .p8 file. Apple lets you download it only once.\n\n`,
    );
    prompt.open(KEYS_URL);
    privateKey = typedPath(
      await prompt.ask("Path to the .p8 file (you can drag it here): "),
    );
  }
  // Apple names the download after the key.
  keyId ??= /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(basename(privateKey))?.[1];
  if (!keyId && prompt) keyId = await prompt.ask("Key ID: ");
  if (issuerId === undefined && prompt) {
    issuerId = await prompt.ask(
      "Issuer ID, shown above the team keys (leave empty for an individual key): ",
    );
  }
  // No environment: a login must not mix in part of another key.
  return readCredentials({ privateKey, keyId, issuerId }, {});
}

/** The ID of the stored key; a damaged one can still be replaced or removed. */
async function storedKeyId(store: KeyStore): Promise<string | undefined> {
  try {
    return (await store.read())?.keyId;
  } catch (error) {
    if (error instanceof CredentialsError) return "unreadable";
    throw error;
  }
}

const loginInput = z.object({ dryRun: z.boolean().default(false) });

export function registerLogin(
  program: Command,
  { runLocalWrite, getClient, keyStore, loginPrompt }: CliContext,
): void {
  function requireStore(): KeyStore {
    if (keyStore) return keyStore;
    throw new InvalidInputError("There is nowhere to store a key.");
  }

  /** Flags or variables beat the stored key, which is confusing right after a login. */
  function noteOverride(command: Command) {
    if (givesCredentials({})) {
      stderr(command)(
        "Note: ASC_KEY_ID, ASC_ISSUER_ID or ASC_PRIVATE_KEY_PATH is set, so asc uses those variables and not the stored key. Unset all three to use it.\n",
      );
    }
  }

  program
    .command("login")
    .description(
      "Store an App Store Connect API key in the macOS Keychain, so other commands need no options or variables. Opens the page where keys are made and asks for the .p8 file, key ID and issuer ID; --private-key, --key-id and --issuer-id answer in advance. Checks the key with Apple before storing it, and replaces any key stored before. Apple has no browser sign-in for this API. Any program running as you can read the stored key, as it could the .p8 file. With --dry-run, checks the key without storing it.",
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(command, loginInput, options, async ({ dryRun }) => {
        const store = requireStore();
        const key = await collectKey(
          program.opts<CredentialOptions>(),
          loginPrompt,
          stderr(command),
        );
        const client = await getClient({ stored: key });
        try {
          await client.get("/v1/apps", { limit: 1, "fields[apps]": "name" });
        } catch (error) {
          // A 403 means Apple knows the key, but its role cannot list apps.
          if (!(error instanceof AscApiError && error.status === 403)) {
            throw error;
          }
        }
        const plan = {
          action: "login",
          keyId: key.keyId,
          keyType: key.issuerId ? "team" : "individual",
          issuerId: key.issuerId || undefined,
          replacedKeyId: await storedKeyId(store),
        };
        if (dryRun) return { dryRun, ...plan };
        await store.save(key);
        noteOverride(command);
        return { dryRun, ...plan, storedIn: "macOS Keychain" };
      });
    });

  program
    .command("logout")
    .description(
      "Remove the API key that asc login stored in the macOS Keychain. The key itself still works: revoke it in App Store Connect if it should not.",
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(command, loginInput, options, async ({ dryRun }) => {
        const store = requireStore();
        const keyId = await storedKeyId(store);
        if (!keyId) {
          throw new NotFoundError("asc login has not stored a key.");
        }
        if (!dryRun) await store.remove();
        return { dryRun, action: "logout", keyId };
      });
    });
}
