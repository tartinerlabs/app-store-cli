import { Command, Option } from "commander";
import { PLATFORMS } from "../schemas/common.ts";

/** Shared by every list command. */
export const LIMIT: [string, string, string] = [
  "--limit <number>",
  "maximum number of results, 1 to 200",
  "50",
];

export const CURSOR = [
  "--cursor <cursor>",
  "read the next page: the nextCursor value from the previous result",
] as const;

export const DRY_RUN = [
  "--dry-run",
  "change nothing; only print what the command would change",
] as const;

/** Collects a repeatable, comma-separated option such as --email a,b --email c. */
export function collectList(value: string, previous: string[] = []): string[] {
  return [
    ...previous,
    ...value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  ];
}

export const PRICE_OPTIONS = {
  base: [
    "--base-territory <code>",
    "the territory --price is in, such as USA (required)",
  ],
  price: [
    "--price <amount>",
    "the customer price there, matched to the nearest of Apple's price points (required)",
  ],
  override: [
    "--override <territory=price>",
    "price a territory by hand instead, such as GBR=3.99; comma-separated or repeated",
  ],
} as const;

export const SUBMIT_HELP =
  "Refuses one that is missing metadata, has no new version (localize starts one), is in review, or was rejected (resubmit that in App Store Connect). Apple allows one submission without an app version in review at a time per platform, so send several products together: add each with --draft-only, except the last with --with-draft-items. With --dry-run, prints the product, what would go to review and the submission it would use.";

/** Where a product goes for review, for iap submit and subscriptions submit. */
export function submitOptions(target: Command): Command {
  return target
    .option(
      "--app <app-id>",
      "the product's app, from the apps command (required)",
    )
    .addOption(
      new Option(
        "--platform <platform>",
        "the review submission's platform; to go with an app version, that version's",
      )
        .choices([...PLATFORMS])
        .default("IOS"),
    )
    .option(
      "--draft-only",
      "add it to the app's review submission being prepared, or a new one, without submitting",
    )
    .option(
      "--with-draft-items",
      "submit even when that submission holds other items, which then go for review too",
    )
    .option(...DRY_RUN);
}

export const TEAM_KEY =
  "Needs a team key: individual keys cannot use certificates, profiles, bundle IDs or devices.";

export const COMMON_NAME = [
  "--common-name <name>",
  "the CSR's common name; Apple names the certificate itself",
] as const;
