import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import pkg from "../../../../package.json" with { type: "json" };
import type { Fetch } from "../asc/client.ts";
import { isNewer, latestVersion } from "./update.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Holds the latest version, or nothing if there was no release; its modified time is that of the last check. */
const CACHE_PATH = join(homedir(), "Library/Caches/asc/latest-version");

/**
 * Looks for a newer release while a command runs, at most once a day. `stop`
 * ends a check that takes longer than the command, so that nothing waits for
 * it; the next command then tries again. `notice` is the text to show, if any.
 * Without `fetch`, it only reads what the last check found.
 */
export function startUpdateCheck(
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
        ? `Update available: ${current} → ${latest}. Run asc update.\n`
        : undefined,
  };
}
