import { Command, Option } from "commander";
import {
  CUSTOMER_ELIGIBILITIES,
  createCustomCode,
  createIntroOffer,
  createIntroOfferInput,
  createOfferCode,
  createOfferCodeInput,
  createPromoOffer,
  createPromoOfferInput,
  createWinBack,
  createWinBackInput,
  customCodeInput,
  deactivateCodeInput,
  deactivateOfferCode,
  deleteOfferInput,
  deletePromoOffer,
  deleteWinBack,
  endIntroOfferInput,
  endIntroOffers,
  generateCodes,
  generateCodesInput,
  listOffers,
  OFFER_DURATIONS,
  OFFER_ELIGIBILITIES,
  OFFER_MODES,
  offersInput,
  saveCodeBatch,
  saveCodesInput,
  setPromoOffer,
  setPromoOfferInput,
  setWinBack,
  setWinBackInput,
} from "../commands/subscription-offers.ts";
import type { CliContext } from "./context.ts";
import { collectList, DRY_RUN, PRICE_OPTIONS } from "./options.ts";

export function registerSubscriptionOffers(
  subscriptions: Command,
  { run, runWrite }: CliContext,
): void {
  const offers = subscriptions
    .command("offers")
    .description(
      "A subscription's offers: introductory offers, promotional offers, offer codes with their one-time code batches and custom codes (never the one-time codes) and win-back offers.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .action(async (subscriptionId: string, _options, command: Command) => {
      await run(command, offersInput, { subscriptionId }, listOffers);
    });

  /** The terms every offer create command takes. */
  function offerTermOptions(target: Command): Command {
    return target
      .addOption(
        new Option("--mode <mode>", "the offer type (required)").choices([
          ...OFFER_MODES,
        ]),
      )
      .addOption(
        new Option(
          "--duration <duration>",
          "each period's length (required)",
        ).choices([...OFFER_DURATIONS]),
      )
      .option("--periods <count>", "how many periods (default: 1)")
      .option(
        "--base-territory <code>",
        "the territory --price is in, such as USA (paid offers)",
      )
      .option(
        "--price <amount>",
        "the offer price there, equalized to the subscription's other territories (paid offers)",
      )
      .option(...PRICE_OPTIONS.override, collectList);
  }

  const intro = offers
    .command("intro")
    .description("Introductory offers, one per territory.");

  offerTermOptions(
    intro
      .command("create")
      .description(
        "Create an introductory offer in every territory the subscription is priced in, or those given. With --dry-run, prints the offer and its price in each territory.",
      )
      .argument(
        "<subscription-id>",
        "subscription id from the subscriptions command",
      ),
  )
    .option(
      "--territory <codes>",
      "only these territories, comma-separated or repeated",
      collectList,
    )
    .option("--start-date <date>", "when the offer starts (default: now)")
    .option("--end-date <date>", "when it ends (default: never)")
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        createIntroOfferInput,
        { subscriptionId, ...options, territories: options.territory },
        createIntroOffer,
      );
    });

  intro
    .command("end")
    .description(
      "End a subscription's introductory offers, in every territory or those given: on --end-date, or at once by deleting them. With --dry-run, prints the offers.",
    )
    .argument(
      "<subscription-id>",
      "subscription id from the subscriptions command",
    )
    .option(
      "--territory <codes>",
      "only these territories, comma-separated or repeated",
      collectList,
    )
    .option("--end-date <date>", "when they end (default: delete them now)")
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        endIntroOfferInput,
        { subscriptionId, ...options, territories: options.territory },
        endIntroOffers,
      );
    });

  const OFFER_ID =
    "the offer's id from subscriptions offers, not its offerId or offerCode";

  const promo = offers
    .command("promo")
    .description(
      "Promotional offers, which the app presents with a signature.",
    );

  offerTermOptions(
    promo
      .command("create")
      .description(
        "Create a promotional offer priced in every territory the subscription is priced in. With --dry-run, prints the offer and its prices.",
      )
      .argument(
        "<subscription-id>",
        "subscription id from the subscriptions command",
      )
      .option("--name <name>", "the reference name (required)")
      .option("--code <id>", "the offer identifier the app uses (required)"),
  )
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        createPromoOfferInput,
        { subscriptionId, ...options },
        createPromoOffer,
      );
    });

  promo
    .command("set")
    .description(
      "Replace a paid promotional offer's prices. With --dry-run, prints the offer and its new prices.",
    )
    .argument("<offer-id>", OFFER_ID)
    .option(...PRICE_OPTIONS.base)
    .option(...PRICE_OPTIONS.price)
    .option(...PRICE_OPTIONS.override, collectList)
    .option(...DRY_RUN)
    .action(async (offerId: string, options, command: Command) => {
      await runWrite(
        command,
        setPromoOfferInput,
        { offerId, ...options },
        setPromoOffer,
      );
    });

  promo
    .command("delete")
    .description("Delete a promotional offer. With --dry-run, prints it.")
    .argument("<offer-id>", OFFER_ID)
    .option(...DRY_RUN)
    .action(async (offerId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteOfferInput,
        { offerId, ...options },
        deletePromoOffer,
      );
    });

  const offerCodes = offers
    .command("offer-codes")
    .description("Offer codes, with one-time and custom codes.");

  offerTermOptions(
    offerCodes
      .command("create")
      .description(
        "Create an offer code priced in every territory the subscription is priced in; then generate one-time codes or add custom codes. With --dry-run, prints the offer and its prices.",
      )
      .argument(
        "<subscription-id>",
        "subscription id from the subscriptions command",
      )
      .option("--name <name>", "the reference name (required)")
      .option(
        "--eligibility <customers>",
        `who may redeem it, comma-separated: ${CUSTOMER_ELIGIBILITIES.join(", ")} (required)`,
        collectList,
      )
      .addOption(
        new Option(
          "--offer-eligibility <rule>",
          "how it combines with introductory offers",
        )
          .choices([...OFFER_ELIGIBILITIES])
          .default("STACK_WITH_INTRO_OFFERS"),
      )
      .option("--auto-renew", "renew at the regular price afterwards")
      .option("--no-auto-renew", "end the subscription afterwards"),
  )
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        createOfferCodeInput,
        {
          subscriptionId,
          ...options,
          eligibility: options.eligibility ?? [],
        },
        createOfferCode,
      );
    });

  offerCodes
    .command("generate")
    .description(
      "Generate a batch of one-time codes and write them to a new file (mode 600); the codes are never printed. With --dry-run, prints the batch it would ask for.",
    )
    .argument("<offer-code-id>", "offer code id from subscriptions offers")
    .option("--count <number>", "how many codes (required)")
    .option("--expires <date>", "when the codes expire (required)")
    .addOption(
      new Option("--environment <environment>", "where the codes work")
        .choices(["PRODUCTION", "SANDBOX"])
        .default("PRODUCTION"),
    )
    .option("--out <file>", "a new file for the codes (required)")
    .option(...DRY_RUN)
    .action(async (offerCodeId: string, options, command: Command) => {
      await runWrite(
        command,
        generateCodesInput,
        { offerCodeId, ...options },
        generateCodes,
      );
    });

  offerCodes
    .command("codes")
    .description(
      "Write a batch's one-time codes to a new file (mode 600); the codes are never printed.",
    )
    .argument("<batch-id>", "one-time code batch id from subscriptions offers")
    .option("--out <file>", "a new file for the codes (required)")
    .action(async (batchId: string, options, command: Command) => {
      await run(
        command,
        saveCodesInput,
        { batchId, ...options },
        saveCodeBatch,
      );
    });

  offerCodes
    .command("custom")
    .description(
      "Add a custom code, such as SUMMER, that customers can redeem up to --count times. With --dry-run, prints it.",
    )
    .argument("<offer-code-id>", "offer code id from subscriptions offers")
    .option("--code <code>", "the code customers type (required)")
    .option("--count <number>", "how many redemptions (required)")
    .option("--expires <date>", "when it expires")
    .option(...DRY_RUN)
    .action(async (offerCodeId: string, options, command: Command) => {
      await runWrite(
        command,
        customCodeInput,
        { offerCodeId, ...options },
        createCustomCode,
      );
    });

  offerCodes
    .command("deactivate")
    .description(
      "End an offer code: none of its codes can be redeemed any more, and it cannot be turned back on. With --dry-run, prints it.",
    )
    .argument("<offer-code-id>", "offer code id from subscriptions offers")
    .option(...DRY_RUN)
    .action(async (offerCodeId: string, options, command: Command) => {
      await runWrite(
        command,
        deactivateCodeInput,
        { offerCodeId, ...options },
        deactivateOfferCode,
      );
    });

  const winBack = offers
    .command("win-back")
    .description("Win-back offers for lapsed subscribers.");

  /** Who a win-back offer reaches and when. */
  function winBackOptions(target: Command): Command {
    return target
      .option(
        "--paid-months <months>",
        "months the customer paid for before lapsing",
      )
      .option("--since-min <months>", "lapsed at least this many months ago")
      .option("--since-max <months>", "lapsed at most this many months ago")
      .option("--wait-months <months>", "months between offers to one customer")
      .option("--start-date <date>", "when the offer starts")
      .option("--end-date <date>", "when it ends")
      .addOption(
        new Option(
          "--priority <priority>",
          "against other win-back offers",
        ).choices(["HIGH", "NORMAL"]),
      )
      .addOption(
        new Option(
          "--promotion-intent <intent>",
          "whether the App Store promotes it",
        ).choices(["NOT_PROMOTED", "USE_AUTO_GENERATED_ASSETS"]),
      );
  }

  winBackOptions(
    offerTermOptions(
      winBack
        .command("create")
        .description(
          "Create a win-back offer priced in every territory the subscription is priced in; needs --paid-months, --since-min and --start-date. With --dry-run, prints the offer and its prices.",
        )
        .argument(
          "<subscription-id>",
          "subscription id from the subscriptions command",
        )
        .option("--reference-name <name>", "the reference name (required)")
        .option("--offer-id <id>", "the offer identifier (required)"),
    ),
  )
    .option(...DRY_RUN)
    .action(async (subscriptionId: string, options, command: Command) => {
      await runWrite(
        command,
        createWinBackInput,
        { subscriptionId, ...options },
        createWinBack,
      );
    });

  winBackOptions(
    winBack
      .command("set")
      .description(
        "Change a win-back offer's eligibility, dates, priority or promotion. With --dry-run, prints the current and new values.",
      )
      .argument("<offer-id>", OFFER_ID),
  )
    .option(...DRY_RUN)
    .action(async (offerId: string, options, command: Command) => {
      await runWrite(
        command,
        setWinBackInput,
        { offerId, ...options },
        setWinBack,
      );
    });

  winBack
    .command("delete")
    .description("Delete a win-back offer. With --dry-run, prints it.")
    .argument("<offer-id>", OFFER_ID)
    .option(...DRY_RUN)
    .action(async (offerId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteOfferInput,
        { offerId, ...options },
        deleteWinBack,
      );
    });
}
