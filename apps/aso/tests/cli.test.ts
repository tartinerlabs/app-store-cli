import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type {
  AppStoreClient,
  StoreApp,
  StoreListing,
} from "../src/appstore/client.ts";
import { createProgram } from "../src/cli.ts";
import { AppStoreApiError } from "../src/utils/errors.ts";

const NOW = Date.parse("2026-11-22T00:00:00Z");
let dir: string;

const app = (id: number, name = `App ${id}`): StoreApp => ({
  id,
  name,
  developer: `Dev ${id}`,
});

const listing = (id: number, overrides: Partial<StoreListing> = {}) => ({
  ...app(id),
  version: "1.0",
  versionReleaseDate: "2026-11-01T00:00:00Z",
  releaseNotes: "Fixes.",
  description: "A habit tracker.",
  genre: "Productivity",
  price: "Free",
  rating: 4.5,
  ratingCount: 100,
  screenshotCount: 5,
  url: `https://apps.apple.com/us/app/id${id}`,
  ...overrides,
});

/** Runs the CLI with a mocked client, capturing stdout, stderr and the exit code. */
async function run(
  args: string[],
  client: Partial<AppStoreClient> = {},
  now = () => NOW,
) {
  const notMocked = () => Promise.reject(new Error("not mocked"));
  let stderr = "";
  const program = createProgram(
    {
      search: notMocked,
      lookup: notMocked,
      subtitle: notMocked,
      ...client,
    },
    { now },
  );
  const commands = [program];
  for (let i = 0; i < commands.length; i++) {
    commands.push(...(commands[i]?.commands ?? []));
  }
  for (const command of commands) {
    command.exitOverride().configureOutput({
      writeErr: (text) => {
        stderr += text;
      },
    });
  }
  const exitCode = await program
    .parseAsync(args, { from: "user" })
    .then(() => process.exitCode ?? 0)
    .catch((error: { exitCode?: number }) => error.exitCode ?? 1);
  const stdout = vi
    .mocked(console.log)
    .mock.calls.map(([text]) => text)
    .join("\n");
  return { exitCode, stdout, stderr };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "aso-test-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  await rm(dir, { recursive: true, force: true });
});

describe("keywords lint", () => {
  it("should pass a clean keyword field", async () => {
    const result = await run([
      "keywords",
      "lint",
      "--keywords",
      "habit,tracker,routine,streak",
      "--name",
      "Daily",
    ]);

    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output).toMatchObject({
      bytes: 28,
      remainingBytes: 72,
      valid: true,
      issues: [],
    });
  });

  it("should report wasted space without failing", async () => {
    const result = await run([
      "keywords",
      "lint",
      "--keywords",
      "habits, habit,tracker,tracker,the,app,#goals,,daily",
      "--name",
      "Daily Planner",
      "--subtitle",
      "Track routines",
    ]);

    expect(result.exitCode).toBe(0);
    const issues = JSON.parse(result.stdout).issues;
    const byRule = Object.fromEntries(
      issues.map((issue: { rule: string; terms?: string[] }) => [
        issue.rule,
        issue.terms ?? true,
      ]),
    );
    expect(byRule).toEqual({
      "empty-term": true,
      "space-after-comma": true,
      "duplicate-word": ["tracker"],
      plural: ["habits/habit"],
      "already-in-metadata": ["daily"],
      "generic-word": ["app"],
      "filler-word": ["the"],
      "special-character": ["#goals"],
    });
  });

  it("should fail when a limit is broken", async () => {
    const result = await run([
      "keywords",
      "lint",
      "--keywords",
      `${"é".repeat(99)},go`,
      "--subtitle",
      "x".repeat(31),
    ]);

    expect(result.exitCode).toBe(1);
    const output = JSON.parse(result.stdout);
    expect(output.valid).toBe(false);
    expect(output.characters).toBe(102);
    expect(output.remainingCharacters).toBe(-2);
    expect(
      output.issues
        .filter((issue: { severity: string }) => issue.severity === "error")
        .map((issue: { rule: string }) => issue.rule),
    ).toEqual(["subtitle-length", "keywords-length", "short-term"]);
  });
});

describe("keywords lint byte count", () => {
  it("should only warn when the field is within 100 characters but over 100 bytes", async () => {
    const result = await run([
      "keywords",
      "lint",
      "--keywords",
      `${"é".repeat(51)},gogo`,
    ]);

    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.valid).toBe(true);
    expect(output).toMatchObject({ characters: 56, bytes: 107 });
    expect(output.issues).toContainEqual(
      expect.objectContaining({
        severity: "warning",
        rule: "keywords-length",
      }),
    );
  });
});

describe("keywords lint short terms", () => {
  it("should accept two-character Chinese, Japanese and Korean terms", async () => {
    const result = await run([
      "keywords",
      "lint",
      "--keywords",
      "旅行,地図,ログ,여행,旅",
    ]);

    const output = JSON.parse(result.stdout);
    const short = output.issues.find(
      (issue: { rule: string }) => issue.rule === "short-term",
    );
    expect(short.terms).toEqual(["旅"]);
  });
});

describe("ranks check", () => {
  it("should report the app's position and the top apps for each term", async () => {
    const search = vi
      .fn()
      .mockResolvedValueOnce([app(1), app(2), app(42), app(3)])
      .mockResolvedValueOnce([app(1), app(2)]);

    const result = await run(
      [
        "ranks",
        "check",
        "habit tracker",
        "streaks",
        "--app-id",
        "42",
        "--country",
        "GB",
      ],
      { search },
    );

    expect(result.exitCode).toBe(0);
    expect(search).toHaveBeenNthCalledWith(1, "habit tracker", "gb", 200);
    const output = JSON.parse(result.stdout);
    expect(output).toMatchObject({
      appId: 42,
      country: "gb",
      checkedAt: "2026-11-22T00:00:00.000Z",
    });
    expect(output.results).toEqual([
      {
        term: "habit tracker",
        rank: 3,
        resultCount: 4,
        top: [app(1), app(2), app(42)],
      },
      { term: "streaks", rank: null, resultCount: 2, top: [app(1), app(2)] },
    ]);
  });

  it("should compare with and append to the history file", async () => {
    const history = join(dir, "ranks.jsonl");
    const search = vi
      .fn()
      .mockResolvedValueOnce([app(1), app(42)])
      .mockResolvedValueOnce([app(42)])
      .mockResolvedValueOnce([app(42), app(1)]);

    await run(
      ["ranks", "check", "habit", "--app-id", "42", "--history", history],
      {
        search,
      },
    );
    vi.mocked(console.log).mockClear();
    const result = await run(
      [
        "ranks",
        "check",
        "habit",
        "streak",
        "--app-id",
        "42",
        "--history",
        history,
      ],
      { search },
    );

    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(
      output.results.map((r: object) => ({ ...r, top: undefined })),
    ).toEqual([
      {
        term: "habit",
        rank: 1,
        previousRank: 2,
        change: 1,
        resultCount: 1,
        top: undefined,
      },
      {
        term: "streak",
        rank: 1,
        previousRank: null,
        change: null,
        resultCount: 2,
        top: undefined,
      },
    ]);
    const lines = (await readFile(history, "utf8")).trim().split("\n");
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      {
        checkedAt: "2026-11-22T00:00:00.000Z",
        country: "us",
        appId: 42,
        term: "habit",
        rank: 2,
        resultCount: 2,
        top: [app(1), app(42)],
      },
      {
        checkedAt: "2026-11-22T00:00:00.000Z",
        country: "us",
        appId: 42,
        term: "habit",
        rank: 1,
        resultCount: 1,
        top: [app(42)],
      },
      {
        checkedAt: "2026-11-22T00:00:00.000Z",
        country: "us",
        appId: 42,
        term: "streak",
        rank: 1,
        resultCount: 2,
        top: [app(42), app(1)],
      },
    ]);
  });

  it("should refuse a history file it did not write", async () => {
    const history = join(dir, "ranks.jsonl");
    await writeFile(history, "not json\n");

    const result = await run(
      ["ranks", "check", "habit", "--app-id", "42", "--history", history],
      { search: vi.fn().mockResolvedValue([]) },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[file]");
    expect(result.stderr).toContain("line 1 is not JSON");
  });

  it("should reject a bad app ID or country", async () => {
    const badId = await run(["ranks", "check", "habit", "--app-id", "abc"]);
    const badCountry = await run([
      "ranks",
      "check",
      "habit",
      "--app-id",
      "42",
      "--country",
      "usa",
    ]);

    expect(badId.exitCode).toBe(1);
    expect(badId.stderr).toContain("[invalid_input]");
    expect(badCountry.stderr).toContain("two-letter App Store storefront code");
  });

  it("should classify a rate limit", async () => {
    const result = await run(["ranks", "check", "habit", "--app-id", "42"], {
      search: vi.fn().mockRejectedValue(new AppStoreApiError(403)),
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[quota]");
  });
});

describe("ranks check saving and progress", () => {
  const lines = async (file: string) =>
    (await readFile(file, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

  it("should report an unwritable history path before the first search", async () => {
    const search = vi.fn();

    const result = await run(
      [
        "ranks",
        "check",
        "habit",
        "--app-id",
        "42",
        "--history",
        join(dir, "missing", "ranks.jsonl"),
      ],
      { search },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[file]");
    expect(result.stderr).toContain("create the folder first");
    expect(search).not.toHaveBeenCalled();
  });

  it("should keep and print what it found when a later search fails", async () => {
    const history = join(dir, "ranks.jsonl");
    let time = NOW;
    const search = vi
      .fn()
      .mockResolvedValueOnce([app(42)])
      .mockImplementationOnce(async () => {
        // The first rank is in the file before the second search ends.
        expect(await lines(history)).toHaveLength(1);
        return [app(1)];
      })
      .mockRejectedValueOnce(new AppStoreApiError(403));

    const result = await run(
      ["ranks", "check", "a", "b", "c", "--app-id", "42", "--history", history],
      { search },
      // A clock that moves, so one time for the whole run is not a given.
      () => time++,
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[quota]");
    expect(result.stderr).toStartWith("1/3 a: 1\n2/3 b: not in the results\n");
    expect(result.stderr).toContain("Stopped after 2 of 3 searches");
    expect(result.stderr).toContain(`2 are saved in ${history}`);
    expect(
      JSON.parse(result.stdout).results.map((r: { term: string }) => r.term),
    ).toEqual(["a", "b"]);
    const saved = await lines(history);
    expect(saved.map(({ term, rank }) => [term, rank])).toEqual([
      ["a", 1],
      ["b", null],
    ]);
    const { checkedAt } = JSON.parse(result.stdout);
    expect(saved.map((line) => line.checkedAt)).toEqual([checkedAt, checkedAt]);
  });

  it("should print nothing on stdout when the first search fails", async () => {
    const result = await run(["ranks", "check", "a", "b", "--app-id", "42"], {
      search: vi.fn().mockRejectedValue(new AppStoreApiError(403)),
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("Stopped after");
  });

  it("should write one progress line for each search to stderr", async () => {
    const search = vi
      .fn()
      .mockResolvedValueOnce([app(1), app(42)])
      .mockResolvedValueOnce([app(1)]);

    const result = await run(
      ["ranks", "check", "habit tracker", "streaks", "--app-id", "42"],
      { search },
    );

    expect(result.stderr).toBe(
      "1/2 habit tracker: 2\n2/2 streaks: not in the results\n",
    );
    expect(JSON.parse(result.stdout).results).toHaveLength(2);
  });

  it("should compare with history lines from before the result count was saved", async () => {
    const history = join(dir, "ranks.jsonl");
    await writeFile(
      history,
      `${JSON.stringify({ checkedAt: "2026-11-01T00:00:00.000Z", country: "us", appId: 42, term: "Habit", rank: 5 })}\n`,
    );

    const result = await run(
      ["ranks", "check", "habit", "--app-id", "42", "--history", history],
      { search: vi.fn().mockResolvedValue([app(1), app(42)]) },
    );

    expect(JSON.parse(result.stdout).results[0]).toMatchObject({
      previousRank: 5,
      change: 3,
    });
  });
});

describe("ranks check in several countries", () => {
  it("should group results by country and compare each with its own history", async () => {
    const history = join(dir, "ranks.jsonl");
    await writeFile(
      history,
      ["us", "gb"]
        .map((country, i) =>
          JSON.stringify({ country, appId: 42, term: "habit", rank: 3 + i }),
        )
        .join("\n") + "\n",
    );
    const search = vi.fn().mockResolvedValue([app(1), app(42)]);

    const result = await run(
      [
        "ranks",
        "check",
        "habit",
        "--app-id",
        "42",
        "--country",
        "us, GB,us",
        "--history",
        history,
      ],
      { search },
    );

    expect(search.mock.calls.map(([, country]) => country)).toEqual([
      "us",
      "gb",
    ]);
    const output = JSON.parse(result.stdout);
    expect(Object.keys(output)).toEqual([
      "appId",
      "checkedAt",
      "depth",
      "countries",
    ]);
    expect(output.countries).toMatchObject([
      { country: "us", results: [{ term: "habit", rank: 2, change: 1 }] },
      { country: "gb", results: [{ term: "habit", rank: 2, change: 2 }] },
    ]);
    expect(result.stderr).toBe("1/2 us habit: 2\n2/2 gb habit: 2\n");
  });

  it("should count terms times countries against the limit", async () => {
    const terms = Array.from({ length: 26 }, (_, i) => `term ${i}`);
    const search = vi.fn().mockResolvedValue([]);
    const args = ["ranks", "check", ...terms, "--app-id", "42", "--country"];

    const refused = await run([...args, "us,gb"], { search });
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain(
      "50 searches at most, and 26 terms in 2 countries is more",
    );
    expect(search).not.toHaveBeenCalled();

    expect((await run([...args, "us"], { search })).exitCode).toBe(0);
  });

  it("should reject an empty country in the list", async () => {
    const result = await run([
      "ranks",
      "check",
      "habit",
      "--app-id",
      "42",
      "--country",
      "us,",
    ]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("two-letter App Store storefront code");
  });
});

describe("ranks check --terms-file", () => {
  it("should add the terms in the file to those given, once each", async () => {
    const file = join(dir, "terms.txt");
    await writeFile(file, "habit tracker\r\n\n  streaks  \n");
    const search = vi.fn().mockResolvedValue([]);

    await run(
      [
        "ranks",
        "check",
        "routine",
        "streaks",
        "--terms-file",
        file,
        "--app-id",
        "42",
      ],
      { search },
    );

    expect(search.mock.calls.map(([term]) => term)).toEqual([
      "habit tracker",
      "streaks",
      "routine",
    ]);
  });

  it("should fail without any terms or with a missing file", async () => {
    const file = join(dir, "terms.txt");
    await writeFile(file, "\n\n");
    const check = ["ranks", "check", "--app-id", "42"];

    const none = await run(check);
    const empty = await run([...check, "--terms-file", file]);
    const missing = await run([...check, "--terms-file", join(dir, "no.txt")]);

    expect(none.stderr).toContain("[invalid_input]");
    expect(empty.stderr).toContain("Give search terms");
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("[file]");
  });
});

/** Runs `keywords lint` and returns the terms of each issue by its rule. */
async function lintRules(...args: string[]) {
  vi.mocked(console.log).mockClear();
  const { stdout } = await run(["keywords", "lint", ...args]);
  const issues: { rule: string; terms?: string[] }[] =
    JSON.parse(stdout).issues;
  return Object.fromEntries(
    issues.map(({ rule, terms }) => [rule, terms ?? true]),
  );
}

describe("keywords lint punctuation", () => {
  it.each([
    ["tracker", "Daily: Habit-Tracker", ["tracker"]],
    ["habit", "Daily：Habit", ["habit"]],
    ["kid", "Kid’s Games", ["kid"]],
    ["équipe", "L'Équipe", ["équipe"]],
    ["to-do", "To-Do List", ["to-do"]],
    ["habit-tracker", "Habit Tracker", ["habit-tracker"]],
    ["r&b", "R&B Radio", ["r&b"]],
    ["usage", "(Usage)|Bar", ["usage"]],
  ])("should find %s in the name %s", async (keywords, name, terms) => {
    expect(await lintRules("--keywords", keywords, "--name", name)).toEqual({
      "already-in-metadata": terms,
    });
  });

  it("should not take fragments of a keyword for words", async () => {
    expect(
      await lintRules(
        "--keywords",
        "yo-yo,a-to-z,to-do,you're,we're,wi-fi,c++,м'яч",
        "--name",
        "Sci-Fi: Vitamin C",
        "--subtitle",
        "М'ясо",
      ),
    ).toEqual({});
  });

  it("should still warn about # and @", async () => {
    expect(await lintRules("--keywords", "#goals,@home")).toEqual({
      "special-character": ["#goals", "@home"],
    });
  });
});

describe("keywords lint without spaces", () => {
  it("should warn about a Chinese or Japanese keyword inside the listing", async () => {
    expect(
      await lintRules(
        "--keywords",
        "地図,場所,日記",
        "--name",
        "Trace: 地図",
        "--subtitle",
        "訪れた場所",
      ),
    ).toEqual({
      "already-in-metadata": ["地図"],
      "inside-metadata": ["場所"],
    });
  });

  it("should not look inside words of languages with spaces", async () => {
    expect(
      await lintRules("--keywords", "rack,여행", "--name", "Tracker 여행지"),
    ).toEqual({});
  });
});

describe("keywords lint --dir", () => {
  const write = async (locale: string, metadata: unknown) => {
    await mkdir(join(dir, locale));
    await writeFile(
      join(dir, locale, "metadata.json"),
      typeof metadata === "string" ? metadata : JSON.stringify(metadata),
    );
  };

  it("should lint each language and show an empty keyword field", async () => {
    await write("en-US", {
      keywords: "habit,example",
      name: "Habit: Daily",
      subtitle: null,
      description: "Ignored",
    });
    await write("fr-FR", { keywords: null, name: "Habitude" });
    await mkdir(join(dir, "de-DE"));
    await writeFile(join(dir, "version.json"), "{}");

    const result = await run([
      "keywords",
      "lint",
      "--dir",
      dir,
      "--developer",
      "Example Ltd.",
    ]);

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      dir,
      valid: true,
      locales: [
        {
          locale: "en-US",
          characters: 13,
          issues: [
            { rule: "already-in-metadata", terms: ["habit", "example"] },
          ],
        },
        { locale: "fr-FR", characters: 0, issues: [{ rule: "no-keywords" }] },
      ],
      skipped: ["de-DE"],
    });
  });

  it("should fail when any language breaks a limit", async () => {
    await write("en-US", { keywords: "habit" });
    await write("fr-FR", { keywords: "x".repeat(101) });

    const result = await run(["keywords", "lint", "--dir", dir]);

    expect(result.exitCode).toBe(1);
    const output = JSON.parse(result.stdout);
    expect(output.valid).toBe(false);
    expect(output.locales.map((l: { valid: boolean }) => l.valid)).toEqual([
      true,
      false,
    ]);
  });

  it("should refuse a folder without listings or with a broken file", async () => {
    const empty = await run(["keywords", "lint", "--dir", dir]);
    await write("en-US", "{");
    const broken = await run(["keywords", "lint", "--dir", dir]);

    expect(empty.stderr).toContain("has no <locale>/metadata.json");
    expect(broken.exitCode).toBe(1);
    expect(broken.stderr).toContain("metadata.json is not valid JSON");
  });

  it("should need either --keywords or --dir", async () => {
    const neither = await run(["keywords", "lint"]);
    const both = await run([
      "keywords",
      "lint",
      "--dir",
      dir,
      "--keywords",
      "a",
    ]);
    const name = await run(["keywords", "lint", "--dir", dir, "--name", "a"]);

    expect(neither.stderr).toContain("Give --keywords or --dir");
    expect(both.stderr).toContain("leave out --keywords");
    expect(name.stderr).toContain("leave out --keywords, --name");
  });
});

describe("competitors diff", () => {
  it("should record on the first run and report changes on the next", async () => {
    const snapshot = join(dir, "us.json");
    const lookup = vi
      .fn()
      .mockResolvedValueOnce([listing(1), listing(2)])
      .mockResolvedValueOnce([
        listing(1, { version: "1.1", description: "A better habit tracker." }),
        listing(2),
        listing(3),
      ]);

    const first = await run(
      ["competitors", "diff", "1", "2", "--snapshot", snapshot],
      { lookup },
    );
    expect(JSON.parse(first.stdout)).toEqual({
      country: "us",
      takenAt: "2026-11-22T00:00:00.000Z",
      comparedWith: null,
      apps: [
        { id: 1, name: "App 1", status: "new" },
        { id: 2, name: "App 2", status: "new" },
      ],
      notFound: [],
    });

    vi.mocked(console.log).mockClear();
    const second = await run(
      ["competitors", "diff", "1", "2", "3", "4", "--snapshot", snapshot],
      { lookup },
    );

    expect(lookup).toHaveBeenLastCalledWith([1, 2, 3, 4], "us");
    expect(JSON.parse(second.stdout)).toMatchObject({
      comparedWith: "2026-11-22T00:00:00.000Z",
      apps: [
        {
          id: 1,
          status: "changed",
          changes: [
            { field: "version", before: "1.0", after: "1.1" },
            {
              field: "description",
              before: { length: 16 },
              after: { length: 23 },
            },
          ],
        },
        { id: 2, status: "unchanged" },
        { id: 3, status: "new" },
      ],
      notFound: [4],
    });
  });

  it("should refuse a snapshot from another storefront", async () => {
    const snapshot = join(dir, "us.json");
    const lookup = vi.fn().mockResolvedValue([listing(1)]);
    await run(["competitors", "diff", "1", "--snapshot", snapshot], { lookup });

    const result = await run(
      ["competitors", "diff", "1", "--snapshot", snapshot, "--country", "gb"],
      { lookup },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("holds the us storefront, not gb");
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});

describe("competitors diff --subtitles", () => {
  const diff = async (client: Partial<AppStoreClient>, ...args: string[]) => {
    vi.mocked(console.log).mockClear();
    const result = await run(
      ["competitors", "diff", "1", "--snapshot", join(dir, "us.json"), ...args],
      {
        lookup: vi.fn().mockImplementation(async () => [listing(1)]),
        ...client,
      },
    );
    return { ...result, output: JSON.parse(result.stdout) };
  };
  const subtitle = (text: string) => ({
    subtitle: vi.fn().mockResolvedValue(text),
  });

  it("should record a subtitle first, then report when it changes", async () => {
    await diff({});
    const first = await diff(subtitle("Old"), "--subtitles");
    const second = await diff(subtitle("New"), "--subtitles");
    const removed = await diff(subtitle(""), "--subtitles");

    // The snapshot from before had none to compare with.
    expect(first.output.apps[0].status).toBe("unchanged");
    expect(first.output.subtitleNotRead).toEqual([]);
    expect(first.stderr).toBe("1/1 App 1: Old\n");
    expect(second.output.apps[0].changes).toEqual([
      { field: "subtitle", before: "Old", after: "New" },
    ]);
    expect(removed.output.apps[0].changes).toEqual([
      { field: "subtitle", before: "New", after: "" },
    ]);
  });

  it("should keep the last subtitle when it is not read", async () => {
    await diff(subtitle("Old"), "--subtitles");
    const failed = await diff(
      { subtitle: vi.fn().mockRejectedValue(new AppStoreApiError(403)) },
      "--subtitles",
    );
    const without = await diff({});
    const changed = await diff(subtitle("New"), "--subtitles");

    expect(failed.exitCode).toBe(0);
    expect(failed.output.apps[0].status).toBe("unchanged");
    expect(failed.output.subtitleNotRead).toEqual([1]);
    expect(failed.stderr).toContain("could not read the subtitle");
    expect(without.output.apps[0].status).toBe("unchanged");
    expect(without.output).not.toHaveProperty("subtitleNotRead");
    expect(changed.output.apps[0].changes).toEqual([
      { field: "subtitle", before: "Old", after: "New" },
    ]);
  });

  it("should report a missing snapshot folder before any request", async () => {
    const lookup = vi.fn();

    const result = await run(
      ["competitors", "diff", "1", "--snapshot", join(dir, "no", "us.json")],
      { lookup },
    );

    expect(result.stderr).toContain("[file]");
    expect(lookup).not.toHaveBeenCalled();
  });
});
