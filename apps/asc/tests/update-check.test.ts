import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { Fetch } from "../src/asc/client.ts";
import { createProgram } from "../src/cli.ts";
import { startUpdateCheck } from "../src/commands/update-check.ts";
import { githubReleases } from "./github-releases.ts";
import { mockClient, runCli } from "./team-harness.ts";

let root: string;
let path: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "asc-update-check-"));
  path = join(root, "asc/latest-version");
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function age(hours: number) {
  const time = new Date(Date.now() - hours * 3_600_000);
  utimesSync(path, time, time);
}

describe("startUpdateCheck", () => {
  it("asks once a day and shows a newer release", async () => {
    const fetch = githubReleases("0.46.0");
    const start = (current: string) => startUpdateCheck(fetch, path, current);
    const first = start("0.45.0");
    expect(first.notice()).toBeUndefined();
    await first.done;
    expect(first.notice()).toBe(
      "Update available: 0.45.0 → 0.46.0. Run asc update.\n",
    );

    age(23);
    expect(start("0.45.0").notice()).toContain("0.46.0");
    expect(start("0.46.0").notice()).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);

    age(25);
    await start("0.45.0").done;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("only reads the last result without fetch, however old", async () => {
    const start = () => startUpdateCheck(undefined, path, "0.45.0");
    await start().done;
    expect(start().notice()).toBeUndefined();
    expect(existsSync(path)).toBe(false);

    await startUpdateCheck(githubReleases("0.46.0"), path, "0.45.0").done;
    age(25);
    expect(start().notice()).toContain("0.46.0");
  });

  it("remembers that there is no release", async () => {
    const fetch = githubReleases(undefined);
    const check = startUpdateCheck(fetch, path, "0.45.0");
    await check.done;
    expect(check.notice()).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe("");
    startUpdateCheck(fetch, path, "0.45.0");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when stopped or offline, and tries again", async () => {
    const hanging: Fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error()));
      });
    const check = startUpdateCheck(hanging, path, "0.45.0");
    check.stop();
    await check.done;
    expect(check.notice()).toBeUndefined();
    expect(existsSync(path)).toBe(false);
  });

  it("ignores a damaged cache", () => {
    writeFileSync(join(root, "damaged"), "not a version");
    const { notice } = startUpdateCheck(
      githubReleases("0.46.0"),
      join(root, "damaged"),
      "0.45.0",
    );
    expect(notice()).toBeUndefined();
  });
});

describe("the update check", () => {
  it("runs before commands, but not before update or completion", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const checkUpdate = vi.fn();
    await runCli(["completion", "zsh"], mockClient(), { checkUpdate });
    await runCli(["update", "--dry-run"], mockClient(), { checkUpdate });
    expect(checkUpdate).not.toHaveBeenCalled();
    await runCli(["apps"], mockClient(), { checkUpdate });
    expect(checkUpdate.mock.calls).toEqual([[{ cachedOnly: false }]]);
  });

  it.each([[[]], [["--help"]], [["testflight"]], [["apps", "--help"]]])(
    "only reads the last result before help: asc %j",
    (args) => {
      const checkUpdate = vi.fn();
      const program = createProgram(async () => mockClient(), { checkUpdate });
      const quiet = { writeOut: () => {}, writeErr: () => {} };
      for (const command of [program, ...program.commands]) {
        command.exitOverride().configureOutput(quiet);
      }
      expect(() => program.parse(args, { from: "user" })).toThrow();
      expect(checkUpdate.mock.calls).toEqual([[{ cachedOnly: true }]]);
    },
  );
});
