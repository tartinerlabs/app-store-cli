import { Command, Option } from "commander";
import {
  financeInput,
  getFinance,
  getSales,
  salesInput,
} from "../commands/sales.ts";
import type { CliContext } from "./context.ts";

export function registerSales(
  program: Command,
  { run, requireTeamKey }: CliContext,
): void {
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
      if (!(await requireTeamKey(command, "Sales reports need"))) return;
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
      if (!(await requireTeamKey(command, "Finance reports need"))) return;
      await run(command, financeInput, options, getFinance);
    });
}
