import { Command, Option } from "commander";
import { buildUploadInput, uploadBuild } from "../commands/build-upload.ts";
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
} from "../commands/builds.ts";
import { PLATFORMS } from "../schemas/common.ts";
import { type CliContext, stderr } from "./context.ts";
import { CURSOR, DRY_RUN, LIMIT } from "./options.ts";

export function registerBuilds(
  program: Command,
  { run, runWrite, sleep, now }: CliContext,
): void {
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
}
