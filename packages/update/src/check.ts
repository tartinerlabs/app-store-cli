import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import pkg from "../../../package.json" with { type: "json" };
import {
  type Fetch,
  installDirectory,
  isNewer,
  latestVersion,
  type Tool,
} from "./update.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Shared by both tools, so that they check once a day between them. Holds the latest version, or nothing if there was no release; its modified time is that of the last check. */
const CACHE_PATH = join(homedir(), "Library/Caches/asc/latest-version");

/**
 * Looks for a newer release while a command runs, at most once a day. `stop`
 * ends a check that takes longer than the command, so that nothing waits for
 * it; the next command then tries again. `notice` is the text to show, if any.
 * Without `fetch`, it only reads what the last check found.
 */
export function startUpdateCheck(
  tool: Tool,
  fetch: Fetch | undefined,
  path: string = CACHE_PATH,
  current: string = pkg.version,
) {
  const controller = new AbortController();
  let latest: string | undefined;
  let fresh = false;
  try {
    // Anything but a version is a damaged file, which counts as no release.
    latest = readFileSync(path, "utf8").match(/^\d+\.\d+\.\d+$/)?.[0];
    fresh = Date.now() - statSync(path).mtimeMs < DAY_MS;
  } catch {
    // Never checked before.
  }
  const done =
    fresh || !fetch
      ? Promise.resolve()
      : latestVersion(fetch, controller.signal)
          .then((version) => {
            latest = version;
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, version ?? "");
          })
          // Offline, for example. The command itself is not affected.
          .catch(() => {});
  return {
    done,
    stop: () => controller.abort(),
    notice: () =>
      latest && isNewer(latest, current)
        ? `Update available: ${current} → ${latest}. Run ${tool} update.\n`
        : undefined,
  };
}

/**
 * Shows the notice when the process ends, for people only: scripts and agents
 * that capture stderr see none and make no request. Call `stop` once the
 * command is done.
 */
export function updateNotifier(tool: Tool, fetch: Fetch) {
  let stop = () => {};
  return {
    checkUpdate({ cachedOnly }: { cachedOnly: boolean }) {
      if (!process.stderr.isTTY || !installDirectory(tool)) return;
      const check = startUpdateCheck(tool, cachedOnly ? undefined : fetch);
      stop = check.stop;
      // Last, so a long result does not push it off the screen.
      process.on("exit", () => process.stderr.write(check.notice() ?? ""));
    },
    stop: () => stop(),
  };
}
