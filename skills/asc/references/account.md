# Team, webhooks and alternative distribution

Writes are shown with `--dry-run`; drop it once the user agrees.

## Team members

```sh
asc users --limit 200                       # add --emails only when the addresses are needed
asc users invite --email sam@example.com --first-name Sam --last-name Lee --role DEVELOPER --app <app-id> --dry-run
asc users set <user-id> --role DEVELOPER,CUSTOMER_SUPPORT --app <app-id>,<app-id> --dry-run
asc users remove <user-id> --dry-run
asc users invitations
```

- **Without `--app`, an invited person sees every app.** Ask which ones they should have. The invitation goes out at once.
- `set` replaces the lists of roles and apps. Repeat what they should keep, from `user.roles` and `user.visibleApps` in the dry run.
- `remove` has no special check for the Account Holder or for the user's own account, so confirm the name.
- An invitation can't be edited or sent again: cancel it and invite once more.

## Webhooks

```sh
asc webhooks create <app-id> --name "Builds" --url https://example.com/hook --event BUILD_UPLOAD_STATE_UPDATED --secret-out webhook-secret.txt --dry-run
asc webhooks ping <webhook-id> --dry-run
asc webhooks deliveries <webhook-id> --limit 5
asc webhooks deliveries redeliver <delivery-id> --dry-run
```

- **The secret can never be read back.** If it is lost, make a new one with `webhooks set <webhook-id> --secret-out <new-file>` and update the receiver at the same moment.
- A successful `ping` only means that Apple queued it. Look for `ping: true` in the deliveries, with its `state` and `httpStatusCode`.

## Alternative distribution (EU)

A `[permission]` error here can mean that the account lacks Apple's entitlement or that the key's role is too low, so check both.

```sh
asc alt-distribution package <version-id>
asc alt-distribution package request <version-id> --dry-run
asc alt-distribution package-versions <package-id> --state COMPLETED
asc alt-distribution download <package-version-id> --out package.zip
```

- Apple builds the package after the request. Look again later, until a version has `downloadable: true`.
- For a variant or delta with `hasKeyBlob: true`, pass `--key-blob-out` as well. Otherwise the blob is not saved, and nothing says so.
- The download isn't checked: compare `fileChecksum` yourself.
- An app holds one key. To replace it, export the old one, delete it and create the new one. `asc` doesn't make the key pair.
- `alt-distribution webhooks` belong to a marketplace and are separate from `asc webhooks`.
