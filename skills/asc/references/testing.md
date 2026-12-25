# TestFlight and Xcode Cloud

Writes are shown with `--dry-run`; drop it once the user agrees.

## A build to internal testers

Internal testers are App Store Connect users, and need no review.

```sh
asc builds wait <app-id> --build-number 42 --app-version 1.2.0 --platform IOS     # id
asc testflight groups <app-id> --internal
asc testflight notes <build-id> --locale en-US --body-file notes.txt --dry-run
asc testflight groups add-build <group-id> <build-id> --dry-run
```

- Write the notes first: testers may be told about the build as soon as it is added.
- If `usesNonExemptEncryption` is `null`, testers can't get the build yet. Ask the user, then answer it with `builds compliance` ([release.md](release.md)).
- A group with `hasAccessToAllBuilds: true` gets every build by itself.

## A build to external testers

External testers need a build that passed beta review. In order:

```sh
asc testflight info <app-id>                                     # reviewDetails filled in? once per app
asc testflight review-details set <app-id> --contact-email me@example.com --dry-run
asc testflight notes <build-id> --locale en-US --body-file notes.txt --dry-run
asc testflight review submit <build-id> --dry-run
asc testflight review <build-id>                                 # wait for betaReviewState APPROVED
asc testflight groups <app-id> --no-internal
asc testflight groups add-build <group-id> <build-id> --dry-run
```

- Neither dry run tells you everything: `review submit` doesn't check export compliance, and `add-build` doesn't check that the build passed review.
- Nothing waits for beta review. Come back later and read `asc testflight review <build-id>`.
- After a rejection, submitting the same build again does nothing and still exits 0 with `changed: false`. Upload a new build. The reason is only in App Store Connect.
- These review details are separate from the App Store version's.

## Testers

```sh
asc testflight testers add <group-id> --email a@example.com,b@example.com --dry-run
asc testflight testers import <app-id> --file testers.csv --group <group-id> --dry-run
asc testflight testers export <app-id> --group <group-id> --out testers.csv
```

- `add` and `import` send Apple's invitation email at once. Show the user how many are marked `invite` in the dry run.
- `import` tries every row and exits 1 if any failed: read `failed` and `rows[].error`. `add` stops at the first refusal, and its error names who was already added or invited. Both are safe to run again, since people who are done show as `none`.
- `import` and `export` keep the emails out of the output, and so out of the conversation.
- Export a group's testers before deleting the group. The deletion is final, and its dry run doesn't say how many people it holds.

**Public link**: `groups create --external --public-link`, or `groups set <group-id> --public-link`. Read the link from `publicLink` in `asc testflight groups <app-id>`.

**Feedback**: run `asc testflight feedback <app-id>` once with `--type crash` and once with `--type screenshot`. It gives comments and device data, not crash logs.

**Notify** testers only when the app doesn't do it by itself, and once: `testflight notify` doesn't check whether it already did.

**Taking a build away** from one group has no command of its own, but the API allows it. `builds expire` is not a substitute: it ends the build for everyone, for good.

```sh
echo '{"data":[{"type":"builds","id":"<build-id>"}]}' \
  | asc api DELETE /v1/betaGroups/<group-id>/relationships/builds --body - --dry-run
```

## Xcode Cloud

```sh
asc xcode-cloud products --app <app-id>          # <product-id>
asc xcode-cloud workflows <product-id>           # <workflow-id>
asc xcode-cloud runs <workflow-id> --limit 5     # <run-id>
asc xcode-cloud run <run-id>                     # why it failed: issues and failedTests per action
asc xcode-cloud artifacts <run-id>               # logs and archives, as links for curl
```

A run succeeded when `completionStatus` is `SUCCEEDED`. When a failed action lists no issues, the reason is in its log: fetch the `LOG_BUNDLE` artifact.

```sh
asc xcode-cloud start <workflow-id> --branch main --wait --timeout 90 --dry-run
```

- **Never start again because a wait ended.** The run goes on at Apple and uses compute hours, and no command cancels it. Its id is on stderr (`Started run …`): follow it with `asc xcode-cloud run <run-id>`.
- `rerun` builds the same commit, so it never picks up a fix. After a push, use `start --branch`.
- `runs --branch` only filters the page it read. An empty list with `hasMore: true` doesn't mean there were none.
- `start` doesn't refuse a disabled workflow. Check `workflow.isEnabled` in the dry run.
- `workflows set` changes the name, description, project path, and whether it is enabled or builds clean. The rest is edited in Xcode or App Store Connect.
