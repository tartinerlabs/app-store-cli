import { Command } from "commander";
import {
  availabilityInput,
  getAvailability,
  setAvailability,
  setAvailabilityInput,
} from "../commands/availability.ts";
import {
  getPricing,
  pricingInput,
  setPricing,
  setPricingInput,
} from "../commands/pricing.ts";
import type { CliContext } from "./context.ts";
import { collectList, DRY_RUN } from "./options.ts";

export function registerPricing(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  const pricing = program
    .command("pricing")
    .description(
      "An app's price schedule: its base territory and currency, the prices set by hand (current and scheduled) and the prices Apple derives for every other territory, each with customer price, proceeds and start and end dates.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--territory <codes>",
      "only these territories, comma-separated alpha-3 codes such as USA,JPN",
    )
    .action(async (appId: string, options, command: Command) => {
      await run(command, pricingInput, { appId, ...options }, getPricing);
    });

  pricing
    .command("set")
    .description(
      "Replace an app's price schedule: the base territory's price, which Apple equalizes to every other territory, and any territories priced by hand, from --start-date or now. Prices are Apple's price points, so each is matched to the nearest. Territories already priced by hand keep their price unless given with --override, and scheduled changes are kept unless --drop-scheduled. With --dry-run, prints the current and new manual prices.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--base-territory <code>",
      "the territory --price is in, such as USA (required)",
    )
    .option(
      "--price <amount>",
      "the customer price there, matched to the nearest price point (required)",
    )
    .option(
      "--override <territory=price>",
      "price a territory by hand instead, such as GBR=2.99; comma-separated or repeated",
      collectList,
    )
    .option("--start-date <date>", "when the new price starts (default: now)")
    .option("--drop-scheduled", "drop price changes scheduled for later")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        setPricingInput,
        { appId, ...options },
        setPricing,
      );
    });

  const availability = program
    .command("availability")
    .description(
      "Where an app is sold: whether it joins new territories automatically, the territories it is missing from, and each territory's availability, release date, pre-order and content statuses (such as one that blocks sale there). Whether an iPhone or iPad app is offered on Apple silicon Macs is not in the API, so appleSiliconMac says where to change it on the website.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, availabilityInput, { appId }, getAvailability);
    });

  availability
    .command("set")
    .description(
      "Add an app to territories (--available) or remove it from them (--no-available), and turn pre-orders on or off there (--pre-order, --no-pre-order) with their --release-date. With --dry-run, prints each territory's current availability, pre-order and release date. Apple documents this only for pre-orders, so for an app already on sale, check the result with availability. Needs a key with the App Manager role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--territory <codes>",
      "alpha-3 territory codes, comma-separated or repeated, such as USA,GBR (required)",
      collectList,
    )
    .option("--available", "make the app available in these territories")
    .option("--no-available", "remove the app from these territories")
    .option("--pre-order", "offer the app for pre-order there")
    .option("--no-pre-order", "end the pre-order there")
    .option(
      "--release-date <date>",
      "the release date there, such as 2026-12-01",
    )
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        setAvailabilityInput,
        {
          appId,
          territories: options.territory ?? [],
          available: options.available,
          preOrder: options.preOrder,
          releaseDate: options.releaseDate,
          dryRun: options.dryRun,
        },
        setAvailability,
      );
    });
}
