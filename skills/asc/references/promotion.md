# Promoting an app

Custom product pages, product page tests, in-app events, featuring nominations and promoted purchases. Writes are shown with `--dry-run`; drop it once the user agrees.

**Get the first `create` right.** Most of what you set there can't be changed from the CLI afterwards, so go through its dry run with the user field by field:

| Item | Fixed at creation |
| --- | --- |
| Custom page | Its one language, its name |
| Page test | Treatments, icons, languages, traffic share |
| Event | Schedule, territories, badge, priority, purpose, purchase requirement, deep link |
| Nomination | The apps it names |

If a `create` stops partway, the item usually exists already. List the items before running it again, or you make a second one.

Three things hold for pages, tests and events:

- **Uploads only add.** Run them once per folder. No command removes or reorders these images, and `custom-pages show` and `page-tests show` don't list them, so keep the upload's result.
- **`submit` sends the item alone, at once.** It refuses when the app has a draft submission holding other items; sort that out in App Store Connect.
- **No command cancels their review.**

## Custom product pages

```sh
asc custom-pages create <app-id> --name "Runners" --locale en-US --promotional-text "Plan your next run" --dry-run
asc custom-pages upload <page-version-id> --dir shots --dry-run       # shots/en-US/…
asc custom-pages submit <page-version-id> --dry-run
asc custom-pages show <page-id>
```

`create` returns `page.id` for `show`, `versionId` for `set`, `upload` and `submit`, and `page.url`, the link to share. More languages, or a new version of an approved page, need App Store Connect.

## Page tests

```sh
asc page-tests create <app-id> --name "Icon test" --traffic-proportion 50 --treatment "Dark=AppIconDark" --locale en-US --dry-run
asc page-tests upload <treatment-id> --dir dark-shots --dry-run       # once per treatment, each with its own folder
asc page-tests submit <test-id> --dry-run
asc page-tests show <test-id>                                         # wait for ACCEPTED or APPROVED
asc page-tests start <test-id> --dry-run
```

- Approval does not start a test; `start` does. No state says "running": a running test has a `startDate` and is not completed or stopped.

## In-app events

```sh
asc events create <app-id> --help        # long: schedule, texts, badge and purpose together
asc events set <event-id> --locale ja --name "…" --short-description "…" --long-description "…" --dry-run
asc events upload <app-id> <event-id> --dir event-images --dry-run
asc events submit <app-id> <event-id> --dry-run
```

- Add each language's text before uploading its images.
- The submit dry run doesn't check that the event is complete. An HTTP 409 usually means a missing text, card or schedule, or too many events at once.

## Featuring nominations

```sh
asc nominations create --app <app-id> --type APP_ENHANCEMENTS --name "…" --description "…" --publish-date <date> --dry-run
asc nominations submit <nomination-id> --dry-run
```

`create` makes a draft, which `nominations set` can edit. `submit` sends it to Apple's editors. No command can change it after that; App Store Connect can still edit most of it. When it is about an event, pass both `--events <event-id>` and `--has-in-app-events true`; one does not set the other.

## Promoted purchases

```sh
asc promoted-purchases <app-id>
asc promoted-purchases set <app-id> --product <subscription-id>,<iap-id> --dry-run
```

`--product` takes the products' own ids, in the order to show them. Every run moves the products it names to the front. So to hide one without disturbing the order, run it once for that product with `--no-enabled`, then again with all of them in the right order and no other option.
