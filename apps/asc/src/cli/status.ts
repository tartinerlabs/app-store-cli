import { Command, Option } from "commander";
import { getStatus, statusInput } from "../commands/status.ts";
import { PLATFORMS } from "../schemas/common.ts";
import type { CliContext } from "./context.ts";

export function registerStatus(program: Command, { run }: CliContext): void {
  program
    .command("status")
    .description(
      "Where an app stands on each platform: the live version, a newer version being prepared or in review (with its build and any phased release), and the newest build with its processing state.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .addOption(
      new Option("--platform <platform>", "only this platform").choices([
        ...PLATFORMS,
      ]),
    )
    .action(async (appId: string, options, command: Command) => {
      await run(command, statusInput, { appId, ...options }, getStatus);
    });
}
