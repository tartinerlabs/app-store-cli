import { Command } from "commander";
import {
  appInfoInput,
  categoriesInput,
  getAppInfo,
  setAppInfo,
  setAppInfoInput,
  setCategories,
} from "../commands/app-info.ts";
import type { CliContext } from "./context.ts";
import { DRY_RUN } from "./options.ts";

export function registerAppInfo(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  const appInfo = program
    .command("app-info")
    .description(
      "An app's app infos, usually the live one and one being prepared: state, age rating, category IDs, and each locale's name, subtitle and privacy policy links.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, appInfoInput, { appId }, getAppInfo);
    });

  appInfo
    .command("set")
    .description(
      "Change an app info for one locale. Only an app info being prepared or rejected accepts changes. With --dry-run, prints the current and new values. Needs a key with the App Manager role.",
    )
    .argument("<app-info-id>", "app info id from the app-info command")
    .option(
      "--locale <locale>",
      "the locale to change, such as en-US (required)",
    )
    .option("--name <text>", "the app's name on the App Store")
    .option("--subtitle <text>", "the subtitle")
    .option("--privacy-policy-url <url>", "the privacy policy URL")
    .option("--privacy-choices-url <url>", "the privacy choices URL")
    .option("--privacy-policy-text <text>", "the privacy policy text (tvOS)")
    .option(...DRY_RUN)
    .action(async (appInfoId: string, options, command: Command) => {
      await runWrite(
        command,
        setAppInfoInput,
        { appInfoId, ...options },
        setAppInfo,
      );
    });

  appInfo
    .command("categories")
    .description(
      "Set an app info's primary and secondary categories and subcategories, checked against Apple's category list; give none to clear one. Only an app info being prepared or rejected accepts changes. With --dry-run, prints the current and new categories. Needs a key with the App Manager role.",
    )
    .argument("<app-info-id>", "app info id from the app-info command")
    .option("--primary <id>", "the primary category, such as GAMES")
    .option("--primary-sub <id>", "the primary's first subcategory")
    .option("--primary-sub-two <id>", "the primary's second subcategory")
    .option("--secondary <id>", "the secondary category, or none")
    .option("--secondary-sub <id>", "the secondary's first subcategory")
    .option("--secondary-sub-two <id>", "the secondary's second subcategory")
    .option(...DRY_RUN)
    .action(async (appInfoId: string, options, command: Command) => {
      await runWrite(
        command,
        categoriesInput,
        {
          appInfoId,
          primaryCategory: options.primary,
          primarySubcategoryOne: options.primarySub,
          primarySubcategoryTwo: options.primarySubTwo,
          secondaryCategory: options.secondary,
          secondarySubcategoryOne: options.secondarySub,
          secondarySubcategoryTwo: options.secondarySubTwo,
          dryRun: options.dryRun,
        },
        setCategories,
      );
    });
}
