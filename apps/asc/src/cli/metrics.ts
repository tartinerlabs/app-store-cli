import { Command, Option } from "commander";
import {
  DIAGNOSTIC_TYPES,
  diagnosticLogsInput,
  diagnosticsInput,
  getDiagnosticLogs,
  getMetrics,
  listDiagnostics,
  metricsInput,
} from "../commands/metrics.ts";
import type { CliContext } from "./context.ts";
import { LIMIT } from "./options.ts";

export function registerMetrics(program: Command, { run }: CliContext): void {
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
}
