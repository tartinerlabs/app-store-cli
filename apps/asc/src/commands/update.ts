import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import * as z from "zod";
import { LocalCommandError } from "../utils/errors.ts";

// Updates the checkout this CLI runs from: asc is a binary built in a clone
// (~/.local/bin links to apps/asc/dist/asc), so updating means pulling and
// rebuilding that clone. aso, in the same clone, is rebuilt too. The build
// replaces the binary with a new file, so the running one is not disturbed.

/**
 * The repository root. A compiled binary has no source folder on disk, so it
 * counts up from its own path; process.execPath has symlinks resolved.
 */
export const CHECKOUT = Bun.isStandaloneExecutable
  ? resolve(dirname(process.execPath), "../../..")
  : resolve(import.meta.dir, "../../../..");

const STEPS: [string, string[]][] = [
  ["git", ["pull", "--ff-only"]],
  ["bun", ["install", "--frozen-lockfile"]],
  ["bun", ["run", "build"]],
];

/** Runs one command in `cwd`; its output goes to stderr so stdout stays JSON. */
export type StepRunner = (
  command: string,
  args: string[],
  cwd: string,
) => Promise<void>;

export const runStep: StepRunner = (command, args, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", 2, 2] });
    const name = [command, ...args].join(" ");
    child.on("error", () =>
      reject(new LocalCommandError(`Could not run ${name}.`)),
    );
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(
            new LocalCommandError(`${name} failed with exit code ${code}.`),
          ),
    );
  });

export const updateInput = z.object({ dryRun: z.boolean().default(false) });

/** Pulls the checkout (fast-forward only), installs dependencies and builds. */
export async function updateCheckout(
  input: z.output<typeof updateInput>,
  run: StepRunner = runStep,
  checkout: string = CHECKOUT,
) {
  if (!existsSync(join(checkout, "apps/asc/src/commands/update.ts"))) {
    throw new LocalCommandError(
      `asc update needs asc to run from apps/asc/dist in its checkout, and ${checkout} is not one. Link to the binary there instead of copying it.`,
    );
  }
  const steps = STEPS.map(([command, args]) => [command, ...args].join(" "));
  if (input.dryRun) return { dryRun: true, checkout, steps };
  for (const [command, args] of STEPS) {
    await run(command, args, checkout);
  }
  return { dryRun: false, checkout, steps };
}
