import { chmod, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import * as z from "zod";
import pkg from "../../../../package.json" with { type: "json" };
import type { Fetch } from "../asc/client.ts";
import { LocalCommandError } from "../utils/errors.ts";

// Replaces the installed asc and aso with those of the latest GitHub release,
// which .github/workflows/release.yml builds. The asset names are set there.

const RELEASES = "https://github.com/tartinerlabs/app-store-cli/releases";
const PLATFORM = "darwin-arm64";
/** asc last: if replacing stops after aso, the old asc still sees an update to finish. */
const TOOLS = ["aso", "asc"];

/** The folder a release of asc is installed in, or undefined for one built in a clone or run from source. */
export function installDirectory(
  execPath: string = process.execPath,
  standalone: boolean = Bun.isStandaloneExecutable,
  platform = `${process.platform}-${process.arch}`,
): string | undefined {
  if (!standalone || platform !== PLATFORM) return;
  // process.execPath has symlinks resolved, so a link to a clone's build counts as that build.
  if (basename(execPath) !== "asc") return;
  if (execPath.endsWith("/apps/asc/dist/asc")) return;
  return dirname(execPath);
}

async function request(
  fetch: Fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new LocalCommandError(
      "Could not reach GitHub for the latest release. Check connectivity and retry.",
    );
  }
}

/** The version of the latest release, or undefined if there is none. */
export async function latestVersion(
  fetch: Fetch,
  signal: AbortSignal = AbortSignal.timeout(15_000),
): Promise<string | undefined> {
  // Redirects to the release's page, or to the list when there is no release.
  // Unlike GitHub's API, this has no hourly limit of 60 requests per IP.
  // GitHub can repeat an old redirect for minutes after a release, so ask at a new URL each time.
  const response = await request(fetch, `${RELEASES}/latest?t=${Date.now()}`, {
    redirect: "manual",
    signal,
  });
  const location = response.headers.get("location");
  if (location === RELEASES) return;
  const version = location?.match(/\/releases\/tag\/v(\d+\.\d+\.\d+)$/)?.[1];
  if (!version) {
    throw new LocalCommandError(
      `GitHub did not name the latest release (HTTP ${response.status}). Retry shortly.`,
    );
  }
  return version;
}

export function isNewer(version: string, current: string): boolean {
  return Bun.semver.order(version, current) > 0;
}

/** Where `asc update` says what it is doing; `live` rewrites one line, for a terminal. */
export type UpdateProgress = { write: (text: string) => void; live: boolean };

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

/** Downloads the files at the same time, showing how much of them has arrived. */
async function download(
  fetch: Fetch,
  version: string,
  assets: string[],
  { write, live }: UpdateProgress,
): Promise<Uint8Array[]> {
  const signal = AbortSignal.timeout(300_000);
  write(`Downloading asc and aso ${version}...\n`);
  // Every response first, so that the total is known before the first count.
  const responses = await Promise.all(
    assets.map(async (asset) => {
      const response = await request(
        fetch,
        `${RELEASES}/download/v${version}/${asset}`,
        { signal },
      );
      if (!response.ok) {
        throw new LocalCommandError(
          `Could not download ${asset} of v${version} (HTTP ${response.status}). Nothing was replaced.`,
        );
      }
      return { asset, response };
    }),
  );
  // NaN when a response does not give its size: then only what has arrived is shown.
  const total = responses.reduce(
    (sum, { response }) =>
      sum + Number(response.headers.get("content-length") ?? Number.NaN),
    0,
  );
  let received = 0;
  let shown = "";
  let ended = false;
  const show = () => {
    const text = total
      ? `${megabytes(received)} of ${megabytes(total)} MB (${Math.floor((received / total) * 100)}%)`
      : `${megabytes(received)} MB`;
    if (!live || ended || text === shown) return;
    shown = text;
    write(`\r\x1b[K${text}`);
  };
  try {
    return await Promise.all(
      responses.map(async ({ asset, response }) => {
        const chunks: Uint8Array[] = [];
        try {
          for await (const chunk of response.body ?? []) {
            chunks.push(chunk);
            received += chunk.byteLength;
            show();
          }
        } catch {
          throw new LocalCommandError(
            `The download of ${asset} stopped partway. Nothing was replaced; retry.`,
          );
        }
        return Buffer.concat(chunks);
      }),
    );
  } finally {
    // What comes next, an error too, starts on its own line. When one download
    // fails, the others may still be running and must not write after it.
    ended = true;
    if (shown) write("\n");
  }
}

export const updateInput = z.object({ dryRun: z.boolean().default(false) });

/** Installs the latest release over the current one, if it is newer. */
export async function updateRelease(
  input: z.output<typeof updateInput>,
  fetch: Fetch,
  progress: UpdateProgress,
  directory: string | undefined = installDirectory(),
  current: string = pkg.version,
) {
  if (!directory) {
    throw new LocalCommandError(
      `asc update replaces an asc installed from a release, on a Mac with Apple silicon. This one was built from source: update it with git pull, bun install and bun run build, or install a release from ${RELEASES}.`,
    );
  }
  progress.write("Checking for the latest release...\n");
  const latest = await latestVersion(fetch);
  const about = { current, latest: latest ?? null, directory };
  if (!latest || !isNewer(latest, current)) {
    return { dryRun: input.dryRun, ...about, updated: [] };
  }
  const files = TOOLS.map((tool) => ({
    asset: `${tool}-${PLATFORM}`,
    path: join(directory, tool),
    // In the same folder, so that the rename replaces the file in one step.
    temporary: join(directory, `.${tool}-${process.pid}.download`),
  }));
  const updated = files.map(({ path }) => path);
  if (input.dryRun) return { dryRun: true, ...about, updated };

  const [sums, ...contents] = await download(
    fetch,
    latest,
    ["SHA256SUMS", ...files.map(({ asset }) => asset)],
    progress,
  );
  const lines = new TextDecoder().decode(sums).split("\n");
  for (const [index, { asset }] of files.entries()) {
    const hash = new Bun.CryptoHasher("sha256")
      .update(contents[index]!)
      .digest("hex");
    if (!lines.includes(`${hash}  ${asset}`)) {
      throw new LocalCommandError(
        `${asset} of v${latest} does not match its checksum. Nothing was replaced.`,
      );
    }
  }
  try {
    for (const [index, { temporary }] of files.entries()) {
      await writeFile(temporary, contents[index]!, { flag: "wx" });
      await chmod(temporary, 0o755);
    }
    // A new file each: writing into the running binary would make macOS kill it.
    for (const { temporary, path } of files) await rename(temporary, path);
  } catch (error) {
    throw new LocalCommandError(
      `Could not replace the files in ${directory}: ${error instanceof Error ? error.message : error}. Run asc update again to finish.`,
    );
  } finally {
    for (const { temporary } of files) await rm(temporary, { force: true });
  }
  return { dryRun: false, ...about, updated };
}

/** The line `asc update` prints: people run it, so it is not JSON. */
export function describeUpdate({
  dryRun,
  current,
  latest,
  directory,
  updated,
}: Awaited<ReturnType<typeof updateRelease>>): string {
  if (!latest) return "There is no release to update to yet.";
  if (updated.length > 0) {
    return `${dryRun ? "Would update" : "Updated"} asc and aso from ${current} to ${latest} in ${directory}.`;
  }
  return isNewer(current, latest)
    ? `asc ${current} is newer than the latest release, ${latest}.`
    : `asc ${current} is already the latest release.`;
}
