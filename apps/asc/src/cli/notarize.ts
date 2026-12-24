import { Command } from "commander";
import {
  getSubmission,
  getSubmissionLog,
  listSubmissions,
  notarizeHistoryInput,
  notarizeSubmissionInput,
  notarizeSubmitInput,
  submitNotarization,
} from "../commands/notarize.ts";
import { type CliContext, stderr } from "./context.ts";
import { DRY_RUN } from "./options.ts";

export function registerNotarize(
  program: Command,
  { run, runWrite, requireTeamKey, sleep, now, notaryUpload }: CliContext,
): void {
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
      if (!(await requireTeamKey(command, "Notarization needs"))) return;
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
      if (!(await requireTeamKey(command, "Notarization needs"))) return;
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
      if (!(await requireTeamKey(command, "Notarization needs"))) return;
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
      if (!(await requireTeamKey(command, "Notarization needs"))) return;
      await run(command, notarizeHistoryInput, options, listSubmissions);
    });
}
