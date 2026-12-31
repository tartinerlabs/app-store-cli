import { readdir } from "node:fs/promises";
import { join } from "node:path";
import * as z from "zod";
import { StateFileError } from "../utils/errors.ts";

// Limits and rules from Apple's App Store search and product page guidance
// (developer.apple.com/app-store/search, /app-store/product-page) and the
// App Store Connect field reference. The keyword field is "100 characters"
// on the marketing pages and "100 bytes" in parts of App Store Connect's
// documentation, but App Store Connect saves up to 100 characters even when
// that is more than 100 UTF-8 bytes (Japanese, Chinese and Korean keywords
// take two to three bytes a character). So characters are the error, and a
// field over 100 bytes is a warning in case Apple ever counts bytes.
const MAX_KEYWORDS = 100;
const MAX_NAME = 30;
const MIN_NAME = 2;
const MAX_SUBTITLE = 30;
// App Store Connect: each keyword is "greater than two characters".
const MIN_KEYWORD = 3;
// Chinese, Japanese and Korean words are often two characters (旅行, 地図),
// and App Store Connect saves them, so those terms need two.
const MIN_CJK_KEYWORD = 2;
const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// Chinese and Japanese are written without spaces; Korean is not.
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
// Punctuation and symbols, but not # and @, which have their own warning, nor
// the invisible joiners that some scripts use inside a word.
const PUNCTUATION = /[^\p{L}\p{N}\p{M}\p{Join_Control}#@]+/u;
// Apple names "app" as too broad and "the" and "to" as filler; "a", "an",
// "and" and "of" are the same kind of word.
const GENERIC_WORDS = new Set(["app", "apps"]);
const FILLER_WORDS = new Set(["a", "an", "and", "of", "the", "to"]);
const SPECIAL_CHARACTERS = /[#@]/;

export const lintSchema = z.object({
  keywords: z.string(),
  name: z.string().optional(),
  subtitle: z.string().optional(),
  developer: z.string().optional(),
});

export type LintInput = z.infer<typeof lintSchema>;

export interface LintIssue {
  /** An error breaks an App Store Connect limit; a warning wastes keyword space. */
  severity: "error" | "warning";
  rule: string;
  message: string;
  terms?: string[];
}

function normalise(text: string): string {
  return text.normalize("NFKC").toLocaleLowerCase().trim();
}

function words(text: string): string[] {
  return normalise(text)
    .split(/[\s,]+/)
    .filter((word) => word.length > 0);
}

/**
 * A word split at punctuation: "habit-tracker" is "habit" and "tracker". Lone
 * letters and digits are dropped ("kid's", "e-mail"), unless that leaves
 * nothing ("r&b", "c++").
 */
function parts(word: string): string[] {
  const kept = word
    .split(PUNCTUATION)
    .filter(
      (part) =>
        /[\p{L}\p{N}#@]/u.test(part) &&
        !/^[\p{Script=Latin}\p{N}]$/u.test(part),
    );
  return kept.length > 0 ? kept : [word];
}

/** The singular a simple English plural reduces to, or the word itself. */
function singular(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && /(s|x|z|ch|sh)es$/.test(word)) {
    return word.slice(0, -2);
  }
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) {
    return word.slice(0, -1);
  }
  return word;
}

function lengthIssue(
  field: string,
  value: string | undefined,
  min: number,
  max: number,
): LintIssue[] {
  if (value === undefined) return [];
  const length = [...value].length;
  if (length > max) {
    return [
      {
        severity: "error",
        rule: `${field}-length`,
        message: `The ${field} is ${length} characters; App Store Connect allows ${max}.`,
      },
    ];
  }
  if (length < min) {
    return [
      {
        severity: "error",
        rule: `${field}-length`,
        message: `The ${field} is ${length} characters; App Store Connect needs at least ${min}.`,
      },
    ];
  }
  return [];
}

/**
 * Checks a keyword field, and optionally the name and subtitle, against
 * Apple's limits and the keyword-space rules in Apple's guidance. Competitor,
 * trademark and category names need judgment and are not checked.
 */
export function lintKeywords(input: LintInput) {
  const issues: LintIssue[] = [
    ...lengthIssue("name", input.name, MIN_NAME, MAX_NAME),
    ...lengthIssue("subtitle", input.subtitle, 0, MAX_SUBTITLE),
  ];
  const field = input.keywords;
  const bytes = new TextEncoder().encode(field).length;
  const characters = [...field].length;
  const terms = field.split(",");
  const cleanTerms = terms.map(normalise).filter((term) => term.length > 0);

  if (characters > MAX_KEYWORDS) {
    issues.push({
      severity: "error",
      rule: "keywords-length",
      message: `The keyword field is ${characters} characters; App Store Connect allows ${MAX_KEYWORDS}.`,
    });
  } else if (bytes > MAX_KEYWORDS) {
    issues.push({
      severity: "warning",
      rule: "keywords-length",
      message: `The keyword field is ${characters} characters but ${bytes} bytes; App Store Connect accepts this, though some of Apple's documentation gives the limit as ${MAX_KEYWORDS} bytes.`,
    });
  }
  if (cleanTerms.length < terms.length) {
    issues.push({
      severity: "warning",
      rule: "empty-term",
      message: "Remove the empty terms left by extra commas.",
    });
  }
  if (terms.some((term, index) => index > 0 && /^\s/.test(term))) {
    issues.push({
      severity: "warning",
      rule: "space-after-comma",
      message:
        "Separate terms with commas and no spaces; each space after a comma uses a character.",
    });
  }
  const short = cleanTerms.filter(
    (term) =>
      [...term].length < (CJK.test(term) ? MIN_CJK_KEYWORD : MIN_KEYWORD),
  );
  if (short.length > 0) {
    issues.push({
      severity: "error",
      rule: "short-term",
      message: `App Store Connect needs each keyword to be at least ${MIN_KEYWORD} characters (${MIN_CJK_KEYWORD} in Chinese, Japanese or Korean).`,
      terms: short,
    });
  }

  const metadata = [input.name, input.subtitle, input.developer]
    .filter((text) => text !== undefined)
    .map(normalise);
  const listed = new Set(
    metadata
      .flatMap(words)
      .flatMap((word) => [word, ...parts(word)])
      .map(singular),
  );
  const isListed = (word: string) => listed.has(singular(word));
  const isInside = (word: string) =>
    NO_SPACES.test(word) &&
    [...word].length >= MIN_CJK_KEYWORD &&
    metadata.some((text) => text.includes(word));
  const seen = new Map<string, string>();
  const duplicates: string[] = [];
  const plurals: string[] = [];
  const alreadyListed: string[] = [];
  const insideListed: string[] = [];
  const generic: string[] = [];
  const filler: string[] = [];
  const special: string[] = [];
  for (const word of words(field)) {
    if (SPECIAL_CHARACTERS.test(word)) special.push(word);
    if (GENERIC_WORDS.has(word)) generic.push(word);
    if (FILLER_WORDS.has(word)) filler.push(word);
    const stem = singular(word);
    const earlier = seen.get(stem);
    if (earlier === word) duplicates.push(word);
    else if (earlier !== undefined) plurals.push(`${earlier}/${word}`);
    else seen.set(stem, word);
    // A word with punctuation is listed only when all of it is: "wi-fi" is not
    // wasted by "Sci-Fi" in the name.
    const split = parts(word);
    if (isListed(word) || split.every(isListed)) alreadyListed.push(word);
    else if (split.every((part) => isListed(part) || isInside(part))) {
      insideListed.push(word);
    }
  }

  const warn = (rule: string, message: string, found: string[]) => {
    if (found.length > 0) {
      issues.push({
        severity: "warning",
        rule,
        message,
        terms: [...new Set(found)],
      });
    }
  };
  warn(
    "duplicate-word",
    "These words appear more than once; Apple indexes each word once.",
    duplicates,
  );
  warn(
    "plural",
    "Apple treats singular and plural forms as duplicates; keep one.",
    plurals,
  );
  warn(
    "already-in-metadata",
    "These words are already in the name, subtitle or developer name, which Apple indexes too.",
    alreadyListed,
  );
  warn(
    "inside-metadata",
    "These also appear inside the name, subtitle or developer name, so they may be wasted. Apple does not say how it splits Chinese and Japanese text.",
    insideListed,
  );
  warn(
    "generic-word",
    'Apple calls words like "app" too broad to be worth the space.',
    generic,
  );
  warn("filler-word", "Filler words add no search value.", filler);
  warn(
    "special-character",
    "Special characters such as # and @ carry no search weight unless part of your brand.",
    special,
  );

  return {
    bytes,
    characters,
    remainingCharacters: MAX_KEYWORDS - characters,
    remainingBytes: MAX_KEYWORDS - bytes,
    terms: cleanTerms,
    valid: issues.every((issue) => issue.severity !== "error"),
    issues,
  };
}

const field = z
  .string()
  .nullish()
  // `asc metadata pull` writes null for an empty field.
  .transform((text) => text || undefined);

const metadataFileSchema = z.object({
  keywords: field,
  name: field,
  subtitle: field,
});

async function readMetadata(path: string) {
  let text: string;
  try {
    text = await Bun.file(path).text();
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new StateFileError(`${path} is not valid JSON.`);
  }
  const parsed = metadataFileSchema.safeParse(data);
  if (!parsed.success) {
    throw new StateFileError(`${path}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/**
 * Runs `lintKeywords` on every `<locale>/metadata.json` in a folder that
 * `asc metadata pull` wrote. An empty keyword field gets a warning here, since
 * it breaks no limit.
 */
export async function lintFolder(dir: string, developer?: string) {
  const folders = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
  const locales = [];
  const skipped: string[] = [];
  for (const locale of folders) {
    const metadata = await readMetadata(join(dir, locale, "metadata.json"));
    if (!metadata) {
      skipped.push(locale);
      continue;
    }
    const { keywords = "", name, subtitle } = metadata;
    const result = lintKeywords({ keywords, name, subtitle, developer });
    if (keywords.trim() === "") {
      result.issues = [
        ...result.issues.filter((issue) => issue.rule !== "empty-term"),
        {
          severity: "warning",
          rule: "no-keywords",
          message: "The keyword field is empty or missing.",
        },
      ];
    }
    locales.push({ locale, ...result });
  }
  if (locales.length === 0) {
    throw new StateFileError(
      `${dir} has no <locale>/metadata.json. Point --dir at a folder that asc metadata pull wrote.`,
    );
  }
  return {
    dir,
    valid: locales.every((locale) => locale.valid),
    locales,
    // Folders without a metadata.json.
    skipped,
  };
}
