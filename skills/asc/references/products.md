# Prices and products

Writes are shown with `--dry-run`; drop it once the user agrees. After changing a price, tell the user the old values from the output (`currentManualPrices` or `currentPrices`): that is what it takes to go back.

## Rules for every price

- **Compare what you asked for with what you got.** Apple only has fixed price points, and `asc` takes the nearest one however far off. `--price 499` for 4.99 goes through. Check `requestedPrice` against `customerPrice` in the dry run.
- A price is in the territory's own currency: `--override JPN=500` is 500 yen. Territories are three letters (`USA`, `GBR`).
- `--base-territory` and `--price` are always needed, so repeat the current ones when you only want to change one country. For an app or in-app purchase, `--base-territory` also sets the base that every other country's price is worked out from. Naming a different one reprices every country without a hand-set price, so check in the dry run that `baseTerritory.current` and `baseTerritory.new` are the same.

**What happens to prices set by hand differs, and this is the easiest way to do damage:**

| Command | Territories you don't name |
| --- | --- |
| `pricing set`, `iap price` | Keep their hand-set price. A sale doesn't reach them without `--override` |
| `subscriptions price`, `offers promo set` | Are worked out again from the base price. Hand-set prices are lost unless you repeat each one with `--override` |

## The app's price

```sh
asc pricing <app-id>
asc pricing set <app-id> --base-territory USA --price 4.99 --dry-run
asc pricing set <app-id> --base-territory USA --price 4.99 --override JPN=500 --dry-run
```

- `[not_found]` from `asc pricing` can just mean that the app never had a price. `pricing set` makes the first one.
- A change that was already scheduled still happens after yours. Look for later `startDate`s in `newManualPrices`; `--drop-scheduled` removes them, in every territory.
- For a sale with an end, make two changes: the sale price now, then the normal price with `--start-date`. Repeat every `--override` of the sale with its normal price, or those countries stay on sale. Do the second dry run after the first real run, because it plans from what is stored.
- No command gives a territory back to Apple's automatic price.

## Where the app is sold

```sh
asc availability <app-id>
asc availability set <app-id> --territory GBR,FRA --available --dry-run
```

This changes only the territories you name. An app that never had an availability answers `[not_found]`, and the user has to set that up in App Store Connect first. Apple documents the request only for pre-orders, so read `asc availability` again afterwards before saying it worked. A territory can be `available` and still not sell: `contentStatuses` says why. ICP numbers and trader details are entered in App Store Connect.

## A new in-app purchase

```sh
asc iap create <app-id> --type NON_CONSUMABLE --product-id com.example.app.pro --reference-name "Pro" --dry-run
asc iap localize <iap-id> --locale en-US --name "Pro" --description "Unlock every feature" --dry-run
asc iap price <iap-id> --base-territory USA --price 4.99 --dry-run
asc iap availability <iap-id> --all --available-in-new-territories --dry-run
asc iap review-screenshot upload <iap-id> --file paywall.png --dry-run
asc iap show <iap-id>                                    # state must be READY_TO_SUBMIT
asc iap submit <iap-id> --app <app-id> --dry-run
```

- Settle the product ID and type with the user first. They can't be changed, and no command deletes a product. `--family-sharable` can't be undone either.
- `MISSING_METADATA` doesn't say what is missing. Look in `iap show` for an empty `localizations` or `prices` or a `null` availability, and in `asc iap review-screenshot <iap-id>` for a `null` screenshot.
- `localize` works on a version: the one being prepared, or a new one once the newest is approved. If the real run prints `notCopied`, set those languages again, or the new version goes out without them.

## Sending products to review

`iap submit` and `subscriptions submit` need `--app`, and `--platform` unless it is iOS. For a first product, that is the platform of the app version it goes with; a wrong one leaves it behind in another draft. Finish the texts, review note and screenshot first: they are locked once a product is in a draft, until the user takes it out in App Store Connect.

- **The app's first of a type** (consumable, non-consumable, non-renewing, subscription) only goes with a new app version. `submit` refuses it alone. Put it in the draft, then send both:

```sh
asc iap submit <iap-id> --app <app-id> --draft-only --dry-run
asc versions submit <version-id> --with-draft-items --dry-run    # read draftItems
```

- **Several products**: Apple reviews one submission without an app version at a time per platform, so a second `submit` can be refused until the first is through. Add each with `--draft-only`, and send the last with `--with-draft-items`.
- **Rejected**: resubmit it in App Store Connect; `submit` refuses it.
- **If `iap submit` or `subscriptions submit` stops partway**, run it again. The draft it made can't be deleted, and it is reused.
- This project has tried neither route on Apple's API. Apple documents sending later products without an app version, but for an app's first of a type only App Store Connect (Add for Review, together with the version). Tell the user before the first real one, and check the result there.

## A new subscription

```sh
asc subscriptions group create <app-id> --reference-name "Premium" --dry-run
asc subscriptions group localize <group-id> --locale en-US --name "Premium" --dry-run
asc subscriptions create <group-id> --product-id com.example.app.monthly --reference-name "Monthly" --period ONE_MONTH --group-level 1 --dry-run
asc subscriptions localize <subscription-id> --locale en-US --name "Monthly" --description "Every feature" --dry-run
asc subscriptions price <subscription-id> --base-territory USA --price 4.99 --dry-run
asc subscriptions availability <subscription-id> --all --available-in-new-territories --dry-run
asc subscriptions review-screenshot upload <subscription-id> --file paywall.png --dry-run
asc subscriptions submit <subscription-id> --app <app-id> --dry-run
```

- The group needs its own localization. Forgetting it is a common cause of `MISSING_METADATA`, and only `group localize --dry-run` shows whether it is there.
- `subscriptions submit` sends a group that was never approved along with the subscription. No command sends a later change to a group's name: the user submits that in App Store Connect.
- Subscriptions never show up in `asc iap`.

`iap availability` and `subscriptions availability` **replace the whole list**, unlike the app's own. To add a country, give all of them, and check `removing` in the dry run.

## Changing a subscription's price

```sh
asc subscriptions price <subscription-id> --base-territory USA --price 5.99 --start-date 2027-02-01 --dry-run
```

Ask the user before the real run, since no command cancels a subscription price change, even a scheduled one:

- **Who pays it?** After an increase, existing subscribers keep their old price by default. `--no-preserve-current-price` moves them too, and Apple may ask them to agree. After a cut, Apple moves everyone to the lower price whatever you pass, and that can't be reversed, only followed by a later increase. A price can go up in one country and down in another, so read `changeType` for each: only `INCREASE_PRESERVABLE` lets people keep their price.
- **Which countries stay as they are?** Compare `currentPrices` with `newPrices` and repeat `--override` for each. With seat pricing (`additionalPriceTiers`), repeat `--tier` instead, or the new price has no tiers; the two can't be combined.

## Subscription offers

The subscription needs a price in effect today before it can have an offer.

| Offer | For | Command under `subscriptions offers` |
| --- | --- | --- |
| Introductory, such as a free trial | New subscribers | `intro create` |
| Promotional | Existing or lapsed subscribers, shown by the app | `promo create` |
| Offer codes | Anyone you give a code | `offer-codes create`, then `generate` or `custom` |
| Win-back | Lapsed subscribers, shown by Apple | `win-back create` |

```sh
asc subscriptions offers <subscription-id>                # what exists, with ids
asc subscriptions offers intro create <subscription-id> --mode FREE_TRIAL --duration ONE_WEEK --dry-run
```

- Two introductory offers can't overlap in one territory, and the dry run doesn't check. End the old one with `intro end` first; without `--end-date` it is deleted at once.
- `promo` and `win-back` commands take the `id` from the list, not `offerCode` or `offerId`.
- No command shows the prices of an existing promotional, code or win-back offer. Keep the output of `create`.
- `offer-codes generate` makes real codes unless you pass `--environment SANDBOX`. They go only to the `--out` file, whose folder must exist. If saving fails, don't generate again: `offer-codes codes <batch-id>` fetches the same batch.
- Ask whether a code should renew, and pass `--auto-renew` or `--no-auto-renew`.
- The project has not tried the offer writes on Apple's real API, so read the offers back afterwards.

## Sandbox testers

```sh
asc sandbox testers --emails
asc sandbox testers set <tester-id> --renewal-rate MONTHLY_RENEWAL_EVERY_FIVE_MINUTES --dry-run
asc sandbox testers clear-history <tester-id> --dry-run
```

Testers are created in App Store Connect.
