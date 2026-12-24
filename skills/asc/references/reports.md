# Reading how an app is doing

## Customer reviews

```sh
asc reviews <app-id> --rating 1,2 --no-has-response --limit 200
asc reviews <app-id> --rating 1 --limit 1                                # .total is the count
asc reviews reply <review-id> --body-file reply.txt --dry-run
asc reviews delete-reply <review-id> --dry-run
```

- **A reply is public and is sent at once**, though Apple can take a day to show it. Show the user the exact words first.
- A review has one reply, and a new one overwrites it. `replaces: true` in the dry run means there is one already. A reply that is still being published can be listed as unanswered, so look at each review's `response`.
- The old text is in `previousResponse` of that result, and in the write log. To undo, post it again.
- There is no filter for date or app version: page through and use `createdDate`.
- These reviews are not the star rating. `asc` has no average; the aso skill's `competitors diff` saves the public rating of any app, the user's own included.

## Sales and finance

No command can look up the vendor number, so ask the user for it if `ASC_VENDOR_NUMBER` isn't set. The two commands accept different roles, and App Manager, which is enough for most of `asc`, is not one of them.

```sh
asc sales --date 2027-01-15
asc sales --frequency WEEKLY --date 2027-01-17          # the Sunday the week ends
asc sales --frequency MONTHLY --date 2027-01
asc finance --month 2027-01                             # Apple's fiscal month: about October 2026, not January
```

- **Units are not downloads.** `totals.units` adds up downloads, re-downloads, updates and purchases. For new downloads, add only the app rows of `byProductType`, without Re-download and Update.
- **Every app of the account is in there**, with no filter. `byProductType` can't be split by app, so with several apps use the analytics report "App Downloads Standard", grouped by `Download Type`: its counts include updates too.
- **One app's earnings** in `sales` are its row in `byProduct` plus every row whose `parentSku` is its `sku`. In `finance` there is no `parentSku`, so match the purchases by their own `sku`. The `productType` of a `byProduct` row is only that of its first line in the file, so don't rely on it.
- **Proceeds stay in their own currencies.** Never add them together. They are what the developer earns, not what customers paid.
- **Give `--date` when the day matters.** Without it the report is called "latest", and nothing says which day that is.
- **`[not_found]` means "not published yet, or no sales".** Say that, not zero.
- **Apple's fiscal year starts around the end of September**, so month 01 is roughly October. The output doesn't print the dates. Check Apple's fiscal calendar, and don't compare `finance` with a calendar month from `sales`.

## Analytics

A chain, with a wait at the start:

```sh
asc analytics <app-id>                                                   # already an ONGOING request?
asc analytics request <app-id> --dry-run                                 # once per app, Admin key
asc analytics reports <app-id> --name "App Downloads Standard"           # <report-id>
asc analytics instances <report-id>                                      # <instance-id>
asc analytics summary <instance-id>                                      # shows the exact column names
asc analytics summary <instance-id> --group-by "Date,Download Type" --top 200
```

- **The first data takes 1 to 2 days** after the request. Say so and stop; don't poll.
- If `stoppedDueToInactivity` is true, make a new request.
- With both an ongoing and a one-time request, every report is listed twice. Choose by `accessType`.
- `instances` lists daily files unless you pass `--granularity`. Not every report has weekly and monthly ones, so an empty list can just mean the wrong choice.
- `processingDate` is when Apple made the file, not the day the data is about. A daily file holds several days. The newest are still incomplete (up to five days for some reports), and later files repeat them with fuller numbers. So group by `Date` and take each day once, from the newest file that has it.
- `summary` adds up every numeric column, whether that makes sense or not. A sum of unique counts counts people twice, and a sum of averages means nothing.
- Groups are sorted by the first metric and cut to `--top`. Compare `groupCount` before naming a highest or lowest.

## Performance

```sh
asc metrics <app-id>                                    # insights.regressions first
asc builds <app-id> --build-number 42                   # the build id
asc diagnostics <build-id> --type HANGS --limit 10
asc diagnostics logs <signature-id> --limit 5
```

- Empty means that Apple sent no data, never that there are no problems.
- Compare values only within the same metric, percentile and device, and read `unit` to know which direction is better.
- `diagnostics` covers hangs, disk writes and launches, **not crashes**. For those, see tester feedback (`asc testflight feedback <app-id> --type crash`) or Xcode's Organizer.
- When symbols are bare addresses, fetch them with `asc builds dsyms <build-id> --out dsyms`.
