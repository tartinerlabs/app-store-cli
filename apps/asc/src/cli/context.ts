import { readFile } from "node:fs/promises";
import { Command } from "commander";
import * as z from "zod";
import type { AscClient, Fetch } from "../asc/client.ts";
import {
  chosenKeyId,
  type CredentialOptions,
  givesCredentials,
} from "../asc/credentials.ts";
import type { KeyStore } from "../asc/key-store.ts";
import { createS3Uploader, type S3Uploader } from "../asc/s3.ts";
import { invocation, logWrite, type WriteLogger } from "../asc/write-log.ts";
import type { WaitDependencies } from "../commands/builds.ts";
import { classifyError } from "../utils/errors.ts";
import type { LoginPrompt } from "./login.ts";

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

/** Clock and sleep for `builds wait`, fetch for `metadata lint`'s URL checks and `update`, and the S3 upload for `notarize submit`; tests pass fakes. */
export type ProgramOptions = Partial<
  Pick<WaitDependencies, "sleep" | "now"> & { fetch: Fetch }
> & {
  notaryUpload?: S3Uploader;
  /** Called before each command except `update` and `completion`, and before help, which makes no request (`cachedOnly`); without it, as in tests, nothing is checked. */
  checkUpdate?: (options: { cachedOnly: boolean }) => void;
  /** Saves each write that is not a dry run; without it, as in tests, nothing is logged. */
  writeLog?: WriteLogger;
  /** Where `asc login` keeps the key; without it, as in tests, no stored key is read. */
  keyStore?: KeyStore;
  /** Asks `asc login`'s questions; without it, options must answer them. */
  loginPrompt?: LoginPrompt;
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
    writeLog,
    keyStore,
    loginPrompt,
  }: ProgramOptions = {},
) {
  let stored: Awaited<ReturnType<KeyStore["read"]>>;

  /** The options that choose the key, with the stored key when nothing else gives one. */
  async function credentials(): Promise<CredentialOptions> {
    const options = program.opts<CredentialOptions>();
    if (!givesCredentials(options)) stored ??= await keyStore?.read();
    return { ...options, stored };
  }

  /**
   * Runs a write command: with --dry-run its result is a dry run (`dryRun: true`)
   * that changes nothing, and a note on stderr says so. Any other run goes in
   * the write log, without its result when `logResult` is false.
   */
  async function runWrite<
    Schema extends z.ZodType<{ dryRun: boolean }>,
    Result extends { dryRun: boolean },
  >(
    command: Command,
    schema: Schema,
    input: unknown,
    execute: (client: AscClient, input: z.output<Schema>) => Promise<Result>,
    {
      local = false,
      logResult = true,
      format,
    }: {
      local?: boolean;
      logResult?: boolean;
      format?: (result: Result) => string;
    } = {},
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
              : chosenKeyId({
                  ...program.opts<CredentialOptions>(),
                  stored,
                }),
            ...invocation(command),
          },
          client,
          (recorded) => execute(recorded, parsed),
          logResult,
        );
      },
      local,
      format,
    );
    if (result.dryRun) {
      stderr(command)(
        "Dry run: nothing was changed. Run the same command without --dry-run to do it.\n",
      );
    }
  }

  /** Like runWrite, for local commands that need no App Store Connect key. */
  async function runLocalWrite<
    Schema extends z.ZodType<{ dryRun: boolean }>,
    Result extends { dryRun: boolean },
  >(
    command: Command,
    schema: Schema,
    input: unknown,
    execute: (input: z.output<Schema>) => Promise<Result>,
    format?: (result: Result) => string,
  ): Promise<void> {
    await runWrite(
      command,
      schema,
      input,
      (_client, parsed) => execute(parsed),
      { local: true, format },
    );
  }

  /** Validates the input, runs the query, prints its result (as JSON unless `format` is given) and returns it. */
  async function run<Schema extends z.ZodType, Result>(
    command: Command,
    schema: Schema,
    input: unknown,
    execute: (client: AscClient, input: z.output<Schema>) => Promise<Result>,
    local = false,
    format = (result: Result) => JSON.stringify(result, null, 2),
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
        : await getClient(await credentials());
      result = await execute(client, parsed.data);
    } catch (error) {
      // Classified messages never carry the token or the private key.
      const { kind, message } = classifyError(error);
      return command.error(`[${kind}] ${message}`);
    }
    console.log(format(result));
    return result;
  }

  /** Sales and finance reports refuse individual keys, so say so before calling Apple. */
  async function requireTeamKey(
    command: Command,
    needs: string,
  ): Promise<boolean> {
    let given: CredentialOptions;
    try {
      given = await credentials();
    } catch (error) {
      const { kind, message } = classifyError(error);
      return command.error(`[${kind}] ${message}`);
    }
    const issuerId = given.stored
      ? given.stored.issuerId
      : (given.issuerId ?? process.env.ASC_ISSUER_ID);
    if (issuerId) return true;
    command.error(
      `[permission] ${needs} a team API key, which has an issuer ID: pass --issuer-id, set ASC_ISSUER_ID or store a team key with asc login. Individual keys cannot use them; an Admin creates a team key in App Store Connect → Users and Access → Integrations → Team Keys.`,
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
    getClient,
    keyStore,
    loginPrompt,
  };
}

export type CliContext = ReturnType<typeof createContext>;
