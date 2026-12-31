import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// Releases install asc and aso side by side, and asc update replaces both, so
// aso update runs that instead of having an updater of its own.

/** The asc installed next to this aso, or undefined for an aso built in a clone or run from source. */
export function installedAsc(
  execPath: string = process.execPath,
  standalone: boolean = Bun.isStandaloneExecutable,
): string | undefined {
  if (!standalone) return;
  // process.execPath has symlinks resolved, so a link to a clone's build finds no asc beside it.
  const asc = join(dirname(execPath), "asc");
  return existsSync(asc) ? asc : undefined;
}

/** Runs `asc update` in this terminal and returns its exit code. */
export function runAscUpdate(asc: string, dryRun: boolean): Promise<number> {
  return Bun.spawn([asc, "update", ...(dryRun ? ["--dry-run"] : [])], {
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
}
