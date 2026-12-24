import { Command, Option } from "commander";
import * as z from "zod";
import type { AscClient } from "../asc/client.ts";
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
} from "../commands/xcode-cloud.ts";
import { type CliContext, stderr } from "./context.ts";
import { CURSOR, DRY_RUN, LIMIT } from "./options.ts";

export function registerXcodeCloud(
  program: Command,
  { run, runWrite, sleep, now }: CliContext,
): void {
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
}
