import type { Fetch } from "@repo/update";
import { afterEach, describe, expect, it, vi } from "bun:test";
import type { AppStoreClient } from "../src/appstore/client.ts";
import { createProgram, type ProgramOptions } from "../src/cli.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs aso with a client that no command here should use. */
async function run(args: string[], options: ProgramOptions) {
  let stderr = "";
  const program = createProgram({} as AppStoreClient, options);
  const commands = [program];
  for (const command of commands) commands.push(...command.commands);
  for (const command of commands) {
    command.exitOverride().configureOutput({
      writeOut: () => {},
      writeErr: (text) => {
        stderr += text;
      },
    });
  }
  const exitCode = await program
    .parseAsync(args, { from: "user" })
    .then(() => 0)
    .catch((error: { exitCode?: number }) => error.exitCode ?? 1);
  return { exitCode, stderr };
}

// packages/update/tests has the tests of the update itself.
describe("aso update", () => {
  it("refuses from source, without asking GitHub", async () => {
    const fetch = vi.fn<Fetch>();
    for (const args of [["update"], ["update", "--dry-run"]]) {
      const { exitCode, stderr } = await run(args, { fetch });
      expect(exitCode).toBe(1);
      expect(stderr).toContain("[unavailable] aso update replaces an aso");
      expect(stderr).toContain("built from source");
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the update check", () => {
  it("runs before commands, but not before update", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const checkUpdate = vi.fn();
    await run(["update", "--dry-run"], { checkUpdate });
    expect(checkUpdate).not.toHaveBeenCalled();
    await run(["keywords", "lint", "--keywords", "habit"], { checkUpdate });
    expect(checkUpdate.mock.calls).toEqual([[{ cachedOnly: false }]]);
  });

  it.each([[[]], [["--help"]], [["ranks"]], [["ranks", "--help"]]])(
    "only reads the last result before help: aso %j",
    async (args) => {
      const checkUpdate = vi.fn();
      await run(args, { checkUpdate });
      expect(checkUpdate.mock.calls).toEqual([[{ cachedOnly: true }]]);
    },
  );
});
