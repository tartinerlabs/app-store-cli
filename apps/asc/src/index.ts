#!/usr/bin/env bun
import { createAscClient } from "./asc/client.ts";
import { readCredentials } from "./asc/credentials.ts";
import { appendWriteLog } from "./asc/write-log.ts";
import { createProgram } from "./cli.ts";
import { startUpdateCheck } from "./commands/update-check.ts";
import { installDirectory } from "./commands/update.ts";

let stopUpdateCheck = () => {};

/** For people only: scripts and agents that capture stderr see no notice and make no request. */
function checkUpdate() {
  if (!process.stderr.isTTY || !installDirectory()) return;
  const { notice, stop } = startUpdateCheck(fetch);
  stopUpdateCheck = stop;
  // Last, so a long result does not push it off the screen.
  process.on("exit", () => process.stderr.write(notice() ?? ""));
}

await createProgram(
  async (options) => createAscClient(await readCredentials(options)),
  { checkUpdate, writeLog: appendWriteLog },
).parseAsync();
stopUpdateCheck();
