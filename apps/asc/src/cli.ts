import { readFile } from "node:fs/promises";
import { Argument, Command, Option } from "commander";
import * as z from "zod";
import pkg from "../package.json" with { type: "json" };
import type { AscClient } from "./asc/client.ts";
import {
  createKey,
  createKeyInput,
  createMarketplaceWebhook,
  createMarketplaceWebhookInput,
  deleteKey,
  deleteKeyInput,
  deleteMarketplace,
  deleteMarketplaceInput,
  deleteMarketplaceWebhook,
  deleteMarketplaceWebhookInput,
  downloadInput,
  downloadPackage,
  exportKey,
  exportKeyInput,
  getMarketplace,
  getPackage,
  keysInput,
  listKeys,
  listMarketplaceWebhooks,
  listPackageVersions,
  marketplaceInput,
  marketplaceWebhooksInput,
  packageInput,
  packageVersionsInput,
  requestPackage,
  requestPackageInput,
  setMarketplace,
  setMarketplaceInput,
  setMarketplaceWebhook,
  setMarketplaceWebhookInput,
} from "./commands/alt-distribution.ts";
import {
  analyticsInput,
  analyticsInstancesInput,
  analyticsReportsInput,
  analyticsSummaryInput,
  CATEGORIES,
  GRANULARITIES,
  getAnalyticsSummary,
  listAnalyticsInstances,
  listAnalyticsReports,
  listAnalyticsRequests,
  requestAnalytics,
  requestAnalyticsInput,
} from "./commands/analytics.ts";
import { API_METHODS, apiGet, apiInput, apiWrite } from "./commands/api.ts";
import {
  ACTIONS as APP_CLIP_ACTIONS,
  appClipsInput,
  BUSINESS_CATEGORIES,
  createAdvancedExperience,
  createAdvancedInput,
  headerImageInput,
  LANGUAGES,
  listAppClips,
  removeAdvancedExperience,
  removeAdvancedInput,
  reviewDetailInput,
  setAdvancedExperience,
  setAdvancedInput,
  setDefaultExperience,
  setDefaultInput,
  setReviewDetail,
  uploadHeaderImage,
} from "./commands/app-clips.ts";
import {
  backgroundAssetsInput,
  listBackgroundAssets,
  uploadBackgroundAsset,
  uploadBackgroundAssetInput,
  waitBackgroundAssetInput,
  waitForBackgroundAsset,
} from "./commands/background-assets.ts";
import { buildUploadInput, uploadBuild } from "./commands/build-upload.ts";
import {
  buildsInput,
  complianceInput,
  downloadDsyms,
  dsymsInput,
  expireBuild,
  expireBuilds,
  expireBuildsInput,
  expireInput,
  latestBuild,
  latestInput,
  listBuilds,
  setBuildCompliance,
  waitForBuild,
  waitInput,
} from "./commands/builds.ts";
import { completionScript, SHELLS, type Shell } from "./commands/completion.ts";
import {
  ACHIEVEMENT,
  changeMembers,
  createAchievement,
  createAchievementInput,
  createLeaderboard,
  createLeaderboardInput,
  createLeaderboardSet,
  createLeaderboardSetInput,
  deleteItem,
  deleteLocale,
  deleteLocaleInput,
  FORMATTERS,
  gameCenterInput,
  getGameCenter,
  itemInput,
  itemWriteInput,
  LEADERBOARD,
  LEADERBOARD_SET,
  membersInput,
  SORT_TYPES,
  SUBMISSION_TYPES,
  setAchievement,
  setAchievementInput,
  setLeaderboard,
  setLeaderboardInput,
  setLeaderboardSet,
  setLeaderboardSetInput,
  showItem,
  uploadImage,
  uploadImageInput,
  VISIBILITIES,
} from "./commands/game-center.ts";
import {
  installSigning,
  installSigningInput,
  uninstallSigning,
  uninstallSigningInput,
} from "./commands/keychain.ts";
import {
  DIAGNOSTIC_TYPES,
  diagnosticLogsInput,
  diagnosticsInput,
  getDiagnosticLogs,
  getMetrics,
  listDiagnostics,
  metricsInput,
} from "./commands/metrics.ts";
import {
  createNomination,
  createNominationInput,
  DEVICE_FAMILIES,
  listNominations,
  NOMINATION_TYPES,
  nominationsInput,
  setNomination,
  setNominationInput,
  submitNomination,
  submitNominationInput,
} from "./commands/nominations.ts";
import {
  getSubmission,
  getSubmissionLog,
  listSubmissions,
  notarizeHistoryInput,
  notarizeSubmissionInput,
  notarizeSubmitInput,
  submitNotarization,
} from "./commands/notarize.ts";
import {
  BUNDLE_ID_PLATFORMS,
  bundleIdCapabilitiesInput,
  bundleIdsInput,
  CAPABILITY_TYPES,
  CERTIFICATE_TYPES,
  certificatesInput,
  createBundleId,
  createBundleIdInput,
  createCertificate,
  createCertificateInput,
  createProfile,
  createProfileInput,
  deleteProfile,
  deleteProfileInput,
  devicesInput,
  disableCapability,
  disableCapabilityInput,
  enableCapability,
  enableCapabilityInput,
  listBundleIdCapabilities,
  listBundleIds,
  listCertificates,
  listDevices,
  listProfiles,
  PROFILE_TYPES,
  profilesInput,
  registerDevices,
  registerDevicesInput,
  renewCertificate,
  renewCertificateInput,
  renewProfile,
  renewProfileInput,
  revokeCertificate,
  revokeCertificateInput,
} from "./commands/provisioning.ts";
import {
  deleteReplyInput,
  deleteReviewReply,
  replyInput,
  replyToReview,
} from "./commands/review-replies.ts";
import { listReviews, reviewsInput } from "./commands/reviews.ts";
import {
  financeInput,
  getFinance,
  getSales,
  salesInput,
} from "./commands/sales.ts";
import {
  clearHistoryInput,
  clearSandboxHistory,
  listSandboxTesters,
  RENEWAL_RATES,
  sandboxTestersInput,
  setSandboxTester,
  setSandboxTesterInput,
} from "./commands/sandbox.ts";
import {
  nukeSigning,
  nukeSigningInput,
  syncSigning,
  syncSigningInput,
} from "./commands/signing.ts";
import { getStatus, statusInput } from "./commands/status.ts";
import {
  addBuildInput,
  addBuildToGroup,
  addTesters,
  addTestersInput,
  betaFeedbackInput,
  betaGroupsInput,
  betaInfoInput,
  betaReviewInput,
  betaTestersInput,
  createGroup,
  createGroupInput,
  deleteGroup,
  deleteGroupInput,
  exportTesters,
  exportTestersInput,
  FEEDBACK_TYPES,
  getBetaInfo,
  getBetaReview,
  importTesters,
  importTestersInput,
  listBetaFeedback,
  listBetaGroups,
  listBetaTesters,
  notesInput,
  notifyInput,
  notifyTesters,
  removeTesters,
  removeTestersInput,
  setBetaInfo,
  setBetaInfoInput,
  setBetaReviewDetails,
  setBetaReviewDetailsInput,
  setBuildNotes,
  setGroup,
  setGroupInput,
  submitBetaReview,
  submitBetaReviewInput,
} from "./commands/testflight.ts";
import { updateCheckout, updateInput } from "./commands/update.ts";
import {
  cancelInvitation,
  cancelInvitationInput,
  invitationsInput,
  inviteInput,
  inviteUser,
  listInvitations,
  listUsers,
  removeUser,
  removeUserInput,
  setUser,
  setUserInput,
  USER_ROLES,
  usersInput,
} from "./commands/users.ts";
import {
  createWebhook,
  createWebhookInput,
  deleteWebhook,
  deliveriesInput,
  listDeliveries,
  listWebhooks,
  pingWebhook,
  redeliver,
  redeliverInput,
  setWebhook,
  setWebhookInput,
  WEBHOOK_EVENTS,
  webhookActionInput,
  webhooksInput,
} from "./commands/webhooks.ts";
import {
  artifactsInput,
  getRun,
  listArtifacts,
  listProducts,
  listRuns,
  listWorkflows,
  productsInput,
  rerunInput,
  rerunRun,
  runInput,
  runsInput,
  setWorkflow,
  setWorkflowInput,
  startInput,
  startRun,
  waitForRun,
  workflowsInput,
} from "./commands/xcode-cloud.ts";
import { PLATFORMS } from "./schemas/common.ts";
import {
  type AscClientProvider,
  createContext,
  type ProgramOptions,
  readBody,
  stderr,
} from "./cli/context.ts";
import {
  collectList,
  COMMON_NAME,
  CURSOR,
  DRY_RUN,
  LIMIT,
  TEAM_KEY,
} from "./cli/options.ts";
import { registerApps } from "./cli/apps.ts";
import { registerVersions } from "./cli/versions.ts";
import { registerMetadata } from "./cli/metadata.ts";
import { registerReviewDetails } from "./cli/review-details.ts";
import { registerAppInfo } from "./cli/app-info.ts";
import { registerPricing } from "./cli/pricing.ts";
import { registerIap } from "./cli/iap.ts";
import { registerSubscriptions } from "./cli/subscriptions.ts";
import { registerPromotedPurchases } from "./cli/promoted-purchases.ts";
import { registerAgeRating } from "./cli/age-rating.ts";
import { registerScreenshots } from "./cli/screenshots.ts";
import { registerCustomPages } from "./cli/custom-pages.ts";
import { registerPageTests } from "./cli/page-tests.ts";
import { registerEvents } from "./cli/events.ts";

export type { AscClientProvider, ProgramOptions };

/** The one group a --group option names; the option collects, so more than one is an error. */
function oneGroup(command: Command, groups: string[] | undefined) {
  if (groups && groups.length > 1) {
    return command.error("[invalid_input] Give one --group.");
  }
  return groups?.[0];
}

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
    .option("--key-id <id>", "API key ID (default: ASC_KEY_ID)")
    .option(
      "--issuer-id <id>",
      "issuer ID, for a team key only (default: ASC_ISSUER_ID)",
    )
    .option(
      "--private-key <path>",
      "path to the key's .p8 file (default: ASC_PRIVATE_KEY_PATH)",
    );

  const context = createContext(program, getClient, options);
  const {
    run,
    runWrite,
    runLocalWrite,
    requireTeamKey,
    sleep,
    now,
    notaryUpload,
    runStep,
  } = context;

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

  const builds = program
    .command("builds")
    .description(
      "An app's builds, newest upload first: build number, marketing version and platform, processing state, upload and expiry dates, and the export compliance answer (usesNonExemptEncryption, null while unanswered).",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--processing-state <states>",
      "only these states, comma-separated: PROCESSING, FAILED, INVALID, VALID",
    )
    .option("--expired", "only expired builds")
    .option("--no-expired", "only unexpired builds")
    .option(
      "--build-number <number>",
      "only builds with this build number (CFBundleVersion)",
    )
    .option(
      "--group <group-id>",
      "only builds this TestFlight group can test (id from testflight groups)",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(command, buildsInput, { appId, ...options }, listBuilds);
    });

  builds
    .command("wait")
    .description(
      "Wait until a build finishes processing, then print it. Exits 0 when the build is VALID and 1 when it is FAILED or INVALID; progress goes to stderr.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--build-number <number>",
      "the build number (CFBundleVersion) to wait for (required)",
    )
    .option(
      "--app-version <version>",
      "only a build of this version, such as 2.5.0; needed when versions share build numbers",
    )
    .addOption(
      new Option(
        "--platform <platform>",
        "only a build for this platform; needed when platforms share build numbers",
      ).choices([...PLATFORMS]),
    )
    .option("--timeout <minutes>", "give up after this long, 1 to 180", "30")
    .option(
      "--interval <seconds>",
      "time between checks, 10 to 300; a rate limit backs off further",
      "30",
    )
    .action(async (appId: string, options, command: Command) => {
      const writeErr = stderr(command);
      const build = await run(
        command,
        waitInput,
        // `builds` also defines --build-number, so Commander hands it to the parent.
        { appId, buildNumber: command.parent?.opts().buildNumber, ...options },
        (client, input) =>
          waitForBuild(client, input, {
            sleep,
            now,
            progress: (line) => writeErr(`${line}\n`),
          }),
      );
      if (build.processingState !== "VALID") {
        command.error(
          `Build ${build.version} finished processing as ${build.processingState}.`,
        );
      }
    });

  builds
    .command("upload")
    .description(
      "Upload an .ipa or .pkg to App Store Connect through the API and print the build upload's id and state. With --dry-run, checks the file and the app and prints what would be uploaded. With --wait, then waits for the build as builds wait does. Needs a key with the App Manager or Developer role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--file <path>", "the exported .ipa, or .pkg for a Mac app")
    .option(
      "--app-version <version>",
      "the build's CFBundleShortVersionString, such as 1.2.0",
    )
    .option(
      "--build-number <number>",
      "the build's CFBundleVersion, such as 42",
    )
    .option(
      "--platform <platform>",
      "IOS, MAC_OS, TV_OS or VISION_OS (default: MAC_OS for a .pkg, IOS for an .ipa)",
    )
    .option(
      "--wait",
      "after uploading, wait until the build finishes processing",
    )
    .option("--timeout <minutes>", "with --wait, give up after this long", "30")
    .option(
      "--interval <seconds>",
      "with --wait, time between checks, 10 to 300",
      "30",
    )
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      const writeErr = stderr(command);
      let failed: string | undefined;
      await runWrite(
        command,
        buildUploadInput,
        {
          appId,
          // `builds` also defines --build-number, so Commander hands it to the parent.
          buildNumber: command.parent?.opts().buildNumber,
          version: options.appVersion,
          ...options,
        },
        async (client, input) => {
          const result = await uploadBuild(client, input, {
            sleep,
            now,
            progress: (line) => writeErr(`${line}\n`),
          });
          const state = "build" in result ? result.build.processingState : "";
          if (state && state !== "VALID") failed = state;
          return result;
        },
      );
      if (failed) {
        command.error(`The build finished processing as ${failed}.`);
      }
    });

  builds
    .command("compliance")
    .description(
      "Answer a build's export compliance question so it can be tested and submitted. With --dry-run, prints the build and its current answer. Setting ITSAppUsesNonExemptEncryption in Info.plist answers it for future builds. Needs a key with the App Manager role.",
    )
    .argument("<build-id>", "build id from the builds command")
    .option(
      "--no-encryption",
      "the build uses no encryption, or only exempt encryption (such as HTTPS)",
    )
    .option(
      "--encryption",
      "the build uses non-exempt encryption; it also needs an encryption declaration in App Store Connect",
    )
    .option(...DRY_RUN)
    .action(async (buildId: string, options, command: Command) => {
      await runWrite(
        command,
        complianceInput,
        {
          buildId,
          usesNonExemptEncryption: options.encryption,
          dryRun: options.dryRun,
        },
        setBuildCompliance,
      );
    });

  builds
    .command("expire")
    .description(
      "Expire a build so testers can no longer install it from TestFlight, or with --older-than or --keep, many of an app's builds at once. This cannot be undone. With --dry-run, prints every build it would expire. Needs a key with the App Manager role.",
    )
    .argument(
      "<id>",
      "build id from the builds command, or the numeric app ID with --older-than or --keep",
    )
    .option(
      "--older-than <build-id>",
      "expire every unexpired build of the app uploaded before this one, on the same platform",
    )
    .option(
      "--keep <n>",
      "expire every unexpired build of the app except the n most recently uploaded",
    )
    .addOption(
      new Option(
        "--platform <platform>",
        "with --older-than or --keep, only builds for this platform",
      ).choices([...PLATFORMS]),
    )
    .option(...DRY_RUN)
    .action(async (id: string, options, command: Command) => {
      if (options.olderThan !== undefined || options.keep !== undefined) {
        await runWrite(
          command,
          expireBuildsInput,
          { appId: id, ...options },
          expireBuilds,
        );
        return;
      }
      await runWrite(
        command,
        expireInput,
        { buildId: id, dryRun: options.dryRun },
        expireBuild,
      );
    });

  builds
    .command("latest")
    .description(
      "The highest build number among an app's 200 most recent uploads, with its id, version, platform and state; for a build script choosing the next number. Expired and failed builds count, since Apple does not take a build number twice.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--app-version <version>",
      "only builds of this version, such as 2.5.0",
    )
    .addOption(
      new Option(
        "--platform <platform>",
        "only builds for this platform",
      ).choices([...PLATFORMS]),
    )
    .option(
      "--next",
      "also print the next build number (the last part plus one)",
    )
    .action(async (appId: string, options, command: Command) => {
      await run(command, latestInput, { appId, ...options }, latestBuild);
    });

  builds
    .command("dsyms")
    .description(
      "Download a build's dSYMs, one file per app, app clip or watch app bundle, into a directory, for symbolicating crash reports. Prints what it wrote. Existing files are not replaced without --overwrite.",
    )
    .argument("[build-id]", "build id from the builds command")
    .option("--out <dir>", "directory to write the dSYMs to (required)")
    .option("--app <app-id>", "pick the build by app instead of its id")
    .option("--build-number <number>", "with --app, the build number")
    .option("--app-version <version>", "with --app, the build's version")
    .addOption(
      new Option(
        "--platform <platform>",
        "with --app, the build's platform",
      ).choices([...PLATFORMS]),
    )
    .option("--overwrite", "replace files that already exist")
    .action(async (buildId: string | undefined, options, command: Command) => {
      await run(
        command,
        dsymsInput,
        {
          buildId,
          appId: options.app,
          // `builds` also defines --build-number, so Commander hands it to the parent.
          buildNumber: command.parent?.opts().buildNumber,
          ...options,
        },
        downloadDsyms,
      );
    });

  const testflight = program
    .command("testflight")
    .description(
      "TestFlight: an app's beta groups, testers and the feedback they sent, plus a build's What to Test notes. Commands that change anything need a key with the App Manager role.",
    );

  const groups = testflight
    .command("groups")
    .description(
      "An app's TestFlight groups by name: internal or external, whether it gets every build, feedback and public link settings. List a group's builds with builds --group and its testers with testflight testers --group.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--internal", "only internal groups")
    .option("--no-internal", "only external groups")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(
        command,
        betaGroupsInput,
        { appId, ...options },
        listBetaGroups,
      );
    });

  groups
    .command("add-build")
    .description(
      "Let a group test a build. An external group can only get a build that passed beta review. With --dry-run, prints the group, the build and whether the group already has it.",
    )
    .argument("<group-id>", "group id from testflight groups")
    .argument("<build-id>", "build id from the builds command")
    .option(...DRY_RUN)
    .action(
      async (group: string, buildId: string, options, command: Command) => {
        await runWrite(
          command,
          addBuildInput,
          { group, buildId, dryRun: options.dryRun },
          addBuildToGroup,
        );
      },
    );

  groups
    .command("create")
    .description(
      "Create a TestFlight group for an app. Internal groups take App Store Connect users; external groups need beta review and can have a public link. With --dry-run, prints the group it would create.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--name <name>", "the group's name (required)")
    .option("--internal", "an internal group")
    .option("--external", "an external group")
    .option(
      "--all-builds",
      "internal groups: get every new build automatically",
    )
    .option("--public-link", "external groups: turn on the public link")
    .option(
      "--public-link-limit <n>",
      "with --public-link, cap testers at n (up to 10000)",
    )
    .option("--no-feedback", "turn off tester feedback")
    .option(...DRY_RUN)
    .action(async (appId: string, _options, command: Command) => {
      // `groups` also defines --internal, so read options with the parent's.
      const options = command.optsWithGlobals();
      if (options.internal && options.external) {
        return command.error(
          "[invalid_input] Give --internal or --external, not both.",
        );
      }
      await runWrite(
        command,
        createGroupInput,
        {
          appId,
          name: options.name,
          internal: options.external ? false : options.internal,
          allBuilds: options.allBuilds,
          publicLink: options.publicLink,
          publicLinkLimit: options.publicLinkLimit,
          feedback: options.feedback === false ? false : undefined,
          dryRun: options.dryRun,
        },
        createGroup,
      );
    });

  groups
    .command("set")
    .description(
      "Rename a group or change its public link, public link limit or feedback setting. Only external groups have a public link. With --dry-run, prints the current settings and what would change.",
    )
    .argument("<group-id>", "group id from testflight groups")
    .option("--name <name>", "new name")
    .option("--public-link", "turn the public link on")
    .option("--no-public-link", "turn the public link off")
    .option(
      "--public-link-limit <n>",
      "cap public link testers at n (up to 10000)",
    )
    .option("--no-public-link-limit", "remove the public link's tester limit")
    .option("--feedback", "turn tester feedback on")
    .option("--no-feedback", "turn tester feedback off")
    .option(...DRY_RUN)
    .action(async (group: string, options, command: Command) => {
      await runWrite(command, setGroupInput, { group, ...options }, setGroup);
    });

  groups
    .command("delete")
    .description(
      "Delete a TestFlight group; its testers lose access to the builds they got through it. This cannot be undone. With --dry-run, prints the group.",
    )
    .argument("<group-id>", "group id from testflight groups")
    .option(...DRY_RUN)
    .action(async (group: string, options, command: Command) => {
      await runWrite(
        command,
        deleteGroupInput,
        { group, dryRun: options.dryRun },
        deleteGroup,
      );
    });

  const testers = testflight
    .command("testers")
    .description(
      "An app's TestFlight testers by last name: name, email, how they were invited (EMAIL or PUBLIC_LINK) and their state, such as INVITED, ACCEPTED or INSTALLED.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--group <group-id>",
      "only testers in this group (id from testflight groups)",
      // Collected so `testers import` can take several: Commander gives the parent its subcommands' --group.
      collectList,
    )
    .addOption(
      new Option(
        "--invite-type <type>",
        "only testers invited this way",
      ).choices(["EMAIL", "PUBLIC_LINK"]),
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(
        command,
        betaTestersInput,
        { appId, ...options, group: oneGroup(command, options.group) },
        listBetaTesters,
      );
    });

  testers
    .command("add")
    .description(
      "Add testers to a group by email. Someone already testing the app joins the group; anyone else gets an invitation email. Internal groups only take App Store Connect users. With --dry-run, prints what would happen to each email.",
    )
    .argument("<group-id>", "group id from testflight groups")
    .option(
      "--email <emails>",
      "tester emails, comma-separated or repeated (up to 50)",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (group: string, options, command: Command) => {
      await runWrite(
        command,
        addTestersInput,
        { group, emails: options.email ?? [], dryRun: options.dryRun },
        addTesters,
      );
    });

  testers
    .command("remove")
    .description(
      "Remove testers from a group by email; they can no longer test the group's builds. With --dry-run, prints which of the emails are in the group.",
    )
    .argument("<group-id>", "group id from testflight groups")
    .option(
      "--email <emails>",
      "tester emails, comma-separated or repeated (up to 50)",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (group: string, options, command: Command) => {
      await runWrite(
        command,
        removeTestersInput,
        { group, emails: options.email ?? [], dryRun: options.dryRun },
        removeTesters,
      );
    });

  testers
    .command("import")
    .description(
      "Add the testers in a CSV file to one or more of an app's groups. The header names an email column and optionally firstName and lastName. Someone already testing the app joins the groups; anyone else is invited. Each row's result names its row number, not the email. With --dry-run, prints what would happen to each row.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--file <path>", "the CSV file (required)")
    .option(
      "--group <group-ids>",
      "groups to add them to, comma-separated or repeated (required)",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (appId: string, _options, command: Command) => {
      // `testers` also defines --group, so read options with the parent's.
      const options = command.optsWithGlobals();
      let failed = 0;
      await runWrite(
        command,
        importTestersInput,
        {
          appId,
          file: options.file,
          groups: options.group ?? [],
          dryRun: options.dryRun,
        },
        async (client, input) => {
          const result = await importTesters(client, input);
          failed = "failed" in result ? (result.failed ?? 0) : 0;
          return result;
        },
      );
      if (failed > 0) {
        command.error(
          `${failed} row(s) failed; see their error in the result.`,
        );
      }
    });

  testers
    .command("export")
    .description(
      "Write an app's testers, or one group's, to a new CSV or JSON file: id, email, name, invite type and state. Names and emails go only to that file (readable only by you), never to stdout.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--out <path>",
      "the new file to write (required); .json writes JSON",
    )
    .option(
      "--group <group-id>",
      "only testers in this group (id from testflight groups)",
    )
    .addOption(
      new Option(
        "--format <format>",
        "csv or json (default: by --out's extension)",
      ).choices(["csv", "json"]),
    )
    .action(async (appId: string, _options, command: Command) => {
      // `testers` also defines --group, so read options with the parent's.
      const options = command.optsWithGlobals();
      await run(
        command,
        exportTestersInput,
        {
          appId,
          out: options.out,
          group: oneGroup(command, options.group),
          format: options.format,
        },
        exportTesters,
      );
    });

  const betaInfo = testflight
    .command("info")
    .description(
      "An app's TestFlight test information: the beta description, feedback email, marketing and privacy URLs per language, and the beta app review details (contact, demo account and notes). The demo account password is never printed, only whether it is set.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, betaInfoInput, { appId }, getBetaInfo);
    });

  betaInfo
    .command("set")
    .description(
      "Set an app's beta app information for one language, creating the language if the app has none for it. With --dry-run, prints the current values and what would change.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--locale <locale>", "the language, such as en-US (required)")
    .option("--description <text>", "what testers should know about the app")
    .option("--feedback-email <email>", "where testers' feedback emails go")
    .option("--marketing-url <url>", "the app's marketing URL")
    .option("--privacy-url <url>", "the app's privacy policy URL")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        setBetaInfoInput,
        {
          appId,
          locale: options.locale,
          description: options.description,
          feedbackEmail: options.feedbackEmail,
          marketingUrl: options.marketingUrl,
          privacyPolicyUrl: options.privacyUrl,
          dryRun: options.dryRun,
        },
        setBetaInfo,
      );
    });

  const betaReviewDetails = testflight
    .command("review-details")
    .description(
      "An app's beta app review details, which a build needs before testflight review submit. Show them with testflight info.",
    );

  betaReviewDetails
    .command("set")
    .description(
      "Set an app's beta app review details: the contact Apple's reviewers reach, the demo account they sign in with, and notes. The demo account password is sent to Apple but never printed. With --dry-run, prints the current details and what would change.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--contact-first-name <name>", "contact's first name")
    .option("--contact-last-name <name>", "contact's last name")
    .option("--contact-phone <phone>", "contact's phone number")
    .option("--contact-email <email>", "contact's email")
    .option(
      "--demo-account-required",
      "reviewers need a demo account to sign in",
    )
    .option("--no-demo-account-required", "reviewers need no demo account")
    .option("--demo-account-name <name>", "the demo account's user name")
    .option(
      "--demo-account-password <password>",
      "the demo account's password (default: ASC_DEMO_ACCOUNT_PASSWORD); never printed",
    )
    .option("--notes <text>", "notes for the reviewer")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        setBetaReviewDetailsInput,
        {
          appId,
          ...options,
          demoAccountPassword:
            options.demoAccountPassword ??
            (process.env.ASC_DEMO_ACCOUNT_PASSWORD || undefined),
        },
        setBetaReviewDetails,
      );
    });

  testflight
    .command("notify")
    .description(
      'Send a build\'s "new build available" notification to the testers who can test it, for an app that does not notify them automatically. With --dry-run, prints the build.',
    )
    .argument("<build-id>", "build id from the builds command")
    .option(...DRY_RUN)
    .action(async (buildId: string, options, command: Command) => {
      await runWrite(
        command,
        notifyInput,
        { buildId, dryRun: options.dryRun },
        notifyTesters,
      );
    });

  testflight
    .command("feedback")
    .description(
      "Feedback TestFlight testers sent, newest first: their comment, the build, and the device, OS and platform. Tester emails are left out.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .addOption(
      new Option(
        "--type <type>",
        "crash reports or screenshot feedback (required)",
      ).choices([...FEEDBACK_TYPES]),
    )
    .option(
      "--build <build-id>",
      "only feedback from this build (id from builds)",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(
        command,
        betaFeedbackInput,
        { appId, ...options },
        listBetaFeedback,
      );
    });

  testflight
    .command("notes")
    .description(
      "Set a build's What to Test notes for one language, which testers see in TestFlight. With --dry-run, prints the current notes and the new ones.",
    )
    .argument("<build-id>", "build id from the builds command")
    .option(
      "--locale <locale>",
      "the notes' language, such as en-US (required)",
    )
    .option("--body <text>", "the notes, up to 4000 characters")
    .option("--body-file <path>", "read the notes from this file")
    .option(...DRY_RUN)
    .action(async (buildId: string, options, command: Command) => {
      const whatsNew = await readBody(command, options, "notes");
      await runWrite(
        command,
        notesInput,
        { buildId, locale: options.locale, whatsNew, dryRun: options.dryRun },
        setBuildNotes,
      );
    });

  const betaReview = testflight
    .command("review")
    .description(
      "A build's beta app review: the submission's state (WAITING_FOR_REVIEW, IN_REVIEW, REJECTED or APPROVED, or null if never submitted) and the build's external and internal TestFlight states.",
    )
    .argument("<build-id>", "build id from the builds command")
    .action(async (buildId: string, _options, command: Command) => {
      await run(command, betaReviewInput, { buildId }, getBetaReview);
    });

  betaReview
    .command("submit")
    .description(
      "Submit a build for beta app review, which it needs before external groups can test it. The app's review details (contact and, if required, demo account) must be filled in first; missing ones are named in the error. With --dry-run, prints the build and any existing submission.",
    )
    .argument("<build-id>", "build id from the builds command")
    .option(...DRY_RUN)
    .action(async (buildId: string, options, command: Command) => {
      await runWrite(
        command,
        submitBetaReviewInput,
        { buildId, dryRun: options.dryRun },
        submitBetaReview,
      );
    });

  const reviews = program
    .command("reviews")
    .description(
      "Customer reviews of an app: rating, title, body, reviewer nickname, date, territory and your developer response if any.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--rating <stars>",
      "only these star ratings, comma-separated, such as 1,2",
    )
    .option(
      "--territory <code>",
      "only this App Store territory (alpha-3, such as USA, GBR, SGP)",
    )
    .option(
      "--has-response",
      "only reviews with a published developer response",
    )
    .option("--no-has-response", "only reviews without one")
    .option(
      "--sort <field>",
      "createdDate or rating; write --sort=-rating to sort descending",
      "-createdDate",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(command, reviewsInput, { appId, ...options }, listReviews);
    });

  reviews
    .command("reply")
    .description(
      "Post a public developer response to a review, replacing your existing one. With --dry-run, prints the review and the reply it would post. Needs a key with the App Manager or Customer Support role.",
    )
    .argument("<review-id>", "review id from the reviews command")
    .option("--body <text>", "the reply text")
    .option("--body-file <path>", "read the reply text from this file")
    .option(...DRY_RUN)
    .action(async (reviewId: string, options, command: Command) => {
      const body = await readBody(command, options, "reply text");
      await runWrite(
        command,
        replyInput,
        { reviewId, body, dryRun: options.dryRun },
        replyToReview,
      );
    });

  reviews
    .command("delete-reply")
    .description(
      "Delete your developer response to a review. With --dry-run, prints the review and the response it would delete.",
    )
    .argument("<review-id>", "review id from the reviews command")
    .option(...DRY_RUN)
    .action(async (reviewId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteReplyInput,
        { reviewId, dryRun: options.dryRun },
        deleteReviewReply,
      );
    });

  const gameCenter = program
    .command("game-center")
    .description(
      "Whether an app has Game Center, the group it shares items with, and its leaderboards, leaderboard sets and achievements with each one's newest version and state. Commands that change anything need a key with the App Manager role; changing the text or images of something live starts a new version, which goes live after App Review, but set changes its attributes at once.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, gameCenterInput, { appId }, getGameCenter);
    });

  const leaderboards = gameCenter
    .command("leaderboards")
    .description(
      "Show, create, change and delete Game Center leaderboards, their localizations and images.",
    );
  const leaderboardSets = gameCenter
    .command("leaderboard-sets")
    .description(
      "Show, create, change and delete Game Center leaderboard sets, the leaderboards in them, their localizations and images.",
    );
  const achievements = gameCenter
    .command("achievements")
    .description(
      "Show, create, change and delete Game Center achievements, their localizations and images.",
    );
  for (const [group, kind] of [
    [leaderboards, LEADERBOARD],
    [leaderboardSets, LEADERBOARD_SET],
    [achievements, ACHIEVEMENT],
  ] as const) {
    group
      .command("show")
      .description(
        `One ${kind.label}: its attributes${kind === LEADERBOARD_SET ? ", leaderboards" : ""}, its versions and states, and the newest version's localizations with their images.`,
      )
      .argument("<id>", `${kind.label} id from the game-center command`)
      .action(async (id: string, _options, command: Command) => {
        await run(command, itemInput, { id }, showItem(kind));
      });
    group
      .command("delete")
      .description(
        `Delete a ${kind.label}. Apple may refuse one that has been live${kind.archivable ? "; archive it with set --archived true instead" : ""}. With --dry-run, prints it with its newest version.`,
      )
      .argument("<id>", `${kind.label} id from the game-center command`)
      .option(...DRY_RUN)
      .action(async (id: string, options, command: Command) => {
        await runWrite(
          command,
          itemWriteInput,
          { id, ...options },
          deleteItem(kind),
        );
      });
    group
      .command("delete-locale")
      .description(
        `Remove one locale's localization and image from a ${kind.label}, starting a new version when the newest is live. With --dry-run, prints the localization.`,
      )
      .argument("<id>", `${kind.label} id from the game-center command`)
      .option("--locale <locale>", "the locale to remove, such as en-US")
      .option(...DRY_RUN)
      .action(async (id: string, options, command: Command) => {
        await runWrite(
          command,
          deleteLocaleInput,
          { id, ...options },
          deleteLocale(kind),
        );
      });
    group
      .command("upload-image")
      .description(
        `Upload one locale's ${kind.label} image (PNG or JPEG), replacing the one it has and starting a new version when the newest is live. With --dry-run, prints the file and the image it replaces.`,
      )
      .argument("<id>", `${kind.label} id from the game-center command`)
      .option("--locale <locale>", "the locale, such as en-US")
      .option("--file <path>", "the image file (required)")
      .option(...DRY_RUN)
      .action(async (id: string, options, command: Command) => {
        await runWrite(
          command,
          uploadImageInput,
          { id, ...options },
          uploadImage(kind),
        );
      });
  }
  const leaderboardLocaleOptions = (command: Command) =>
    command
      .option("--name <text>", "the leaderboard's name in that locale")
      .option("--description <text>", "its description")
      .addOption(
        new Option(
          "--formatter-override <format>",
          "a score format for this locale only",
        ).choices([...FORMATTERS]),
      )
      .option("--formatter-suffix <text>", "text after a score, such as points")
      .option(
        "--formatter-suffix-singular <text>",
        "text after a score of one, such as point",
      );
  const achievementLocaleOptions = (command: Command) =>
    command
      .option("--name <text>", "the achievement's name in that locale")
      .option(
        "--before-earned-description <text>",
        "what players see before earning it",
      )
      .option(
        "--after-earned-description <text>",
        "what players see after earning it",
      );
  const LOCALE_OPTION = [
    "--locale <locale>",
    "the locale to add or change, such as en-US",
  ] as const;

  const leaderboardOptions = (command: Command, create: boolean) =>
    command
      .addOption(
        new Option(
          "--formatter <format>",
          `how scores show${create ? " (required)" : ""}`,
        ).choices([...FORMATTERS]),
      )
      .addOption(
        new Option(
          "--sort <order>",
          `DESC for high scores first, ASC for low${create ? " (required)" : ""}`,
        ).choices([...SORT_TYPES]),
      )
      .addOption(
        new Option(
          "--submission-type <type>",
          `which score counts${create ? " (default: BEST_SCORE)" : ""}`,
        ).choices([...SUBMISSION_TYPES]),
      )
      .option("--score-range-start <score>", "the lowest score accepted")
      .option("--score-range-end <score>", "the highest score accepted")
      .addOption(
        new Option(
          "--visibility <visibility>",
          "whether players see it",
        ).choices([...VISIBILITIES]),
      )
      .option(
        "--recurrence-start <date-time>",
        "a recurring leaderboard's first start, such as 2026-12-01T00:00:00Z",
      )
      .option(
        "--recurrence-duration <duration>",
        "how long each run lasts, such as P7D",
      )
      .option("--recurrence-rule <rule>", "how often it repeats, as an RRULE");

  leaderboardLocaleOptions(
    leaderboardOptions(
      leaderboards
        .command("create")
        .description(
          "Create a leaderboard on the app's Game Center, or its group's, with its first locale when given. With --dry-run, prints it and how many the app has.",
        )
        .argument("<app-id>", "numeric app ID from the apps command")
        .option("--vendor-id <id>", "the identifier the game uses (required)")
        .option(
          "--reference-name <name>",
          "its name in App Store Connect (required)",
        ),
      true,
    ).option(...LOCALE_OPTION),
  )
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        createLeaderboardInput,
        { appId, ...options },
        createLeaderboard,
      );
    });
  leaderboardLocaleOptions(
    leaderboardOptions(
      leaderboards
        .command("set")
        .description(
          "Change a leaderboard's attributes, or one locale's name, description and score format (adding the locale when it has none). With --dry-run, prints the current and new values.",
        )
        .argument("<id>", "leaderboard id from the game-center command")
        .option("--reference-name <name>", "its name in App Store Connect")
        .option("--archived <true|false>", "archive it, or bring it back"),
      false,
    ).option(...LOCALE_OPTION),
  )
    .option(...DRY_RUN)
    .action(async (id: string, options, command: Command) => {
      await runWrite(
        command,
        setLeaderboardInput,
        { id, ...options },
        setLeaderboard,
      );
    });

  leaderboardSets
    .command("create")
    .description(
      "Create a leaderboard set on the app's Game Center, or its group's, with its leaderboards and first locale when given. With --dry-run, prints it and how many the app has.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--vendor-id <id>", "the identifier the game uses (required)")
    .option(
      "--reference-name <name>",
      "its name in App Store Connect (required)",
    )
    .option(
      "--leaderboards <ids>",
      "leaderboard ids to put in it, comma-separated",
    )
    .option(...LOCALE_OPTION)
    .option("--name <text>", "the set's name in that locale")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        createLeaderboardSetInput,
        { appId, ...options },
        createLeaderboardSet,
      );
    });
  leaderboardSets
    .command("set")
    .description(
      "Change a leaderboard set's reference name, or one locale's name (adding the locale when it has none). With --dry-run, prints the current and new values.",
    )
    .argument("<id>", "leaderboard set id from the game-center command")
    .option("--reference-name <name>", "its name in App Store Connect")
    .option(...LOCALE_OPTION)
    .option("--name <text>", "the set's name in that locale")
    .option(...DRY_RUN)
    .action(async (id: string, options, command: Command) => {
      await runWrite(
        command,
        setLeaderboardSetInput,
        { id, ...options },
        setLeaderboardSet,
      );
    });
  for (const action of ["add", "remove"] as const) {
    leaderboardSets
      .command(action)
      .description(
        `${action === "add" ? "Add leaderboards to" : "Remove leaderboards from"} a leaderboard set. With --dry-run, prints the set's leaderboards and which would change.`,
      )
      .argument("<id>", "leaderboard set id from the game-center command")
      .option(
        "--leaderboards <ids>",
        "leaderboard ids, comma-separated (required)",
      )
      .option(...DRY_RUN)
      .action(async (id: string, options, command: Command) => {
        await runWrite(
          command,
          membersInput,
          { id, ...options },
          changeMembers(action),
        );
      });
  }

  const achievementOptions = (command: Command) =>
    command
      .option("--points <points>", "points it is worth, 1 to 100")
      .option(
        "--show-before-earned <true|false>",
        "whether players see it before earning it (default when creating: true)",
      )
      .option(
        "--repeatable <true|false>",
        "whether it can be earned again (default when creating: false)",
      );
  achievementLocaleOptions(
    achievementOptions(
      achievements
        .command("create")
        .description(
          "Create an achievement on the app's Game Center, or its group's, with its first locale when given (name and both descriptions). With --dry-run, prints it and how many the app has.",
        )
        .argument("<app-id>", "numeric app ID from the apps command")
        .option("--vendor-id <id>", "the identifier the game uses (required)")
        .option(
          "--reference-name <name>",
          "its name in App Store Connect (required)",
        ),
    ).option(...LOCALE_OPTION),
  )
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        createAchievementInput,
        { appId, ...options },
        createAchievement,
      );
    });
  achievementLocaleOptions(
    achievementOptions(
      achievements
        .command("set")
        .description(
          "Change an achievement's attributes, or one locale's name and descriptions (adding the locale needs all three). With --dry-run, prints the current and new values.",
        )
        .argument("<id>", "achievement id from the game-center command")
        .option("--reference-name <name>", "its name in App Store Connect")
        .option("--archived <true|false>", "archive it, or bring it back"),
    ).option(...LOCALE_OPTION),
  )
    .option(...DRY_RUN)
    .action(async (id: string, options, command: Command) => {
      await runWrite(
        command,
        setAchievementInput,
        { id, ...options },
        setAchievement,
      );
    });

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

  const VENDOR = new Option(
    "--vendor-number <number>",
    "your vendor number, from Payments and Financial Reports",
  ).env("ASC_VENDOR_NUMBER");

  program
    .command("sales")
    .description(
      "Sales and Trends summary for one day, week, month or year, aggregated: total units and proceeds, then by product type, country and product (apps and in-app purchases). Units include updates and re-downloads, which only the product type figures separate. Proceeds stay in each currency of proceeds. Needs a team key with the Admin, Finance or Sales and Reports role.",
    )
    .addOption(VENDOR)
    .addOption(
      new Option("--frequency <frequency>", "report period")
        .choices(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"])
        .default("DAILY"),
    )
    .option(
      "--date <date>",
      "YYYY-MM-DD for daily and weekly (the Sunday the week ends), YYYY-MM for monthly, YYYY for yearly; a daily report without it is the latest",
    )
    .action(async (options, command: Command) => {
      if (!requireTeamKey(command, "Sales reports need")) return;
      await run(command, salesInput, options, getSales);
    });

  program
    .command("finance")
    .description(
      "Financial report for one Apple fiscal month, aggregated like sales: units and proceeds (extended partner share) by product type, country and product. Needs a team key with the Admin or Finance role.",
    )
    .addOption(VENDOR)
    .option("--month <month>", "the fiscal month, YYYY-MM (required)")
    .option(
      "--region <code>",
      "a report region such as US or EU; ZZ is all regions consolidated",
      "ZZ",
    )
    .option("--detail", "the finance detail report (region Z1) instead")
    .action(async (options, command: Command) => {
      if (!requireTeamKey(command, "Finance reports need")) return;
      await run(command, financeInput, options, getFinance);
    });

  const analytics = program
    .command("analytics")
    .description(
      "App analytics through Apple's Analytics Reports API. Lists the app's report requests; create one with analytics request, then use analytics reports, analytics instances and analytics summary. Reading needs the Admin, Finance or Sales and Reports role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, analyticsInput, { appId }, listAnalyticsRequests);
    });

  analytics
    .command("request")
    .description(
      "Ask Apple to start generating analytics reports for an app (ongoing by default); an active request of the same kind is reused. The first reports arrive in 1 to 2 days. Needs a key with the Admin role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--one-time", "a one-time snapshot instead of ongoing reports")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        requestAnalyticsInput,
        { appId, ...options },
        requestAnalytics,
      );
    });

  analytics
    .command("reports")
    .description(
      "The reports Apple generates for an app, such as App Downloads Standard or App Sessions Standard: id, name and category. Use the id with analytics instances.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .addOption(
      new Option("--category <category>", "only this category").choices([
        ...CATEGORIES,
      ]),
    )
    .option("--name <name>", "only the report with this exact name")
    .action(async (appId: string, options, command: Command) => {
      await run(
        command,
        analyticsReportsInput,
        { appId, ...options },
        listAnalyticsReports,
      );
    });

  analytics
    .command("instances")
    .description(
      "A report's instances, one per granularity and processing date. Use the id with analytics summary.",
    )
    .argument("<report-id>", "report id from the analytics reports command")
    .addOption(
      new Option("--granularity <granularity>", "instance period")
        .choices([...GRANULARITIES])
        .default("DAILY"),
    )
    .option("--date <date>", "only this processing date, YYYY-MM-DD")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (reportId: string, options, command: Command) => {
      await run(
        command,
        analyticsInstancesInput,
        { reportId, ...options },
        listAnalyticsInstances,
      );
    });

  analytics
    .command("summary")
    .description(
      "Download one instance's files and sum its numeric columns, in total and by the --group-by columns. Prints the report's columns, so a first run without --group-by shows what to group by.",
    )
    .argument(
      "<instance-id>",
      "instance id from the analytics instances command",
    )
    .option(
      "--group-by <columns>",
      'comma-separated column names, such as "Territory,Source Type"',
    )
    .option("--top <number>", "at most this many groups, largest first", "50")
    .action(async (instanceId: string, options, command: Command) => {
      await run(
        command,
        analyticsSummaryInput,
        { instanceId, ...options },
        getAnalyticsSummary,
      );
    });

  const KEY_OUT = [
    "--key-out <path>",
    "new file for the private key (PKCS#8 PEM, readable only by you); never overwritten (required)",
  ] as const;
  const CERT_OUT = [
    "--cert-out <path>",
    "new file for the certificate (DER .cer); never overwritten (required)",
  ] as const;

  const certificates = program
    .command("certificates")
    .description(
      `Signing certificates: type, platform, serial number and expiry. ${TEAM_KEY}`,
    )
    .option(
      "--type <types>",
      "only these certificate types, comma-separated, such as DISTRIBUTION,IOS_DISTRIBUTION",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, certificatesInput, options, listCertificates);
    });

  certificates
    .command("create")
    .description(
      `Create a certificate from a new RSA 2048 private key, writing the key and the certificate to the files you name. The key is never printed. With --dry-run, checks the files and lists the existing certificates of that type. ${TEAM_KEY}`,
    )
    .addOption(
      new Option("--type <type>", "certificate type (required)").choices([
        ...CERTIFICATE_TYPES,
      ]),
    )
    .option(...KEY_OUT)
    .option(...CERT_OUT)
    .option(...COMMON_NAME)
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `certificates` also has --type, so Commander gives it the value.
      await runWrite(
        command,
        createCertificateInput,
        command.optsWithGlobals(),
        createCertificate,
      );
    });

  certificates
    .command("renew")
    .description(
      `Create a replacement for an expiring certificate: a new certificate of the same type from a new private key. The old one keeps working until it expires or is revoked. With --dry-run, prints the certificate it replaces. ${TEAM_KEY}`,
    )
    .argument(
      "<certificate-id>",
      "certificate id from the certificates command",
    )
    .option(...KEY_OUT)
    .option(...CERT_OUT)
    .option(...COMMON_NAME)
    .option(...DRY_RUN)
    .action(async (certificateId: string, options, command: Command) => {
      await runWrite(
        command,
        renewCertificateInput,
        { certificateId, ...options },
        renewCertificate,
      );
    });

  certificates
    .command("revoke")
    .description(
      `Revoke a certificate. This cannot be undone and makes every profile that includes it invalid; with --dry-run, prints the certificate and those profiles. ${TEAM_KEY}`,
    )
    .argument(
      "<certificate-id>",
      "certificate id from the certificates command",
    )
    .option(...DRY_RUN)
    .action(async (certificateId: string, options, command: Command) => {
      await runWrite(
        command,
        revokeCertificateInput,
        { certificateId, dryRun: options.dryRun },
        revokeCertificate,
      );
    });

  const profiles = program
    .command("profiles")
    .description(
      `Provisioning profiles: type, state, expiry, bundle ID, certificates and devices (up to 50 of each shown). Never prints the profile contents. ${TEAM_KEY}`,
    )
    .option(
      "--type <types>",
      "only these profile types, comma-separated, such as IOS_APP_STORE",
    )
    .option("--state <states>", "only ACTIVE or INVALID profiles")
    .option("--name <name>", "only the profile with this name")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, profilesInput, options, listProfiles);
    });

  profiles
    .command("create")
    .description(
      `Create a provisioning profile for a bundle ID and certificates (and, for development and ad hoc profiles, devices) and write it to --out. With --dry-run, prints what it would create. ${TEAM_KEY}`,
    )
    .option(
      "--name <name>",
      "the profile's name, unique in the team (required)",
    )
    .addOption(
      new Option("--type <type>", "profile type (required)").choices([
        ...PROFILE_TYPES,
      ]),
    )
    .option(
      "--bundle-id <id>",
      "bundle ID resource id from the bundle-ids command (required)",
    )
    .option(
      "--certificate <ids>",
      "certificate ids from the certificates command; repeat or comma-separate (required)",
      collectList,
    )
    .option(
      "--device <ids>",
      "device ids from the devices command, for development and ad hoc profiles; repeat or comma-separate",
      collectList,
    )
    .option(
      "--out <path>",
      "new file for the profile; never overwritten (required)",
    )
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `profiles` also has --type and --name, so Commander gives it those values.
      const options = command.optsWithGlobals();
      await runWrite(
        command,
        createProfileInput,
        { ...options, certificate: options.certificate ?? [] },
        createProfile,
      );
    });

  profiles
    .command("renew")
    .description(
      `Replace an invalid or expiring profile: deletes it and creates one with the same name, type, bundle ID, certificates and devices (or the ones you give), written to --out. With --dry-run, prints the profile it replaces and what it would create. ${TEAM_KEY}`,
    )
    .argument("<profile-id>", "profile id from the profiles command")
    .option(
      "--certificate <ids>",
      "use these certificates instead; repeat or comma-separate",
      collectList,
    )
    .option(
      "--device <ids>",
      "use these devices instead; repeat or comma-separate",
      collectList,
    )
    .option(
      "--out <path>",
      "new file for the profile; never overwritten (required)",
    )
    .option(...DRY_RUN)
    .action(async (profileId: string, options, command: Command) => {
      await runWrite(
        command,
        renewProfileInput,
        { profileId, ...options },
        renewProfile,
      );
    });

  profiles
    .command("delete")
    .description(
      `Delete a provisioning profile. This cannot be undone; with --dry-run, prints the profile. ${TEAM_KEY}`,
    )
    .argument("<profile-id>", "profile id from the profiles command")
    .option(...DRY_RUN)
    .action(async (profileId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteProfileInput,
        { profileId, dryRun: options.dryRun },
        deleteProfile,
      );
    });

  const bundleIds = program
    .command("bundle-ids")
    .description(
      `Bundle IDs (App IDs) with their capabilities. Use the id as --bundle-id in profiles create. ${TEAM_KEY}`,
    )
    .option(
      "--identifier <bundle-id>",
      "only this identifier, such as com.example.app",
    )
    .option(
      "--platform <platforms>",
      "only these platforms, such as IOS,MAC_OS",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, bundleIdsInput, options, listBundleIds);
    });

  bundleIds
    .command("create")
    .description(
      `Register a bundle ID. With --dry-run, checks that the identifier is free. ${TEAM_KEY}`,
    )
    .option(
      "--identifier <bundle-id>",
      "reverse-DNS identifier such as com.example.app (required)",
    )
    .option(
      "--name <name>",
      "a description shown on the Developer website (required)",
    )
    .addOption(
      new Option("--platform <platform>", "platform (required)").choices([
        ...BUNDLE_ID_PLATFORMS,
      ]),
    )
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `bundle-ids` also has --identifier and --platform.
      await runWrite(
        command,
        createBundleIdInput,
        command.optsWithGlobals(),
        createBundleId,
      );
    });

  bundleIds
    .command("capabilities")
    .description(
      `A bundle ID's enabled capabilities and their settings. ${TEAM_KEY}`,
    )
    .argument(
      "<bundle-id-id>",
      "bundle ID resource id from the bundle-ids command",
    )
    .action(async (bundleIdId: string, _options, command: Command) => {
      await run(
        command,
        bundleIdCapabilitiesInput,
        { bundleIdId },
        listBundleIdCapabilities,
      );
    });

  const CAPABILITY = new Option(
    "--capability <type>",
    "capability type (required)",
  ).choices([...CAPABILITY_TYPES]);

  bundleIds
    .command("enable")
    .description(
      `Turn on a capability for a bundle ID, with --setting KEY=OPTION where it has settings. Existing profiles do not pick it up until renewed. With --dry-run, prints the current capabilities. ${TEAM_KEY}`,
    )
    .argument(
      "<bundle-id-id>",
      "bundle ID resource id from the bundle-ids command",
    )
    .addOption(CAPABILITY)
    .option(
      "--setting <key=option>",
      "a setting such as ICLOUD_VERSION=XCODE_6 or APPLE_ID_AUTH_APP_CONSENT=PRIMARY_APP_CONSENT; repeatable",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (bundleIdId: string, options, command: Command) => {
      await runWrite(
        command,
        enableCapabilityInput,
        { bundleIdId, ...options },
        enableCapability,
      );
    });

  bundleIds
    .command("disable")
    .description(
      `Turn off a capability for a bundle ID. With --dry-run, prints the capability. ${TEAM_KEY}`,
    )
    .argument(
      "<bundle-id-id>",
      "bundle ID resource id from the bundle-ids command",
    )
    .addOption(CAPABILITY)
    .option(...DRY_RUN)
    .action(async (bundleIdId: string, options, command: Command) => {
      await runWrite(
        command,
        disableCapabilityInput,
        { bundleIdId, ...options },
        disableCapability,
      );
    });

  const devices = program
    .command("devices")
    .description(
      `Registered devices: name, UDID, platform, model and status. Use the id as --device in profiles create. ${TEAM_KEY}`,
    )
    .option(
      "--platform <platforms>",
      "only these platforms, such as IOS,MAC_OS",
    )
    .option("--status <statuses>", "only ENABLED or DISABLED devices")
    .option("--name <name>", "only devices with this name")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, devicesInput, options, listDevices);
    });

  devices
    .command("register")
    .description(
      `Register a device (--name and --udid) or every device in --file, skipping UDIDs already registered. Each counts against the yearly device limit and cannot be removed until the membership year renews. With --dry-run, prints what it would register. ${TEAM_KEY}`,
    )
    .option("--name <name>", "the device's name")
    .option("--udid <udid>", "the device's UDID")
    .addOption(
      new Option(
        "--platform <platform>",
        "platform, and the default for --file lines without one (default: IOS)",
      ).choices([...BUNDLE_ID_PLATFORMS]),
    )
    .option(
      "--file <path>",
      "a file with one UDID,name[,platform] per line (comma or tab separated, platform ios or mac)",
    )
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `devices` also has --name and --platform.
      await runWrite(
        command,
        registerDevicesInput,
        command.optsWithGlobals(),
        registerDevices,
      );
    });

  const STORE = [
    [
      "--git-url <url>",
      "the private git repository that holds the encrypted signing store (required)",
    ],
    ["--branch <branch>", "the store's branch (default: the repository's)"],
  ] as const;

  const signing = program
    .command("signing")
    .description(
      "Share one team's certificates, private keys and profiles through an encrypted store in a private git repository.",
    );

  signing
    .command("sync")
    .description(
      `Make the store hold a usable certificate of --type and, for each --bundle-id, a --profile-type profile signed by it, creating or renewing what is missing, invalid or expiring, then write the decrypted files to --out-dir (readable only by you). The passphrase comes from ASC_SIGNING_PASSPHRASE or --passphrase-env. --readonly never creates anything. With --dry-run, prints the plan. ${TEAM_KEY}`,
    )
    .option(...STORE[0])
    .option(...STORE[1])
    .addOption(
      new Option("--type <type>", "certificate type (required)").choices([
        ...CERTIFICATE_TYPES,
      ]),
    )
    .addOption(
      new Option("--profile-type <type>", "profile type").choices([
        ...PROFILE_TYPES,
      ]),
    )
    .option(
      "--bundle-id <identifiers>",
      "bundle identifiers such as com.example.app to keep profiles for; repeat or comma-separate",
      collectList,
    )
    .option(
      "--out-dir <path>",
      "directory for the decrypted certificate, private key and profiles",
    )
    .option(
      "--readonly",
      "never create or renew; fail if the store is not usable",
    )
    .option(
      "--renew-within-days <days>",
      "renew a certificate or profile expiring within this many days",
      "30",
    )
    .option(
      "--passphrase-env <name>",
      "environment variable holding the store passphrase",
      "ASC_SIGNING_PASSPHRASE",
    )
    .option(...COMMON_NAME)
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runWrite(command, syncSigningInput, options, syncSigning);
    });

  signing
    .command("nuke")
    .description(
      `Revoke every certificate of --type on the team, delete every profile of each --profile-type, and remove them from the store. This cannot be undone; with --dry-run, lists what it would remove. ${TEAM_KEY}`,
    )
    .option(...STORE[0])
    .option(...STORE[1])
    .addOption(
      new Option("--type <type>", "certificate type (required)").choices([
        ...CERTIFICATE_TYPES,
      ]),
    )
    .option(
      "--profile-type <types>",
      "profile types to delete too; repeat or comma-separate",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runWrite(command, nukeSigningInput, options, nukeSigning);
    });

  const KEYCHAIN = [
    "--keychain <path>",
    "the keychain file, such as ~/Library/Keychains/ci.keychain-db (required)",
  ] as const;

  signing
    .command("install")
    .description(
      "macOS only: import a certificate and its private key (from certificates create or signing sync) into a keychain, created with --create-keychain for CI, unlock it, let codesign use the key without a prompt and add it to the search list; copy profiles to Xcode's profiles directory. The keychain password comes from ASC_KEYCHAIN_PASSWORD or --password-env. With --dry-run, checks the files. Needs no App Store Connect key.",
    )
    .option(...KEYCHAIN)
    .option("--create-keychain", "create the keychain; it must not exist")
    .option(
      "--password-env <name>",
      "environment variable holding the keychain password",
      "ASC_KEYCHAIN_PASSWORD",
    )
    .option("--cert <path>", "the certificate (.cer)")
    .option("--key <path>", "its private key (PEM)")
    .option(
      "--profile <paths>",
      "provisioning profiles to install; repeat or comma-separate",
      collectList,
    )
    .option(
      "--profiles-dir <path>",
      "where to install profiles (default: ~/Library/Developer/Xcode/UserData/Provisioning Profiles)",
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(
        command,
        installSigningInput,
        options,
        installSigning,
      );
    });

  signing
    .command("uninstall")
    .description(
      "macOS only: remove a keychain, such as one made by signing install, from the search list and delete it with everything in it. It deletes whichever keychain file is named, except the login keychain. With --dry-run, prints the keychain.",
    )
    .option(...KEYCHAIN)
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(
        command,
        uninstallSigningInput,
        options,
        uninstallSigning,
      );
    });

  program
    .command("metrics")
    .description(
      "Power and performance metrics (hangs, launch time, disk writes, memory, battery and more) for an app or one build, summarised: Apple's regression and trend insights, then each metric's percentile and device datasets as version and value points.",
    )
    .argument("[app-id]", "numeric app ID from the apps command")
    .option(
      "--build <build-id>",
      "read one build's metrics instead (id from the builds command)",
    )
    .option(
      "--type <types>",
      "only these metric types, comma-separated: DISK, HANG, BATTERY, LAUNCH, MEMORY, ANIMATION, TERMINATION, STORAGE",
    )
    .option(
      "--device <types>",
      "only this device type, as Apple names it, such as iPhone15,2",
    )
    .action(async (appId: string | undefined, options, command: Command) => {
      await run(
        command,
        metricsInput,
        { appId, buildId: options.build, ...options },
        getMetrics,
      );
    });

  const diagnostics = program
    .command("diagnostics")
    .description(
      "A build's top diagnostic signatures (hangs, disk writes, launches), heaviest first. Read one signature's logs with diagnostics logs.",
    )
    .argument("<build-id>", "build id from the builds command")
    .addOption(
      new Option("--type <type>", "only this diagnostic type").choices([
        ...DIAGNOSTIC_TYPES,
      ]),
    )
    .option(...(LIMIT as [string, string, string]))
    .action(async (buildId: string, options, command: Command) => {
      await run(
        command,
        diagnosticsInput,
        { buildId, ...options },
        listDiagnostics,
      );
    });

  diagnostics
    .command("logs")
    .description(
      "A diagnostic signature's logs, summarised: each log's device, OS and app version, and per call stack the heaviest path of frames, marking the one Apple blames. --limit caps the number of logs.",
    )
    .argument("<signature-id>", "signature id from the diagnostics command")
    .action(async (signatureId: string, _options, command: Command) => {
      await run(
        command,
        diagnosticLogsInput,
        // `diagnostics` defines --limit, so Commander hands it to the parent.
        { signatureId, limit: command.parent?.opts().limit },
        getDiagnosticLogs,
      );
    });

  const xcodeCloud = program
    .command("xcode-cloud")
    .description(
      "Xcode Cloud: products, workflows, build runs and, for one run, its actions, issues, failed tests and artifacts; change a workflow, start or rerun a build. Needs a key whose role can access Xcode Cloud.",
    );

  xcodeCloud
    .command("products")
    .description(
      "Xcode Cloud products (apps and frameworks set up for Xcode Cloud) with their app. Use the id with xcode-cloud workflows.",
    )
    .option("--app <app-id>", "only the product of this app")
    .addOption(
      new Option("--type <type>", "only apps or frameworks").choices([
        "APP",
        "FRAMEWORK",
      ]),
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(
        command,
        productsInput,
        { appId: options.app, ...options },
        listProducts,
      );
    });

  const workflows = xcodeCloud
    .command("workflows")
    .description(
      "A product's workflows: enabled or not, repository, project or workspace path, last change and actions (build, test, analyze, archive).",
    )
    .argument("<product-id>", "product id from xcode-cloud products")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (productId: string, options, command: Command) => {
      await run(
        command,
        workflowsInput,
        { productId, ...options },
        listWorkflows,
      );
    });

  workflows
    .command("set")
    .description(
      "Change a workflow's name, description, project or workspace path, whether it is enabled and whether its builds are clean. With --dry-run, prints the current and new values. Needs a key whose role can edit Xcode Cloud workflows.",
    )
    .argument("<workflow-id>", "workflow id from xcode-cloud workflows")
    .option("--name <name>", "the workflow's name")
    .option("--description <text>", "the workflow's description")
    .option(
      "--project <path>",
      "the .xcodeproj or .xcworkspace to build, relative to the repository root",
    )
    .option("--enabled", "enable the workflow")
    .option("--no-enabled", "disable the workflow")
    .option("--clean", "make every build clean, without cached derived data")
    .option("--no-clean", "let builds use cached derived data")
    .option(...DRY_RUN)
    .action(async (workflowId: string, options, command: Command) => {
      await runWrite(
        command,
        setWorkflowInput,
        {
          workflowId,
          name: options.name,
          description: options.description,
          containerFilePath: options.project,
          isEnabled: options.enabled,
          clean: options.clean,
          dryRun: options.dryRun,
        },
        setWorkflow,
      );
    });

  xcodeCloud
    .command("runs")
    .description(
      "A workflow's build runs, newest first: number, progress and result, start reason, branch or tag, pull request, commit and issue counts.",
    )
    .argument("<workflow-id>", "workflow id from xcode-cloud workflows")
    .option(
      "--branch <name>",
      "only runs on this source or destination branch or tag; Apple has no such filter, so it applies to the page read",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (workflowId: string, options, command: Command) => {
      await run(command, runsInput, { workflowId, ...options }, listRuns);
    });

  xcodeCloud
    .command("run")
    .description(
      "One build run: its status, then each action with its issues (errors, warnings, analyzer warnings, test failures) and, for a test action, its failed tests.",
    )
    .argument("<run-id>", "run id from xcode-cloud runs")
    .action(async (runId: string, _options, command: Command) => {
      await run(command, runInput, { runId }, getRun);
    });

  xcodeCloud
    .command("artifacts")
    .description(
      "A build run's artifacts per action (logs, archives, result bundles): type, file name, size and a download link. Nothing is downloaded.",
    )
    .argument("<run-id>", "run id from xcode-cloud runs")
    .action(async (runId: string, _options, command: Command) => {
      await run(command, artifactsInput, { runId }, listArtifacts);
    });

  const notarize = program
    .command("notarize")
    .description(
      "Notarize Mac software distributed outside the Mac App Store through Apple's Notary API, with the same key. Needs a team key with the Admin or Developer role. Staple the ticket afterwards with xcrun stapler staple.",
    );

  notarize
    .command("submit")
    .description(
      "Upload a .zip, .pkg or .dmg for notarization and print the submission's id and status. With --dry-run, checks the file and prints its name, size and SHA-256. With --wait, waits until Apple finishes and exits 1 unless the status is Accepted; progress goes to stderr.",
    )
    .argument("<file>", "the .zip, .pkg or .dmg to notarize")
    .option("--wait", "after uploading, wait until notarization finishes")
    .option("--timeout <minutes>", "with --wait, give up after this long", "30")
    .option(
      "--interval <seconds>",
      "with --wait, time between checks, 10 to 300",
      "30",
    )
    .option(...DRY_RUN)
    .action(async (file: string, options, command: Command) => {
      if (!requireTeamKey(command, "Notarization needs")) return;
      const writeErr = stderr(command);
      let status: string | undefined;
      await runWrite(
        command,
        notarizeSubmitInput,
        { file, ...options },
        async (client, input) => {
          const result = await submitNotarization(client, input, {
            upload: notaryUpload,
            sleep,
            now,
            progress: (line) => writeErr(`${line}\n`),
          });
          if ("submission" in result && input.wait) {
            status = result.submission.status;
          }
          return result;
        },
      );
      if (status !== undefined && status !== "Accepted") {
        command.error(
          `Notarization finished as ${status}; run notarize log with the submission id for Apple's issues.`,
        );
      }
    });

  notarize
    .command("status")
    .description(
      "One submission's status (In Progress, Accepted, Invalid or Rejected), name and date.",
    )
    .argument("<submission-id>", "id from notarize submit or notarize history")
    .action(async (submissionId: string, _options, command: Command) => {
      if (!requireTeamKey(command, "Notarization needs")) return;
      await run(
        command,
        notarizeSubmissionInput,
        { submissionId },
        getSubmission,
      );
    });

  notarize
    .command("log")
    .description(
      "A finished submission's log from Apple: the outcome and every issue (severity, path, message, architecture). Read it even when notarization succeeds, for warnings.",
    )
    .argument("<submission-id>", "id from notarize submit or notarize history")
    .action(async (submissionId: string, _options, command: Command) => {
      if (!requireTeamKey(command, "Notarization needs")) return;
      await run(
        command,
        notarizeSubmissionInput,
        { submissionId },
        getSubmissionLog,
      );
    });

  notarize
    .command("history")
    .description(
      "The team's 100 most recent notarization submissions: id, name, status and date.",
    )
    .action(async (options, command: Command) => {
      if (!requireTeamKey(command, "Notarization needs")) return;
      await run(command, notarizeHistoryInput, options, listSubmissions);
    });

  program
    .command("api")
    .description(
      "Send a request to the App Store Connect API with your key and print Apple's JSON response: an escape hatch for endpoints and fields no command covers. Only paths on api.appstoreconnect.apple.com are accepted. With --dry-run, POST, PATCH and DELETE only print the request.",
    )
    .addArgument(
      new Argument("<method>", "HTTP method").choices([...API_METHODS]),
    )
    .argument(
      "<path>",
      "path such as /v1/apps, or a URL on https://api.appstoreconnect.apple.com",
    )
    .option(
      "--query <key=value>",
      "a query parameter, such as filter[platform]=IOS; repeat for more",
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option(
      "--body <file>",
      "the JSON body for POST, PATCH or DELETE, from a file, or - for stdin",
    )
    .option("--paginate", "GET only: follow links.next and join every page")
    .option(...DRY_RUN)
    .action(async (method: string, path: string, options, command: Command) => {
      let body: string | undefined;
      if (options.body !== undefined) {
        try {
          body =
            options.body === "-"
              ? await readStdin()
              : await readFile(options.body, "utf8");
        } catch {
          return command.error(
            `[invalid_input] Could not read the --body ${options.body}.`,
          );
        }
      }
      const input = { method, path, ...options, body };
      if (method === "GET") {
        await run(command, apiInput, input, apiGet);
      } else {
        // Its result holds the request body and Apple's raw response, where
        // other commands leave out passwords and secrets.
        await runWrite(command, apiInput, input, apiWrite, {
          logResult: false,
        });
      }
    });

  program
    .command("update")
    .description(
      "Update asc and aso in their checkout: git pull (fast-forward only), bun install and bun run build in the clone asc runs from. With --dry-run, prints the checkout and the steps.",
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(command, updateInput, options, (input) =>
        updateCheckout(input, runStep),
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

  /** Starts a run with `start` or `rerun`, then with --wait polls it and exits 1 unless it succeeded. */
  async function startAndWait<Schema extends z.ZodType<{ dryRun: boolean }>>(
    command: Command,
    schema: Schema,
    input: Record<string, unknown>,
    execute: (
      client: AscClient,
      input: z.output<Schema>,
    ) => Promise<{ dryRun: boolean; run?: { id: string } }>,
  ): Promise<void> {
    const writeErr = stderr(command);
    const wait = z
      .object({
        timeout: z.coerce.number().int().min(1).max(720),
        interval: z.coerce.number().int().min(10).max(300),
      })
      .safeParse(input);
    if (!wait.success) {
      command.error(`[invalid_input] ${z.prettifyError(wait.error)}`);
      return;
    }
    let status: string | undefined;
    await runWrite(command, schema, input, async (client, parsed) => {
      const result = await execute(client, parsed);
      if (result.dryRun || !input.wait || !result.run) return result;
      writeErr(`Started run ${result.run.id}; waiting for it to finish.\n`);
      const finished = await waitForRun(client, result.run.id, wait.data, {
        sleep,
        now,
        progress: (line) => writeErr(`${line}\n`),
      });
      status = finished.completionStatus ?? "unknown";
      return { ...result, run: finished };
    });
    if (status && status !== "SUCCEEDED") {
      command.error(`The run finished as ${status}.`);
    }
  }

  /** --wait, --timeout and --interval for xcode-cloud start and rerun. */
  function waitOptions(command: Command): Command {
    return command
      .option(
        "--wait",
        "after starting, wait until the run finishes; exits 1 unless it succeeded",
      )
      .option(
        "--timeout <minutes>",
        "with --wait, give up after this long, 1 to 720",
        "60",
      )
      .option(
        "--interval <seconds>",
        "with --wait, time between checks, 10 to 300",
        "30",
      );
  }

  const start = xcodeCloud
    .command("start")
    .description(
      "Start a workflow on a branch, tag or open pull request of its repository and print the new run. With --dry-run, prints the workflow and the reference it would build. Uses Xcode Cloud compute hours.",
    )
    .argument("<workflow-id>", "workflow id from xcode-cloud workflows")
    .option("--branch <name>", "build this branch")
    .option("--tag <name>", "build this tag")
    .option("--pull-request <number>", "build this open pull request")
    .option("--clean", "start a clean build, without cached derived data");
  waitOptions(start)
    .option(...DRY_RUN)
    .action(async (workflowId: string, options, command: Command) => {
      await startAndWait(
        command,
        startInput,
        { workflowId, ...options },
        startRun,
      );
    });

  const rerun = xcodeCloud
    .command("rerun")
    .description(
      "Rebuild an earlier run (same workflow and commit) and print the new run. With --dry-run, prints the run it would rebuild. Uses Xcode Cloud compute hours.",
    )
    .argument("<run-id>", "run id from xcode-cloud runs")
    .option("--clean", "start a clean build, without cached derived data");
  waitOptions(rerun)
    .option(...DRY_RUN)
    .action(async (runId: string, options, command: Command) => {
      await startAndWait(command, rerunInput, { runId, ...options }, rerunRun);
    });

  const users = program
    .command("users")
    .description(
      "Team members by last name: roles, provisioning access and the apps they can see. Emails are left out unless --emails is given. The users commands need a team key with the Admin role.",
    )
    .option(
      "--role <roles>",
      `only users with these roles, comma-separated or repeated: ${USER_ROLES.join(", ")}`,
      collectList,
    )
    .option(
      "--app <app-ids>",
      "only users who can see one of these apps, comma-separated or repeated",
      collectList,
    )
    .option("--emails", "include each user's email")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(
        command,
        usersInput,
        { ...options, roles: options.role, apps: options.app },
        listUsers,
      );
    });

  users
    .command("invite")
    .description(
      "Invite someone to the team with roles and, with --app, only those apps (without it they see all apps). With --dry-run, prints the invitation.",
    )
    .option("--email <email>", "their email address (required)")
    .option("--first-name <name>", "their first name (required)")
    .option("--last-name <name>", "their last name (required)")
    .option(
      "--role <roles>",
      "roles, comma-separated or repeated, such as APP_MANAGER (required)",
      collectList,
    )
    .option(
      "--app <app-ids>",
      "apps they can see, comma-separated or repeated",
      collectList,
    )
    .option(
      "--provisioning",
      "let them manage certificates, identifiers and profiles",
    )
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `users` also defines --role and --app, so Commander may hand them to the parent.
      const options = command.optsWithGlobals();
      await runWrite(
        command,
        inviteInput,
        {
          ...options,
          roles: options.role ?? [],
          apps: options.app ?? [],
        },
        inviteUser,
      );
    });

  users
    .command("set")
    .description(
      "Change a user's roles, visible apps or provisioning access; --role and --app replace the current lists. With --dry-run, prints the user and the change.",
    )
    .argument("<user-id>", "user id from the users command")
    .option(
      "--role <roles>",
      "the new roles, comma-separated or repeated",
      collectList,
    )
    .option(
      "--app <app-ids>",
      "the only apps they can see, comma-separated or repeated",
      collectList,
    )
    .option("--all-apps", "let them see all apps")
    .option("--provisioning", "let them manage certificates and profiles")
    .option("--no-provisioning", "stop them managing certificates and profiles")
    .option(...DRY_RUN)
    .action(async (userId: string, _options, command: Command) => {
      const options = command.optsWithGlobals();
      await runWrite(
        command,
        setUserInput,
        {
          userId,
          ...options,
          roles: options.role,
          apps: options.app ?? [],
        },
        setUser,
      );
    });

  users
    .command("remove")
    .description(
      "Remove a user from the team. This cannot be undone: they would need a new invitation. With --dry-run, prints the user.",
    )
    .argument("<user-id>", "user id from the users command")
    .option(...DRY_RUN)
    .action(async (userId: string, options, command: Command) => {
      await runWrite(
        command,
        removeUserInput,
        { userId, dryRun: options.dryRun },
        removeUser,
      );
    });

  const invitations = users
    .command("invitations")
    .description(
      "Pending invitations by last name: roles, visible apps and when each expires. Emails are left out unless --emails is given.",
    )
    .option("--role <roles>", "only invitations with these roles", collectList)
    .option(
      "--app <app-ids>",
      "only invitations that can see one of these apps",
      collectList,
    )
    .option("--emails", "include each invitation's email")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (_options, command: Command) => {
      const options = command.optsWithGlobals();
      await run(
        command,
        invitationsInput,
        {
          ...options,
          roles: options.role,
          apps: options.app,
        },
        listInvitations,
      );
    });

  invitations
    .command("cancel")
    .description(
      "Cancel a pending invitation so its link stops working. With --dry-run, prints the invitation.",
    )
    .argument("<invitation-id>", "invitation id from users invitations")
    .option(...DRY_RUN)
    .action(async (invitationId: string, options, command: Command) => {
      await runWrite(
        command,
        cancelInvitationInput,
        { invitationId, dryRun: options.dryRun },
        cancelInvitation,
      );
    });

  const sandbox = program
    .command("sandbox")
    .description(
      "Sandbox Apple Accounts for testing in-app purchases and subscriptions.",
    );

  const sandboxTesters = sandbox
    .command("testers")
    .description(
      "The team's sandbox testers: name, storefront, subscription renewal rate and whether purchases are interrupted. Emails are left out unless --emails is given.",
    )
    .option("--emails", "include each tester's account email")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, sandboxTestersInput, options, listSandboxTesters);
    });

  sandboxTesters
    .command("set")
    .description(
      "Change a sandbox tester's storefront, subscription renewal rate or interrupted purchases. With --dry-run, prints the tester and the change.",
    )
    .argument("<tester-id>", "tester id from sandbox testers")
    .option(
      "--territory <code>",
      "the storefront, a three-letter code such as USA",
    )
    .addOption(
      new Option(
        "--renewal-rate <rate>",
        "how often a monthly subscription renews",
      ).choices([...RENEWAL_RATES]),
    )
    .option("--interrupt-purchases", "interrupt purchases, to test that flow")
    .option("--no-interrupt-purchases", "stop interrupting purchases")
    .option(...DRY_RUN)
    .action(async (testerId: string, options, command: Command) => {
      await runWrite(
        command,
        setSandboxTesterInput,
        { testerId, ...options },
        setSandboxTester,
      );
    });

  sandboxTesters
    .command("clear-history")
    .description(
      "Clear sandbox testers' purchase history so they can buy non-consumables and introductory offers again. This cannot be undone. With --dry-run, prints the testers.",
    )
    .argument("<tester-ids...>", "tester ids from sandbox testers")
    .option(...DRY_RUN)
    .action(async (testerIds: string[], options, command: Command) => {
      await runWrite(
        command,
        clearHistoryInput,
        { testerIds, dryRun: options.dryRun },
        clearSandboxHistory,
      );
    });

  const EVENTS_HELP = `events, comma-separated or repeated: ${WEBHOOK_EVENTS.join(", ")}`;
  const SECRET_ENV = [
    "--secret-env <variable>",
    "read the signing secret from this environment variable",
  ] as const;
  const SECRET_OUT = [
    "--secret-out <path>",
    "generate a signing secret and write it to this new file (mode 600)",
  ] as const;

  const webhooks = program
    .command("webhooks")
    .description(
      "An app's webhooks: name, https URL, whether it is enabled and the events it gets. Signing secrets are never printed. Needs a key with the Admin or App Manager role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(command, webhooksInput, { appId, ...options }, listWebhooks);
    });

  webhooks
    .command("create")
    .description(
      "Create a webhook that App Store Connect calls on the given events. The signing secret comes from --secret-env or is generated into --secret-out, never printed. With --dry-run, prints the webhook and writes nothing.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--name <name>", "a name for the webhook (required)")
    .option("--url <url>", "the https URL to call (required)")
    .option("--event <events>", `${EVENTS_HELP} (required)`, collectList)
    .option("--disabled", "create it disabled")
    .option(...SECRET_ENV)
    .option(...SECRET_OUT)
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        createWebhookInput,
        {
          appId,
          ...options,
          events: options.event ?? [],
          enabled: !options.disabled,
        },
        (client, input) => createWebhook(client, input),
      );
    });

  webhooks
    .command("set")
    .description(
      "Change a webhook's name, URL, events (--event replaces the list) or enabled state, or rotate its signing secret. With --dry-run, prints the webhook and the change.",
    )
    .argument("<webhook-id>", "webhook id from the webhooks command")
    .option("--name <name>", "a new name")
    .option("--url <url>", "a new https URL")
    .option("--event <events>", EVENTS_HELP, collectList)
    .option("--enable", "enable it")
    .option("--disable", "disable it")
    .option(...SECRET_ENV)
    .option(...SECRET_OUT)
    .option(...DRY_RUN)
    .action(async (webhookId: string, options, command: Command) => {
      if (options.enable && options.disable) {
        command.error("[invalid_input] Give --enable or --disable, not both.");
        return;
      }
      await runWrite(
        command,
        setWebhookInput,
        {
          webhookId,
          ...options,
          events: options.event,
          enabled: options.enable ? true : options.disable ? false : undefined,
        },
        (client, input) => setWebhook(client, input),
      );
    });

  webhooks
    .command("delete")
    .description(
      "Delete a webhook; App Store Connect stops calling its URL. With --dry-run, prints the webhook.",
    )
    .argument("<webhook-id>", "webhook id from the webhooks command")
    .option(...DRY_RUN)
    .action(async (webhookId: string, options, command: Command) => {
      await runWrite(
        command,
        webhookActionInput,
        { webhookId, dryRun: options.dryRun },
        deleteWebhook,
      );
    });

  webhooks
    .command("ping")
    .description(
      "Send a test event to a webhook's URL; see the result with webhooks deliveries. With --dry-run, prints the webhook.",
    )
    .argument("<webhook-id>", "webhook id from the webhooks command")
    .option(...DRY_RUN)
    .action(async (webhookId: string, options, command: Command) => {
      await runWrite(
        command,
        webhookActionInput,
        { webhookId, dryRun: options.dryRun },
        pingWebhook,
      );
    });

  const deliveries = webhooks
    .command("deliveries")
    .description(
      "A webhook's deliveries, newest first: state, dates, event type, the HTTP status the URL answered with and the start of its response. Event payloads are left out.",
    )
    .argument("<webhook-id>", "webhook id from the webhooks command")
    .addOption(
      new Option("--state <state>", "only deliveries in this state").choices([
        "SUCCEEDED",
        "FAILED",
        "PENDING",
      ]),
    )
    .option("--since <date>", "only deliveries created at or after this date")
    .option("--until <date>", "only deliveries created before this date")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (webhookId: string, _options, command: Command) => {
      // `webhooks` also defines --limit and --cursor, so read them with the parent's.
      await run(
        command,
        deliveriesInput,
        { webhookId, ...command.optsWithGlobals() },
        listDeliveries,
      );
    });

  deliveries
    .command("redeliver")
    .description(
      "Send a delivery's event to its webhook again, as a new delivery. With --dry-run, only names the delivery.",
    )
    .argument("<delivery-id>", "delivery id from webhooks deliveries")
    .option(...DRY_RUN)
    .action(async (deliveryId: string, options, command: Command) => {
      await runWrite(
        command,
        redeliverInput,
        { deliveryId, dryRun: options.dryRun },
        redeliver,
      );
    });

  /** The options nominations create and set share. */
  function nominationOptions(command: Command) {
    const type = new Option("--type <type>", "what is nominated").choices([
      ...NOMINATION_TYPES,
    ]);
    const bool = (flag: string, description: string) =>
      new Option(`${flag} <true|false>`, description).choices([
        "true",
        "false",
      ]);
    return command
      .addOption(type)
      .option("--name <text>", "the nomination's name")
      .option(
        "--description <text>",
        "what is new and why it should be featured",
      )
      .option("--notes <text>", "notes for Apple's editors")
      .option(
        "--publish-date <date-time>",
        "when it goes live, such as 2026-12-01T00:00:00Z",
      )
      .option("--publish-end-date <date-time>", "when it stops, if it does")
      .option(
        "--device-families <families>",
        `comma-separated: ${DEVICE_FAMILIES.join(", ")}`,
      )
      .option("--locales <locales>", "comma-separated, such as en-US,ja")
      .option(
        "--supplemental-materials <urls>",
        "comma-separated links to videos or press kits",
      )
      .option(
        "--events <ids>",
        "comma-separated in-app event ids from the events command",
      )
      .addOption(
        bool("--has-in-app-events", "whether in-app events go with it"),
      )
      .addOption(
        bool(
          "--launch-in-select-markets-first",
          "whether it launches in some markets first",
        ),
      )
      .addOption(bool("--pre-order", "whether it is on pre-order"))
      .option(...DRY_RUN);
  }

  /** Commander's option names to the API's. */
  const nominationFields = ({
    publishDate,
    supplementalMaterials,
    preOrder,
    ...rest
  }: Record<string, unknown>) => ({
    ...rest,
    publishStartDate: publishDate,
    supplementalMaterialsUris: supplementalMaterials,
    preOrderEnabled: preOrder,
  });

  const nominations = program
    .command("nominations")
    .description(
      "The team's featuring nominations, latest change first: name, type, state, publish dates, device families, locales, apps and in-app events. Commands that change anything need a key with the Admin, App Manager or Marketing role.",
    )
    .option(
      "--app <app-id>",
      "only nominations for this app; repeatable",
      collectList,
    )
    .option(
      "--state <states>",
      "comma-separated: DRAFT, SUBMITTED, ARCHIVED (default DRAFT,SUBMITTED); one request per state, --limit applies to each, and --cursor needs a single state",
    )
    .option("--type <types>", `comma-separated: ${NOMINATION_TYPES.join(", ")}`)
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, nominationsInput, options, listNominations);
    });

  nominationOptions(
    nominations
      .command("create")
      .description(
        "Create a draft nomination for one or more apps; send it with nominations submit. With --dry-run, prints the nomination and the apps it names.",
      )
      .option(
        "--app <app-id>",
        "the app nominated; repeat or comma-separate for more (required)",
        collectList,
      ),
  ).action(async (_options, command: Command) => {
    await runWrite(
      command,
      createNominationInput,
      // `nominations` also defines --app and --type, so read them with the parent's.
      nominationFields(command.optsWithGlobals()),
      createNomination,
    );
  });

  nominationOptions(
    nominations
      .command("set")
      .description(
        "Change a draft nomination's fields; --events replaces its in-app events. With --dry-run, prints the nomination and the new values.",
      )
      .argument(
        "<nomination-id>",
        "nomination id from the nominations command",
      ),
  ).action(async (nominationId: string, _options, command: Command) => {
    await runWrite(
      command,
      setNominationInput,
      { nominationId, ...nominationFields(command.optsWithGlobals()) },
      setNomination,
    );
  });

  nominations
    .command("submit")
    .description(
      "Send a draft nomination to Apple. Refuses one whose publish date has passed. With --dry-run, prints the nomination.",
    )
    .argument("<nomination-id>", "nomination id from the nominations command")
    .option(...DRY_RUN)
    .action(async (nominationId: string, options, command: Command) => {
      await runWrite(
        command,
        submitNominationInput,
        { nominationId, dryRun: options.dryRun },
        submitNomination,
      );
    });

  const backgroundAssets = program
    .command("background-assets")
    .description(
      "An app's Apple-hosted background asset packs: identifier, size, and each pack's newest versions with their state and TestFlight and App Store release states.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--archived", "include archived packs")
    .option("--versions <number>", "versions to show per pack, 1 to 50", "5")
    .action(async (appId: string, options, command: Command) => {
      await run(
        command,
        backgroundAssetsInput,
        { appId, ...options },
        listBackgroundAssets,
      );
    });

  backgroundAssets
    .command("upload")
    .description(
      "Upload a new version of an asset pack: Apple numbers the version, the archive (and --manifest, if given) is sent in the parts Apple lists, then Apple processes it; follow it with background-assets wait. With --dry-run, prints the pack, its newest version and the files.",
    )
    .argument(
      "<asset-pack-id>",
      "asset pack id from the background-assets command",
    )
    .option("--file <path>", "the asset pack archive (required)")
    .option("--manifest <path>", "the asset pack's manifest, if it has one")
    .option(...DRY_RUN)
    .action(async (packId: string, options, command: Command) => {
      await runWrite(
        command,
        uploadBackgroundAssetInput,
        { packId, ...options },
        uploadBackgroundAsset,
      );
    });

  backgroundAssets
    .command("wait")
    .description(
      "Wait until Apple finishes processing an asset pack version, then print it. Exits 0 when it is COMPLETE and 1 when it FAILED; progress goes to stderr.",
    )
    .argument(
      "<version-id>",
      "version id from the background-assets command or upload",
    )
    .option("--timeout <minutes>", "give up after this long, 1 to 180", "30")
    .option(
      "--interval <seconds>",
      "time between checks, 10 to 300; a rate limit backs off further",
      "30",
    )
    .action(async (versionId: string, options, command: Command) => {
      const writeErr = stderr(command);
      const version = await run(
        command,
        waitBackgroundAssetInput,
        { versionId, ...options },
        (client, input) =>
          waitForBackgroundAsset(client, input, {
            sleep,
            now,
            progress: (line) => writeErr(`${line}\n`),
          }),
      );
      if (version.state !== "COMPLETE") {
        command.error(
          `Asset pack version ${version.version} finished processing as ${version.state}.`,
        );
      }
    });

  const appClips = program
    .command("app-clips")
    .description(
      "An app's App Clips: bundle ID, each default experience with its action, locales (subtitle and header image), release version and App Review invocation URLs, and each advanced experience with its URL, status, place status, action, category, language and card. Commands that change anything need a key with the Admin or App Manager role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, appClipsInput, { appId }, listAppClips);
    });

  const action = () =>
    new Option("--action <action>", "the App Clip card's button").choices([
      ...APP_CLIP_ACTIONS,
    ]);
  const poweredBy = () =>
    new Option(
      "--powered-by <true|false>",
      "whether the card says it is powered by the app",
    ).choices(["true", "false"]);
  const category = () =>
    new Option(
      "--business-category <category>",
      "the business the experience is for",
    ).choices([...BUSINESS_CATEGORIES]);
  const language = (description: string) =>
    new Option("--default-language <language>", description).choices([
      ...LANGUAGES,
    ]);

  appClips
    .command("default")
    .description("An App Clip's default experience.")
    .command("set")
    .description(
      "Change a default experience's --action, or one locale's --subtitle, adding the locale when it has none. With --dry-run, prints the experience and the new values.",
    )
    .argument(
      "<experience-id>",
      "default experience id from the app-clips command",
    )
    .option("--locale <locale>", "the locale of --subtitle, such as en-US")
    .option(
      "--subtitle <text>",
      "the App Clip card's subtitle, up to 56 characters",
    )
    .addOption(action())
    .option(...DRY_RUN)
    .action(async (experienceId: string, options, command: Command) => {
      await runWrite(
        command,
        setDefaultInput,
        { experienceId, ...options },
        setDefaultExperience,
      );
    });

  appClips
    .command("header-image")
    .description("A default experience's App Clip card header image.")
    .command("upload")
    .description(
      "Upload one locale's App Clip card header image (PNG or JPEG), replacing the one it has: the old image is deleted, the new one reserved, sent in the parts Apple lists and committed. With --dry-run, prints the file and the image it replaces.",
    )
    .argument(
      "<experience-id>",
      "default experience id from the app-clips command",
    )
    .option("--locale <locale>", "the locale, such as en-US (required)")
    .option("--file <path>", "the image (required)")
    .option(...DRY_RUN)
    .action(async (experienceId: string, options, command: Command) => {
      await runWrite(
        command,
        headerImageInput,
        { experienceId, ...options },
        uploadHeaderImage,
      );
    });

  appClips
    .command("review-detail")
    .description("The App Review details of a default experience.")
    .command("set")
    .description(
      "Set the invocation URLs App Review opens to try a default experience, replacing the current ones. With --dry-run, prints the current and new URLs.",
    )
    .argument(
      "<experience-id>",
      "default experience id from the app-clips command",
    )
    .option(
      "--invocation-url <urls>",
      "a URL that opens the App Clip; repeat or comma-separate for more (required)",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (experienceId: string, options, command: Command) => {
      await runWrite(
        command,
        reviewDetailInput,
        {
          experienceId,
          invocationUrls: options.invocationUrl,
          dryRun: options.dryRun,
        },
        setReviewDetail,
      );
    });

  const advanced = appClips
    .command("advanced")
    .description("An App Clip's advanced experiences, each tied to a URL.");

  advanced
    .command("create")
    .description(
      "Create an advanced experience for a URL, with its card's title and subtitle in the default language and its header image, which is uploaded first. With --dry-run, prints the experience and the image.",
    )
    .argument("<app-clip-id>", "App Clip id from the app-clips command")
    .option("--link <url>", "the URL that invokes the App Clip (required)")
    .addOption(language("the card's language (required)"))
    .option(
      "--title <text>",
      "the card's title, up to 30 characters (required)",
    )
    .option(
      "--subtitle <text>",
      "the card's subtitle, up to 56 characters (required)",
    )
    .option("--image <path>", "the card's header image, PNG or JPEG (required)")
    .addOption(action())
    .addOption(category())
    .addOption(poweredBy())
    .option(...DRY_RUN)
    .action(async (appClipId: string, options, command: Command) => {
      await runWrite(
        command,
        createAdvancedInput,
        { appClipId, ...options },
        createAdvancedExperience,
      );
    });

  advanced
    .command("set")
    .description(
      "Change an advanced experience's action, business category, default language or powered-by flag; its URL cannot change. With --dry-run, prints the experience and the new values.",
    )
    .argument(
      "<experience-id>",
      "advanced experience id from the app-clips command",
    )
    .addOption(action())
    .addOption(category())
    .addOption(language("the card's language"))
    .addOption(poweredBy())
    .option(...DRY_RUN)
    .action(async (experienceId: string, options, command: Command) => {
      await runWrite(
        command,
        setAdvancedInput,
        { experienceId, ...options },
        setAdvancedExperience,
      );
    });

  advanced
    .command("remove")
    .description(
      "Remove an advanced experience (Apple marks it removed). With --dry-run, prints the experience.",
    )
    .argument(
      "<experience-id>",
      "advanced experience id from the app-clips command",
    )
    .option(...DRY_RUN)
    .action(async (experienceId: string, options, command: Command) => {
      await runWrite(
        command,
        removeAdvancedInput,
        { experienceId, dryRun: options.dryRun },
        removeAdvancedExperience,
      );
    });

  const ELIGIBILITY =
    "Only for accounts with Apple's EU alternative distribution entitlement and a key with the Admin or Account Holder role; otherwise Apple refuses with a [permission] error.";

  const altDistribution = program
    .command("alt-distribution")
    .description(
      `EU alternative distribution: keys, the packages Apple builds for a version, and an alternative marketplace's search details and webhooks. ${ELIGIBILITY}`,
    );

  const altKeys = altDistribution
    .command("keys")
    .description(
      "Alternative distribution keys: the account's, or one app's with --app. Prints ids and a fingerprint, never the public key; use keys export to write it to a file.",
    )
    .option("--app <app-id>", "only this app's key")
    .addOption(
      new Option("--scope <scope>", "only app keys or account keys").choices([
        "app",
        "account",
      ]),
    )
    .option(...(LIMIT as [string, string, string]))
    .action(async (options, command: Command) => {
      await run(
        command,
        keysInput,
        { appId: options.app, ...options },
        listKeys,
      );
    });

  altKeys
    .command("export")
    .description("Write a key's public key to a new file; it is never printed.")
    .argument("<key-id>", "key id from alt-distribution keys")
    .option("--out <path>", "new file for the public key; never overwritten")
    .action(async (keyId: string, options, command: Command) => {
      await run(command, exportKeyInput, { keyId, ...options }, exportKey);
    });

  altKeys
    .command("create")
    .description(
      "Add an alternative distribution key from a public key file, for the account or, with --app, for one app. With --dry-run, prints the key's fingerprint and the existing keys.",
    )
    .option(
      "--public-key-file <path>",
      "file holding the public key (required)",
    )
    .option("--app <app-id>", "add the key to this app")
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `keys` also has --app, so Commander gives it the value.
      const options = command.optsWithGlobals();
      await runWrite(
        command,
        createKeyInput,
        { appId: options.app, ...options },
        createKey,
      );
    });

  altKeys
    .command("delete")
    .description(
      "Delete an alternative distribution key. With --dry-run, prints the key's id and fingerprint.",
    )
    .argument("<key-id>", "key id from alt-distribution keys")
    .option(...DRY_RUN)
    .action(async (keyId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteKeyInput,
        { keyId, dryRun: options.dryRun },
        deleteKey,
      );
    });

  const altPackage = altDistribution
    .command("package")
    .description(
      "The alternative distribution package of an App Store version and its versions: state, checksums and when their download expires. Download URLs are never printed.",
    )
    .argument("<version-id>", "version id from the versions command")
    .action(async (versionId: string, _options, command: Command) => {
      await run(command, packageInput, { versionId }, getPackage);
    });

  altPackage
    .command("request")
    .description(
      "Ask Apple to build the alternative distribution package for an App Store version. With --dry-run, checks the version has none yet.",
    )
    .argument("<version-id>", "version id from the versions command")
    .option(...DRY_RUN)
    .action(async (versionId: string, options, command: Command) => {
      await runWrite(
        command,
        requestPackageInput,
        { versionId, dryRun: options.dryRun },
        requestPackage,
      );
    });

  altDistribution
    .command("package-versions")
    .description(
      "A package's versions with their variants and deltas: version, state, checksum and download expiry. Download URLs and key blobs are never printed; use alt-distribution download.",
    )
    .argument("<package-id>", "package id from alt-distribution package")
    .addOption(
      new Option("--state <state>", "only this state").choices([
        "COMPLETED",
        "REPLACED",
      ]),
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (packageId: string, options, command: Command) => {
      await run(
        command,
        packageVersionsInput,
        { packageId, ...options },
        listPackageVersions,
      );
    });

  altDistribution
    .command("download")
    .description(
      "Download a package version, or one of its variants or deltas, to a new file through Apple's signed URL, which is never printed. A variant's or delta's key blob goes to --key-blob-out.",
    )
    .argument(
      "<package-version-id>",
      "package version id from alt-distribution package-versions",
    )
    .option("--variant <id>", "download this variant of the version")
    .option("--delta <id>", "download this delta of the version")
    .option("--out <path>", "new file for the package; never overwritten")
    .option(
      "--key-blob-out <path>",
      "new file for the variant's or delta's key blob",
    )
    .action(async (packageVersionId: string, options, command: Command) => {
      await run(
        command,
        downloadInput,
        { packageVersionId, ...options },
        downloadPackage,
      );
    });

  const marketplace = altDistribution
    .command("marketplace")
    .description(
      "An app's alternative marketplace search details: its catalog URL.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, marketplaceInput, { appId }, getMarketplace);
    });

  marketplace
    .command("set")
    .description(
      "Set an app's marketplace catalog URL, creating its search details if there are none. With --dry-run, prints the change.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option("--catalog-url <url>", "the catalog's https:// URL (required)")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        setMarketplaceInput,
        { appId, ...options },
        setMarketplace,
      );
    });

  marketplace
    .command("delete")
    .description(
      "Remove an app's marketplace search details. With --dry-run, prints them.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(...DRY_RUN)
    .action(async (appId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteMarketplaceInput,
        { appId, dryRun: options.dryRun },
        deleteMarketplace,
      );
    });

  const marketplaceWebhooks = altDistribution
    .command("webhooks")
    .description("The marketplace's webhooks: id and endpoint URL.")
    .option(...(LIMIT as [string, string, string]))
    .action(async (options, command: Command) => {
      await run(
        command,
        marketplaceWebhooksInput,
        options,
        listMarketplaceWebhooks,
      );
    });

  marketplaceWebhooks
    .command("create")
    .description(
      "Add a marketplace webhook. The secret is read from --secret-file and never printed. With --dry-run, prints the endpoint.",
    )
    .option("--endpoint-url <url>", "the webhook's https:// URL (required)")
    .option("--secret-file <path>", "file holding the secret (required)")
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runWrite(
        command,
        createMarketplaceWebhookInput,
        options,
        createMarketplaceWebhook,
      );
    });

  marketplaceWebhooks
    .command("set")
    .description(
      "Change a marketplace webhook's endpoint URL or secret. With --dry-run, prints the change.",
    )
    .argument("<webhook-id>", "webhook id from alt-distribution webhooks")
    .option("--endpoint-url <url>", "the new https:// URL")
    .option("--secret-file <path>", "file holding the new secret")
    .option(...DRY_RUN)
    .action(async (webhookId: string, options, command: Command) => {
      await runWrite(
        command,
        setMarketplaceWebhookInput,
        { webhookId, ...options },
        setMarketplaceWebhook,
      );
    });

  marketplaceWebhooks
    .command("delete")
    .description("Delete a marketplace webhook. With --dry-run, prints it.")
    .argument("<webhook-id>", "webhook id from alt-distribution webhooks")
    .option(...DRY_RUN)
    .action(async (webhookId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteMarketplaceWebhookInput,
        { webhookId, dryRun: options.dryRun },
        deleteMarketplaceWebhook,
      );
    });

  return program;
}

/** Everything on stdin, for --body -. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
