import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import {
  describeUpdate,
  type Fetch,
  installDirectory,
  type UpdateProgress,
  updateRelease,
} from "../src/update.ts";
import { githubReleases } from "./github-releases.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "asc-update-"));
  await writeFile(join(directory, "asc"), "old asc");
  await writeFile(join(directory, "aso"), "old aso");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

const update = (
  fetch: Fetch,
  current = "0.45.0",
  dryRun = false,
  progress: UpdateProgress = { write: () => {}, live: false },
) => updateRelease("asc", { dryRun }, fetch, progress, directory, current);

async function expectUntouched() {
  expect((await readdir(directory)).sort()).toEqual(["asc", "aso"]);
  expect(await readFile(join(directory, "asc"), "utf8")).toBe("old asc");
  expect(await readFile(join(directory, "aso"), "utf8")).toBe("old aso");
}

describe("updateRelease", () => {
  it("replaces only the tool that is running", async () => {
    for (const tool of ["asc", "aso"] as const) {
      const other = tool === "asc" ? "aso" : "asc";
      await writeFile(join(directory, other), `old ${other}`);
      const fetch = githubReleases("0.46.0", {
        [`${other}-darwin-arm64`]: undefined,
      });
      const result = await updateRelease(
        tool,
        { dryRun: false },
        fetch,
        { write: () => {}, live: false },
        directory,
        "0.45.0",
      );
      expect(result).toEqual({
        dryRun: false,
        current: "0.45.0",
        latest: "0.46.0",
        directory,
        updated: true,
      });
      const path = join(directory, tool);
      expect((await readdir(directory)).sort()).toEqual(["asc", "aso"]);
      expect(await readFile(path, "utf8")).toBe(`new ${tool}-darwin-arm64`);
      expect((await stat(path)).mode & 0o777).toBe(0o755);
      expect(await readFile(join(directory, other), "utf8")).toBe(
        `old ${other}`,
      );
    }
  });

  it("says when the file cannot be replaced, and leaves nothing behind", async () => {
    // A folder in place of asc makes the rename fail.
    await rm(join(directory, "asc"));
    await mkdir(join(directory, "asc", "in-the-way"), { recursive: true });
    await expect(update(githubReleases("0.46.0"))).rejects.toThrow(
      `Could not replace asc in ${directory}`,
    );
    expect((await readdir(directory)).sort()).toEqual(["asc", "aso"]);
  });

  it("downloads nothing with --dry-run", async () => {
    const fetch = githubReleases("0.46.0");
    const result = await update(fetch, "0.45.0", true);
    expect(result).toMatchObject({ dryRun: true, latest: "0.46.0" });
    expect(result.updated).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    await expectUntouched();
  });

  it("does nothing when current, ahead, or without any release", async () => {
    for (const [latest, current] of [
      ["0.46.0", "0.46.0"],
      ["0.9.0", "0.10.0"],
      [undefined, "0.45.0"],
    ] as const) {
      const fetch = githubReleases(latest);
      const result = await update(fetch, current);
      expect(result).toMatchObject({ latest: latest ?? null, updated: false });
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    await expectUntouched();
  });

  it("asks for the latest release at a new URL each time", async () => {
    const fetch = githubReleases("0.46.0");
    const now = vi.spyOn(Date, "now");
    for (const time of [1000, 2000]) {
      now.mockReturnValue(time);
      await update(fetch, "0.46.0");
    }
    const urls = fetch.mock.calls.map(([url]) => String(url));
    expect(urls).toEqual([
      expect.stringMatching(/\/releases\/latest\?t=1000$/),
      expect.stringMatching(/\/releases\/latest\?t=2000$/),
    ]);
  });

  it("replaces nothing when a checksum is wrong or missing", async () => {
    for (const sums of ["", `${"0".repeat(64)}  asc-darwin-arm64\n`]) {
      await expect(
        update(githubReleases("0.46.0", { SHA256SUMS: sums })),
      ).rejects.toThrow("does not match its checksum");
    }
    await expectUntouched();
  });

  it("replaces nothing when a download fails", async () => {
    await expect(
      update(githubReleases("0.46.0", { "asc-darwin-arm64": undefined })),
    ).rejects.toThrow("Could not download asc-darwin-arm64");
    await expect(
      update(vi.fn(() => Promise.reject(new TypeError("offline")))),
    ).rejects.toThrow("Could not reach GitHub");
    await expect(
      update(async () => new Response(null, { status: 503 })),
    ).rejects.toThrow("HTTP 503");
    await expectUntouched();
  });

  it("says what it is doing, with a live count only in a terminal", async () => {
    const steps =
      "Checking for the latest release...\nDownloading asc 0.46.0...\n";
    const written = async (live: boolean, fetch: Fetch) => {
      let text = "";
      const write = (part: string) => {
        text += part;
      };
      await update(fetch, "0.45.0", false, { write, live }).catch(() => {});
      return text;
    };
    /** Two chunks of 1 MB for each file. */
    const large =
      (sized: boolean): Fetch =>
      async (url, init) => {
        if (!String(url).includes("/download/")) {
          return githubReleases("0.46.0")(url, init);
        }
        let sent = 0;
        const body = new ReadableStream({
          pull(controller) {
            if (sent++ < 2) controller.enqueue(new Uint8Array(1_000_000));
            else controller.close();
          },
        });
        return new Response(body, {
          headers: sized ? { "content-length": "2000000" } : {},
        });
      };

    expect(await written(false, large(true))).toBe(steps);
    const live = await written(true, large(true));
    expect(live).toStartWith(`${steps}\r\x1b[K1.0 of 4.0 MB (25%)`);
    expect(live).toEndWith("\r\x1b[K4.0 of 4.0 MB (100%)\n");
    expect(await written(true, large(false))).toEndWith("\r\x1b[K4.0 MB\n");
  });

  it("ends the count when one download breaks off before the others", async () => {
    let text = "";
    const waiting = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const chunk = new Uint8Array(1_000_000);
    // asc breaks off after 1 MB, while the checksums have sent 1 of their 2 MB.
    const pulls: Record<
      string,
      (
        sent: number,
        controller: ReadableStreamDefaultController,
      ) => void | Promise<void>
    > = {
      "asc-darwin-arm64": async (sent, controller) => {
        if (sent === 0) return controller.enqueue(chunk);
        await waiting.promise;
        controller.error(new Error("reset"));
      },
      SHA256SUMS: async (sent, controller) => {
        if (sent === 1) {
          waiting.resolve();
          await resume.promise;
        }
        if (sent < 2) return controller.enqueue(chunk);
        controller.close();
        finished.resolve();
      },
    };
    const fetch: Fetch = async (url, init) => {
      const pull = pulls[String(url).split("/").at(-1)!];
      if (!pull) return githubReleases("0.46.0")(url, init);
      let sent = 0;
      return new Response(
        new ReadableStream({ pull: (controller) => pull(sent++, controller) }),
        { headers: { "content-length": "2000000" } },
      );
    };
    const write = (part: string) => {
      text += part;
    };

    await expect(
      update(fetch, "0.45.0", false, { write, live: true }),
    ).rejects.toThrow(
      "The download of asc-darwin-arm64 stopped partway. Nothing was replaced; retry.",
    );
    // The error is printed next, on its own line.
    const atError = text;
    expect(atError).toMatch(/ of 4\.0 MB \(\d\d%\)\n$/);

    resume.resolve();
    await finished.promise;
    await Bun.sleep(0);
    expect(text).toBe(atError);
    await expectUntouched();
  });

  it("says in plain text what happened", async () => {
    const line = async (
      latest: string | undefined,
      current: string,
      dryRun = false,
    ) =>
      describeUpdate(
        "asc",
        await update(githubReleases(latest), current, dryRun),
      );
    expect(await line("0.46.0", "0.45.0", true)).toBe(
      `Would update asc from 0.45.0 to 0.46.0 in ${directory}.`,
    );
    expect(await line("0.46.0", "0.45.0")).toBe(
      `Updated asc from 0.45.0 to 0.46.0 in ${directory}.`,
    );
    expect(await line("0.46.0", "0.46.0")).toBe(
      "asc 0.46.0 is already the latest release.",
    );
    expect(await line("0.46.0", "0.47.0")).toBe(
      "asc 0.47.0 is newer than the latest release, 0.46.0.",
    );
    expect(await line(undefined, "0.45.0")).toBe(
      "There is no release to update to yet.",
    );
    const result = await update(githubReleases("0.46.0"), "0.46.0");
    expect(describeUpdate("aso", result)).toBe(
      "aso 0.46.0 is already the latest release.",
    );
  });

  it("only takes a tool installed from a release", () => {
    for (const tool of ["asc", "aso"] as const) {
      const at = (path: string, standalone = true, platform = "darwin-arm64") =>
        installDirectory(tool, path, standalone, platform);
      expect(at(`/Users/me/.local/bin/${tool}`)).toBe("/Users/me/.local/bin");
      expect(
        at(`/code/app-store-cli/apps/${tool}/dist/${tool}`),
      ).toBeUndefined();
      expect(at("/opt/homebrew/bin/bun", false)).toBeUndefined();
      expect(at(`/usr/local/bin/${tool}`, true, "linux-x64")).toBeUndefined();
    }
  });
});
