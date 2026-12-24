import { Argument, Command, Option } from "commander";
import {
  attachBuild,
  attachBuildInput,
  cancelReview,
  cancelReviewInput,
  PHASED_RELEASE_ACTIONS,
  phasedReleaseInput,
  releaseVersion,
  releaseVersionInput,
  setPhasedRelease,
  submitVersion,
  submitVersionInput,
} from "../commands/release.ts";
import { checkInput, checkVersion } from "../commands/version-check.ts";
import {
  createVersion,
  createVersionInput,
  listVersions,
  RELEASE_TYPES,
  setVersion,
  setVersionInput,
  versionsInput,
} from "../commands/versions.ts";
import { PLATFORMS } from "../schemas/common.ts";
import type { CliContext } from "./context.ts";
import { CURSOR, DRY_RUN, LIMIT } from "./options.ts";

export function registerVersions(
  program: Command,
  { run, runWrite, now, fetchUrl }: CliContext,
): void {
  const versions = program
    .command("versions")
    .description(
      "App Store versions of an app, newest first: version string, platform, state, release type and date, and the attached build number.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .addOption(
      new Option("--platform <platform>", "only this platform").choices([
        "IOS",
        "MAC_OS",
        "TV_OS",
        "VISION_OS",
      ]),
    )
    .option(
      "--state <states>",
      "only these states, comma-separated, such as IN_REVIEW,REJECTED",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (appId: string, options, command: Command) => {
      await run(command, versionsInput, { appId, ...options }, listVersions);
    });

  versions
    .command("attach-build")
    .description(
      "Attach a build to a version being prepared or rejected. Refuses a build of another app or platform, or one that is expired or not VALID. With --dry-run, prints the version, its current build and the new one. Needs a key with the Admin or App Manager role.",
    )
    .argument("<version-id>", "version id from the versions command")
    .argument("<build-id>", "build id from the builds command")
    .option(...DRY_RUN)
    .action(
      async (versionId: string, buildId: string, options, command: Command) => {
        await runWrite(
          command,
          attachBuildInput,
          { versionId, buildId, dryRun: options.dryRun },
          attachBuild,
        );
      },
    );

  versions
    .command("submit")
    .description(
      "Submit a version for App Review on its own. Refuses a version that is not being prepared or rejected, has no VALID build or an unanswered export compliance question, is already submitted, or has unanswered age rating or accessibility questions, and when the app has a review submission being prepared with other items unless --with-draft-items. With --dry-run, prints the app, version, build and the submission it would use. Needs a key with the Admin or App Manager role.",
    )
    .argument("<version-id>", "version id from the versions command")
    .option(
      "--with-draft-items",
      "add the version to the app's review submission being prepared even when it holds other items, and submit them all for review",
    )
    .option(...DRY_RUN)
    .action(async (versionId: string, options, command: Command) => {
      await runWrite(
        command,
        submitVersionInput,
        {
          versionId,
          withDraftItems: options.withDraftItems ?? false,
          dryRun: options.dryRun,
        },
        submitVersion,
      );
    });

  versions
    .command("cancel-review")
    .description(
      "Cancel the review submission of a version waiting for or in review, returning the version to an editable state; it loses its place in the review queue. Refuses when the submission holds other items. With --dry-run, prints the app, version and submission. Needs a key with the Admin or App Manager role.",
    )
    .argument("<version-id>", "version id from the versions command")
    .option(...DRY_RUN)
    .action(async (versionId: string, options, command: Command) => {
      await runWrite(
        command,
        cancelReviewInput,
        { versionId, dryRun: options.dryRun },
        cancelReview,
      );
    });

  versions
    .command("release")
    .description(
      "Release a version that App Review approved and that is PENDING_DEVELOPER_RELEASE; with a phased release, it starts the rollout. With --dry-run, prints the app and version. Needs a key with the Admin or App Manager role.",
    )
    .argument("<version-id>", "version id from the versions command")
    .option(...DRY_RUN)
    .action(async (versionId: string, options, command: Command) => {
      await runWrite(
        command,
        releaseVersionInput,
        { versionId, dryRun: options.dryRun },
        releaseVersion,
      );
    });

  versions
    .command("phased-release")
    .description(
      "Pause, resume or complete a version's phased release; complete releases it to every user at once. With --dry-run, prints the app, version and phased release. Needs a key with the Admin or App Manager role.",
    )
    .argument("<version-id>", "version id from the versions command")
    .addArgument(
      new Argument("<action>", "what to do").choices(PHASED_RELEASE_ACTIONS),
    )
    .option(...DRY_RUN)
    .action(
      async (versionId: string, action: string, options, command: Command) => {
        await runWrite(
          command,
          phasedReleaseInput,
          { versionId, action, dryRun: options.dryRun },
          setPhasedRelease,
        );
      },
    );

  versions
    .command("check")
    .description(
      "Report whether a version is ready to submit for App Review, changing nothing: its state, build and export compliance, open review submission, required metadata and app info per locale, screenshots per locale, age rating, accessibility declarations, App Review details, pricing and availability. Lists under blocking what to fix and exits 1 when anything blocks submission. It also checks the primary category, the content rights declaration and the metadata lint; --no-url-check makes the lint skip requests to the listing's URLs.",
    )
    .argument("<version-id>", "version id from the versions command")
    .option("--no-url-check", "skip requests to the listing's URLs")
    .action(async (versionId: string, options, command: Command) => {
      const report = await run(
        command,
        checkInput,
        { versionId, checkUrls: options.urlCheck },
        (client, parsed) =>
          checkVersion(client, parsed, { fetch: fetchUrl, now }),
      );
      if (!report.ready) {
        command.error(
          `[invalid_input] Version ${report.version.version} is not ready to submit: ${report.blocking.length} problem(s), listed under "blocking".`,
        );
      }
    });

  versions
    .command("create")
    .description(
      "Create the next App Store version of an app. Refuses a version string the app already has on that platform. --copy-from copies another version's localized description, keywords, promotional text and URLs (not What's New) into the new one, one request per locale. With --dry-run, prints the version and what would be copied. Needs a key with the App Manager role.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .option(
      "--app-version <version>",
      "the version string, such as 2.5.0 (required)",
    )
    .addOption(
      new Option(
        "--platform <platform>",
        "the platform (default: IOS)",
      ).choices(PLATFORMS),
    )
    .option(
      "--copy-from <version-id>",
      "copy the localized metadata of this version, from the versions command",
    )
    .option(
      "--copyright <text>",
      "the copyright line, such as 2026 Example Ltd",
    )
    .addOption(
      new Option("--release-type <type>", "when to release it").choices(
        RELEASE_TYPES,
      ),
    )
    .option(
      "--release-date <date>",
      "earliest release date for SCHEDULED, such as 2026-12-01T09:00:00Z",
    )
    .option(...DRY_RUN)
    .action(async (appId: string, _options, command: Command) => {
      // The parent versions command also defines --platform.
      const options = command.optsWithGlobals();
      await runWrite(
        command,
        createVersionInput,
        {
          appId,
          version: options.appVersion,
          platform: options.platform,
          copyFrom: options.copyFrom,
          copyright: options.copyright,
          releaseType: options.releaseType,
          releaseDate: options.releaseDate,
          dryRun: options.dryRun,
        },
        createVersion,
      );
    });

  versions
    .command("set")
    .description(
      "Change a version's release type (MANUAL, AFTER_APPROVAL or SCHEDULED), scheduled release date or copyright. Only a version being prepared or rejected accepts changes. With --dry-run, prints the current and new values. Needs a key with the App Manager role.",
    )
    .argument("<version-id>", "version id from the versions command")
    .addOption(
      new Option("--release-type <type>", "when to release it").choices(
        RELEASE_TYPES,
      ),
    )
    .option(
      "--release-date <date>",
      "earliest release date for SCHEDULED, such as 2026-12-01T09:00:00Z",
    )
    .option("--copyright <text>", "the copyright line")
    .option(...DRY_RUN)
    .action(async (versionId: string, options, command: Command) => {
      await runWrite(
        command,
        setVersionInput,
        { versionId, ...options },
        setVersion,
      );
    });
}
