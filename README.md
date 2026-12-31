<p align="center">
  <img alt="" src=".github/assets/icon.svg" width="112">
</p>

<h1 align="center">App Store CLI</h1>

<p align="center">
  Manage App Store Connect and track App Store search from your terminal.<br>
  Both tools run on your own machine and print JSON.
</p>

<p align="center">
  <a href="https://github.com/tartinerlabs/app-store-cli/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/tartinerlabs/app-store-cli/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-27306B"></a>
</p>

<p align="center">
  <img alt="A terminal session: asc status shows version 1.1.0 live and 1.2.0 being prepared, asc versions set with --dry-run shows a change without making it, and aso ranks check shows two search ranks and how far each moved" src=".github/assets/terminal.svg" width="760">
</p>

| Tool | What it does | Needs |
| --- | --- | --- |
| [`asc`](#asc-app-store-connect) | Releases, listings, pricing, TestFlight, signing and reports in App Store Connect | Your own API key |
| [`aso`](#aso-app-store-optimisation) | Checks keywords, tracks search ranks and watches other apps' listings | No key |

This is an unofficial project, not affiliated with, endorsed by or supported by Apple.

## Installation

On a Mac with Apple silicon, install both tools into `~/.local/bin`:

```sh
curl -fsSL https://raw.githubusercontent.com/tartinerlabs/app-store-cli/main/install.sh | bash
```

`asc update` or `aso update` replaces both with the latest release, or only the one you kept. In a terminal, both look for a new release once a day and tell you when there is one.

### From source

On other machines, build the tools with git and [Bun](https://bun.com) 1.5.0, then link to `apps/asc/dist/asc` and `apps/aso/dist/aso` from a folder on your `PATH`. Neither `update` command updates these.

```sh
git clone https://github.com/tartinerlabs/app-store-cli.git
cd app-store-cli
bun install
bun run build
```

## `asc`: App Store Connect

Create an [App Store Connect API key](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api), then store it in the macOS Keychain:

```sh
asc login   # opens the page with your keys, then asks for the .p8 file and its ids
asc apps    # lists your apps and their ids
```

On other systems, in CI or to use another key, set these instead. If any of them is set, `asc` ignores the stored key.

```sh
export ASC_KEY_ID="your key id"
export ASC_ISSUER_ID="your issuer id"   # team keys only
export ASC_PRIVATE_KEY_PATH="path/to/AuthKey.p8"
```

The key stays on your machine. A team key with the App Manager role covers most commands, and `--help` says when one needs something else.

> [!WARNING]
>
> Commands that change something do it at once, without asking, even when it cannot be undone.
>
> Add `--dry-run` to see what would change first.

### Ship a version

```sh
asc builds upload APP_ID --file App.ipa --app-version 1.2.0 --build-number 42 --wait
asc versions create APP_ID --app-version 1.2.0
asc metadata set VERSION_ID --locale en-US --whats-new "Faster search."
asc versions attach-build VERSION_ID BUILD_ID
asc versions check VERSION_ID   # lists what still blocks submission
asc versions submit VERSION_ID
```

### Edit a listing as files

```sh
asc metadata pull APP_ID --dir listing
asc metadata push APP_ID listing --dry-run
```

### Commands

Run `asc <command> --help` for its subcommands, options and limits.

| Area | Commands |
| --- | --- |
| Releases | `apps` `status` `versions` `review-details` `age-rating` |
| Store listing | `metadata` `app-info` `screenshots` `custom-pages` `page-tests` |
| Promotion | `events` `nominations` `promoted-purchases` |
| Pricing and products | `pricing` `availability` `iap` `subscriptions` |
| Builds and testing | `builds` `testflight` `xcode-cloud` `background-assets` `sandbox` |
| App features | `game-center` `app-clips` |
| Reviews and reports | `reviews` `sales` `finance` `analytics` `metrics` `diagnostics` |
| Signing | `certificates` `profiles` `bundle-ids` `devices` `signing` `notarize` |
| Account | `login` `logout` `users` `webhooks` `alt-distribution` |
| Tooling | `api` `completion` `update` |

`api` sends a raw request for anything the other commands don't cover.

### Good to know

- **Output** is JSON on stdout, except from `asc update` and `asc completion`, which print plain text. Errors go to stderr, most as `[kind] message`, with exit code 1.
- **Long lists** come in pages. For commands with a `--cursor` option, pass it the `nextCursor` value to read the next page.
- **Every change is logged** to `~/Library/Logs/asc/writes.jsonl`, which only you can read. It can hold personal data, such as testers' emails, and is never trimmed. A request marked `sent` got no answer from Apple, so check App Store Connect before trying again.
- **Sales and finance reports** also need your vendor number, in `ASC_VENDOR_NUMBER`.

For shell completion, add your shell's line to its startup file:

```sh
source <(asc completion zsh)    # ~/.zshrc, after compinit
eval "$(asc completion bash)"   # ~/.bashrc
asc completion fish | source    # ~/.config/fish/config.fish
```

## `aso`: App Store Optimisation

```sh
aso keywords lint --keywords "habit,tracker,routine" --name "Daily"
aso keywords lint --dir listing
aso ranks check "habit tracker" streaks --app-id APP_ID --country us,gb --history ranks.jsonl
aso competitors diff APP_ID OTHER_APP_ID --snapshot competitors-us.json
```

- `update` replaces `aso`, and `asc` if installed, with the latest release.
- `keywords lint` checks a keyword field, or every language of a folder that `asc metadata pull` wrote, against Apple's limits and guidance, offline.
- `ranks check` finds an app's position in the top 200 for each search and, with `--history`, compares it with the last run. Each rank is saved as it arrives.
- `competitors diff` reports what changed in other apps' listings since the last run, with `--subtitles` their subtitles too.

Apple allows about 20 searches and lookups a minute per IP address, so `aso` leaves 3 seconds between requests. Run it on your own machine: shared cloud addresses use up that limit. Ranks come from Apple's public search API and can differ from what a device shows.

## Agent skills

[`skills/`](skills) teaches Claude Code and other coding agents to use both tools safely. They don't include the tools, so [install those](#installation) too.

In Claude Code, install them as a plugin:

```
/plugin install app-store-cli --marketplace tartinerlabs/skills
```

For other agents, use the [skills CLI](https://github.com/vercel-labs/skills). The repository is also an [Agent Plugin](https://agent-plugins.org), for clients that support the format.

```sh
bunx skills add tartinerlabs/app-store-cli
```

## Development

```sh
bun run prepare   # sets up the git hooks, if your npm settings skip install scripts
bun test
bun check         # types
bun lint
bun fmt
```

## Licence

[MIT](LICENSE) © 2026 Tartiner Labs
