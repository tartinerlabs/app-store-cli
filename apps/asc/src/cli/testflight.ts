import { Command, Option } from "commander";
import {
  betaInfoInput,
  betaReviewInput,
  getBetaInfo,
  getBetaReview,
  notifyInput,
  notifyTesters,
  setBetaInfo,
  setBetaInfoInput,
  setBetaReviewDetails,
  setBetaReviewDetailsInput,
  submitBetaReview,
  submitBetaReviewInput,
} from "../commands/testflight-review.ts";
import {
  addBuildInput,
  addBuildToGroup,
  addTesters,
  addTestersInput,
  betaFeedbackInput,
  betaGroupsInput,
  betaTestersInput,
  createGroup,
  createGroupInput,
  deleteGroup,
  deleteGroupInput,
  exportTesters,
  exportTestersInput,
  FEEDBACK_TYPES,
  importTesters,
  importTestersInput,
  listBetaFeedback,
  listBetaGroups,
  listBetaTesters,
  notesInput,
  removeTesters,
  removeTestersInput,
  setBuildNotes,
  setGroup,
  setGroupInput,
} from "../commands/testflight.ts";
import { type CliContext, readBody } from "./context.ts";
import { collectList, CURSOR, DRY_RUN, LIMIT } from "./options.ts";

/** The one group a --group option names; the option collects, so more than one is an error. */
function oneGroup(command: Command, groups: string[] | undefined) {
  if (groups && groups.length > 1) {
    return command.error("[invalid_input] Give one --group.");
  }
  return groups?.[0];
}

export function registerTestflight(
  program: Command,
  { run, runWrite }: CliContext,
): void {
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
}
