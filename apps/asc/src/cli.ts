import { describeUpdate, updateRelease } from "@repo/update";
import { Argument, Command } from "commander";
import * as z from "zod";
import pkg from "../../../package.json" with { type: "json" };
import { registerAgeRating } from "./cli/age-rating.ts";
import { registerAltDistribution } from "./cli/alt-distribution.ts";
import { registerAnalytics } from "./cli/analytics.ts";
import { registerApi } from "./cli/api.ts";
import { registerAppClips } from "./cli/app-clips.ts";
import { registerAppInfo } from "./cli/app-info.ts";
import { registerApps } from "./cli/apps.ts";
import { registerBackgroundAssets } from "./cli/background-assets.ts";
import { registerBuilds } from "./cli/builds.ts";
import {
  type AscClientProvider,
  createContext,
  type ProgramOptions,
  stderr,
} from "./cli/context.ts";
import { registerCustomPages } from "./cli/custom-pages.ts";
import { registerEvents } from "./cli/events.ts";
import { registerGameCenter } from "./cli/game-center.ts";
import { registerIap } from "./cli/iap.ts";
import { registerLogin } from "./cli/login.ts";
import { registerMetadata } from "./cli/metadata.ts";
import { registerMetrics } from "./cli/metrics.ts";
import { registerNominations } from "./cli/nominations.ts";
import { registerNotarize } from "./cli/notarize.ts";
import { DRY_RUN } from "./cli/options.ts";
import { registerPageTests } from "./cli/page-tests.ts";
import { registerPricing } from "./cli/pricing.ts";
import { registerPromotedPurchases } from "./cli/promoted-purchases.ts";
import { registerProvisioning } from "./cli/provisioning.ts";
import { registerReviewDetails } from "./cli/review-details.ts";
import { registerReviews } from "./cli/reviews.ts";
import { registerSales } from "./cli/sales.ts";
import { registerSandbox } from "./cli/sandbox.ts";
import { registerScreenshots } from "./cli/screenshots.ts";
import { registerSigning } from "./cli/signing.ts";
import { registerStatus } from "./cli/status.ts";
import { registerSubscriptions } from "./cli/subscriptions.ts";
import { registerTestflight } from "./cli/testflight.ts";
import { registerUsers } from "./cli/users.ts";
import { registerVersions } from "./cli/versions.ts";
import { registerWebhooks } from "./cli/webhooks.ts";
import { registerXcodeCloud } from "./cli/xcode-cloud.ts";
import { completionScript, SHELLS, type Shell } from "./commands/completion.ts";

export type { AscClientProvider, ProgramOptions };

/**
 * The command-line program: App Store Connect queries, and write commands
 * that change nothing with --dry-run. Results are
 * JSON on stdout; errors go to stderr and exit with code 1.
 */
export function createProgram(
  getClient: AscClientProvider,
  options: ProgramOptions = {},
): Command {
  const program = new Command()
    .name("asc")
    .description(
      "App Store Connect with your own API key: apps, versions and their metadata, screenshots and app previews, custom product pages, product page optimization tests, in-app events, in-app purchases and subscriptions, app info, pricing, availability and age rating, builds, release status, TestFlight groups, testers, feedback and notes, and customer reviews. Commands that change anything do so at once; with --dry-run they only print what they would change.",
    )
    .version(pkg.version)
    .option(
      "--key-id <id>",
      "API key ID (default: ASC_KEY_ID, else the key from asc login)",
    )
    .option(
      "--issuer-id <id>",
      "issuer ID, for a team key only (default: ASC_ISSUER_ID, else the one from asc login)",
    )
    .option(
      "--private-key <path>",
      "path to the key's .p8 file (default: ASC_PRIVATE_KEY_PATH, else the key from asc login)",
    );
  program.hook("preAction", (_program, command) => {
    // Shells run `completion` each time they start.
    const skip =
      command.parent === program &&
      ["update", "completion"].includes(command.name());
    if (!skip) options.checkUpdate?.({ cachedOnly: false });
  });
  // Help exits without running a command, so preAction never sees it.
  program.addHelpText("beforeAll", () => {
    options.checkUpdate?.({ cachedOnly: true });
    return "";
  });
  const context = createContext(program, getClient, options);
  const { runLocalWrite, fetchUrl } = context;

  // Help and shell completion list the commands in this order.
  registerApps(program, context);
  registerVersions(program, context);
  registerMetadata(program, context);
  registerReviewDetails(program, context);
  registerAppInfo(program, context);
  registerPricing(program, context);
  registerIap(program, context);
  registerSubscriptions(program, context);
  registerPromotedPurchases(program, context);
  registerAgeRating(program, context);
  registerScreenshots(program, context);
  registerCustomPages(program, context);
  registerPageTests(program, context);
  registerEvents(program, context);
  registerBuilds(program, context);
  registerTestflight(program, context);
  registerReviews(program, context);
  registerGameCenter(program, context);
  registerStatus(program, context);
  registerSales(program, context);
  registerAnalytics(program, context);
  registerProvisioning(program, context);
  registerSigning(program, context);
  registerMetrics(program, context);
  registerXcodeCloud(program, context);
  registerNotarize(program, context);
  registerApi(program, context);

  program
    .command("update")
    .description(
      "Replace asc with its latest GitHub release, after checking its checksums; does nothing if this is the latest. Leaves aso alone, which has its own update. Prints one line of plain text, not JSON. For release binaries only, not for ones built from source. In a terminal, other commands look for a new release once a day and say when there is one. With --dry-run, says which version it would install and where.",
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(
        command,
        z.object({ dryRun: z.boolean().default(false) }),
        options,
        (input) =>
          updateRelease("asc", input, fetchUrl, {
            write: stderr(command),
            live: process.stderr.isTTY,
          }),
        (result) => describeUpdate("asc", result),
      );
    });

  program
    .command("completion")
    .description(
      "Print a shell completion script for commands, subcommands, options and their fixed choices, generated from this CLI so it never goes out of date. Load it from your shell's startup file, as the README shows.",
    )
    .addArgument(new Argument("<shell>", "the shell").choices([...SHELLS]))
    .action((shell: Shell) => {
      console.log(completionScript(program, shell));
    });

  registerUsers(program, context);
  registerSandbox(program, context);
  registerWebhooks(program, context);
  registerNominations(program, context);
  registerBackgroundAssets(program, context);
  registerAppClips(program, context);
  registerAltDistribution(program, context);
  registerLogin(program, context);

  return program;
}
