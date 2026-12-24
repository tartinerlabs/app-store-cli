import { Command, Option } from "commander";
import {
  reviewScreenshotInput,
  reviewScreenshotReadInput,
} from "../asc/purchases.ts";
import {
  createIap,
  createIapInput,
  getIap,
  getIapReviewScreenshot,
  IAP_TYPES,
  iapAvailabilityInput,
  iapInput,
  iapListInput,
  listIaps,
  localizeIap,
  localizeIapInput,
  priceIap,
  priceIapInput,
  PRODUCT_STATES,
  setIap,
  setIapAvailability,
  setIapInput,
  submitIap,
  submitIapInput,
  uploadIapReviewScreenshot,
} from "../commands/iap.ts";
import type { CliContext } from "./context.ts";
import {
  collectList,
  CURSOR,
  DRY_RUN,
  LIMIT,
  PRICE_OPTIONS,
  SUBMIT_HELP,
  submitOptions,
} from "./options.ts";

export function registerIap(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  const iap = program
    .command("iap")
    .description(
      "An app's in-app purchases: reference name, product ID, type and review state. A product missing from the app is often one never submitted for review. Commands that change anything need a key with the App Manager role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--type <types>",
      `only these types, comma-separated: ${IAP_TYPES.join(", ")}`,
    )
    .option(
      "--state <states>",
      `only these states, comma-separated, such as ${PRODUCT_STATES.slice(3, 6).join(",")}`,
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(command, iapListInput, { appId, ...options }, listIaps);
    });

  iap
    .command("show")
    .description(
      "One in-app purchase: its review state, versions and their states, the newest version's localizations, availability, base territory, the prices in effect today in each territory, and its offer codes with their counts (never the codes).",
    )
    .argument("<iap-id>", "in-app purchase id from the iap command")
    .action(async (iapId: string, _options, command: Command) => {
      await run(command, iapInput, { iapId }, getIap);
    });

  iap
    .command("create")
    .description(
      "Create an in-app purchase; add a localization, price, availability and review screenshot, then submit it. With --dry-run, prints what would be created.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .addOption(
      new Option("--type <type>", "the product type (required)").choices([
        ...IAP_TYPES,
      ]),
    )
    .option("--product-id <id>", "the product ID the app uses (required)")
    .option(
      "--reference-name <name>",
      "the name in App Store Connect (required)",
    )
    .option("--family-sharable", "allow Family Sharing (cannot be undone)")
    .option("--review-note <text>", "a note for App Review")
    .option(...DRY_RUN)
    .action(async (appId: string, _options, command: Command) => {
      // The iap list command also has --type, and Commander gives the value to it.
      await runWrite(
        command,
        createIapInput,
        { appId, ...command.optsWithGlobals() },
        createIap,
      );
    });

  iap
    .command("set")
    .description(
      "Change an in-app purchase's reference name, review note or Family Sharing. With --dry-run, prints the current and new values.",
    )
    .argument("<iap-id>", "in-app purchase id from the iap command")
    .option("--reference-name <name>", "the name in App Store Connect")
    .option("--review-note <text>", "a note for App Review")
    .option("--family-sharable", "allow Family Sharing (cannot be undone)")
    .option(...DRY_RUN)
    .action(async (iapId: string, options, command: Command) => {
      await runWrite(command, setIapInput, { iapId, ...options }, setIap);
    });

  iap
    .command("localize")
    .description(
      "Set one locale's display name and description of an in-app purchase, adding the locale if it is new. The change goes into the version being prepared or, when the newest is approved, a new one, and reaches customers after iap submit and App Review. With --dry-run, prints the current and new values.",
    )
    .argument("<iap-id>", "in-app purchase id from the iap command")
    .option("--locale <locale>", "such as en-US (required)")
    .option("--name <name>", "the display name, up to 35 characters (required)")
    .option("--description <text>", "the description, up to 55 characters")
    .option(...DRY_RUN)
    .action(async (iapId: string, options, command: Command) => {
      await runWrite(
        command,
        localizeIapInput,
        { iapId, ...options },
        localizeIap,
      );
    });

  iap
    .command("price")
    .description(
      "Replace an in-app purchase's price schedule: the base territory's price, which Apple equalizes to every other territory, and any territories priced by hand. Prices are Apple's price points, so each is matched to the nearest. Territories already priced by hand keep their price unless given with --override, and scheduled changes are kept unless --drop-scheduled. With --dry-run, prints the current and new manual prices.",
    )
    .argument("<iap-id>", "in-app purchase id from the iap command")
    .option(...PRICE_OPTIONS.base)
    .option(...PRICE_OPTIONS.price)
    .option(...PRICE_OPTIONS.override, collectList)
    .option("--start-date <date>", "when the new price starts (default: now)")
    .option("--drop-scheduled", "drop price changes scheduled for later")
    .option(...DRY_RUN)
    .action(async (iapId: string, options, command: Command) => {
      await runWrite(command, priceIapInput, { iapId, ...options }, priceIap);
    });

  iap
    .command("availability")
    .description(
      "Set the territories an in-app purchase is sold in, replacing the current list. With --dry-run, prints the territories added and removed.",
    )
    .argument("<iap-id>", "in-app purchase id from the iap command")
    .option(
      "--territory <codes>",
      "alpha-3 territory codes, comma-separated or repeated",
      collectList,
    )
    .option("--all", "every App Store territory")
    .option(
      "--available-in-new-territories",
      "join territories Apple adds later",
    )
    .option("--no-available-in-new-territories", "do not join them")
    .option(...DRY_RUN)
    .action(async (iapId: string, options, command: Command) => {
      await runWrite(
        command,
        iapAvailabilityInput,
        { iapId, ...options, territories: options.territory ?? [] },
        setIapAvailability,
      );
    });

  const iapReviewScreenshot = iap
    .command("review-screenshot")
    .description(
      "The screenshot App Review sees for an in-app purchase: id, file name and size, pixel size and delivery state, or null when none is set.",
    )
    .argument("<iap-id>", "in-app purchase id from the iap command")
    .action(async (id: string, _options, command: Command) => {
      await run(
        command,
        reviewScreenshotReadInput,
        { id },
        getIapReviewScreenshot,
      );
    });

  iapReviewScreenshot
    .command("upload")
    .description(
      "Upload the review screenshot, replacing the old one. With --dry-run, prints the file and the screenshot it replaces.",
    )
    .argument("<iap-id>", "in-app purchase id from the iap command")
    .option("--file <path>", "the PNG or JPEG image (required)")
    .option(...DRY_RUN)
    .action(async (id: string, options, command: Command) => {
      await runWrite(
        command,
        reviewScreenshotInput,
        { id, ...options },
        uploadIapReviewScreenshot,
      );
    });

  submitOptions(
    iap
      .command("submit")
      .description(
        `Submit an in-app purchase for review. An app's first purchase of each type needs a new app version: add it with --draft-only, then send both with versions submit --with-draft-items. ${SUBMIT_HELP}`,
      )
      .argument("<iap-id>", "in-app purchase id from the iap command"),
  ).action(async (iapId: string, options, command: Command) => {
    await runWrite(command, submitIapInput, { iapId, ...options }, submitIap);
  });
}
