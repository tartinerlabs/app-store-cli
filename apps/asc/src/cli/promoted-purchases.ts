import { Command } from "commander";
import {
  listPromoted,
  promotedInput,
  setPromoted,
  setPromotedInput,
} from "../commands/promoted-purchases.ts";
import type { CliContext } from "./context.ts";
import { collectList, DRY_RUN } from "./options.ts";

export function registerPromotedPurchases(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  const promoted = program
    .command("promoted-purchases")
    .description(
      "An app's promoted in-app purchases and subscriptions, in the order its product page shows them, each with whether it is enabled, visible to everyone and its review state.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, promotedInput, { appId }, listPromoted);
    });

  promoted
    .command("set")
    .description(
      "Promote products in the order given, ahead of those already promoted (--only removes the others). New ones are enabled and visible to everyone unless told otherwise. With --dry-run, prints the current list and the changes.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--product <ids>",
      "in-app purchase or subscription ids in order, comma-separated or repeated (required)",
      collectList,
    )
    .option("--enabled", "show them on the product page")
    .option("--no-enabled", "hide them")
    .option("--visible-for-all-users", "show them to everyone")
    .option(
      "--no-visible-for-all-users",
      "show them only to people who have the app",
    )
    .option("--only", "remove promoted products not listed")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        setPromotedInput,
        { appId, ...options, products: options.product ?? [] },
        setPromoted,
      );
    });
}
