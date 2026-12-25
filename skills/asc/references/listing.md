# Editing the store listing

Two records hold the texts, and that decides what can change when:

| Record | Fields | Can change |
| --- | --- | --- |
| The **version** | Description, keywords, promotional text, What's New, support and marketing URL, screenshots | While being prepared or after a rejection. On a live version, only the promotional text |
| The **app info** | Name, subtitle, privacy policy links, categories | While an app info is being prepared, which needs a new version. Shared by all platforms |

So to change anything but the promotional text of a live app, create the next version first ([release.md](release.md)).

## Which way to edit

| Change | Use |
| --- | --- |
| One field in one language | `metadata set` or `app-info set` |
| Several fields or languages, a new language, or screenshots you will update again | Files: `metadata pull`, edit, `metadata push` |
| A few screenshots, once | `screenshots upload` |

## One field

```sh
asc metadata set <version-id> --locale en-US --keywords "habit,tracker,routine" --dry-run
asc app-info set <app-info-id> --locale en-US --subtitle "Build better days" --dry-run
asc metadata lint <version-id>      # after the real run: it reads the saved text
```

The new text replaces the whole field, and neither `set` command checks its length. These commands can't add a language or clear a URL; files can. On the live version, a new promotional text shows on the store page at once, without review.

## As files

```sh
asc metadata pull <app-id> --dir listing
asc metadata lint --dir listing
asc metadata push <app-id> listing --dry-run
```

```text
listing/
  version.json                  {"copyright": "2026 Example Ltd"}
  en-US/
    metadata.json               description, keywords, promotionalText, whatsNew, supportUrl, marketingUrl,
                                name, subtitle, privacyPolicyUrl, privacyChoicesUrl, privacyPolicyText
    <GROUP>-01-home.png         screenshots and previews, straight in the language folder
```

**Check `version.state` in the pull and the push output.** Both pick the version being prepared or rejected. When there is none, including while one is in review, they fall back to the live version. Pass `--version-id` to choose, and `--platform` for anything but iOS.

How a push reads the folder:

- A key that is missing leaves the field alone. `null` or `""` clears it. A misspelt key stops the push. For a small change, keep only the keys you mean to change.
- Every difference is written, so a folder pulled last week puts last week's texts back. Pull just before editing.
- Only languages with a folder are touched. Deleting a folder removes nothing.
- A new language is a new folder. It needs `name`, `privacyPolicyUrl`, `description`, `keywords` and `supportUrl`, plus `whatsNew` for an update.
- The whole folder is linted first, so an old problem elsewhere can block your change. Fix it, or pass `--rule <name>=warning`.
- If a push stops partway, fix the cause and run the same push again with the folder unchanged. It picks up where it left off.

`pull` needs a new or empty folder; even a `.DS_Store` counts. To refresh a listing kept in git, pull into a new folder and put it in place of the old one. Copying over the old folder keeps deleted and renumbered screenshots, and the next push uploads them again.

When a new version starts from an old listing, change or delete `whatsNew` in every language first, or the last release's notes go out again.

## Screenshots and previews

```sh
asc screenshots <version-id>                                      # what is there, with ids and groups
asc screenshots upload <version-id> --dir shots --dry-run         # shots/en-US/01-home.png
asc screenshots delete <placement-id> --dry-run
asc screenshots reorder <version-id> --locale en-US --group <placement-group> --placement <id>,<id> --dry-run
```

- **Order** follows the file names: `01-`, `02-` and so on.
- **Device group** comes from the image's pixel size, or from Apple's group name in the file name. Previews (`.mp4`, `.mov`, `.m4v`) always need it in the name. For a valid group name, read `placementGroup` from `asc screenshots` or from an upload's dry run.
- **`screenshots upload` only adds.** Running it twice makes duplicates, so give it a folder with only the new files.
- **`metadata push` skips a file it already knows by name** and never compares the picture. Give a redesigned screenshot a new name, after the `<GROUP>-<NN>-` part, which doesn't count. Then take the old one off the version with `screenshots delete`, or the page shows both.
- **Apple checks the files afterwards.** Run `asc screenshots <version-id>` again a little later: `FAILED` means Apple refused the file.
- **If `screenshots delete` stops partway**, run it again with only the ids its error lists as the rest. The full list would fail on the ones already gone.
- To replace one: delete it, upload the new one, then reorder with every id of that group. New files land last.

> **`metadata push --sync-screenshots` deletes** every screenshot and preview that a language's folder does not have. A folder pulled with `--no-media` would empty the store page. Read `remove` for each language in the dry run, and check that the pull's `skipped` was empty.

A language without its own screenshots shows the primary language's, so that is a warning and not a blocker.

## Categories

```sh
asc app-info categories <app-info-id> --primary UTILITIES --primary-sub none --primary-sub-two none --dry-run
```

Clear or replace the old subcategories in the same command, as here. Left out, they stay, and the new category is refused.

## Limits

| Field                   | Characters           |
| ----------------------- | -------------------- |
| Name, subtitle          | 30                   |
| Keywords                | 100, commas included |
| Promotional text        | 170                  |
| Description, What's New | 4,000                |

These are characters, not bytes: ignore the byte warning on Chinese, Japanese and Korean keywords. For wasted or repeated keywords, run the aso skill's lint as well; `asc` does not look for those.
