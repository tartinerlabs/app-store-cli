import { afterEach, describe, expect, it, vi } from "bun:test";
import { createProgram } from "../src/cli.ts";
import { mockClient, runCli } from "./team-harness.ts";

afterEach(() => {
  vi.restoreAllMocks();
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
