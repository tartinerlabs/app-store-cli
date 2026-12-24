import { Command, Option } from "commander";
import {
  clearHistoryInput,
  clearSandboxHistory,
  listSandboxTesters,
  RENEWAL_RATES,
  sandboxTestersInput,
  setSandboxTester,
  setSandboxTesterInput,
} from "../commands/sandbox.ts";
import type { CliContext } from "./context.ts";
import { CURSOR, DRY_RUN, LIMIT } from "./options.ts";

export function registerSandbox(
  program: Command,
  { run, runWrite }: CliContext,
): void {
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
}
