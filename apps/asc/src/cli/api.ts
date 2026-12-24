import { readFile } from "node:fs/promises";
import { Argument, Command } from "commander";
import { API_METHODS, apiGet, apiInput, apiWrite } from "../commands/api.ts";
import type { CliContext } from "./context.ts";
import { DRY_RUN } from "./options.ts";

/** Everything on stdin, for --body -. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

export function registerApi(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  program
    .command("api")
    .description(
      "Send a request to the App Store Connect API with your key and print Apple's JSON response: an escape hatch for endpoints and fields no command covers. Only paths on api.appstoreconnect.apple.com are accepted. With --dry-run, POST, PATCH and DELETE only print the request.",
    )
    .addArgument(
      new Argument("<method>", "HTTP method").choices([...API_METHODS]),
    )
    .argument(
      "<path>",
      "path such as /v1/apps, or a URL on https://api.appstoreconnect.apple.com",
    )
    .option(
      "--query <key=value>",
      "a query parameter, such as filter[platform]=IOS; repeat for more",
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option(
      "--body <file>",
      "the JSON body for POST, PATCH or DELETE, from a file, or - for stdin",
    )
    .option("--paginate", "GET only: follow links.next and join every page")
    .option(...DRY_RUN)
    .action(async (method: string, path: string, options, command: Command) => {
      let body: string | undefined;
      if (options.body !== undefined) {
        try {
          body =
            options.body === "-"
              ? await readStdin()
              : await readFile(options.body, "utf8");
        } catch {
          return command.error(
            `[invalid_input] Could not read the --body ${options.body}.`,
          );
        }
      }
      const input = { method, path, ...options, body };
      if (method === "GET") {
        await run(command, apiInput, input, apiGet);
      } else {
        // Its result holds the request body and Apple's raw response, where
        // other commands leave out passwords and secrets.
        await runWrite(command, apiInput, input, apiWrite, {
          logResult: false,
        });
      }
    });
}
