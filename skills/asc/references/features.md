# Game Center, App Clips and background assets

Writes are shown with `--dry-run`; drop it once the user agrees.

## Images

Game Center and App Clip images work the same way: the old image is deleted before the new one is sent. If the upload fails, that language has no image until you run it again. The language must exist first, so set its text before its image. `asc` doesn't check the image against Apple's required size.

## Game Center

```sh
asc game-center <app-id>              # leaderboards.items, leaderboardSets.items, achievements.items, with ids
asc game-center leaderboards create <app-id> --vendor-id com.example.app.score --reference-name "High score" --formatter INTEGER --sort DESC --locale en-US --name "High score" --dry-run
asc game-center leaderboards upload-image <leaderboard-id> --locale en-US --file score.png --dry-run
asc game-center achievements create <app-id> --vendor-id com.example.app.first --reference-name "First win" --points 10 --locale en-US --name "First win" --before-earned-description "Win a game" --after-earned-description "You won a game" --dry-run
```

- **The vendor id is what the game's code uses**, and it can't be changed. Agree on it first.
- **`set` works at two speeds.** Points, sort order, formatter, score range, visibility and archiving change at once, also on a live item. Names, descriptions and images start a new version (`localization.newVersion: true`) that players see only after App Review.
- **No command submits that version.** Do it in App Store Connect.
- If `group` is not `null`, the app shares its items, and a change reaches every app in the group.
- To retire something that was live, archive it with `set <id> --archived true`. `delete` is final, and only for items that have never been live. Leaderboard sets can't be archived.

## App Clips

```sh
asc app-clips <app-id>
asc app-clips default set <experience-id> --action OPEN --locale en-US --subtitle "Order ahead" --dry-run
asc app-clips header-image upload <experience-id> --locale en-US --file header.png --dry-run
asc app-clips review-detail set <experience-id> --invocation-url https://example.com/clip --dry-run
```

- There can be several default experiences. Take the one whose `releaseWithVersion` is the version being prepared; the commands don't check.
- An advanced experience's URL can't be changed: remove it and create it again. No command changes its title, subtitle or image either, but App Store Connect may, so try there before taking a live one down.
- Read `headerImage.state` and `headerImage.errors` a little later to see whether Apple took the image.

## Background assets

```sh
asc background-assets <app-id>                                           # packs[].id
asc background-assets upload <asset-pack-id> --file pack.aar --dry-run
asc background-assets wait <version-id>                                  # version.id from the upload
```

- `<asset-pack-id>` is `packs[].id`, not `assetPackIdentifier`.
- Each upload makes a new version. If the wait ends in `AWAITING_UPLOAD`, the files never arrived, so upload again. In `PROCESSING`, just wait again.
- `COMPLETE` means processed, not released. Apple then offers it to internal testers by itself. External testing and the App Store each need a review, which no command requests, so do that in App Store Connect.
