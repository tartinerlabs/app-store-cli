import {
  appendFileSync,
  closeSync,
  fchmodSync,
  mkdirSync,
  openSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Command } from "commander";
import { AscApiError, classifyError } from "../utils/errors.ts";
import type { AscClient } from "./client.ts";
import { redact } from "./store.ts";

/** A change request sent to Apple. Its body is left out: it can hold a password or a secret. */
export interface LoggedRequest {
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  /**
   * `ok`, or the HTTP status Apple refused it with. `sent` means no usable
   * answer came back, so Apple may or may not have made the change.
   */
  status: "sent" | "ok" | number;
}

/** One line of the write log: one write command that was not a dry run. */
export interface WriteLogEntry {
  /** When the command started, in ISO 8601. */
  time: string;
  /** The API key used; left out for commands that need none. */
  keyId?: string;
  command: string;
  args: string[];
  /** The options given, with passwords hidden. */
  options: Record<string, unknown>;
  /** `finished` commands printed a result, which can itself report items that failed. */
  outcome: "finished" | "failed" | "interrupted";
  error?: string;
  requests: LoggedRequest[];
  result?: unknown;
}

/** Saves one entry. Synchronous, so an interrupted command can still save its own. */
export type WriteLogger = (entry: WriteLogEntry) => void;

export const WRITE_LOG_PATH = join(homedir(), "Library/Logs/asc/writes.jsonl");

/** Appends an entry to a JSON Lines file that only the user can read. */
export function appendWriteLog(entry: WriteLogEntry, path = WRITE_LOG_PATH) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const file = openSync(path, "a", 0o600);
  try {
    // The mode above only applies to a new file; an existing one may be wider.
    fchmodSync(file, 0o600);
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
  } finally {
    closeSync(file);
  }
}

const HIDDEN = "[hidden]";

/** Whether an option or request attribute with this name holds a secret. */
function isSecret(name: string): boolean {
  return /(password|passphrase|secret|token)$/i.test(name);
}

/** An option's value as the log may keep it. */
function safeValue(name: string, value: unknown): unknown {
  if (isSecret(name)) return HIDDEN;
  if (Array.isArray(value)) return value.map((item) => safeValue(name, item));
  return typeof value === "string" ? redact(value) : value;
}

/** What a command was called with: its name, arguments and given options, not defaults or the options that choose the key. */
export function invocation(
  command: Command,
): Pick<WriteLogEntry, "command" | "args" | "options"> {
  const names: string[] = [];
  const options: Record<string, unknown> = {};
  // Commander gives a parent command the value of an option both define.
  for (let at: Command = command; at.parent; at = at.parent) {
    names.unshift(at.name());
    for (const [name, value] of Object.entries(at.opts())) {
      if (name in options || at.getOptionValueSource(name) === "default") {
        continue;
      }
      options[name] = safeValue(name, value);
    }
  }
  return { command: names.join(" "), args: command.args, options };
}

/** The secrets in a request body, found by their attribute names. */
function secretsIn(value: unknown, name = ""): string[] {
  if (typeof value === "string") return value && isSecret(name) ? [value] : [];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => secretsIn(item, key));
}

/** The same value with the secrets replaced in every text it holds. */
function withoutSecrets(value: unknown, secrets: string[]): unknown {
  if (typeof value === "string") {
    return secrets.reduce((text, s) => text.replaceAll(s, HIDDEN), value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => withoutSecrets(item, secrets));
  }
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      withoutSecrets(item, secrets),
    ]),
  );
}

/**
 * The same client, noting each change request in `requests` as it is sent.
 * Where Apple's error repeats a secret from the request, it is replaced, so
 * neither the log nor the terminal shows it.
 */
function recordRequests(
  client: AscClient,
  requests: LoggedRequest[],
): AscClient {
  async function record<T>(
    method: LoggedRequest["method"],
    [path, body]: [path: string, body?: unknown],
    send: () => Promise<T>,
  ): Promise<T> {
    const { pathname } = new URL(path, "https://api.appstoreconnect.apple.com");
    const request: LoggedRequest = { method, path: pathname, status: "sent" };
    requests.push(request);
    try {
      const response = await send();
      request.status = "ok";
      return response;
    } catch (error) {
      if (!(error instanceof AscApiError)) throw error;
      request.status = error.status;
      throw new AscApiError(
        error.status,
        withoutSecrets(error.data, secretsIn(body)),
      );
    }
  }
  return {
    ...client,
    post: (...args) => record("POST", args, () => client.post(...args)),
    patch: (...args) => record("PATCH", args, () => client.patch(...args)),
    delete: (...args) => record("DELETE", args, () => client.delete(...args)),
  };
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Runs a write and logs how it ended: finished, failed, or interrupted, such
 * as by Ctrl-C while --wait polls after the change was made. With `logResult`
 * false the entry leaves out the result, and all but the kind of an error,
 * since Apple's message can repeat the request.
 */
export async function logWrite<Result>(
  save: WriteLogger,
  about: Omit<WriteLogEntry, "outcome" | "error" | "requests" | "result">,
  client: AscClient,
  execute: (client: AscClient) => Promise<Result>,
  logResult = true,
): Promise<Result> {
  const requests: LoggedRequest[] = [];
  function interrupted(signal: NodeJS.Signals) {
    stopListening();
    save({ ...about, outcome: "interrupted", requests });
    // With the listeners gone, the signal now ends the process as usual.
    process.kill(process.pid, signal);
  }
  function stopListening() {
    for (const signal of SIGNALS) process.off(signal, interrupted);
  }
  for (const signal of SIGNALS) process.on(signal, interrupted);

  let result: Result;
  try {
    result = await execute(recordRequests(client, requests));
  } catch (error) {
    const { kind, message } = classifyError(error);
    save({
      ...about,
      outcome: "failed",
      error: logResult ? `[${kind}] ${message}` : `[${kind}]`,
      requests,
    });
    throw error;
  } finally {
    stopListening();
  }
  save({
    ...about,
    outcome: "finished",
    requests,
    ...(logResult ? { result } : {}),
  });
  return result;
}
