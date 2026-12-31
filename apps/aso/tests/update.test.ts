import {
  chmod,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { AppStoreClient } from "../src/appstore/client.ts";
import { createProgram } from "../src/cli.ts";
import { installedAsc } from "../src/commands/update.ts";

let directory: string;
let asc: string;

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "aso-update-")));
  asc = join(directory, "asc");
});

afterEach(async () => {
  process.exitCode = 0;
  await rm(directory, { recursive: true, force: true });
});

/** Runs aso update, which makes no request through the client. */
async function update(args: string[], path?: string) {
  let stderr = "";
  const program = createProgram({} as AppStoreClient, { asc: path });
  for (const command of [program, ...program.commands]) {
    command.exitOverride().configureOutput({
      writeErr: (text) => {
        stderr += text;
      },
    });
  }
  const exitCode = await program
    .parseAsync(["update", ...args], { from: "user" })
    .then(() => process.exitCode ?? 0)
    .catch((error: { exitCode?: number }) => error.exitCode ?? 1);
  return { exitCode, stderr };
}

describe("aso update", () => {
  it("runs asc update and exits with its code", async () => {
    const calls = join(directory, "calls");
    await writeFile(asc, `#!/bin/sh\necho "$@" >> "${calls}"\nexit 3\n`);
    await chmod(asc, 0o755);

    expect((await update([], asc)).exitCode).toBe(3);
    expect((await update(["--dry-run"], asc)).exitCode).toBe(3);
    expect(await readFile(calls, "utf8")).toBe("update\nupdate --dry-run\n");
  });

  it("reports an asc that cannot be run", async () => {
    await writeFile(asc, "not executable");
    const { exitCode, stderr } = await update([], asc);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("[file]");
  });

  it("refuses from source", async () => {
    const { exitCode, stderr } = await update(["--dry-run"]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("[unavailable]");
    expect(stderr).toContain("built from source");
  });

  it("only takes an asc next to a compiled aso", async () => {
    const aso = join(directory, "aso");
    expect(installedAsc(aso, true)).toBeUndefined();
    await writeFile(asc, "");
    expect(installedAsc(aso, true)).toBe(asc);
    expect(installedAsc(aso, false)).toBeUndefined();
  });
});
