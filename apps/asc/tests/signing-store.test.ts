import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { AscClient, AscQuery } from "../src/asc/client.ts";
import * as storeModule from "../src/asc/store.ts";
import { AscApiError, LocalCommandError } from "../src/utils/errors.ts";
import { appleIncludes } from "./apple-includes.ts";
import { mockClient, runCli } from "./team-harness.ts";

// The real functions, taken before a test replaces encryptFile below.
const { decryptFile, encryptFile, openGitStore } = storeModule;

/** Clears the output after each run, so a test can read every run's own. */
async function run(args: string[], client: AscClient) {
  const result = await runCli(args, client);
  vi.mocked(console.log).mockClear();
  return result;
}

const PASSPHRASE = "correct horse battery staple";
const FAST = { logN: 14, r: 8, p: 1 };
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();
const LATER = inDays(300);

/** An empty bare repository as the store's remote. */
async function bareRepository() {
  const dir = await mkdtemp(join(tmpdir(), "asc-store-remote-"));
  execFileSync("git", ["init", "--quiet", "--bare", dir]);
  return dir;
}

function storeFiles(remote: string): string[] {
  return execFileSync(
    "git",
    ["--git-dir", remote, "ls-tree", "-r", "--name-only", "HEAD"],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean);
}

/** The remote of a store that holds these files, each with its path as content. */
async function storeWith(paths: string[]) {
  const remote = await bareRepository();
  const store = await openGitStore({ url: remote });
  for (const path of paths) {
    const content = new TextEncoder().encode(path);
    await store.write(path, await encryptFile(PASSPHRASE, path, content, FAST));
  }
  await store.save("Fill the store");
  await store.close();
  return remote;
}

/** Logs the saves and closing of the stores a command opens; the save with this number fails. */
function watchStore(failingSave = 0) {
  const events: string[] = [];
  let saves = 0;
  vi.spyOn(storeModule, "openGitStore").mockImplementation(async (options) => {
    const store = await openGitStore(options);
    return {
      ...store,
      save: (message) => {
        events.push(`save ${message}`);
        return ++saves === failingSave
          ? Promise.reject(new LocalCommandError("git push failed."))
          : store.save(message);
      },
      close: () => {
        events.push("close");
        return store.close();
      },
    };
  });
  return events;
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("ASC_SIGNING_PASSPHRASE", PASSPHRASE);
  // The commands must leave the cost at its default, which takes most of the
  // time here, so encrypt with the cheap one. Decrypting reads it from the file.
  vi.spyOn(storeModule, "encryptFile").mockImplementation(
    (passphrase, path, plaintext, params) => {
      expect(params).toBeUndefined();
      return encryptFile(passphrase, path, plaintext, FAST);
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("store encryption", () => {
  it("should round-trip and bind the file to its path", async () => {
    const data = new TextEncoder().encode("secret contents");
    const sealed = await encryptFile(PASSPHRASE, "certs/a.key.enc", data, FAST);
    expect(sealed.subarray(0, 5)).toEqual(Buffer.from("ASCS\x01", "latin1"));
    expect(sealed.includes(Buffer.from("secret contents"))).toBe(false);
    expect(
      (await decryptFile(PASSPHRASE, "certs/a.key.enc", sealed)).toString(),
    ).toBe("secret contents");
    await expect(
      decryptFile(PASSPHRASE, "certs/b.key.enc", sealed),
    ).rejects.toThrow("passphrase is wrong or the file was changed");
    await expect(
      decryptFile("another passphrase", "certs/a.key.enc", sealed),
    ).rejects.toThrow("passphrase is wrong");
  });

  it("should write the format version and the default scrypt cost", async () => {
    const sealed = await encryptFile(PASSPHRASE, "x", new Uint8Array([1]));
    expect([...sealed.subarray(4, 8)]).toEqual([1, 17, 8, 1]);
  });

  it("should refuse an unknown version and tampered parameters", async () => {
    const sealed = await encryptFile(
      PASSPHRASE,
      "x",
      new Uint8Array([1]),
      FAST,
    );
    const newer = Buffer.from(sealed);
    newer[4] = 2;
    await expect(decryptFile(PASSPHRASE, "x", newer)).rejects.toThrow(
      "format version 2",
    );
    const greedy = Buffer.from(sealed);
    greedy[5] = 30;
    await expect(decryptFile(PASSPHRASE, "x", greedy)).rejects.toThrow(
      "passphrase is wrong",
    );
  });
});

describe("openGitStore", () => {
  it("should refuse to follow a symbolic link out of the store", async () => {
    const outside = await mkdtemp(join(tmpdir(), "asc-store-outside-"));
    await writeFile(join(outside, "keep.txt"), "mine");
    const remote = await bareRepository();
    const clone = await mkdtemp(join(tmpdir(), "asc-store-clone-"));
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", clone, ...args], { stdio: "pipe" });
    git("clone", "--quiet", remote, ".");
    await mkdir(join(clone, "certs"));
    await symlink(outside, join(clone, "certs", "DISTRIBUTION"));
    await symlink(join(outside, "keep.txt"), join(clone, "certs", "OLD"));
    git("add", "--all");
    git(
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "--quiet",
      "--message",
      "Add a link",
    );
    git("push", "--quiet", "origin", "HEAD");

    const store = await openGitStore({ url: remote });
    try {
      const file = "certs/DISTRIBUTION/keep.txt";
      for (const attempt of [
        () => store.list("certs/DISTRIBUTION"),
        () => store.read(file),
        () => store.write(file, new Uint8Array([1])),
        () => store.remove(file),
        () => store.read("certs/OLD"),
        () => store.write("certs/OLD", new Uint8Array([1])),
      ]) {
        await expect(attempt()).rejects.toThrow("symbolic link");
      }
      // A link below the directory listed is left out, not followed.
      expect(await store.list("certs")).toEqual([]);
      // Removing a link removes only the link.
      await store.remove("certs/OLD");
      await store.save("Remove a link");
      expect(storeFiles(remote)).toEqual(["certs/DISTRIBUTION"]);
      expect(await readdir(outside)).toEqual(["keep.txt"]);
      expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("mine");
    } finally {
      await store.close();
      for (const folder of [outside, remote, clone]) {
        await rm(folder, { recursive: true, force: true });
      }
    }
  }, 30_000);
});

const certificateResponse = {
  data: {
    type: "certificates",
    id: "CERT1",
    attributes: {
      certificateType: "DISTRIBUTION",
      expirationDate: LATER,
      certificateContent: "AAEC",
    },
  },
};

const profileResponse = {
  data: {
    type: "profiles",
    id: "PROF1",
    attributes: {
      name: "asc IOS_APP_STORE com.example.app",
      profileType: "IOS_APP_STORE",
      profileState: "ACTIVE",
      uuid: "UUID-1",
      expirationDate: LATER,
      profileContent: btoa("profile bytes"),
    },
  },
};

/** Answers the reads a sync makes against a store holding CERT1 and PROF1. */
function appleWith(options: { profileCertificate?: string } = {}) {
  return vi.fn((path: string) => {
    if (path === "/v1/certificates/CERT1") {
      return Promise.resolve(certificateResponse);
    }
    if (path === "/v1/profiles/PROF1") {
      return Promise.resolve({
        data: {
          ...profileResponse.data,
          relationships: {
            certificates: {
              data: [
                {
                  type: "certificates",
                  id: options.profileCertificate ?? "CERT1",
                },
              ],
            },
          },
        },
      });
    }
    if (path === "/v1/bundleIds") {
      return Promise.resolve({
        data: [
          {
            type: "bundleIds",
            id: "B1",
            attributes: { identifier: "com.example.app" },
          },
        ],
      });
    }
    if (path === "/v1/profiles") return Promise.resolve({ data: [] });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  }) as unknown as AscClient["get"];
}

const certificateFiles = (id: string) => [
  `certs/DISTRIBUTION/${id}.cer.enc`,
  `certs/DISTRIBUTION/${id}.key.enc`,
];

const profileFile = (id: string) =>
  `profiles/IOS_APP_STORE/com.example.app/${id}.mobileprovision.enc`;

/**
 * Answers the reads a sync makes when Apple has only these certificates, by
 * the date they expire, and these profiles, signed by CERT1 unless given.
 */
function appleHolding(
  certificates: Record<string, string>,
  profiles: Record<
    string,
    { state?: string; expires?: string; signedBy?: string }
  > = {},
) {
  const apple = appleWith();
  return vi.fn(
    appleIncludes((path: string) => {
      const [, kind, id = ""] = path.split("/").slice(1);
      if (!id) return apple(path);
      const expirationDate = certificates[id];
      if (kind === "certificates" && expirationDate) {
        return Promise.resolve({
          data: { type: kind, id, attributes: { expirationDate } },
        });
      }
      const profile = profiles[id];
      if (kind === "profiles" && profile) {
        return Promise.resolve({
          data: {
            type: kind,
            id,
            attributes: {
              name: `Name of ${id}`,
              profileState: profile.state ?? "ACTIVE",
              uuid: `UUID of ${id}`,
              expirationDate: profile.expires ?? LATER,
            },
            relationships: {
              certificates: {
                data: [
                  { type: "certificates", id: profile.signedBy ?? "CERT1" },
                ],
              },
            },
          },
        });
      }
      return Promise.reject(new AscApiError(404, {}));
    }),
  ) as unknown as AscClient["get"];
}

/** Creates CERT1 and PROF1, as Apple would. */
const appleCreates = () =>
  vi.fn((path: string) =>
    Promise.resolve(
      path === "/v1/certificates" ? certificateResponse : profileResponse,
    ),
  ) as unknown as AscClient["post"];

const syncArgs = (remote: string, ...extra: string[]) => [
  "signing",
  "sync",
  "--git-url",
  remote,
  "--type",
  "DISTRIBUTION",
  "--profile-type",
  "IOS_APP_STORE",
  "--bundle-id",
  "com.example.app",
  ...extra,
];

describe("signing sync", () => {
  it("should plan without creating or storing anything", async () => {
    const remote = await bareRepository();
    const client = mockClient({ get: appleWith() });
    const result = await run(syncArgs(remote, "--dry-run"), client);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      dryRun: true,
      certificate: { type: "DISTRIBUTION", status: "create" },
      profiles: [{ identifier: "com.example.app", status: "create" }],
    });
    expect(client.post).not.toHaveBeenCalled();
    expect(result.stderr).toContain("Dry run");
  });

  it(
    "should create, store only encrypted files and fetch them on another machine",
    {
      timeout: 30_000,
    },
    async () => {
      const remote = await bareRepository();
      const post = vi.fn((path: string) =>
        Promise.resolve(
          path === "/v1/certificates" ? certificateResponse : profileResponse,
        ),
      );
      const out = join(await mkdtemp(join(tmpdir(), "asc-out-")), "signing");
      const client = mockClient({
        get: appleWith(),
        post: post as unknown as AscClient["post"],
      });
      const created = await run(syncArgs(remote, "--out-dir", out), client);
      expect(created.stderr).toBe("");
      expect(created.exitCode).toBe(0);
      const output = JSON.parse(created.stdout);
      expect(output).toMatchObject({
        dryRun: false,
        committed: true,
        certificate: { id: "CERT1", status: "created" },
        profiles: [{ id: "PROF1", status: "created" }],
      });
      expect(storeFiles(remote)).toEqual([
        "certs/DISTRIBUTION/CERT1.cer.enc",
        "certs/DISTRIBUTION/CERT1.key.enc",
        "profiles/IOS_APP_STORE/com.example.app/PROF1.mobileprovision.enc",
      ]);
      const key = await readFile(join(out, "CERT1.key"), "utf8");
      expect(key).toContain("PRIVATE KEY");
      expect((await stat(join(out, "CERT1.key"))).mode & 0o777).toBe(0o600);
      expect(created.stdout).not.toContain(key.split("\n")[1]);
      expect(created.stdout).not.toContain(PASSPHRASE);

      // A CI machine: read only, nothing created.
      const ciOut = await mkdtemp(join(tmpdir(), "asc-ci-"));
      const ciClient = mockClient({ get: appleWith() });
      const fetched = await run(
        syncArgs(remote, "--out-dir", ciOut, "--readonly"),
        ciClient,
      );
      expect(fetched.exitCode).toBe(0);
      expect(JSON.parse(fetched.stdout)).toMatchObject({
        dryRun: false,
        certificate: { id: "CERT1", status: "current" },
        profiles: [{ id: "PROF1", status: "current" }],
      });
      expect(ciClient.post).not.toHaveBeenCalled();
      expect(await readFile(join(ciOut, "CERT1.key"), "utf8")).toBe(key);

      // A dry run writes no files, read only or not.
      const dryOut = await mkdtemp(join(tmpdir(), "asc-dry-"));
      vi.mocked(console.log).mockClear();
      const dry = await run(
        syncArgs(remote, "--out-dir", dryOut, "--readonly", "--dry-run"),
        ciClient,
      );
      expect(JSON.parse(dry.stdout)).toMatchObject({ dryRun: true });
      expect(await readdir(dryOut)).toEqual([]);

      expect(
        await readFile(
          join(ciOut, "com.example.app.IOS_APP_STORE.mobileprovision"),
          "utf8",
        ),
      ).toBe("profile bytes");

      // The wrong passphrase cannot read the store.
      vi.stubEnv("ASC_SIGNING_PASSPHRASE", "not the passphrase at all");
      const wrong = await run(syncArgs(remote, "--readonly"), ciClient);
      expect(wrong.exitCode).toBe(1);
      expect(wrong.stderr).toContain("[invalid_input]");
      expect(wrong.stderr).toContain("passphrase is wrong");
    },
  );

  it("should replace only the profile with exactly its name", async () => {
    const remote = await bareRepository();
    const apple = appleWith();
    const name = "asc IOS_APP_STORE com.example.app";
    // As if Apple's name filter also matched names that start with the value.
    const get = vi.fn((path: string) =>
      path === "/v1/profiles"
        ? Promise.resolve({
            data: [
              { type: "profiles", id: "OLD", attributes: { name } },
              {
                type: "profiles",
                id: "WIDGET",
                attributes: { name: `${name}.widget` },
              },
            ],
          })
        : apple(path),
    );
    const client = mockClient({
      get: get as unknown as AscClient["get"],
      post: vi.fn((path: string) =>
        Promise.resolve(
          path === "/v1/certificates" ? certificateResponse : profileResponse,
        ),
      ) as unknown as AscClient["post"],
      delete: vi.fn(() => Promise.resolve()) as AscClient["delete"],
    });
    const result = await run(syncArgs(remote), client);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(vi.mocked(client.delete).mock.calls).toEqual([["/v1/profiles/OLD"]]);
    expect(get).toHaveBeenCalledWith("/v1/profiles", {
      "filter[name]": name,
      "fields[profiles]": ["name"],
      limit: 200,
    });
  }, 30_000);

  it("should say the old profile is gone when it cannot be replaced", async () => {
    const name = "asc IOS_APP_STORE com.example.app";
    const refused = () =>
      Promise.reject(
        new AscApiError(409, {
          errors: [{ status: "409", detail: "Not in this state." }],
        }),
      );
    // Syncs into an empty store while Apple has profiles with these IDs.
    const sync = async (ids: string[], remove: () => Promise<void>) => {
      const apple = appleWith();
      const client = mockClient({
        get: ((path: string) =>
          path === "/v1/profiles"
            ? Promise.resolve({
                data: ids.map((id) => ({
                  type: "profiles",
                  id,
                  attributes: { name },
                })),
              })
            : apple(path)) as AscClient["get"],
        post: ((path: string) =>
          path === "/v1/certificates"
            ? Promise.resolve(certificateResponse)
            : refused()) as AscClient["post"],
        delete: vi.fn(remove) as AscClient["delete"],
      });
      const result = await run(syncArgs(await bareRepository()), client);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Not in this state.");
      return result.stderr;
    };
    const gone = `The old profile ${name} (OLD) was already deleted`;

    expect(await sync(["OLD"], () => Promise.resolve())).toContain(gone);

    // Two profiles with the name, and only the first can be deleted.
    let deletes = 0;
    const second = () => (++deletes === 1 ? Promise.resolve() : refused());
    expect(await sync(["OLD", "OTHER"], second)).toContain(gone);

    expect(await sync([], refused)).not.toContain("already deleted");
    expect(await sync(["OLD"], refused)).not.toContain("already deleted");
  }, 30_000);

  it("should use the certificate that expires last and drop dead ones", async () => {
    const dead = [...certificateFiles("EXPIRED"), ...certificateFiles("GONE")];
    const kept = [
      ...certificateFiles("EARLY"),
      ...certificateFiles("LONG"),
      ...certificateFiles("MEDIUM"),
      "certs/DISTRIBUTION/NOKEY.cer.enc",
      ...certificateFiles("RENEW"),
    ];
    const remote = await storeWith([...dead, ...kept]);
    const expirationDate = inDays(200);
    const client = mockClient({
      get: appleHolding({
        EARLY: inDays(60),
        EXPIRED: inDays(-1),
        LONG: expirationDate,
        MEDIUM: inDays(100),
        NOKEY: LATER,
        RENEW: inDays(10),
      }),
    });
    const args = [
      "signing",
      "sync",
      "--git-url",
      remote,
      "--type",
      "DISTRIBUTION",
    ];
    const plan = {
      action: "signing-sync",
      certificate: {
        id: "LONG",
        type: "DISTRIBUTION",
        expirationDate,
        status: "current",
      },
      profiles: [],
      removedFromStore: dead,
    };

    const dry = await run([...args, "--dry-run"], client);
    expect(JSON.parse(dry.stdout)).toEqual({
      dryRun: true,
      readonly: false,
      ...plan,
    });
    expect(storeFiles(remote)).toEqual([...dead, ...kept].sort());

    // Read only, it names the dead files but leaves them in the store.
    const out = await mkdtemp(join(tmpdir(), "asc-out-"));
    const fetched = await run(
      [...args, "--readonly", "--out-dir", out],
      client,
    );
    expect(JSON.parse(fetched.stdout)).toMatchObject({
      dryRun: false,
      readonly: true,
      ...plan,
      committed: false,
    });
    expect(storeFiles(remote)).toEqual([...dead, ...kept].sort());
    const [cer = "", key = ""] = certificateFiles("LONG");
    expect(await readFile(join(out, "LONG.cer"), "utf8")).toBe(cer);
    expect(await readFile(join(out, "LONG.key"), "utf8")).toBe(key);

    const events = watchStore();
    const done = await run(args, client);
    expect(JSON.parse(done.stdout)).toEqual({
      dryRun: false,
      readonly: false,
      ...plan,
      committed: true,
    });
    expect(storeFiles(remote)).toEqual(kept);
    expect(events).toEqual(["save Sync DISTRIBUTION signing", "close"]);
    expect(client.post).not.toHaveBeenCalled();
    expect(client.delete).not.toHaveBeenCalled();
  }, 30_000);

  it("should keep the first usable profile and drop the others", async () => {
    const dropped = ["EXPIRING", "GONE", "INVALID", "OTHER", "SPARE"];
    const remote = await storeWith([
      ...certificateFiles("CERT1"),
      ...[...dropped, "READY"].map(profileFile),
    ]);
    const client = mockClient({
      get: appleHolding(
        { CERT1: LATER },
        {
          EXPIRING: { expires: inDays(10) },
          INVALID: { state: "INVALID" },
          OTHER: { signedBy: "CERT2" },
          READY: {},
          SPARE: {},
        },
      ),
    });
    const out = await mkdtemp(join(tmpdir(), "asc-out-"));
    const result = await run(syncArgs(remote, "--out-dir", out), client);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({
      certificate: { id: "CERT1", status: "current" },
      profiles: [
        {
          identifier: "com.example.app",
          type: "IOS_APP_STORE",
          id: "READY",
          name: "Name of READY",
          uuid: "UUID of READY",
          expirationDate: LATER,
          status: "current",
        },
      ],
      removedFromStore: dropped.map(profileFile),
      committed: true,
    });
    expect(storeFiles(remote)).toEqual([
      ...certificateFiles("CERT1"),
      profileFile("READY"),
    ]);
    expect(
      await readFile(
        join(out, "com.example.app.IOS_APP_STORE.mobileprovision"),
        "utf8",
      ),
    ).toBe(profileFile("READY"));
    expect(client.post).not.toHaveBeenCalled();
    expect(client.delete).not.toHaveBeenCalled();
  }, 30_000);

  it("should create a profile when none in the store is usable", async () => {
    const stored = [
      ...certificateFiles("CERT1"),
      profileFile("GONE"),
      profileFile("INVALID"),
    ];
    const remote = await storeWith(stored);
    const name = "asc IOS_APP_STORE com.example.app";
    const removedFromStore = [profileFile("GONE"), profileFile("INVALID")];
    const client = mockClient({
      get: appleHolding({ CERT1: LATER }, { INVALID: { state: "INVALID" } }),
      post: appleCreates(),
    });

    for (const extra of [["--readonly"], ["--readonly", "--dry-run"]]) {
      const refused = await run(syncArgs(remote, ...extra), client);
      expect(refused.exitCode).toBe(1);
      expect(refused.stderr).toContain(
        "[invalid_input] The signing store has no usable IOS_APP_STORE profile for com.example.app.",
      );
    }
    const dry = await run(syncArgs(remote, "--dry-run"), client);
    expect(JSON.parse(dry.stdout)).toMatchObject({
      dryRun: true,
      profiles: [
        {
          identifier: "com.example.app",
          type: "IOS_APP_STORE",
          name,
          status: "create",
        },
      ],
      removedFromStore,
    });
    expect(client.post).not.toHaveBeenCalled();
    expect(storeFiles(remote)).toEqual(stored);

    const result = await run(syncArgs(remote), client);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({
      certificate: { id: "CERT1", status: "current" },
      profiles: [{ id: "PROF1", name, uuid: "UUID-1", status: "created" }],
      removedFromStore,
      committed: true,
    });
    expect(vi.mocked(client.post).mock.calls).toEqual([
      [
        "/v1/profiles",
        {
          data: {
            type: "profiles",
            attributes: { name, profileType: "IOS_APP_STORE" },
            relationships: {
              bundleId: { data: { type: "bundleIds", id: "B1" } },
              certificates: { data: [{ type: "certificates", id: "CERT1" }] },
            },
          },
        },
      ],
    ]);
    expect(storeFiles(remote)).toEqual([
      ...certificateFiles("CERT1"),
      profileFile("PROF1"),
    ]);
  }, 30_000);

  it("should put the enabled devices of its platform in a profile that needs them", async () => {
    for (const [type, platform] of [
      ["IOS_APP_ADHOC", "IOS"],
      ["MAC_APP_DEVELOPMENT", "MAC_OS"],
    ]) {
      const apple = appleHolding({ CERT1: LATER });
      const get = vi.fn((path: string, query?: AscQuery) =>
        path === "/v1/devices"
          ? Promise.resolve({
              data: [
                { type: "devices", id: "D1" },
                { type: "devices", id: "D2" },
              ],
            })
          : apple(path, query),
      );
      const client = mockClient({
        get: get as unknown as AscClient["get"],
        post: appleCreates(),
      });
      const args = syncArgs(await storeWith(certificateFiles("CERT1")));
      const result = await run(
        args.map((arg) => (arg === "IOS_APP_STORE" ? String(type) : arg)),
        client,
      );
      expect(result.stderr).toBe("");
      expect(get).toHaveBeenCalledWith("/v1/devices", {
        "filter[status]": "ENABLED",
        "filter[platform]": platform,
        limit: 200,
      });
      expect(client.post).toHaveBeenCalledWith("/v1/profiles", {
        data: expect.objectContaining({
          attributes: {
            name: `asc ${type} com.example.app`,
            profileType: type,
          },
          relationships: expect.objectContaining({
            devices: {
              data: [
                { type: "devices", id: "D1" },
                { type: "devices", id: "D2" },
              ],
            },
          }),
        }),
      });
    }
  }, 30_000);

  it("should refuse before any write when no device is enabled", async () => {
    // Without a certificate it would create that first; with one it would
    // delete the old profile first.
    for (const stored of [[], certificateFiles("CERT1")]) {
      for (const [type, platform] of [
        ["IOS_APP_ADHOC", "IOS"],
        ["MAC_APP_DEVELOPMENT", "MAC_OS"],
      ]) {
        const name = `asc ${type} com.example.app`;
        const remote = await storeWith(stored);
        const apple = appleHolding({ CERT1: LATER });
        const client = mockClient({
          get: ((path: string, query?: AscQuery) => {
            if (path === "/v1/devices") return Promise.resolve({ data: [] });
            if (path === "/v1/profiles") {
              return Promise.resolve({
                data: [{ type: "profiles", id: "OLD", attributes: { name } }],
              });
            }
            return apple(path, query);
          }) as AscClient["get"],
          post: appleCreates(),
          delete: vi.fn(() => Promise.resolve()) as AscClient["delete"],
        });
        for (const extra of [["--dry-run"], []]) {
          const events = watchStore();
          const result = await run(
            syncArgs(remote, ...extra).map((arg) =>
              arg === "IOS_APP_STORE" ? String(type) : arg,
            ),
            client,
          );
          expect(result.exitCode).toBe(1);
          expect(result.stderr).toContain(
            `[invalid_input] A ${type} profile needs at least one enabled ${platform} device`,
          );
          expect(events).toEqual(["close"]);
        }
        expect(client.post).not.toHaveBeenCalled();
        expect(client.delete).not.toHaveBeenCalled();
      }
    }
  }, 30_000);

  it("should refuse a bundle ID that is not registered", async () => {
    const stored = [...certificateFiles("CERT1"), profileFile("GONE")];
    const remote = await storeWith(stored);
    const client = mockClient({ get: appleHolding({ CERT1: LATER }) });
    const result = await run(
      // Apple answers its filter with com.example.app, which only starts it.
      syncArgs(remote).map((arg) =>
        arg === "com.example.app" ? "com.example" : arg,
      ),
      client,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "[not_found] com.example is not a registered bundle ID",
    );
    expect(client.get).toHaveBeenLastCalledWith("/v1/bundleIds", {
      "filter[identifier]": "com.example",
      limit: 200,
    });
    expect(client.post).not.toHaveBeenCalled();
    expect(client.delete).not.toHaveBeenCalled();
    expect(storeFiles(remote)).toEqual(stored);
  }, 30_000);

  it("should refuse an unregistered bundle ID before any write", async () => {
    for (const stored of [[], certificateFiles("CERT1")]) {
      const remote = await storeWith(stored);
      const client = mockClient({
        get: appleHolding({ CERT1: LATER }),
        post: appleCreates(),
        delete: vi.fn(() => Promise.resolve()) as AscClient["delete"],
      });
      // The first bundle ID is registered and the second is not.
      const args = syncArgs(remote, "--bundle-id", "com.example.other");
      for (const extra of [["--dry-run"], []]) {
        const events = watchStore();
        const result = await run([...args, ...extra], client);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(
          "[not_found] com.example.other is not a registered bundle ID",
        );
        expect(events).toEqual(["close"]);
      }
      expect(client.post).not.toHaveBeenCalled();
      expect(client.delete).not.toHaveBeenCalled();
    }
  }, 30_000);

  it("should keep the profiles created before one fails", async () => {
    const widget = "com.example.app.widget";
    const sync = async (failingSave: number) => {
      const remote = await storeWith(certificateFiles("CERT1"));
      const events = watchStore(failingSave);
      const apple = appleHolding({ CERT1: LATER });
      const client = mockClient({
        get: ((path: string, query?: AscQuery) => {
          if (path === "/v1/bundleIds") {
            return Promise.resolve({
              data: ["com.example.app", widget].map((identifier) => ({
                type: "bundleIds",
                id: identifier,
                attributes: { identifier },
              })),
            });
          }
          if (path === "/v1/profiles") {
            return Promise.resolve({
              data: [
                {
                  type: "profiles",
                  id: "OLD",
                  attributes: { name: `asc IOS_APP_STORE ${widget}` },
                },
              ],
            });
          }
          return apple(path, query);
        }) as AscClient["get"],
        post: ((_: string, body: { data: { attributes: { name: string } } }) =>
          body.data.attributes.name.endsWith(".widget")
            ? Promise.reject(new AscApiError(403, {}))
            : Promise.resolve(profileResponse)) as AscClient["post"],
        delete: (() => Promise.resolve()) as AscClient["delete"],
      });
      const result = await run(syncArgs(remote, "--bundle-id", widget), client);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("[permission]");
      expect(result.stderr).toContain("These need a team API key");
      expect(result.stderr).toContain("(OLD) was already deleted");
      expect(result.stderr).toContain(
        `Created profile PROF1 before the one for ${widget} failed`,
      );
      expect(events).toEqual(["save Add IOS_APP_STORE profiles", "close"]);
      return { files: storeFiles(remote), stderr: result.stderr };
    };

    const saved = await sync(0);
    expect(saved.stderr).toContain("saved what was created");
    expect(saved.files).toEqual([
      ...certificateFiles("CERT1"),
      profileFile("PROF1"),
    ]);

    const unsaved = await sync(1);
    expect(unsaved.stderr).toContain(
      "the signing store could not be saved (git push failed.)",
    );
    expect(unsaved.files).toEqual(certificateFiles("CERT1"));
  }, 30_000);

  it("should create one profile for a repeated bundle ID", async () => {
    const client = mockClient({
      get: appleHolding({ CERT1: LATER }),
      post: appleCreates(),
    });
    const remote = await storeWith(certificateFiles("CERT1"));
    const result = await run(
      syncArgs(remote, "--bundle-id", "com.example.app"),
      client,
    );
    expect(JSON.parse(result.stdout).profiles).toHaveLength(1);
    expect(client.post).toHaveBeenCalledTimes(1);
  }, 30_000);

  it("should not save a profile file that was not fully written", async () => {
    const widget = "com.example.app.widget";
    const remote = await storeWith(certificateFiles("CERT1"));
    vi.spyOn(storeModule, "openGitStore").mockImplementation(
      async (options) => {
        const store = await openGitStore(options);
        return {
          ...store,
          write: async (path, data) => {
            if (!path.includes(widget)) return store.write(path, data);
            await store.write(path, data.subarray(0, 4));
            throw new LocalCommandError("The disk is full.");
          },
        };
      },
    );
    const apple = appleHolding({ CERT1: LATER });
    const client = mockClient({
      get: ((path: string, query?: AscQuery) =>
        path === "/v1/bundleIds"
          ? Promise.resolve({
              data: ["com.example.app", widget].map((identifier) => ({
                type: "bundleIds",
                id: identifier,
                attributes: { identifier },
              })),
            })
          : apple(path, query)) as AscClient["get"],
      post: appleCreates(),
    });
    const result = await run(syncArgs(remote, "--bundle-id", widget), client);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("The disk is full.");
    expect(storeFiles(remote)).toEqual([
      ...certificateFiles("CERT1"),
      profileFile("PROF1"),
    ]);
  }, 30_000);

  it("should save a new certificate before it touches any profile", async () => {
    const identifiers = ["com.example.app", "com.example.app.widget"];
    const nameOf = (identifier: string) => `asc IOS_APP_STORE ${identifier}`;
    const remote = await storeWith([profileFile("PROF1")]);
    const events = watchStore();
    const apple = appleWith();
    const client = mockClient({
      get: ((path: string, query?: AscQuery) => {
        events.push(`get ${path}`);
        if (path === "/v1/bundleIds") {
          return Promise.resolve({
            data: identifiers.map((identifier) => ({
              type: "bundleIds",
              id: `ID of ${identifier}`,
              attributes: { identifier },
            })),
          });
        }
        if (path === "/v1/profiles") {
          return Promise.resolve({
            data: identifiers.map((identifier) => ({
              type: "profiles",
              id: `OLD-${identifier}`,
              attributes: { name: nameOf(identifier) },
            })),
          });
        }
        return apple(path, query);
      }) as AscClient["get"],
      post: vi.fn((path: string, body: { data: { attributes: object } }) => {
        events.push(`post ${path}`);
        if (path === "/v1/certificates") {
          return Promise.resolve(certificateResponse);
        }
        const { name } = body.data.attributes as { name: string };
        const id = name.endsWith(".widget") ? "WIDGET" : "APP";
        return Promise.resolve({ data: { ...profileResponse.data, id } });
      }) as unknown as AscClient["post"],
      delete: ((path: string) => {
        events.push(`delete ${path}`);
        return Promise.resolve();
      }) as AscClient["delete"],
    });
    const result = await run(
      syncArgs(remote, "--bundle-id", "com.example.app.widget"),
      client,
    );
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({
      certificate: { id: "CERT1", status: "created" },
      profiles: [
        { identifier: "com.example.app", id: "APP", status: "created" },
        {
          identifier: "com.example.app.widget",
          id: "WIDGET",
          status: "created",
        },
      ],
      // Usable, but signed by a certificate that the store does not have.
      removedFromStore: [profileFile("PROF1")],
    });
    expect(events).toEqual([
      "get /v1/profiles/PROF1",
      "get /v1/bundleIds",
      "get /v1/bundleIds",
      "post /v1/certificates",
      "save Add DISTRIBUTION certificate",
      "get /v1/profiles",
      "delete /v1/profiles/OLD-com.example.app",
      "post /v1/profiles",
      "get /v1/profiles",
      "delete /v1/profiles/OLD-com.example.app.widget",
      "post /v1/profiles",
      "save Sync DISTRIBUTION signing and IOS_APP_STORE profiles",
      "close",
    ]);
    expect(storeFiles(remote)).toEqual([
      ...certificateFiles("CERT1"),
      "profiles/IOS_APP_STORE/com.example.app.widget/WIDGET.mobileprovision.enc",
      profileFile("APP"),
    ]);
  }, 30_000);

  it("should say what was created when the store cannot be saved", async () => {
    const sync = async (stored: string[], failingSave: number) => {
      const remote = await storeWith(stored);
      const events = watchStore(failingSave);
      const client = mockClient({
        get: appleHolding({ CERT1: LATER }),
        post: appleCreates(),
      });
      const result = await run(syncArgs(remote), client);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("[unavailable] git push failed.");
      expect(events.at(-1)).toBe("close");
      const posts = vi.mocked(client.post).mock.calls.map(([path]) => path);
      return { posts, stderr: result.stderr };
    };

    const first = await sync([profileFile("GONE")], 1);
    expect(first.stderr).toContain("Created certificate CERT1 on App Store");
    expect(first.stderr).toContain("its private key is lost: revoke it");
    expect(first.posts).toEqual(["/v1/certificates"]);

    const second = await sync([profileFile("GONE")], 2);
    // The first save already put the certificate and its key in the store.
    expect(second.stderr).toContain("Created profile PROF1 on App Store");
    expect(second.stderr).toContain(
      "The new certificate CERT1 and its private key are already in the store: do not revoke it.",
    );
    expect(second.stderr).not.toContain("lost");

    const profile = await sync(certificateFiles("CERT1"), 1);
    expect(profile.stderr).toContain("Created profile PROF1 on App Store");
    expect(profile.stderr).not.toContain("certificate");
    expect(profile.posts).toEqual(["/v1/profiles"]);
  }, 30_000);

  it("should say that Apple needs a team key", async () => {
    const forbidden = () => Promise.reject(new AscApiError(403, {}));
    const events = watchStore();
    const refused = await run(
      syncArgs(await bareRepository()),
      mockClient({ get: appleWith(), post: forbidden as AscClient["post"] }),
    );
    expect(refused.stderr).toContain("[permission]");
    expect(refused.stderr).toContain("These need a team API key");
    expect(events).toEqual(["close"]);

    // The same after the old profile was deleted.
    const apple = appleHolding({ CERT1: LATER });
    const name = "asc IOS_APP_STORE com.example.app";
    const partial = await run(
      syncArgs(await storeWith(certificateFiles("CERT1"))),
      mockClient({
        get: ((path: string, query?: AscQuery) =>
          path === "/v1/profiles"
            ? Promise.resolve({
                data: [{ type: "profiles", id: "OLD", attributes: { name } }],
              })
            : apple(path, query)) as AscClient["get"],
        post: forbidden as AscClient["post"],
        delete: (() => Promise.resolve()) as AscClient["delete"],
      }),
    );
    expect(partial.stderr).toContain("[permission]");
    expect(partial.stderr).toContain("These need a team API key");
    expect(partial.stderr).toContain(
      `The old profile ${name} (OLD) was already deleted`,
    );
    expect(events).toEqual(["close", "close"]);
  }, 30_000);

  it("should create and keep a certificate without a profile", async () => {
    const remote = await bareRepository();
    const result = await run(
      ["signing", "sync", "--git-url", remote, "--type", "DISTRIBUTION"],
      mockClient({ get: appleWith(), post: appleCreates() }),
    );
    expect(result.json()).toMatchObject({
      certificate: { id: "CERT1", status: "created" },
      profiles: [],
      committed: true,
    });
    expect(storeFiles(remote)).toEqual(
      expect.arrayContaining(certificateFiles("CERT1")),
    );
  }, 30_000);

  it("should need --profile-type with --bundle-id, before anything else", async () => {
    vi.stubEnv("ASC_SIGNING_PASSPHRASE", "");
    const result = await run(
      [
        "signing",
        "sync",
        "--git-url",
        "unused",
        "--type",
        "DISTRIBUTION",
        "--bundle-id",
        "com.example.app",
      ],
      mockClient(),
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "[invalid_input] Give --profile-type with --bundle-id.",
    );
  });

  it("should fail read only when the store has nothing usable", async () => {
    const remote = await bareRepository();
    const client = mockClient({ get: appleWith() });
    const result = await run(syncArgs(remote, "--readonly"), client);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("no DISTRIBUTION certificate");
    expect(client.post).not.toHaveBeenCalled();
  });

  it("should need the passphrase", async () => {
    vi.stubEnv("ASC_SIGNING_PASSPHRASE", "");
    const result = await run(syncArgs("unused"), mockClient());
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("ASC_SIGNING_PASSPHRASE");
  });

  it("should not print credentials in a repository URL", async () => {
    const result = await run(
      syncArgs("https://user:s3cret-token@127.0.0.1:1/store.git"),
      mockClient(),
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("git clone failed");
    expect(result.stderr).not.toContain("s3cret-token");
  });
});

describe("signing nuke", () => {
  it("should list, then revoke, delete and remove from the store", async () => {
    const remote = await bareRepository();
    const post = vi.fn((path: string) =>
      Promise.resolve(
        path === "/v1/certificates" ? certificateResponse : profileResponse,
      ),
    );
    await run(
      syncArgs(remote),
      mockClient({
        get: appleWith(),
        post: post as unknown as AscClient["post"],
      }),
    );
    const get = vi.fn((path: string) =>
      Promise.resolve(
        path === "/v1/certificates"
          ? { data: [certificateResponse.data] }
          : { data: [profileResponse.data] },
      ),
    ) as unknown as AscClient["get"];
    const del = vi.fn(() => Promise.resolve(undefined));
    const client = mockClient({
      get,
      delete: del as unknown as AscClient["delete"],
    });
    const args = [
      "signing",
      "nuke",
      "--git-url",
      remote,
      "--type",
      "DISTRIBUTION",
      "--profile-type",
      "IOS_APP_STORE",
    ];
    const dry = await run([...args, "--dry-run"], client);
    expect(dry.exitCode).toBe(0);
    expect(JSON.parse(dry.stdout)).toMatchObject({
      dryRun: true,
      certificates: [{ id: "CERT1" }],
      profiles: [{ id: "PROF1" }],
    });
    expect(JSON.parse(dry.stdout).warning).toContain("cannot be undone");
    expect(del).not.toHaveBeenCalled();

    const done = await run(args, client);
    expect(done.exitCode).toBe(0);
    expect(del).toHaveBeenCalledWith("/v1/profiles/PROF1");
    expect(del).toHaveBeenCalledWith("/v1/certificates/CERT1");
    expect(storeFiles(remote)).toEqual([]);
  }, 30_000);
});
