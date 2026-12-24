#!/usr/bin/env bun
import { createAscClient } from "./asc/client.ts";
import { readCredentials } from "./asc/credentials.ts";
import { appendWriteLog } from "./asc/write-log.ts";
import { createProgram } from "./cli.ts";

await createProgram(
  async (options) => createAscClient(await readCredentials(options)),
  { writeLog: appendWriteLog },
).parseAsync();
