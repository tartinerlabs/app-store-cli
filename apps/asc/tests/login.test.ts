import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { AscClient } from "../src/asc/client.ts";
import {
  type CredentialOptions,
  readCredentials,
} from "../src/asc/credentials.ts";
import { type KeyStore, keychainStore } from "../src/asc/key-store.ts";
import type { runSecurity } from "../src/asc/security.ts";
import type { WriteLogEntry } from "../src/asc/write-log.ts";
import type { AscKey } from "../src/schemas/common.ts";
import { AscApiError, LocalCommandError } from "../src/utils/errors.ts";
import { generateP256Pem } from "./helpers.ts";
import { mockClient, runCli } from "./team-harness.ts";

const ISSUER = "57246542-96fe-1a63-e053-0824d011072a";
const { pem } = await generateP256Pem();
const KEY: AscKey = { keyId: "TEAMKEY001", issuerId: ISSUER, privateKey: pem };
const SOLO: AscKey = { ...KEY, keyId: "SOLOKEY001", issuerId: "" };
const platform = Object.getOwnPropertyDescriptor(process, "platform");
let file: string;

function memoryStore(key?: AscKey) {
  const store = {
    key,
    read: vi.fn(async (): Promise<AscKey | undefined> => store.key),
    save: vi.fn(async (next: AscKey) => {
      store.key = next;
    }),
    remove: vi.fn(async () => {
      store.key = undefined;
    }),
  } satisfies KeyStore & { key?: AscKey };
  return store;
}

const answers = (...given: string[]) => ({
  ask: vi.fn(async () => given.shift() ?? ""),
  open: vi.fn(),
});

const apps = () =>
  mockClient({
    get: vi.fn(async () => ({ data: [] })) as unknown as AscClient["get"],
  });

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  for (const name of ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_PRIVATE_KEY_PATH"]) {
    vi.stubEnv(name, "");
  }
  Object.defineProperty(process, "platform", { value: "darwin" });
  file = join(
    await mkdtemp(join(tmpdir(), "asc login-")),
    "AuthKey_TEAMKEY001.p8",
  );
  await writeFile(file, pem);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (platform) Object.defineProperty(process, "platform", platform);
});

describe("asc login", () => {
  it("should open the keys page, ask for the key, check it and store it", async () => {
    const keyStore = memoryStore();
    const client = apps();
    const provider = vi.fn((_: CredentialOptions) => client);
    // As Terminal writes a dragged file: spaces escaped.
    const loginPrompt = answers(`${file.replaceAll(" ", "\\ ")} `, ISSUER);
    const log: WriteLogEntry[] = [];
    const result = await runCli(["login"], provider, {
      keyStore,
      loginPrompt,
      writeLog: (entry) => log.push(entry),
    });
    expect(result.exitCode).toBe(0);
    expect(loginPrompt.open).toHaveBeenCalledTimes(1);
    expect(provider).toHaveBeenCalledWith({ stored: KEY });
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(keyStore.key).toEqual(KEY);
    expect(result.json()).toMatchObject({
      keyId: "TEAMKEY001",
      keyType: "team",
    });
    const shown = result.stdout + result.stderr + JSON.stringify(log);
    expect(log).toHaveLength(1);
    expect(shown).not.toContain("PRIVATE KEY");
    expect(shown).not.toContain(pem.split("\n")[1]);
  });

  it("should take every answer from the options without a terminal", async () => {
    const keyStore = memoryStore(SOLO);
    const args = ["login", "--private-key", file, "--issuer-id", ISSUER];
    const result = await runCli(args, apps(), { keyStore });
    expect(result.json()).toMatchObject({ replacedKeyId: "SOLOKEY001" });
    expect(keyStore.key).toEqual(KEY);
  });

  it("should check the key but store nothing with --dry-run", async () => {
    const keyStore = memoryStore();
    const client = apps();
    const args = ["login", "--private-key", file, "--dry-run"];
    const result = await runCli(args, client, { keyStore });
    expect(result.json()).toMatchObject({
      dryRun: true,
      keyType: "individual",
    });
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(keyStore.save).not.toHaveBeenCalled();
  });

  it.each([
    [401, 1, 0],
    [403, 0, 1],
  ])("should handle Apple answering %i", async (status, exitCode, saves) => {
    const keyStore = memoryStore();
    const client = mockClient({
      get: vi.fn(async () => {
        throw new AscApiError(status, {});
      }) as AscClient["get"],
    });
    const args = ["login", "--private-key", file];
    const result = await runCli(args, client, { keyStore });
    expect(result.exitCode).toBe(exitCode);
    expect(keyStore.save).toHaveBeenCalledTimes(saves);
  });

  it("should name the option when there is no terminal to ask in", async () => {
    const result = await runCli(["login"], apps(), { keyStore: memoryStore() });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--private-key");
  });
});

describe("asc logout", () => {
  it("should remove the key, but not with --dry-run", async () => {
    const keyStore = memoryStore(KEY);
    await runCli(["logout", "--dry-run"], mockClient(), { keyStore });
    expect(keyStore.remove).not.toHaveBeenCalled();
    await runCli(["logout"], mockClient(), { keyStore });
    expect(keyStore.key).toBeUndefined();
    const again = await runCli(["logout"], mockClient(), { keyStore });
    expect(again.stderr).toContain("[not_found]");
  });
});

describe("the stored key", () => {
  it("should be used when no option or variable gives one", async () => {
    const provider = vi.fn((_: CredentialOptions) => apps());
    await runCli(["apps"], provider, { keyStore: memoryStore(KEY) });
    expect(provider.mock.calls[0]?.[0].stored).toEqual(KEY);
  });

  it("should be left out when a variable gives any part", async () => {
    vi.stubEnv("ASC_KEY_ID", "ENVKEY0001");
    const keyStore = memoryStore(KEY);
    const provider = vi.fn((_: CredentialOptions) => apps());
    await runCli(["apps"], provider, { keyStore });
    expect(provider.mock.calls[0]?.[0].stored).toBeUndefined();
    expect(keyStore.read).not.toHaveBeenCalled();
  });

  it.each(["--key-id", "--issuer-id", "--private-key"])(
    "should be left out when %s is empty",
    async (option) => {
      const keyStore = memoryStore(KEY);
      const provider = vi.fn(async (options: CredentialOptions) => {
        await readCredentials(options);
        return apps();
      });
      const result = await runCli([option, "", "apps"], provider, { keyStore });
      expect(result.stderr).toContain("[auth]");
      expect(keyStore.read).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["accept a team", KEY, false],
    ["refuse an individual", SOLO, true],
  ])("should %s key for sales reports", async (_, key, refused) => {
    const result = await runCli(["sales", "--vendor-number", "1"], apps(), {
      keyStore: memoryStore(key),
    });
    expect(result.stderr.includes("a team API key")).toBe(refused);
  });
});

describe("keychainStore", () => {
  it("should read back what it saved, hiding the value from errors", async () => {
    let value = "";
    const security = vi.fn<typeof runSecurity>(async (args) => {
      if (args[0] === "add-generic-password") value = args.at(-1) ?? "";
      return `${value}\n`;
    });
    const store = keychainStore("test", security);
    await store.save(KEY);
    expect(security.mock.calls[0]?.[1]).toEqual([value]);
    expect(await store.read()).toEqual(KEY);
  });

  it("should tell a missing key from a Keychain failure", async () => {
    const failing = (message: string) =>
      keychainStore("test", () =>
        Promise.reject(new LocalCommandError(message)),
      ).read();
    expect(
      await failing("The specified item could not be found in the keychain."),
    ).toBeUndefined();
    await expect(failing("User interaction is not allowed.")).rejects.toThrow();
  });
});
