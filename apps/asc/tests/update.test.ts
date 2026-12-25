import {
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
import { Command } from "commander";
import type { Fetch } from "../src/asc/client.ts";
import { createContext } from "../src/cli/context.ts";
import {
  describeUpdate,
  updateInput,
  installDirectory,
  type UpdateProgress,
  updateRelease,
} from "../src/commands/update.ts";
import { CredentialsError } from "../src/utils/errors.ts";
import { githubReleases } from "./github-releases.ts";
import { runCli } from "./team-harness.ts";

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
) => updateRelease({ dryRun }, fetch, progress, directory, current);

async function expectUntouched() {
  expect((await readdir(directory)).sort()).toEqual(["asc", "aso"]);
  expect(await readFile(join(directory, "asc"), "utf8")).toBe("old asc");
  expect(await readFile(join(directory, "aso"), "utf8")).toBe("old aso");
}

describe("asc update", () => {
  it("replaces both binaries with the latest release", async () => {
    const result = await update(githubReleases("0.46.0"));
    expect(result).toEqual({
      dryRun: false,
      current: "0.45.0",
      latest: "0.46.0",
      directory,
      updated: [join(directory, "aso"), join(directory, "asc")],
    });
    expect((await readdir(directory)).sort()).toEqual(["asc", "aso"]);
    for (const tool of ["asc", "aso"]) {
      const path = join(directory, tool);
      expect(await readFile(path, "utf8")).toBe(`new ${tool}-darwin-arm64`);
      expect((await stat(path)).mode & 0o777).toBe(0o755);
    }
  });

  it("downloads nothing with --dry-run", async () => {
    const fetch = githubReleases("0.46.0");
    const result = await update(fetch, "0.45.0", true);
    expect(result).toMatchObject({ dryRun: true, latest: "0.46.0" });
    expect(result.updated).toHaveLength(2);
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
      expect(result).toMatchObject({ latest: latest ?? null, updated: [] });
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
      update(githubReleases("0.46.0", { "aso-darwin-arm64": undefined })),
    ).rejects.toThrow("Could not download aso-darwin-arm64");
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
      "Checking for the latest release...\nDownloading asc and aso 0.46.0...\n";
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
    expect(live).toStartWith(`${steps}\r\x1b[K1.0 of 6.0 MB (16%)`);
    expect(live).toEndWith("\r\x1b[K6.0 of 6.0 MB (100%)\n");
    expect(await written(true, large(false))).toEndWith("\r\x1b[K6.0 MB\n");
  });

  it("ends the count when one download breaks off before the others", async () => {
    let text = "";
    const waiting = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const chunk = new Uint8Array(1_000_000);
    // asc breaks off after 1 MB, while aso has sent 1 of its 2 MB.
    const pulls: Record<
      string,
      (
        sent: number,
        controller: ReadableStreamDefaultController,
      ) => void | Promise<void>
    > = {
      asc: async (sent, controller) => {
        if (sent === 0) return controller.enqueue(chunk);
        await waiting.promise;
        controller.error(new Error("reset"));
      },
      aso: async (sent, controller) => {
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
      const pull =
        pulls[String(url).match(/\/(as[co])-darwin-arm64$/)?.[1] ?? ""];
      if (!pull) {
        const response = await githubReleases("0.46.0")(url, init);
        response.headers.set("content-length", "0");
        return response;
      }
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
    ) => describeUpdate(await update(githubReleases(latest), current, dryRun));
    expect(await line("0.46.0", "0.45.0", true)).toBe(
      `Would update asc and aso from 0.45.0 to 0.46.0 in ${directory}.`,
    );
    expect(await line("0.46.0", "0.45.0")).toBe(
      `Updated asc and aso from 0.45.0 to 0.46.0 in ${directory}.`,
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
  });

  // `asc update` itself refuses to run here, since tests are not a release binary.
  it("prints that line through runLocalWrite and logs the full result", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const writeLog = vi.fn();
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
        updateInput,
        { dryRun },
        (input) => update(githubReleases("0.46.0"), "0.45.0", input.dryRun),
        describeUpdate,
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
      result: {
        dryRun: false,
        current: "0.45.0",
        latest: "0.46.0",
        directory,
        updated: [join(directory, "aso"), join(directory, "asc")],
      },
    });
  });

  it("only takes an asc installed from a release", () => {
    const at = (path: string, standalone = true, platform = "darwin-arm64") =>
      installDirectory(path, standalone, platform);
    expect(at("/Users/me/.local/bin/asc")).toBe("/Users/me/.local/bin");
    expect(at("/code/app-store-cli/apps/asc/dist/asc")).toBeUndefined();
    expect(at("/opt/homebrew/bin/bun", false)).toBeUndefined();
    expect(at("/usr/local/bin/asc", true, "linux-x64")).toBeUndefined();
  });

  it("refuses from source, without asking for a key or GitHub", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fetch = githubReleases("99.0.0");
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
