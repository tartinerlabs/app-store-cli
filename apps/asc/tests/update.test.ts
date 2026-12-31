import { describeUpdate } from "@repo/update";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { Command } from "commander";
import * as z from "zod";
import type { Fetch } from "../src/asc/client.ts";
import { createContext } from "../src/cli/context.ts";
import { CredentialsError } from "../src/utils/errors.ts";
import { runCli } from "./team-harness.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

// packages/update/tests has the tests of the update itself.
describe("asc update", () => {
  // `asc update` itself refuses to run here, since tests are not a release binary.
  it("prints that line through runLocalWrite and logs the full result", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const writeLog = vi.fn();
    const directory = "/Users/me/.local/bin";
    const result = {
      current: "0.45.0",
      latest: "0.46.0",
      directory,
      updated: [`${directory}/aso`, `${directory}/asc`],
    };
    let stderr = "";
    const run = async (dryRun: boolean) => {
      const program = new Command("asc");
      const command = program.command("update").configureOutput({
        writeErr: (text) => {
          stderr += text;
        },
      });
      const { runLocalWrite } = createContext(
        program,
        () => {
          throw new CredentialsError("no key");
        },
        { writeLog },
      );
      await runLocalWrite(
        command,
        z.object({ dryRun: z.boolean() }),
        { dryRun },
        async (input) => ({ ...result, dryRun: input.dryRun }),
        (done) => describeUpdate("asc", done),
      );
    };
    const versions = `asc and aso from 0.45.0 to 0.46.0 in ${directory}.`;

    await run(true);
    expect(log.mock.calls).toEqual([[`Would update ${versions}`]]);
    expect(stderr).toContain("Dry run: nothing was changed.");
    expect(writeLog).not.toHaveBeenCalled();

    log.mockClear();
    stderr = "";
    await run(false);
    expect(log.mock.calls).toEqual([[`Updated ${versions}`]]);
    expect(stderr).toBe("");
    expect(writeLog).toHaveBeenCalledTimes(1);
    expect(writeLog.mock.calls[0]![0]).toMatchObject({
      command: "update",
      outcome: "finished",
      result: { ...result, dryRun: false },
    });
  });

  it("refuses from source, without asking for a key or GitHub", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fetch = vi.fn<Fetch>();
    for (const args of [["update"], ["update", "--dry-run"]]) {
      const { exitCode, stderr } = await runCli(
        args,
        () => {
          throw new CredentialsError("no key");
        },
        { fetch },
      );
      expect(exitCode).toBe(1);
      expect(stderr).toContain("[unavailable]");
      expect(stderr).toContain("built from source");
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
