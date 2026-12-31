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
import { startUpdateCheck } from "../src/check.ts";
import type { Fetch } from "../src/update.ts";
import { githubReleases } from "./github-releases.ts";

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
    const start = (current: string) =>
      startUpdateCheck("asc", fetch, path, current);
    const first = start("0.45.0");
    expect(first.notice()).toBeUndefined();
    await first.done;
    expect(first.notice()).toBe(
      "Update available: 0.45.0 → 0.46.0. Run asc update.\n",
    );

    age(23);
    expect(start("0.45.0").notice()).toContain("0.46.0");
    expect(start("0.46.0").notice()).toBeUndefined();
    expect(startUpdateCheck("aso", fetch, path, "0.45.0").notice()).toBe(
      "Update available: 0.45.0 → 0.46.0. Run aso update.\n",
    );
    expect(fetch).toHaveBeenCalledTimes(1);

    age(25);
    await start("0.45.0").done;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("only reads the last result without fetch, however old", async () => {
    const start = () => startUpdateCheck("asc", undefined, path, "0.45.0");
    await start().done;
    expect(start().notice()).toBeUndefined();
    expect(existsSync(path)).toBe(false);

    await startUpdateCheck("asc", githubReleases("0.46.0"), path, "0.45.0")
      .done;
    age(25);
    expect(start().notice()).toContain("0.46.0");
  });

  it("remembers that there is no release", async () => {
    const fetch = githubReleases(undefined);
    const check = startUpdateCheck("asc", fetch, path, "0.45.0");
    await check.done;
    expect(check.notice()).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe("");
    startUpdateCheck("asc", fetch, path, "0.45.0");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when stopped or offline, and tries again", async () => {
    const hanging: Fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error()));
      });
    const check = startUpdateCheck("asc", hanging, path, "0.45.0");
    check.stop();
    await check.done;
    expect(check.notice()).toBeUndefined();
    expect(existsSync(path)).toBe(false);
  });

  it("ignores a damaged cache", () => {
    writeFileSync(join(root, "damaged"), "not a version");
    const { notice } = startUpdateCheck(
      "asc",
      githubReleases("0.46.0"),
      join(root, "damaged"),
      "0.45.0",
    );
    expect(notice()).toBeUndefined();
  });
});
