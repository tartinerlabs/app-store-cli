import { Command, Option } from "commander";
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
} from "../commands/analytics.ts";
import type { CliContext } from "./context.ts";
import { CURSOR, DRY_RUN, LIMIT } from "./options.ts";

export function registerAnalytics(
  program: Command,
  { run, runWrite }: CliContext,
): void {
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
}
