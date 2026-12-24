import { chmod, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { AscClient } from "../src/asc/client.ts";
import {
  appendWriteLog,
  type WriteLogEntry,
  type WriteLogger,
} from "../src/asc/write-log.ts";
import { createProgram } from "../src/cli.ts";
import { AscApiError, NetworkError } from "../src/utils/errors.ts";
import { mockClient, runCli } from "./team-harness.ts";

const NOW = Date.parse("2026-12-24T10:00:00Z");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Runs the CLI and returns what it logged next to its output. */
async function runLogged(args: string[], client: AscClient) {
  const entries: WriteLogEntry[] = [];
  const output = await runCli(args, client, {
    now: () => NOW,
    writeLog: (entry) => entries.push(entry),
  });
  return { ...output, entries };
}

/** A group with one tester of its app outside it (old@) and nobody else. */
function groupClient(overrides: Partial<AscClient> = {}) {
  return mockClient({
    get: vi.fn(async (path: string, query: Record<string, unknown> = {}) =>
      path === "/v1/betaGroups/G1"
        ? {
            data: {
              type: "betaGroups",
              id: "G1",
              attributes: { name: "Friends" },
              relationships: { app: { data: { type: "apps", id: "1" } } },
            },
          }
        : {
            data:
              query["filter[email]"] === "old@example.com" &&
              query["filter[apps]"] === "1"
                ? [{ type: "betaTesters", id: "T1" }]
                : [],
          },
    ) as AscClient["get"],
    ...overrides,
  });
}

const ADD_TESTERS = [
  "testflight",
  "testers",
  "add",
  "G1",
  "--email",
  "old@example.com,new@example.com",
];

describe("the write log", () => {
  it("records a write with its requests and printed result", async () => {
    const client = groupClient({
      post: vi.fn(async (path: string) =>
        path === "/v1/betaTesters" ? { data: { id: "T2" } } : undefined,
      ) as AscClient["post"],
    });

    const { exitCode, stdout, entries } = await runLogged(
      ["--key-id", "KEY1", ...ADD_TESTERS],
      client,
    );

    expect(exitCode).toBe(0);
    expect(entries).toEqual([
      {
        time: "2026-12-24T10:00:00.000Z",
        keyId: "KEY1",
        command: "testflight testers add",
        args: ["G1"],
        options: { email: ["old@example.com", "new@example.com"] },
        outcome: "finished",
        requests: [
          {
            method: "POST",
            path: "/v1/betaGroups/G1/relationships/betaTesters",
            status: "ok",
          },
          { method: "POST", path: "/v1/betaTesters", status: "ok" },
        ],
        result: JSON.parse(stdout),
      },
    ]);
  });

  it("shows which requests went through when a write fails partway", async () => {
    const client = groupClient({
      post: vi.fn(async (path: string) => {
        if (path === "/v1/betaTesters") {
          throw new AscApiError(409, { errors: [{ detail: "Not allowed." }] });
        }
      }) as AscClient["post"],
    });

    const { exitCode, stderr, entries } = await runLogged(ADD_TESTERS, client);

    expect(exitCode).toBe(1);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      outcome: "failed",
      requests: [{ status: "ok" }, { status: 409 }],
    });
    expect(entries[0]).not.toHaveProperty("result");
    expect(stderr).toContain(entries[0]?.error ?? "missing");
  });

  it("leaves a request without an answer as sent", async () => {
    const client = mockClient({
      delete: vi.fn(() => Promise.reject(new NetworkError("fetch failed"))),
    });

    const { entries } = await runLogged(["api", "DELETE", "/v1/x/1"], client);

    expect(entries[0]).toMatchObject({
      command: "api",
      args: ["DELETE", "/v1/x/1"],
      outcome: "failed",
      requests: [{ method: "DELETE", path: "/v1/x/1", status: "sent" }],
    });
  });

  it("keeps the api command's body and response out", async () => {
    const body = join(await mkdtemp(join(tmpdir(), "asc-log-")), "body.json");
    await writeFile(body, '{"data":{"demoAccountPassword":"hunter2"}}');
    const client = mockClient({
      patch: vi.fn(async () => ({
        data: { attributes: { demoAccountPassword: "hunter2" } },
      })) as AscClient["patch"],
    });

    const { exitCode, entries } = await runLogged(
      ["api", "PATCH", "/v1/y/1", "--query", "a=b", "--body", body],
      client,
    );

    expect(exitCode).toBe(0);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.options).toEqual({ query: ["a=b"], body });
    expect(entries[0]?.requests).toEqual([
      { method: "PATCH", path: "/v1/y/1", status: "ok" },
    ]);
    expect(JSON.stringify(entries)).not.toContain("hunter2");
  });

  it("keeps an option Commander gives to the parent command", async () => {
    const { entries } = await runLogged(
      [
        ...["devices", "register", "--name", "Phone"],
        ...["--udid", "00008101-000A1B2C3D4E001F", "--platform", "IOS"],
      ],
      mockClient(),
    );

    expect(entries[0]).toMatchObject({
      command: "devices register",
      options: { name: "Phone", platform: "IOS" },
    });
  });

  it("hides passwords and tokens in the options", async () => {
    const { entries } = await runLogged(
      [
        ...["review-details", "set", "V1", "--demo-account-name", "demo"],
        ...["--demo-account-password", "hunter2"],
      ],
      mockClient(),
    );
    const signing = await runLogged(
      [
        ...["signing", "sync", "--type", "DISTRIBUTION"],
        ...["--git-url", "https://me:hunter2@example.invalid/x.git"],
        ...["--passphrase-env", "ASC_TEST_UNSET"],
      ],
      mockClient(),
    );

    expect(entries[0]?.options).toEqual({
      demoAccountName: "demo",
      demoAccountPassword: "[hidden]",
    });
    expect(signing.entries[0]?.options).toMatchObject({
      gitUrl: "https://***@example.invalid/x.git",
      passphraseEnv: "ASC_TEST_UNSET",
    });
    expect(JSON.stringify([entries, signing.entries])).not.toContain("hunter2");
  });

  it("hides every option that takes a secret itself", () => {
    const all = (command: Command): Command[] => [
      command,
      ...command.commands.flatMap(all),
    ];
    const secret = all(createProgram(() => mockClient()))
      .flatMap((command) => command.options)
      .map((option) => option.attributeName())
      .filter((name) => /pass(word|phrase|code)|secret|token/i.test(name));

    // These name an environment variable or a file; a new option belongs here
    // only if it does too, and otherwise must be hidden by the write log.
    const references = /(Env|File|Out)$/;
    expect(new Set(secret.filter((name) => !references.test(name)))).toEqual(
      new Set(["demoAccountPassword"]),
    );
  });

  it("keeps Apple's message about an api write out", async () => {
    const body = join(await mkdtemp(join(tmpdir(), "asc-log-")), "body.json");
    await writeFile(body, '{"data":{"notes":"hunter2"}}');
    const client = mockClient({
      patch: vi.fn(() =>
        Promise.reject(
          new AscApiError(409, { errors: [{ detail: "Bad hunter2" }] }),
        ),
      ),
    });

    const { exitCode, stderr, entries } = await runLogged(
      ["api", "PATCH", "/v1/y/1", "--body", body],
      client,
    );

    expect(exitCode).toBe(1);
    expect(stderr).toContain("Bad hunter2");
    expect(entries[0]).toMatchObject({
      outcome: "failed",
      error: "[unexpected]",
      requests: [{ status: 409 }],
    });
    expect(JSON.stringify(entries)).not.toContain("hunter2");
  });

  it("hides a secret that Apple's error repeats", async () => {
    vi.stubEnv("ASC_DEMO_ACCOUNT_PASSWORD", "12345678");
    vi.stubEnv("ASC_TEST_SECRET", "a-long-webhook-secret");
    const refuse = (_path: string, body: unknown) =>
      Promise.reject(
        new AscApiError(409, {
          errors: [{ meta: { at: 12345678 }, detail: JSON.stringify(body) }],
        }),
      );
    const client = mockClient({
      get: vi.fn(async () => ({
        data: { type: "betaAppReviewDetails", id: "D1", attributes: {} },
      })) as AscClient["get"],
      post: vi.fn(refuse) as AscClient["post"],
      patch: vi.fn(refuse) as AscClient["patch"],
    });

    for (const args of [
      ["testflight", "review-details", "set", "1", "--notes", "Hi"],
      [
        ...["webhooks", "create", "1", "--name", "Builds"],
        ...["--url", "https://example.com/hook"],
        ...["--event", "BUILD_UPLOAD_STATE_UPDATED"],
        ...["--secret-env", "ASC_TEST_SECRET"],
      ],
    ]) {
      const { stderr, entries } = await runLogged(args, client);
      expect(entries[0]?.requests[0]?.status).toBe(409);
      for (const text of [stderr, JSON.stringify(entries)]) {
        expect(text).toContain("[hidden]");
        expect(text).not.toMatch(/12345678|a-long-webhook-secret/);
      }
    }
  });

  it("leaves out dry runs, reads and input that is refused", async () => {
    const client = groupClient();
    for (const { args, exitCode } of [
      { args: [...ADD_TESTERS, "--dry-run"], exitCode: 0 },
      { args: ["api", "GET", "/v1/betaGroups/G1"], exitCode: 0 },
      {
        args: ["testflight", "testers", "add", "G1", "--email", "nobody"],
        exitCode: 1,
      },
    ]) {
      const output = await runLogged(args, client);
      expect(output.exitCode).toBe(exitCode);
      expect(output.entries).toEqual([]);
    }
  });

  it("only adds a note when the log cannot be written", async () => {
    const client = mockClient({ delete: vi.fn(async () => {}) });
    const writeLog: WriteLogger = () => {
      throw new Error("disk full");
    };

    const { exitCode, stdout, stderr } = await runCli(
      ["api", "DELETE", "/v1/x/1"],
      client,
      { writeLog },
    );

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout).dryRun).toBe(false);
    expect(stderr).toContain("could not be added to the write log: disk full");
  });

  it("appends lines to a file only the user can read", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "asc-log-")), "a/log.jsonl");
    const entry: WriteLogEntry = {
      time: "2026-12-24T10:00:00.000Z",
      command: "api",
      args: [],
      options: {},
      outcome: "finished",
      requests: [],
    };

    appendWriteLog(entry, path);
    appendWriteLog({ ...entry, error: "two\nlines" }, path);

    const lines = (await readFile(path, "utf8")).trimEnd().split("\n");
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      entry,
      { ...entry, error: "two\nlines" },
    ]);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(path, ".."))).mode & 0o777).toBe(0o700);
  });

  it("makes an existing log private before adding to it", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "asc-log-")), "log.jsonl");
    await writeFile(path, "{}\n");
    await chmod(path, 0o644);

    appendWriteLog(
      {
        time: "",
        command: "api",
        args: [],
        options: {},
        outcome: "finished",
        requests: [],
      },
      path,
    );

    const lines = (await readFile(path, "utf8")).trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("{}");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it("records a write interrupted after its request went through", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "asc-log-")), "log.jsonl");
    const module = join(import.meta.dir, "../src/asc/write-log.ts");
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import { appendWriteLog, logWrite } from ${JSON.stringify(module)};
        await logWrite(
          (entry) => appendWriteLog(entry, ${JSON.stringify(path)}),
          { time: "", command: "builds upload", args: [], options: {} },
          { post: async () => {} },
          async (client) => {
            await client.post("/v1/buildUploads", {});
            console.log("waiting");
            await new Promise((resolve) => setTimeout(resolve, 10_000));
          },
        );`,
      ],
      { stdout: "pipe" },
    );
    await child.stdout.getReader().read();
    child.kill("SIGINT");
    await child.exited;

    expect(child.signalCode).toBe("SIGINT");
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
      command: "builds upload",
      outcome: "interrupted",
      requests: [{ path: "/v1/buildUploads", status: "ok" }],
    });
  });
});
