import { readFile } from "node:fs/promises";
import { Command } from "commander";
import * as z from "zod";
import type { AscClient, Fetch } from "../asc/client.ts";
import { chosenKeyId, type CredentialOptions } from "../asc/credentials.ts";
import { createS3Uploader, type S3Uploader } from "../asc/s3.ts";
import { invocation, logWrite, type WriteLogger } from "../asc/write-log.ts";
import type { WaitDependencies } from "../commands/builds.ts";
import type { StepRunner } from "../commands/update.ts";
import { classifyError } from "../utils/errors.ts";

/** Resolves the client inside each command, so a missing key ends that command with an `[auth]` error. */
export type AscClientProvider = (
  credentials: CredentialOptions,
) => AscClient | Promise<AscClient>;

/** Where a command writes progress and notes: stderr, or what tests capture. */
export function stderr(command: Command): (text: string) => void {
  return (
    command.configureOutput().writeErr ??
    ((text: string) => process.stderr.write(text))
  );
}

/** The text from --body or the file named by --body-file; `what` names it in errors. */
export async function readBody(
  command: Command,
  options: { body?: string; bodyFile?: string },
  what: string,
): Promise<string> {
  if (options.body !== undefined && options.bodyFile !== undefined) {
    return command.error(
      "[invalid_input] Give --body or --body-file, not both.",
    );
  }
  if (options.body !== undefined) return options.body;
  if (options.bodyFile === undefined) {
    return command.error(
      `[invalid_input] Give the ${what} with --body or --body-file.`,
    );
  }
  try {
    return await readFile(options.bodyFile, "utf8");
  } catch {
    return command.error(
      `[invalid_input] Could not read the --body-file ${options.bodyFile}.`,
    );
  }
}

/** Clock and sleep for `builds wait`, fetch for `metadata lint`'s URL checks, and the S3 upload for `notarize submit`; tests pass fakes. */
export type ProgramOptions = Partial<
  Pick<WaitDependencies, "sleep" | "now"> & { fetch: Fetch }
> & {
  notaryUpload?: S3Uploader;
  /** Runs `asc update`'s git and bun steps; tests pass a fake. */
  runStep?: StepRunner;
  /** Saves each write that is not a dry run; without it, as in tests, nothing is logged. */
  writeLog?: WriteLogger;
};

/** What the command groups share; tests replace the clock, fetch and upload through `options`. */
export function createContext(
  program: Command,
  getClient: AscClientProvider,
  {
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
    fetch: fetchUrl = fetch,
    notaryUpload = createS3Uploader(),
    runStep,
    writeLog,
  }: ProgramOptions = {},
) {
  /**
   * Runs a write command: with --dry-run its result is a dry run (`dryRun: true`)
   * that changes nothing, and a note on stderr says so. Any other run goes in
   * the write log, without its result when `logResult` is false.
   */
  async function runWrite<Schema extends z.ZodType<{ dryRun: boolean }>>(
    command: Command,
    schema: Schema,
    input: unknown,
    execute: (
      client: AscClient,
      input: z.output<Schema>,
    ) => Promise<{ dryRun: boolean }>,
    { local = false, logResult = true } = {},
  ): Promise<void> {
    /** The change is already made by now, so a log that cannot be written is only a note. */
    const save: WriteLogger = (entry) => {
      try {
        writeLog?.(entry);
      } catch (error) {
        stderr(command)(
          `Note: this command could not be added to the write log: ${error instanceof Error ? error.message : error}\n`,
        );
      }
    };
    const result = await run(
      command,
      schema,
      input,
      (client, parsed) => {
        if (parsed.dryRun) return execute(client, parsed);
        return logWrite(
          save,
          {
            time: new Date(now()).toISOString(),
            keyId: local
              ? undefined
              : chosenKeyId(program.opts<CredentialOptions>()),
            ...invocation(command),
          },
          client,
          (recorded) => execute(recorded, parsed),
          logResult,
        );
      },
      local,
    );
    if (result.dryRun) {
      stderr(command)(
        "Dry run: nothing was changed. Run the same command without --dry-run to do it.\n",
      );
    }
  }

  /** Like runWrite, for local commands that need no App Store Connect key. */
  async function runLocalWrite<Schema extends z.ZodType<{ dryRun: boolean }>>(
    command: Command,
    schema: Schema,
    input: unknown,
    execute: (input: z.output<Schema>) => Promise<{ dryRun: boolean }>,
  ): Promise<void> {
    await runWrite(
      command,
      schema,
      input,
      (_client, parsed) => execute(parsed),
      { local: true },
    );
  }

  /** Validates the input, runs the query, prints its result and returns it. */
  async function run<Schema extends z.ZodType, Result>(
    command: Command,
    schema: Schema,
    input: unknown,
    execute: (client: AscClient, input: z.output<Schema>) => Promise<Result>,
    local = false,
  ): Promise<Result> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return command.error(`[invalid_input] ${z.prettifyError(parsed.error)}`);
    }
    let result: Result;
    try {
      // Local commands (signing install) never ask for the key.
      const client = local
        ? ({} as AscClient)
        : await getClient(program.opts<CredentialOptions>());
      result = await execute(client, parsed.data);
    } catch (error) {
      // Classified messages never carry the token or the private key.
      const { kind, message } = classifyError(error);
      return command.error(`[${kind}] ${message}`);
    }
    console.log(JSON.stringify(result, null, 2));
    return result;
  }

  /** Sales and finance reports refuse individual keys, so say so before calling Apple. */
  function requireTeamKey(command: Command, needs: string): boolean {
    const issuerId =
      program.opts<CredentialOptions>().issuerId ?? process.env.ASC_ISSUER_ID;
    if (issuerId) return true;
    command.error(
      `[permission] ${needs} a team API key, which has an issuer ID: pass --issuer-id or set ASC_ISSUER_ID. Individual keys cannot use them; an Admin creates a team key in App Store Connect → Users and Access → Integrations → Team Keys.`,
    );
    return false;
  }

  return {
    run,
    runWrite,
    runLocalWrite,
    requireTeamKey,
    sleep,
    now,
    fetchUrl,
    notaryUpload,
    runStep,
  };
}

export type CliContext = ReturnType<typeof createContext>;
