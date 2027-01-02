# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

A Bun workspace with two Commander command-line tools that run on the user's own machine and print JSON: `apps/asc` (App Store Connect, with the user's API key) and `apps/aso` (offline keyword checks, and rank and competitor checks through Apple's public iTunes APIs and App Store web pages, no key). Neither imports the other; both use `packages/update`, which updates installed releases. `README.md` is a short introduction for users; `--help` is the reference for every command.

**`asc` write commands change the live App Store Connect account at once, without asking.** Add `--dry-run` when trying one out.

## Commands

Bun 1.5.0 does everything: packages, runtime, tests, types, lint, formatting and builds. To change the version, update `devEngines` and `@types/bun` in the root `package.json`, `ci.yml` and `release.yml` in `.github/workflows`, and `README.md`.

```sh
bun install
bun run prepare                            # git hooks, in each new clone or worktree, if npm settings skip install scripts
bun test --parallel                        # all tests, as CI runs them
bun test apps/asc/tests/release.test.ts    # one file
bun test -t "asc update"                   # by describe or test name
bun check                                  # types
bun lint
bun fmt                                    # --check only reports
bun run build                              # apps/asc/dist/asc and apps/aso/dist/aso
```

- The pre-commit hook needs `gitleaks` installed. It type-checks the working tree, not the commit: a broken file you did not stage blocks it, and a commit missing a file it needs passes. Without `bun run prepare`, a new worktree has no hooks and git says nothing. Commit messages are conventional commits with the scope `asc`, `aso` or none.
- release-please (`release-please-config.json`) keeps a release pull request open with the next version, from the commits since the last release: `fix` raises the patch, `feat` and breaking changes the minor, other types nothing. To release, merge it. `.github/workflows/release.yml` then tags a draft release, builds both tools for Apple silicon, attaches them with `SHA256SUMS` and publishes it. If that build fails, re-run the failed job. `install.sh` and `packages/update/src/update.ts` download those asset names, so change them together.
- The version is in the root `package.json`, `plugin.json`, `skills/.claude-plugin/plugin.json` and `.release-please-manifest.json`. Do not change it by hand. The apps have none of their own and read the root one, because release-please cannot update `bun.lock`.
- After changing a `package.json`, run `bun install` and commit `bun.lock` too: CI fails on a stale one.
- `asc update` and `aso update` each replace only their own tool. They and the update notice (`packages/update/src/check.ts`) only work in a release binary. A build at `apps/asc/dist/asc` or `apps/aso/dist/aso`, or a link to one, refuses to update and shows no notice.

Prefer Bun's APIs to Node's: `Bun.file` and `Bun.write` for files, `Bun.CryptoHasher` for hashes, `Bun.spawn` for processes. Keep `node:` modules for what Bun has no API for, such as paths, directories and creating a file only if it does not exist (`flag: "wx"`). Some of Node's calls are left on purpose, because Bun 1.5.0 differs: `Bun.write` ignores `mode`, so never write a secret with it, cannot append, and creates missing directories unless given `createPath: false`. `Bun.file().exists()` is false for a directory, and `text()` drops a byte order mark.

## How `asc` works

Paths in this section are relative to `apps/asc`.

`src/index.ts` calls `createProgram(getClient, options)` in `src/cli.ts`, which registers the command groups in the order help lists them. It also holds the root options, `update` and `completion`. The rest of the Commander wiring is in `src/cli/`, one file per group or for a few related ones (`provisioning.ts` has `certificates`, `profiles`, `bundle-ids` and `devices`), each taking the shared `CliContext` from `src/cli/context.ts`; options that several groups use are in `src/cli/options.ts`. The files in `src/commands/` hold no wiring, only Zod input schemas and functions that take an `AscClient` and the parsed input and return the result to print. They do not match commands one to one: `versions`, for example, is in `versions.ts`, `version-check.ts` and `release.ts`. The imports of a group's file in `src/cli/` show what is where. Many file names exist in both folders, so name the folder too.

- **`run`** in `src/cli/context.ts` validates the input, gets the client, prints the result as one JSON document on stdout (or as text, if given a `format`, as `asc update` does) and turns errors into `[kind] message` on stderr with exit code 1. Notes and progress go to `stderr(command)`.
- **`runWrite`** wraps `run` for writes and logs each one to `~/Library/Logs/asc/writes.jsonl` (`src/asc/write-log.ts`). Only `src/index.ts` passes the logger, so tests never touch that file. `runLocalWrite` is for commands that need no key.
- **`AscClient`** in `src/asc/client.ts` is what tests mock. `get`, `post`, `patch`, `delete` and `download` sign a fresh token and refuse any host but Apple's API. `upload` and `downloadSigned` send no token and accept any `https` URL, so give them only URLs from Apple's response.
- **Errors**: throw a class from `src/utils/errors.ts` and handle new ones in `classifyError`. A plain `Error` prints only "Unexpected error". The generic 403 message names no role, so a command that needs a certain role or a team key wraps each request to say so (`withRoleHint` in `src/commands/users.ts`, `write` in `src/commands/release.ts`). Put that wrapper inside any `try` that throws `UploadIncompleteError`, or the hint is lost. A 409 prints as `[unexpected]` unless the command catches it.

### Write commands

A write command needs `.option(...DRY_RUN)`, `dryRun: z.boolean().default(false)` in its schema and `dryRun: options.dryRun` in the input passed to `runWrite`. Its function follows this order (`setContentRights` in `src/commands/apps.ts` is a short example):

1. Read the current state and make every check that can refuse, so a dry run refuses what the real run would.
2. `if (input.dryRun) return { dryRun: true, ... }`. Nothing else stops a dry run from writing: `runWrite` does not block requests.
3. Write only what differs, then return `{ dryRun: false, ... }`, also naming what was replaced, deleted or skipped (old values under `current`). Users who skip the dry run see the old values nowhere else, and the write log keeps this result but not request bodies.

If a write takes several requests and stops partway, throw `UploadIncompleteError` saying what was done and how to finish, with the original error as `cause`.

Do not call `command.error()` inside the function given to `runWrite`: the process ends before the write is logged. Throw, or call it after `runWrite` returns.

### Options

- Commander gives the value to the parent when a command and its parent both define an option (`iap --type` and `iap create --type`). Read it with `command.optsWithGlobals()`. The parent's default and parser apply, so validate in the schema. Never define `--dry-run` on a command that has subcommands.
- `--version` belongs to the root program: a subcommand given it prints the CLI's version and exits 0. Use `--app-version` or `--version-id`.
- Declare a required option with `.option()`, "(required)" in its description and an error in the schema that names the flag, not with `.requiredOption()`, which skips the `[kind]` format (`aso` does use it).
- Read a file an option names inside a `try`, as `readBody` in `src/cli/context.ts` does, or a missing file gives no useful error.
- Zod drops unknown keys without an error, so an option whose name differs from its schema field must be mapped by hand where the command is wired, or it is ignored.
- IDs that go into a request path use `appIdSchema` or `idSchema` from `src/schemas/common.ts`.
- Users find a command's rules only in `--help`, so put them in its `.description()` and option descriptions. Keep `README.md` short: it only lists the top-level commands, by hand, so add a new one to its table. Shell completion is generated from the registered commands.

### Secrets and personal data

- Take secrets from an environment variable or a file, not an option. The log hides only names ending in password, passphrase, secret or token (`isSecret` in `write-log.ts`); it keeps positional arguments and results as they are. Pass `logResult: false` if a result can hold a secret.
- Keys, certificates, profiles, one-time offer codes and tester exports go only to a new file the user names (`flag: "wx"`, `mode: 0o600`), and the result prints the path. The exceptions are `signing sync`, which replaces files in `--out-dir` and keeps encrypted copies in its git store, and `asc login`, which keeps the API key in the macOS Keychain (`src/asc/key-store.ts`). Only `src/index.ts` passes that store, so tests never touch the Keychain. The stored key is used only when no key option or variable is set, so read the key ID or issuer ID through `credentials` in `src/cli/context.ts`, not from the environment.
- `users` and `sandbox testers` leave emails out unless `--emails` is given.

### Shared code

What several command groups use lives in `src/asc/`. Reuse these instead of writing another copy:

- `media.ts`: `planUpload` and `placeFiles`, which put screenshots, app previews and event media on a page through an `UploadTarget`
- `review-submission.ts`: `reviewDraft`, `addToReview` and `submitForReview`, for anything sent as an item of a review submission (versions, custom pages, page tests, events, in-app purchases and subscriptions). TestFlight builds have their own submit endpoint.
- `upload.ts`: `sendParts` and `md5`
- `client.ts`: `allPages`
- `prices.ts`: `nearestPricePoint`, `planSchedule` and `inlinePrices`. Posting a price schedule replaces the whole old one, so go through `planSchedule`.
- `purchases.ts`: what `iap` and `subscriptions` share, such as `localize`, review screenshots and `submitProduct`
- `provisioning.ts`: `provisioning`, which wraps every request about certificates, profiles, bundle IDs and devices to say that they need a team key
- `version-state.ts`: `VERSION_EDITABLE_STATES`, the shorter `APP_INFO_EDITABLE_STATES`, and `readVersionState`. `readVersion` in `src/commands/release.ts` is a different one: it also reads the app, build and phased release.

Lint rules in the root `bunfig.toml` keep the layers one-way: `src/cli/` uses `src/commands/`, which uses `src/asc/`, never the other way, and commands cannot reach the API key or the global `fetch`. The two apps cannot import each other, and `packages/` cannot import them.

`versions attach-build` and `versions submit` (`release.ts`) and `versions check` (`version-check.ts`) each have their own checks on the build, so change them together. A new localized listing field has to be added by hand in `metadata.ts` or `app-info.ts`, `metadata-sync.ts` and `metadata-lint.ts` in `src/commands/`, in the wiring in `src/cli/`, in `versions.ts` if `versions create --copy-from` should copy it, and in `version-check.ts` if App Review requires it.

## Apple's API

Mocked tests accept any path, query or body, so they do not show that Apple will.

- Apple returns a resource's relationships only when `include` names them, even if `fields[...]` lists them. Attributes come back only when they are in `fields[...]`, if the request sends it.
- Names vary by endpoint: an in-app purchase is `inAppPurchaseV2` in some relationships and `inAppPurchase` in others, and an upload is committed with `sourceFileChecksum`, `sourceFileChecksums` or neither. Take them from Apple's OpenAPI spec (4.6.1 was used so far), not from a similar command.
- `filter[...]` is not always an exact match: `filter[identifier]` also matches prefixes, and an app's `appEvents` ignores `filter[id]`. Compare the value before acting on what comes back.
- Dates carry mixed UTC offsets. Compare them with `Date.parse`, not as strings.
- In-app purchases, subscriptions and subscription groups keep their names and descriptions in versions, which are what goes to review (`VersionKind` in `src/asc/purchases.ts`). Apple's documentation, but not its spec, marks the older requests as deprecated: `inAppPurchaseSubmissions`, `subscriptionSubmissions`, and localizations and images read from or written to the product itself.
- `appScreenshotSets`, `appPreviewSets`, `appEventScreenshots`, `appEventVideoClips` and `subscriptionAvailabilities` are deprecated. Screenshots, app previews and event media go through the App Asset Library in `src/asc/media.ts`; App Clip and Game Center images, review screenshots and review attachments have their own endpoints.
- Apple has no API to reset ratings, withdraw a beta app review submission or create a release of a background asset pack.
- Comments mark assumptions about Apple that were not tried on the real API with "Assumption:" or "Unverified"; mark new ones too. No mark does not mean it was tried: the offer and volume tier writes in `subscription-offers.ts` and `subscriptions.ts`, `containerFilePath` in `xcode-cloud workflows set` and Apple refusing duplicate profile names in `signing.ts` are all unverified.

## Tests

Tests need no key and no network. They run `createProgram` with a mocked client (`mockClient` and `runCli` in `apps/asc/tests/team-harness.ts`) and use `vi` from `bun:test`.

- Wrap a mocked `get` in `appleIncludes` (`apps/asc/tests/apple-includes.ts`), which drops relationships the request did not include. It is not the default, and commands have broken on real data without it. It does not drop attributes missing from `fields[...]`, so check the query in the test when a command reads a new one.
- For each write, run it with `--dry-run` and check that no write method was called. `subscriptions price` is the exception: its dry run posts to Apple endpoints that only calculate.
- Pass a fake `fetch` when testing `versions check`, `metadata push` or `metadata lint`, or they request the listing's real URLs.
- Some commands read `ASC_ISSUER_ID`, `ASC_VENDOR_NUMBER`, `ASC_DEMO_ACCOUNT_PASSWORD`, `ASC_SIGNING_PASSPHRASE` or `ASC_KEYCHAIN_PASSWORD` from the environment, and the write log reads `ASC_KEY_ID`. Set them with `vi.stubEnv`, or a test can pass in CI and fail on a machine that exports them.
- `.not.toHaveProperty("filter[apps]")` always passes, because the string is read as a path. Write `["filter[apps]"]`.

## How `aso` works

`createProgram(client, { now })` in `apps/aso/src/cli.ts` wires `keywords lint` (no requests), `ranks check`, `competitors diff` and `update`. Tests mock `AppStoreClient` (`src/appstore/client.ts`), which leaves 3 seconds between requests to stay under Apple's limit of about 20 a minute per IP, and retries searches and lookups after 60 and 120 seconds. `subtitle` reads the App Store web page, which is not a documented API: `parseSubtitle` throws on anything it does not recognise, so that a changed page is never reported as a removed subtitle. It has its own `src/utils/errors.ts`.

## Agent skills

`skills/asc` and `skills/aso` are what users install to teach their agent these tools. They hold what `--help` leaves out: the order of steps, which id goes where, and traps. Nothing checks them against the code, so when a command, option, output field or refusal changes, search `skills/` for it and update the text in the same change. Show writes there with `--dry-run`, since agents copy the examples.

The skills are also a plugin. The root `plugin.json` is for clients of [Agent Plugins](https://agent-plugins.org). Claude Code does not read it: it gets the plugin from the `tartinerlabs` marketplace in [`tartinerlabs/skills`](https://github.com/tartinerlabs/skills), which has this repository as a submodule at `plugins/app-store-cli` and points Claude Code at `skills/`, where `skills/.claude-plugin/plugin.json` finds every skill through `"skills": "./"`. Keep short arrays out of that file: release-please writes them over several lines, which `bun fmt --check` rejects. The source is not the repository root, because Claude Code would then try to install the packages in `package.json` and warn that it cannot. Users get changed skills only when the version changes and the submodule is moved to that release. The tools are left out because the binaries are over GitHub's 100 MB file limit.
