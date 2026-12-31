---
name: aso
description: Use when improving how an app is found in App Store search with the `aso` CLI — checking a keyword field, app name or subtitle for wasted characters and broken limits, finding where an app ranks for a search and how that moved, comparing storefronts, and watching what other apps change in their listings, prices or ratings. Use it for App Store optimisation, keywords, search ranks, competitors or an app's public star rating whenever `aso` is installed, even if the user does not name the tool. To read or change the user's own listing in App Store Connect, use the asc skill.
license: MIT
compatibility: Requires the aso CLI (https://github.com/tartinerlabs/app-store-cli) and network access for ranks and competitors. Needs no key.
allowed-tools: Bash(aso *)
metadata:
  short-description: Check keywords, track search ranks and watch other apps.
---

# App Store optimisation with `aso`

Three commands, no key, nothing to break: they only write the files you name. `--help` lists the options; this skill covers what the results mean and how to combine them.

| Question                          | Command                |
| --------------------------------- | ---------------------- |
| Is this keyword field any good?   | `aso keywords lint`    |
| Where do I rank, and did it move? | `aso ranks check`      |
| What did other apps change?       | `aso competitors diff` |

It can't suggest keywords or tell how often a term is searched, and Apple doesn't publish other apps' keyword fields. Their subtitles are public on the App Store web page, and `competitors diff --subtitles` reads them. Bring candidate terms from the user, the app's features and the public names, subtitles and descriptions of similar apps. Don't make up search volumes.

If `aso` is not installed, point the user to the [installation steps](https://github.com/tartinerlabs/app-store-cli#installation). If an option shown here is missing from `--help`, the installed version is older: suggest `aso update`. It leaves `asc` alone, which has its own `asc update`.

## Checking keywords

```sh
aso keywords lint --keywords "habit,tracker,routine" --name "Daily" --subtitle "Build better days" --developer "Example Ltd"
```

Always give the name, subtitle and developer when you know them. A keyword that repeats one of their words is wasted, since those are searched too, and the lint can only say so if it sees them. Leave out an option that has no value.

**Read `issues` even when `valid` is true.** Only broken limits are errors; the waste is all in the warnings.

| Severity | Finding |
| --- | --- |
| Error, exit 1 | Keywords over 100 characters, name over 30 or under 2, subtitle over 30, a term under 3 characters (2 for Chinese, Japanese and Korean) |
| Warning | A word used twice, singular and plural, a word already in the name, subtitle or developer, a Chinese or Japanese keyword inside one of them (`inside-metadata`), filler such as "the" or "app", a space after a comma, an empty term, `#` or `@` |

On an error the JSON is still on stdout. `remainingCharacters` is what is left to use.

What the lint misses, so look yourself:

- **Other apps' names and trademarks.** Apple says not to use them, and that improper keywords are a common reason for rejection.
- **The app's own category.** Apple asks you not to repeat it, so it only wastes space.
- **Irregular plurals.** The check is a simple English rule and does nothing useful in other languages.
- **Separators other than a plain `,`** in Chinese and Japanese: with `，` or `、` the whole field is one term.

Treat `inside-metadata` as a maybe: Apple doesn't say how it splits Chinese and Japanese, and a short word can be inside an unrelated one, as `ログ` is in `プログラム`.

The limit is in characters, so ignore the warning about 100 bytes on Chinese, Japanese and Korean fields.

Prefer `habit,tracker,log` to `habit tracker,habit log`: the second pays for `habit` twice. Separate words are widely thought to match as phrases too, but Apple doesn't say so, so present that as an assumption and let the ranks tell.

## Checking ranks

```sh
mkdir -p aso-data
aso ranks check "habit tracker" streaks "daily routine" --app-id <app-id> --country us --history aso-data/ranks.jsonl
```

- **Use `--history` from the first run.** Earlier ranks can't be fetched later. One file can hold every app, country and term.
- **The file's folder must exist.** A missing one is reported before the first search.
- **Check the same terms every time.** Keep them in a file, one on each line, and pass `--terms-file aso-data/terms.txt`. Terms on the command line are added to it.
- **Allow for the time**: 3 seconds per search, so about a minute for 20 and 2.5 minutes for 50, the most in one run. Each finished search gives a line on stderr, such as `7/20 habit tracker: 14`. Set a long enough timeout.
- **A run that stops part way keeps what it found.** Each rank is in the history file as soon as it is known. On an error (exit 1) the finished results are also on stdout, so run only the terms that are missing.
- **Name the countries the user cares about**, `us` unless you say otherwise. `--country us,sg,gb` checks every term in each and counts each as a search. The results are then grouped in `countries`, each with its `country` and `results`; with one country, `results` is at the top. Check the terms they gave, and suggest translated ones where people search in another language.

| Result | Meaning |
| --- | --- |
| `rank: 3` | Third in the results |
| `rank: null` | Not in the results Apple returned (`resultCount`, 200 at most). Not an error; the progress line says `not in the results` |
| `change: 2` | Two places **up**, compared with the last line for that term in the file |
| `change: null` with a `previousRank` | It dropped out of the results |
| `previousRank: null` | Not checked before, or not in the results then. The history file tells which |

If every rank is `null`, check that the app is sold in that country before drawing conclusions. The search covers iPhone and universal apps, so it says nothing about a Mac app.

These positions come from Apple's public search API and can differ from what a device shows. Report them as a trend between runs, not as the exact place a customer sees, and don't read much into a move of a place or two.

`aso` compares only with the last run. For a longer view, read the file. Its lines also hold `resultCount` and `top`, the first 3 apps, to see who moved ahead; lines written by older versions don't have them.

```sh
jq -s -c 'map(select(.appId == 123456789 and .country == "us")) | group_by(.term)[] | {term: .[0].term, history: map({checkedAt, rank})}' aso-data/ranks.jsonl
```

## Watching other apps

```sh
mkdir -p aso-data
aso competitors diff 123456789 987654321 --snapshot aso-data/competitors-us.json --country us
```

An app's id is the number after `id` in its App Store address. `ranks check` also gives the ids of the top 3 apps for each search, in `top`.

- **The first run only records.** Every app is `new`, which means new to the file and not new on the store.
- **Pass the full list every time.** The file is replaced by what this run found, so an app you leave out is forgotten. Keep one file per group of apps and per country.
- **Copy the file before each run.** The run overwrites it, even when it finds nothing. Descriptions and release notes are reported as lengths only, so the copy is the only place with the old text.
- **Leave out ratings when you summarise.** `rating` and `ratingCount` move almost every time, so `changed` alone is not news. Version, name, price and description are. For screenshots only the number is compared, so new pictures in the same number go unnoticed.
- **If every id is in `notFound`** on a first run, suspect the country, and use a new file for the right one. On a later run, restore the copy and try again.

Add `--subtitles` to compare subtitles too, which show the words another app targets:

- It reads one web page for each app, 3 seconds apart, with a line on stderr for each.
- The page is not a documented API. An app whose subtitle could not be read is in `subtitleNotRead`, which says nothing about a change; try again later. If all are there every time, Apple probably changed the page.
- The first run with `--subtitles` only records them. A run without it keeps the ones in the file.

This also works for the user's own app, to see what the public sees. The star rating is in the file: `jq '.apps[] | {name, rating, ratingCount}' <file>`.

## Rate limits

Apple allows about 20 requests a minute for each internet address. `aso` spaces them out and, when a search or lookup is refused, waits 60 and then 120 seconds by itself. The web pages for `--subtitles` are not tried again: a refused one goes in `subtitleNotRead`, so wait a few minutes and run it again. So let a run that says `Retrying in 60s` go on, and don't run two at once: they don't know about each other. After `[quota]`, wait a few minutes and try fewer terms. Shared cloud machines hit the limit much sooner than the user's own computer.

## Together with `asc`

`aso` doesn't read or change the user's own listing. With the asc skill and a key, the whole round is:

1. **Read** the fields: `asc metadata pull <app-id> --dir listing --no-media` puts each language's `keywords`, `name` and `subtitle` in `listing/<locale>/metadata.json`.
2. **Measure** the current ranks with `--history`, so there is something to compare with.
3. **Rewrite and lint** the new field in those files with `aso keywords lint --dir listing --developer "Example Ltd"`, which checks every language. `asc` doesn't look for wasted keywords, and its `metadata set` doesn't even check the length.
4. **Preview and push**: `asc metadata push <app-id> listing --dry-run`, then without `--dry-run` once the user agrees. Keywords need a version that is still being prepared.
5. **Wait for that version to go live**, give search some days, and run the same `ranks check` again. Change one thing at a time, or you won't know what worked.

`--dir` gives one result for each language in `locales`, and exits 1 when any breaks a limit. An empty keyword field breaks none, so look for the `no-keywords` warning. `skipped` lists folders without a `metadata.json`.
