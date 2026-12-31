import { describeUpdate, type Fetch, updateRelease } from "@repo/update";
import { Command } from "commander";
import * as z from "zod";
import pkg from "../../../package.json" with { type: "json" };
import type { AppStoreClient } from "./appstore/client.ts";
import { competitorsSchema, diffCompetitors } from "./commands/competitors.ts";
import { lintFolder, lintKeywords, lintSchema } from "./commands/lint.ts";
import { checkRanks, ranksSchema, readTerms } from "./commands/ranks.ts";
import { classifyError, IncompleteRunError } from "./utils/errors.ts";

export interface ProgramOptions {
  /** Milliseconds since the epoch, for timestamps. */
  now?: () => number;
  /** For `update`; the App Store has its own client. */
  fetch?: Fetch;
  /** Called before each command except `update`, and before help, which makes no request (`cachedOnly`); without it, as in tests, nothing is checked. */
  checkUpdate?: (options: { cachedOnly: boolean }) => void;
}

/** Validates the arguments, ending the command with `[invalid_input]` when they fail. */
function parseInput<T>(schema: z.ZodType<T>, input: unknown, command: Command) {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  return command.error(`[invalid_input] ${z.prettifyError(parsed.error)}`);
}

/** Ends the command with `[kind] message` for any error. */
function fail(command: Command, error: unknown): never {
  const { kind, message } = classifyError(error);
  return command.error(`[${kind}] ${message}`);
}

/** Where a command writes progress and notes: stderr, or what tests capture. */
function stderr(command: Command): (text: string) => void {
  return (
    command.configureOutput().writeErr ??
    ((text: string) => process.stderr.write(text))
  );
}

/** Writes progress lines to stderr. */
function progress(command: Command) {
  const write = stderr(command);
  return (line: string) => {
    write(`${line}\n`);
  };
}

function print(value: unknown) {
  console.log(JSON.stringify(value, null, 2));
}

/**
 * The command-line program. Results are JSON on stdout, except from update; progress, retries and
 * errors go to stderr, and a failure exits with code 1. A run that stops part
 * way still prints what it finished.
 */
export function createProgram(
  client: AppStoreClient,
  { now = Date.now, fetch: fetchUrl = fetch, checkUpdate }: ProgramOptions = {},
): Command {
  async function run(command: Command, task: () => Promise<unknown>) {
    let result: unknown;
    try {
      result = await task();
    } catch (error) {
      if (error instanceof IncompleteRunError) print(error.partial);
      return fail(command, error);
    }
    print(result);
  }

  const program = new Command()
    .name("aso")
    .description(
      "App Store keyword checks, rank tracking and competitor listing changes, run from your own machine.",
    )
    .version(pkg.version);
  program.hook("preAction", (_program, command) => {
    if (command.name() !== "update") checkUpdate?.({ cachedOnly: false });
  });
  // Help exits without running a command, so preAction never sees it.
  program.addHelpText("beforeAll", () => {
    checkUpdate?.({ cachedOnly: true });
    return "";
  });

  program
    .command("keywords")
    .description("Work with an app's keyword field.")
    .command("lint")
    .description(
      "Check a keyword field, and optionally the name and subtitle, against App Store Connect's limits " +
        "and Apple's keyword guidance. Does not look for competitor, trademark or category names. " +
        "With --dir, check every language of a listing folder instead. Makes no requests; exits with code 1 when a limit is broken.",
    )
    .option(
      "--keywords <text>",
      'the keyword field, comma-separated (quote it: "habit,tracker,routine"); required without --dir',
    )
    .option(
      "--dir <folder>",
      "a folder that asc metadata pull wrote; checks the keywords, name and subtitle in each <locale>/metadata.json",
    )
    .option("--name <text>", "the app name, to find words repeated from it")
    .option("--subtitle <text>", "the subtitle, to find words repeated from it")
    .option(
      "--developer <text>",
      "the developer or company name, which Apple also indexes",
    )
    .action(async (options: Record<string, string>, command: Command) => {
      const { dir, developer, ...fields } = options;
      if (dir === undefined && fields.keywords === undefined) {
        command.error("[invalid_input] Give --keywords or --dir.");
      }
      if (dir !== undefined && Object.keys(fields).length > 0) {
        command.error(
          "[invalid_input] --dir reads the keywords, name and subtitle from the folder, so leave out --keywords, --name and --subtitle.",
        );
      }
      const result =
        dir === undefined
          ? lintKeywords(parseInput(lintSchema, options, command))
          : await lintFolder(dir, developer).catch((error) =>
              fail(command, error),
            );
      print(result);
      if (!result.valid) process.exitCode = 1;
    });

  program
    .command("ranks")
    .description("Track where an app ranks in App Store search.")
    .command("check")
    .description(
      "Search each term in each storefront and report the app's position in the top 200. " +
        "With --history, compare with the last run and save each rank as it arrives. Searches are 3 seconds apart, " +
        "with one line of progress for each on stderr. A run that fails part way prints what it finished and exits with code 1. Positions come from the public " +
        "iTunes Search API and can differ from a signed-in device.",
    )
    .argument(
      "[terms...]",
      "search phrases (quote multi-word ones); up to 50 searches a run, counting each term once for each country",
    )
    .option(
      "--terms-file <file>",
      "a text file with one term on each line, added to any terms given as arguments",
    )
    .requiredOption("--app-id <id>", "the app's numeric App Store ID")
    .option(
      "--country <codes>",
      "two-letter storefront codes, comma-separated (us,sg,gb); several group the results under countries",
      "us",
    )
    .option(
      "--history <file>",
      "a JSON Lines file of earlier runs; created when missing, but its folder must exist",
    )
    .action(
      async (
        terms: string[],
        options: {
          appId: string;
          country: string;
          history?: string;
          termsFile?: string;
        },
        command: Command,
      ) => {
        const { appId, country, history, termsFile } = options;
        const listed =
          termsFile === undefined
            ? []
            : await readTerms(termsFile).catch((error) => fail(command, error));
        const input = parseInput(
          ranksSchema,
          { terms: [...listed, ...terms], appId, countries: country, history },
          command,
        );
        await run(command, () =>
          checkRanks(client, input, now, progress(command)),
        );
      },
    );

  program
    .command("competitors")
    .description("Watch other apps' public listings.")
    .command("diff")
    .description(
      "Look up apps' public listings in one storefront, report what changed since the snapshot file " +
        "was last written, then update it. The first run only records. The API it reads has no subtitles; " +
        "--subtitles gets them from the App Store web pages. Keyword fields are not public.",
    )
    .argument("<app-ids...>", "numeric App Store IDs, up to 200")
    .requiredOption(
      "--snapshot <file>",
      "where the previous listings are kept; created when missing, one file per country",
    )
    .option("--country <code>", "two-letter storefront code", "us")
    .option(
      "--subtitles",
      "also compare subtitles, read from each app's App Store web page (3 seconds an app); one that cannot be read is listed in subtitleNotRead",
    )
    .action(
      async (
        appIds: string[],
        options: { snapshot: string; country: string; subtitles?: boolean },
        command: Command,
      ) => {
        const input = parseInput(
          competitorsSchema,
          { appIds, ...options },
          command,
        );
        await run(command, () =>
          diffCompetitors(client, input, now, progress(command)),
        );
      },
    );

  program
    .command("update")
    .description(
      "Replace aso with its latest GitHub release, after checking its checksums; does nothing if this is the latest. Leaves asc alone, which has its own update. " +
        "Prints one line of plain text, not JSON. For release binaries only, not for ones built from source. " +
        "In a terminal, other commands look for a new release once a day and say when there is one.",
    )
    .option(
      "--dry-run",
      "say which version it would install and where, without changing anything",
    )
    .action(async (options: { dryRun?: boolean }, command: Command) => {
      const dryRun = options.dryRun ?? false;
      const write = stderr(command);
      const result = await updateRelease("aso", { dryRun }, fetchUrl, {
        write,
        live: process.stderr.isTTY,
      }).catch((error) => fail(command, error));
      console.log(describeUpdate("aso", result));
      if (dryRun) {
        write(
          "Dry run: nothing was changed. Run the same command without --dry-run to do it.\n",
        );
      }
    });

  return program;
}
