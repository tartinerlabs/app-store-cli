import { Command } from "commander";
import {
  appsInput,
  contentRightsInput,
  listApps,
  setContentRights,
} from "../commands/apps.ts";
import type { CliContext } from "./context.ts";
import { CURSOR, DRY_RUN, LIMIT } from "./options.ts";

export function registerApps(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  const apps = program
    .command("apps")
    .description(
      "Apps the key can see: id, name, bundle ID, SKU and primary locale. Use the id as <app-id> in the other commands.",
    )
    .option("--name <name>", "only apps with this name")
    .option("--bundle-id <id>", "only the app with this bundle ID")
    .option(
      "--sort <field>",
      "name, bundleId or sku; write --sort=-name to sort descending",
      "name",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, appsInput, options, listApps);
    });

  apps
    .command("content-rights")
    .description(
      "Declare whether an app shows, accesses or includes third-party content. With --dry-run, prints the current and new declaration. Needs a key with the App Manager role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--uses-third-party-content", "the app uses third-party content")
    .option("--no-third-party-content", "the app uses none")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      if (
        options.usesThirdPartyContent &&
        options.thirdPartyContent === false
      ) {
        return command.error(
          "[invalid_input] Give --uses-third-party-content or --no-third-party-content, not both.",
        );
      }
      const declaration = options.usesThirdPartyContent
        ? "USES_THIRD_PARTY_CONTENT"
        : options.thirdPartyContent === false
          ? "DOES_NOT_USE_THIRD_PARTY_CONTENT"
          : undefined;
      await runWrite(
        command,
        contentRightsInput,
        { appId, declaration, dryRun: options.dryRun },
        setContentRights,
      );
    });
}
