import { Command, Option } from "commander";
import {
  reviewScreenshotInput,
  reviewScreenshotReadInput,
} from "../asc/purchases.ts";
import {
  createSubscription,
  createSubscriptionGroup,
  createSubscriptionGroupInput,
  createSubscriptionInput,
  getSubscription,
  getSubscriptionReviewScreenshot,
  listSubscriptions,
  localizeSubscription,
  localizeSubscriptionGroup,
  localizeSubscriptionGroupInput,
  localizeSubscriptionInput,
  PLAN_TYPES,
  priceSubscription,
  priceSubscriptionInput,
  setSubscription,
  setSubscriptionAvailability,
  setSubscriptionInput,
  submitSubscription,
  submitSubscriptionInput,
  SUBSCRIPTION_PERIODS,
  subscriptionAvailabilityInput,
  subscriptionInput,
  subscriptionsInput,
  uploadSubscriptionReviewScreenshot,
} from "../commands/subscriptions.ts";
import type { CliContext } from "./context.ts";
import {
  collectList,
  DRY_RUN,
  PRICE_OPTIONS,
  SUBMIT_HELP,
  submitOptions,
} from "./options.ts";
import { registerSubscriptionOffers } from "./subscription-offers.ts";

export function registerSubscriptions(
  program: Command,
  context: CliContext,
): void {
  const { run, runWrite } = context;
  const subscriptions = program
    .command("subscriptions")
    .description(
      "An app's subscription groups, each with its subscriptions' reference name, product ID, period, level and review state. Commands that change anything need a key with the App Manager role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, subscriptionsInput, { appId }, listSubscriptions);
    });

  subscriptions
    .command("show")
    .description(
      "One subscription: its review state, versions and their states, the newest version's localizations, availability, the price in effect today and scheduled changes in each territory, introductory offers that have not ended, promotional offers, offer codes with their counts (never the codes) and win-back offers that have not ended.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .action(async (subscriptionId: string, _options, command: Command) => {
      await run(
        command,
        subscriptionInput,
        { subscriptionId },
        getSubscription,
      );
    });

  const group = subscriptions
    .command("group")
    .description("Subscription groups: create and localize them.");

  group
    .command("create")
    .description(
      "Create a subscription group. With --dry-run, prints the group and how many the app has.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--reference-name <name>",
      "the name in App Store Connect (required)",
    )
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        createSubscriptionGroupInput,
        { appId, ...options },
        createSubscriptionGroup,
      );
    });

  group
    .command("localize")
    .description(
      "Set one locale's display name of a subscription group, and the app name shown with it, in the version being prepared or, when the newest is approved, a new one. A new group goes to review with its first subscription; submit a later change in App Store Connect. With --dry-run, prints the current and new values.",
    )
    .argument("<group-id>", "group id from the subscriptions command")
    .option("--locale <locale>", "such as en-US (required)")
    .option("--name <name>", "the group's display name (required)")
    .option("--custom-app-name <name>", "the app name shown with the group")
    .option(...DRY_RUN)
    .action(async (groupId: string, options, command: Command) => {
      await runWrite(
        command,
        localizeSubscriptionGroupInput,
        { groupId, ...options },
        localizeSubscriptionGroup,
      );
    });

  subscriptions
    .command("create")
    .description(
      "Create an auto-renewable subscription in a group; add a localization, price, availability and review screenshot, then submit it. With --dry-run, prints it with the group's other subscriptions.",
    )
    .argument("<group-id>", "group id from the subscriptions command")
    .option("--product-id <id>", "the product ID the app uses (required)")
    .option(
      "--reference-name <name>",
      "the name in App Store Connect (required)",
    )
    .addOption(
      new Option("--period <period>", "the billing period (required)").choices([
        ...SUBSCRIPTION_PERIODS,
      ]),
    )
    .option("--group-level <level>", "its level in the group, 1 the highest")
    .option("--family-sharable", "allow Family Sharing (cannot be undone)")
    .option("--review-note <text>", "a note for App Review")
    .option(...DRY_RUN)
    .action(async (groupId: string, options, command: Command) => {
      await runWrite(
        command,
        createSubscriptionInput,
        { groupId, ...options },
        createSubscription,
      );
    });

  subscriptions
    .command("set")
    .description(
      "Change a subscription's reference name, period, level, Family Sharing or review note. With --dry-run, prints the current and new values.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .option("--reference-name <name>", "the name in App Store Connect")
    .addOption(
      new Option("--period <period>", "the billing period").choices([
        ...SUBSCRIPTION_PERIODS,
      ]),
    )
    .option("--group-level <level>", "its level in the group, 1 the highest")
    .option("--family-sharable", "allow Family Sharing (cannot be undone)")
    .option("--review-note <text>", "a note for App Review")
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        setSubscriptionInput,
        { subscriptionId, ...options },
        setSubscription,
      );
    });

  subscriptions
    .command("localize")
    .description(
      "Set one locale's display name and description of a subscription, adding the locale if it is new. The change goes into the version being prepared or, when the newest is approved, a new one, and reaches customers after subscriptions submit and App Review. With --dry-run, prints the current and new values.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .option("--locale <locale>", "such as en-US (required)")
    .option("--name <name>", "the display name, up to 35 characters (required)")
    .option("--description <text>", "the description, up to 55 characters")
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        localizeSubscriptionInput,
        { subscriptionId, ...options },
        localizeSubscription,
      );
    });

  subscriptions
    .command("price")
    .description(
      "Price a subscription in every territory from the base territory's price, using Apple's equalized price points, with any territories priced by hand or, for a multiseat subscription, volume pricing tiers that Apple equalizes. Territories already priced by hand get the equalized price too unless repeated with --override. After an increase, existing subscribers keep their price unless --no-preserve-current-price; then Apple tells them, and asks for consent where required. After a decrease, Apple always renews them at the lower price, and once in effect it cannot be reversed. With --dry-run, prints the current, scheduled and new prices, with Apple's preview of how each change affects existing subscribers.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .option(...PRICE_OPTIONS.base)
    .option(...PRICE_OPTIONS.price)
    .option(...PRICE_OPTIONS.override, collectList)
    .option(
      "--tier <seats=price>",
      "a volume pricing tier for multiseat subscriptions: from that many seats, each seat costs the base territory's nearest price point, such as 5=8.99; up to four, comma-separated or repeated",
      collectList,
    )
    .option("--start-date <date>", "when the new price starts (default: now)")
    .option(
      "--no-preserve-current-price",
      "after an increase, move existing subscribers to the new price too",
    )
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        priceSubscriptionInput,
        { subscriptionId, ...options },
        priceSubscription,
      );
    });

  subscriptions
    .command("availability")
    .description(
      "Set the territories a subscription is sold in, replacing the current list. With --dry-run, prints the territories added and removed.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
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
    .addOption(
      new Option("--plan-type <type>", "the payment plan")
        .choices([...PLAN_TYPES])
        .default("UPFRONT"),
    )
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        subscriptionAvailabilityInput,
        { subscriptionId, ...options, territories: options.territory ?? [] },
        setSubscriptionAvailability,
      );
    });

  const subscriptionReviewScreenshot = subscriptions
    .command("review-screenshot")
    .description(
      "The screenshot App Review sees for a subscription: id, file name and size, pixel size and delivery state, or null when none is set.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .action(async (id: string, _options, command: Command) => {
      await run(
        command,
        reviewScreenshotReadInput,
        { id },
        getSubscriptionReviewScreenshot,
      );
    });

  subscriptionReviewScreenshot
    .command("upload")
    .description(
      "Upload the review screenshot, replacing the old one. With --dry-run, prints the file and the screenshot it replaces.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .option("--file <path>", "the PNG or JPEG image (required)")
    .option(...DRY_RUN)
    .action(async (id: string, options, command: Command) => {
      await runWrite(
        command,
        reviewScreenshotInput,
        { id, ...options },
        uploadSubscriptionReviewScreenshot,
      );
    });

  submitOptions(
    subscriptions
      .command("submit")
      .description(
        `Submit a subscription for review, with its group if that was never approved. An app's first subscription needs a new app version: add it with --draft-only, then send both with versions submit --with-draft-items. ${SUBMIT_HELP}`,
      )
      .argument(
        "<subscription-id>",
        "subscription id from the subscriptions command",
      ),
  ).action(async (subscriptionId: string, options, command: Command) => {
    await runWrite(
      command,
      submitSubscriptionInput,
      { subscriptionId, ...options },
      submitSubscription,
    );
  });
  registerSubscriptionOffers(subscriptions, context);
}
