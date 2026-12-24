import { Command } from "commander";
import {
  ageRatingInput,
  getAgeRating,
  setAgeRating,
  setAgeRatingInput,
} from "../commands/age-rating.ts";
import type { CliContext } from "./context.ts";
import { DRY_RUN } from "./options.ts";

export function registerAgeRating(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  const ageRating = program
    .command("age-rating")
    .description(
      "Each app info's state, App Store age rating and age rating declaration, with every answer App Store Connect returns. Apple changes the questions over time, so this lists the current ones.",
    )
    .argument("<app-id>", "numeric app ID from the apps command")
    .action(async (appId: string, _options, command: Command) => {
      await run(command, ageRatingInput, { appId }, getAgeRating);
    });

  ageRating
    .command("set")
    .description(
      "Change answers in an app info's age rating declaration, such as --answer gambling=false --answer violenceRealistic=INFREQUENT. Names are those the age-rating command lists; Apple checks the values. Only an app info being prepared or rejected accepts changes. With --dry-run, prints the current and new answers. Needs a key with the App Manager role.",
    )
    .argument("<app-info-id>", "app info id from the age-rating command")
    .option(
      "--answer <name=value>",
      "one answer, repeated for more",
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option(...DRY_RUN)
    .action(async (appInfoId: string, options, command: Command) => {
      await runWrite(
        command,
        setAgeRatingInput,
        { appInfoId, answers: options.answer ?? [], dryRun: options.dryRun },
        setAgeRating,
      );
    });
}
