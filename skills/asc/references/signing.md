# Signing and notarization

All of this needs a team key, except `signing install` and `uninstall`, which run on the Mac without one. Writes are shown with `--dry-run`; drop it once the user agrees.

## Choose one way first

|  | One Mac, by hand | Shared store |
| --- | --- | --- |
| Commands | `certificates`, `profiles`, `signing install` | `signing sync`, `signing install` |
| Private key | Only in the file you save | Encrypted in a private git repository |
| For | One person | A team, or CI |

If signing will be shared, don't start with `certificates create`. The store only works with certificates it made itself and can't take in an existing one.

Look before making anything new:

```sh
asc certificates --limit 200
asc profiles --limit 200
asc bundle-ids --identifier com.example.app      # also lists its extensions, so match the identifier exactly
```

## By hand

Work in a folder outside any git repository, because this writes private keys.

```sh
mkdir -p signing-files
asc bundle-ids create --identifier com.example.app --name "Example" --platform IOS --dry-run
asc bundle-ids enable <bundle-id-id> --capability PUSH_NOTIFICATIONS --dry-run
asc certificates create --type DISTRIBUTION --key-out signing-files/dist.key --cert-out signing-files/dist.cer --dry-run
asc profiles create --name "Example App Store" --type IOS_APP_STORE --bundle-id <bundle-id-id> --certificate <certificate-id> --out signing-files/app.mobileprovision --dry-run
asc signing install --keychain "$HOME/Library/Keychains/example.keychain-db" --create-keychain --cert signing-files/dist.cer --key signing-files/dist.key --profile signing-files/app.mobileprovision --dry-run
```

- **Folders must exist.** The dry run doesn't check. Files are written after Apple has made the item, so a missing folder can cost you the profile or certificate file.
- **`--key-out` is the only copy of the private key.** Keep it safe.
- Turn capabilities on before making the profile. Changing them later means renewing every profile of that bundle ID.
- `profiles create --bundle-id` takes the id from `asc bundle-ids`, not `com.example.app`.
- Development and ad hoc profiles need `--device`; the other types refuse it. Registering a device can't be undone within the membership year, so check the UDID.
- Give `signing install` a keychain of its own and a full path. Its password comes from `ASC_KEYCHAIN_PASSWORD`. A keychain it creates locks when the Mac sleeps and after 6 hours; `security unlock-keychain <path>` opens it again.

### Renewing

```sh
asc certificates renew <old-certificate-id> --key-out signing-files/new.key --cert-out signing-files/new.cer --dry-run
asc certificates revoke <old-certificate-id> --dry-run                  # only to read affectedProfiles: don't drop --dry-run here
asc profiles renew <profile-id> --certificate <new-certificate-id> --out signing-files/new.mobileprovision --dry-run
```

- Without `--certificate`, a profile is renewed on the **old** certificate.
- `--device` replaces the whole list. To add one device, take all of `profile.devices` from the dry run and add the new id.
- The old profile is deleted before the new one is made. Keep the dry run's output, so you can rebuild the profile if that fails.
- The old certificate doesn't need revoking: it expires by itself. Do it only if the user asks, and only once a build with the new one works.

## Shared store

```sh
git -C <any-repository> push --dry-run <git-url> HEAD:refs/heads/push-check      # write access? sends nothing
asc signing sync --git-url <git-url> --type DISTRIBUTION --profile-type IOS_APP_STORE --bundle-id com.example.app,com.example.app.widget --out-dir <folder-outside-any-repository> --dry-run
asc signing install --keychain "$HOME/Library/Keychains/example.keychain-db" --create-keychain --cert <files.certificate> --key <files.privateKey> --profile <files.profiles> --dry-run
```

- **Make sure this Mac can push** to the repository before the first real run; the dry run only clones. The check above doesn't see branch rules, so the store's branch must also accept direct pushes. If a push fails, do what the error says: revoke a new certificate only if it says that its private key is lost, then sync again.
- **The passphrase**, `ASC_SIGNING_PASSPHRASE`, is fixed by the first run. No command changes it, and a typo later can leave files under two passphrases with no error.
- **Name every app and extension.** When a certificate is replaced, only the bundle IDs and the profile type of that run get new profiles. Repeat it for each profile type.
- **A new development or ad hoc profile needs an enabled device.** With none, `signing sync` refuses before it changes anything, in a dry run too. Register one with `devices register` first.
- **New devices and capabilities are not noticed.** Delete the profile with `profiles delete`, then sync.
- **Stop if the dry run surprises you**, for example with certificates in `removedFromStore`. The active key may belong to another team.
- `--out-dir` ends up holding the unencrypted private key. Use a new folder outside any repository, and delete it after installing. The files are named in `files` in the real run's result.

**On CI**, use `--readonly --renew-within-days 0`. With the default of 30 days, jobs start failing a month before anything expires. Clean up with `signing uninstall`, which deletes whichever keychain you name, and remove the `--out-dir` folder and the profiles yourself.

## Taking things away

`certificates revoke` makes every profile in `affectedProfiles` invalid. **Revoking a Developer ID certificate also stops the Mac apps signed with it from being installed or opened, on users' Macs too**, and the dry run doesn't show that. `signing nuke` revokes **every** certificate of that type on the whole team, including ones other people made in Xcode. Neither can be undone. Show the user the dry run and get a clear yes. For one leaked key, `revoke` is enough.

## Notarizing a Mac app

Sign it with a Developer ID certificate first. Apple reserves making one for the Account Holder, so if `certificates create --type DEVELOPER_ID_APPLICATION` is refused, they make it in Xcode or on the Apple Developer website.

```sh
ditto -c -k --keepParent Example.app Example.zip
asc notarize submit Example.zip --wait --dry-run
asc notarize log <submission-id>                 # issues, and warnings even when it is Accepted
xcrun stapler staple Example.app
```

- Without `--wait`, success only means that the file was uploaded. It passed when the status is `Accepted`.
- A wait that runs out does not cancel it. Don't submit again: use `asc notarize status <submission-id>`, or `asc notarize history` if you lost the id.
