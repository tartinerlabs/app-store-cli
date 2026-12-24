# Shipping a version

The order that works: build → version → listing → attach → check → submit → release. Writes are shown with `--dry-run`; drop it once the user agrees.

## 1. See where the app stands

```sh
asc status <app-id>
```

`inProgress` is any version newer than the live one: being prepared, waiting for review, rejected, or waiting for release. Read its `state`. If one is already being prepared or was rejected, work on that one instead of creating another.

## 2. Get a build

**Already uploaded** by Xcode or Xcode Cloud:

```sh
asc builds wait <app-id> --build-number 42 --app-version 1.2.0 --platform IOS
```

Give all three. With the number alone, an older version's build with the same number can match at once. The build id is the top-level `id`.

**Uploading it yourself**:

```sh
asc builds latest <app-id> --platform IOS --next     # .next is the number to use when exporting
asc builds upload <app-id> --file App.ipa --app-version 1.2.0 --build-number 42 --wait --dry-run
```

- `asc` does not read the binary. The version and number must match what is inside it, and the dry run can't catch a mismatch. So settle the number before the export.
- Pass `--platform TV_OS` or `VISION_OS` for those apps; an `.ipa` counts as iOS otherwise.
- The build id is `build.id`, not `upload.id`.
- If `--wait` runs out of time, the file is already uploaded, so don't run the upload again. Carry on with the `builds wait` command in the message.
- A build that never appears was probably refused by Apple. Look for `state.errors` in `asc api GET /v1/apps/<app-id>/buildUploads`.

**Export compliance**: if the build's `usesNonExemptEncryption` is `null`, the question is open and submitting will be refused. It is the user's legal answer, so ask.

```sh
asc builds compliance <build-id> --no-encryption --dry-run    # or --encryption
```

## 3. Prepare the version

```sh
asc versions create <app-id> --app-version 1.2.0 --copy-from <live-version-id> --release-type MANUAL --dry-run
```

The new id is `versionId` in the real run's result. `--copy-from` copies the description, keywords, promotional text and the support and marketing URLs. It does not copy What's New, screenshots, copyright, release type, App Review details or the build, so check each of those on the new version.

Settle the **release type** now, because `versions set` can't change it once the version is submitted:

| Type | After approval |
| --- | --- |
| `MANUAL` | Waits for `versions release` |
| `AFTER_APPROVAL` | Goes live by itself |
| `SCHEDULED` with `--release-date 2027-01-15T09:00:00Z` | Goes live on that date |

Without `--release-type`, Apple picks one. Read `releaseType` in `asc versions <app-id>` and tell the user which it is.

Then fill in the rest:

```sh
asc metadata set <version-id> --locale en-US --whats-new "Faster search." --dry-run      # once per language
asc review-details <version-id>                                                          # .missing must be empty
asc review-details set <version-id> --notes "Search is on the first tab." --dry-run
```

- For more than a line or two, edit the listing as files: [listing.md](listing.md).
- Review details belong to one version, so look at them for each new one. If App Review needs a demo account, the user sets its password by running the command themselves with `ASC_DEMO_ACCOUNT_PASSWORD` set. Don't take it in chat.
- **Age rating**: `versions check` lists the questions still open. Not every `null` in `asc age-rating <app-id>` is one: the overrides and the Kids age band are normally empty. The answers are the user's to give. `age-rating set` takes the app info id of the version being prepared, and its dry run doesn't check the values, so copy the style of the existing answers.
- Third-party content rights are declared once per app. `asc apps content-rights <app-id> --no-third-party-content --dry-run` also shows the current answer, under `current`.

## 4. Attach, check, submit

```sh
asc versions attach-build <version-id> <build-id> --dry-run
asc versions check <version-id>
asc versions submit <version-id> --dry-run
```

Do all three, because each looks at something the others don't:

- **`attach-build`** does not compare versions. In its dry run, check that the build's `marketingVersion` is the version you are shipping.
- **`check`** is the only one that looks at the listing, screenshots, price and availability. It exits 1 when something blocks, with the full report on stdout: read `blocking` and `warnings`. It does not look at in-app purchases, App Privacy answers or drafts of a review submission.
- **`submit --dry-run`** is the last gate. It makes every refusal the CLI's real run would make.

A `metadataLint` finding can be a false alarm, such as a website that answers scripts with 403. `submit` does not run the lint, so if that is all that blocks and the user agrees it is wrong, submit anyway.

If `submit` refuses because the app already has a draft submission with other items, such as an in-app purchase waiting for this version, look at what is in it:

```sh
asc versions submit <version-id> --with-draft-items --dry-run    # read draftItems
```

Everything in the draft goes to review together. Products are listed by version id, the `versions[].id` in `iap show` or `subscriptions show`. If something you expect is not in `draftItems`, stop and sort the draft out in App Store Connect. Do the same when the version itself is `READY_FOR_REVIEW`: it is already in a draft, and neither `submit` nor `cancel-review` will take it.

`asc` also refuses while an accessibility declaration is started but unfinished; an app without one passes. The user finishes it in App Store Connect.

Before the real submission, name the app, version, build number and release type, and get a clear yes.

## 5. After submitting

No command waits for App Review. Run `asc status <app-id>` again later.

```sh
asc versions cancel-review <version-id> --dry-run     # to change something; loses the place in the queue
asc versions release <version-id> --dry-run           # state PENDING_DEVELOPER_RELEASE only
```

- After cancelling, the submission can stay `CANCELING` for a while. Submit again only when `versions check` passes its `reviewSubmission` check.
- A release can't be taken back. `phasedRelease` in its dry run says whether it goes out gradually; `null` means to everyone at once.

**Phased release** (updates only): `asc` can pause, resume or complete one, but not turn it on. Do that in App Store Connect before the release, or with a raw request:

```sh
echo '{"data":{"type":"appStoreVersionPhasedReleases","attributes":{"phasedReleaseState":"INACTIVE"},"relationships":{"appStoreVersion":{"data":{"type":"appStoreVersions","id":"<version-id>"}}}}}' \
  | asc api POST /v1/appStoreVersionPhasedReleases --body - --dry-run
asc versions phased-release <live-version-id> pause --dry-run    # or resume, complete
```

`complete` gives the update to everyone and can't be reversed.

## If App Review rejects it

Keep the same version: a rejected one can still be edited. App Review's message is only in App Store Connect, so ask the user for it.

1. Fix the listing, or upload a new build with a higher number and attach it.
2. Run `asc versions submit <version-id> --dry-run`. If it passes, submit as usual.
3. If it says the version is in a submission that is `UNRESOLVED_ISSUES`, neither `submit` nor `cancel-review` can move it. The sure way is to resubmit in App Store Connect. The API should also allow it, by marking the rejected item as resolved and sending the same submission again. This project hasn't tried that, so tell the user and let them choose:

```sh
asc api GET /v1/apps/<app-id>/reviewSubmissions                # <submission-id>
asc api GET /v1/reviewSubmissions/<submission-id>/items        # <item-id>
echo '{"data":{"type":"reviewSubmissionItems","id":"<item-id>","attributes":{"resolved":true}}}' \
  | asc api PATCH /v1/reviewSubmissionItems/<item-id> --body - --dry-run
echo '{"data":{"type":"reviewSubmissions","id":"<submission-id>","attributes":{"submitted":true}}}' \
  | asc api PATCH /v1/reviewSubmissions/<submission-id> --body - --dry-run
```

Keep that order: item first, then submission.

## Old builds and symbols

```sh
asc builds expire <app-id> --keep 5 --platform IOS --dry-run
asc builds dsyms --app <app-id> --build-number 42 --app-version 1.2.0 --out dsyms
```

Expiring is final and stops testing for everyone. Without `--platform`, the five kept are counted across all platforms. Nothing protects a build attached to a version in progress, so compare the dry run's `builds` with it first.
