import { appendFile } from "node:fs/promises";
import * as z from "zod";
import {
  type AppStoreClient,
  MAX_RESULTS,
  type StoreApp,
} from "../appstore/client.ts";
import {
  appIdSchema,
  countrySchema,
  filePathSchema,
  termSchema,
} from "../schemas/common.ts";
import { IncompleteRunError, StateFileError } from "../utils/errors.ts";

// Searches are spaced 3s apart, so 50 take about 2.5 minutes.
const MAX_SEARCHES = 50;
const TOP_APPS = 3;

const unique = <T>(items: T[]) => [...new Set(items)];

export const ranksSchema = z
  .object({
    terms: z
      .array(termSchema)
      .min(1, {
        message: "Give search terms, or a --terms-file that has some.",
      })
      .transform(unique),
    appId: appIdSchema,
    countries: z
      .string()
      .transform((list) => list.split(","))
      .pipe(z.array(countrySchema))
      .transform(unique),
    history: filePathSchema.optional(),
  })
  .refine(
    ({ terms, countries }) => terms.length * countries.length <= MAX_SEARCHES,
    {
      error: ({ input }) => {
        const { terms, countries } = input as Record<string, unknown[]>;
        return `One run makes ${MAX_SEARCHES} searches at most, and ${terms?.length} terms in ${countries?.length} countries is more. Split it into several runs.`;
      },
    },
  );

export type RanksInput = z.infer<typeof ranksSchema>;

/** One line of the history file. */
interface HistoryEntry {
  checkedAt: string;
  country: string;
  appId: number;
  term: string;
  rank: number | null;
  /** Missing, like `top`, from lines written before they were saved. */
  resultCount?: number;
  top?: StoreApp[];
}

interface RankResult {
  term: string;
  rank: number | null;
  previousRank?: number | null;
  change?: number | null;
  resultCount: number;
  top: StoreApp[];
}

function isEntry(value: unknown): value is HistoryEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.term === "string" &&
    typeof entry.country === "string" &&
    typeof entry.appId === "number" &&
    (typeof entry.rank === "number" || entry.rank === null)
  );
}

/** The search terms in a file, one on each line. */
export async function readTerms(path: string): Promise<string[]> {
  const text = await Bun.file(path).text();
  return text.split(/\r?\n/).filter((line) => line.trim() !== "");
}

/** Names a term in one storefront, however it is capitalised. */
const rankKey = (country: string, term: string) =>
  `${country} ${term.toLocaleLowerCase()}`;

/** This app's latest rank for each `rankKey`, from a JSON Lines history file. */
async function previousRanks(
  path: string,
  appId: number,
): Promise<Map<string, number | null>> {
  let text: string;
  try {
    text = await Bun.file(path).text();
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return new Map();
    throw error;
  }
  const latest = new Map<string, number | null>();
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim() === "") continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      throw new StateFileError(
        `${path} line ${index + 1} is not JSON. Point --history at a file this command wrote.`,
      );
    }
    if (isEntry(entry) && entry.appId === appId) {
      latest.set(rankKey(entry.country, entry.term), entry.rank);
    }
  }
  return latest;
}

/**
 * Searches each term in each storefront and reports the app's position in
 * Apple's results (null beyond the top 200), with the change since the last
 * run when a history file is given. Each rank is saved as it arrives, and a run
 * that fails part way throws what it finished. Positions come from the public
 * iTunes Search API, which can differ from what a signed-in device shows.
 */
export async function checkRanks(
  client: AppStoreClient,
  input: RanksInput,
  now: () => number,
  onProgress: (line: string) => void,
) {
  const { terms, appId, countries, history } = input;
  const previous = history ? await previousRanks(history, appId) : undefined;
  // Find out that the file cannot be written before the first search.
  if (history) await appendFile(history, "");
  const checkedAt = new Date(now()).toISOString();
  const total = terms.length * countries.length;
  const byCountry: { country: string; results: RankResult[] }[] = [];
  let finished = 0;
  let saved = 0;

  const report = () => {
    const [only] = byCountry;
    // One country keeps the flat shape it had before there could be several.
    return countries.length === 1 && only
      ? {
          appId,
          country: only.country,
          checkedAt,
          depth: MAX_RESULTS,
          results: only.results,
        }
      : { appId, checkedAt, depth: MAX_RESULTS, countries: byCountry };
  };

  try {
    for (const country of countries) {
      const results: RankResult[] = [];
      byCountry.push({ country, results });
      for (const term of terms) {
        const apps = await client.search(term, country, MAX_RESULTS);
        const index = apps.findIndex((app) => app.id === appId);
        const rank = index === -1 ? null : index + 1;
        const before = previous?.get(rankKey(country, term));
        const resultCount = apps.length;
        const top = apps
          .slice(0, TOP_APPS)
          .map(({ id, name, developer }) => ({ id, name, developer }));
        results.push({
          term,
          rank,
          ...(previous && {
            previousRank: before ?? null,
            change:
              rank !== null && typeof before === "number"
                ? before - rank
                : null,
          }),
          resultCount,
          top,
        });
        finished++;
        if (history) {
          const entry: HistoryEntry = {
            checkedAt,
            country,
            appId,
            term,
            rank,
            resultCount,
            top,
          };
          await appendFile(history, `${JSON.stringify(entry)}\n`);
          saved++;
        }
        onProgress(
          `${finished}/${total} ${countries.length > 1 ? `${country} ` : ""}${term}: ${rank ?? "not in the results"}`,
        );
      }
    }
  } catch (error) {
    if (finished === 0) throw error;
    throw new IncompleteRunError(
      `Stopped after ${finished} of ${total} searches; their results are on stdout${history ? `, and ${saved} are saved in ${history}` : ""}.`,
      report(),
      error,
    );
  }
  return report();
}
