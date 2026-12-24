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

Three commands, no key, nothing to break: `aso` only writes the files you name. `--help` lists the options; this skill covers what the results mean and how to combine them.

| Question                          | Command                |
| --------------------------------- | ---------------------- |
| Is this keyword field any good?   | `aso keywords lint`    |
| Where do I rank, and did it move? | `aso ranks check`      |
| What did other apps change?       | `aso competitors diff` |

It can't suggest keywords or tell how often a term is searched, and Apple doesn't publish other apps' subtitles or keyword fields. Bring candidate terms from the user, the app's features and the public names and descriptions of similar apps. Don't make up search volumes.

If `aso` is not installed, point the user to the [installation steps](https://github.com/tartinerlabs/app-store-cli#installation).

## Checking keywords

```sh
aso keywords lint --keywords "habit,tracker,routine" --name "Daily" --subtitle "Build better days" --developer "Example Ltd"
```

Always give the name, subtitle and developer when you know them. A keyword that repeats one of their words is wasted, since those are searched too, and the lint can only say so if it sees them. Leave out an option that has no value.

**Read `issues` even when `valid` is true.** Only broken limits are errors; the waste is all in the warnings.

| Severity | Finding |
| --- | --- |
| Error, exit 1 | Keywords over 100 characters, name over 30 or under 2, subtitle over 30, a term under 3 characters (2 for Chinese, Japanese and Korean) |
| Warning | A word used twice, singular and plural, a word already in the name, subtitle or developer, filler such as "the" or "app", a space after a comma, an empty term, `#` or `@` |

On an error the JSON is still on stdout. `remainingCharacters` is what is left to use.

What the lint misses, so look yourself:

- **Other apps' names and trademarks.** Apple says not to use them, and that improper keywords are a common reason for rejection.
- **The app's own category.** Apple asks you not to repeat it, so it only wastes space.
- **Punctuation in the name.** "Daily: Habit-Tracker" hides `habit` and `tracker` from the comparison. Pass the name with spaces in place of `:`, `-` and `|`.
- **Irregular plurals.** The check is a simple English rule and does nothing useful in other languages.
- **Text without spaces**, as in Chinese and Japanese: a keyword inside the app's name is not noticed. Separate terms with a plain `,`, not `，` or `、`.

The limit is in characters, so ignore the warning about 100 bytes on Chinese, Japanese and Korean fields.

Prefer `habit,tracker,log` to `habit tracker,habit log`: the second pays for `habit` twice. Separate words are widely thought to match as phrases too, but Apple doesn't say so, so present that as an assumption and let the ranks tell.

## Checking ranks

```sh
mkdir -p aso-data
aso ranks check "habit tracker" streaks "daily routine" --app-id <app-id> --country us --history aso-data/ranks.jsonl
```

- **Use `--history` from the first run.** Earlier ranks can't be fetched later. One file can hold every app, country and term.
- **The file's folder must exist.** A missing one is only noticed at the end, after all the searches, and the results are lost.
- **Allow for the time**: 3 seconds per term, so about a minute for 20 and 2.5 minutes for 50. Nothing is printed or saved until the last one is done, so set a long enough timeout, and use batches of 10 to 20.
- **One country per run**, `us` unless you say otherwise. Always name the one the user cares about. Check the terms they gave, and suggest translated ones where people search in another language.

| Result | Meaning |
| --- | --- |
| `rank: 3` | Third in the results |
| `rank: null` | Not in the results Apple returned (`resultCount`, 200 at most). Not an error |
| `change: 2` | Two places **up**, compared with the last line for that term in the file |
| `change: null` with a `previousRank` | It dropped out of the results |
| `previousRank: null` | Not checked before, or not in the results then. The history file tells which |

If every rank is `null`, check that the app is sold in that country before drawing conclusions. The search covers iPhone and universal apps, so it says nothing about a Mac app.

These positions come from Apple's public search API and can differ from what a device shows. Report them as a trend between runs, not as the exact place a customer sees, and don't read much into a move of a place or two.

`aso` compares only with the last run. For a longer view, read the file:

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

This also works for the user's own app, to see what the public sees. The star rating is in the file: `jq '.apps[] | {name, rating, ratingCount}' <file>`.

## Rate limits

Apple allows about 20 requests a minute for each internet address. `aso` spaces them out and, when refused, waits 60 and then 120 seconds by itself. So let a run that says `Retrying in 60s` go on, and don't run two at once: they don't know about each other. After `[quota]`, wait a few minutes and try fewer terms. Shared cloud machines hit the limit much sooner than the user's own computer.

## Together with `asc`

`aso` doesn't read or change the user's own listing. With the asc skill and a key, the whole round is:

1. **Read** the fields: `asc metadata pull <app-id> --dir listing --no-media` puts each language's `keywords`, `name` and `subtitle` in `listing/<locale>/metadata.json`.
2. **Measure** the current ranks with `--history`, so there is something to compare with.
3. **Rewrite and lint** the new field with `aso keywords lint`, one language at a time. `asc` doesn't look for wasted keywords, and its `metadata set` doesn't even check the length.
4. **Preview and push**: `asc metadata push <app-id> listing --dry-run`, then without `--dry-run` once the user agrees. Keywords need a version that is still being prepared.
5. **Wait for that version to go live**, give search some days, and run the same `ranks check` again. Change one thing at a time, or you won't know what worked.

To lint every language of a pulled listing:

```sh
for f in listing/*/metadata.json; do
  k=$(jq -r '.keywords // ""' "$f"); n=$(jq -r '.name // ""' "$f"); s=$(jq -r '.subtitle // ""' "$f")
  echo "$f"; aso keywords lint --keywords "$k" ${n:+--name="$n"} ${s:+--subtitle="$s"}
done
```

An empty keyword field counts as valid, so check `characters` as well.
