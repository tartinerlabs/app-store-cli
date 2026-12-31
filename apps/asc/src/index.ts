#!/usr/bin/env bun
import { updateNotifier } from "@repo/update/check";
import { createAscClient } from "./asc/client.ts";
import { readCredentials } from "./asc/credentials.ts";
import { keychainStore } from "./asc/key-store.ts";
import { appendWriteLog } from "./asc/write-log.ts";
import { createProgram } from "./cli.ts";
import { terminalPrompt } from "./cli/login.ts";

const updates = updateNotifier("asc", fetch);

await createProgram(
  async (options) => createAscClient(await readCredentials(options)),
  {
    checkUpdate: updates.checkUpdate,
    writeLog: appendWriteLog,
    keyStore: keychainStore(),
    loginPrompt:
      process.stdin.isTTY && process.stderr.isTTY ? terminalPrompt : undefined,
  },
).parseAsync();
updates.stop();
