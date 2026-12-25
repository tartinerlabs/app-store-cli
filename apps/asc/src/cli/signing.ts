import { Command, Option } from "commander";
import {
  installSigning,
  installSigningInput,
  uninstallSigning,
  uninstallSigningInput,
} from "../commands/keychain.ts";
import { CERTIFICATE_TYPES, PROFILE_TYPES } from "../commands/provisioning.ts";
import {
  nukeSigning,
  nukeSigningInput,
  syncSigning,
  syncSigningInput,
} from "../commands/signing.ts";
import type { CliContext } from "./context.ts";
import { collectList, COMMON_NAME, DRY_RUN, TEAM_KEY } from "./options.ts";

export function registerSigning(
  program: Command,
  { runWrite, runLocalWrite }: CliContext,
): void {
  const STORE = [
    [
      "--git-url <url>",
      "the private git repository that holds the encrypted signing store (required)",
    ],
    ["--branch <branch>", "the store's branch (default: the repository's)"],
  ] as const;

  const signing = program
    .command("signing")
    .description(
      "Share one team's certificates, private keys and profiles through an encrypted store in a private git repository.",
    );

  signing
    .command("sync")
    .description(
      `Make the store hold a usable certificate of --type and, for each --bundle-id, a --profile-type profile signed by it, creating or renewing what is missing, invalid or expiring, then write the decrypted files to --out-dir (readable only by you). The passphrase comes from ASC_SIGNING_PASSPHRASE or --passphrase-env. --readonly never creates anything. A new development or ad hoc profile names every enabled device of its platform, and is refused if there is none. With --dry-run, prints the plan. ${TEAM_KEY}`,
    )
    .option(...STORE[0])
    .option(...STORE[1])
    .addOption(
      new Option("--type <type>", "certificate type (required)").choices([
        ...CERTIFICATE_TYPES,
      ]),
    )
    .addOption(
      new Option("--profile-type <type>", "profile type").choices([
        ...PROFILE_TYPES,
      ]),
    )
    .option(
      "--bundle-id <identifiers>",
      "bundle identifiers such as com.example.app to keep profiles for; repeat or comma-separate",
      collectList,
    )
    .option(
      "--out-dir <path>",
      "directory for the decrypted certificate, private key and profiles",
    )
    .option(
      "--readonly",
      "never create or renew; fail if the store is not usable",
    )
    .option(
      "--renew-within-days <days>",
      "renew a certificate or profile expiring within this many days",
      "30",
    )
    .option(
      "--passphrase-env <name>",
      "environment variable holding the store passphrase",
      "ASC_SIGNING_PASSPHRASE",
    )
    .option(...COMMON_NAME)
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runWrite(command, syncSigningInput, options, syncSigning);
    });

  signing
    .command("nuke")
    .description(
      `Revoke every certificate of --type on the team, delete every profile of each --profile-type, and remove them from the store. This cannot be undone; with --dry-run, lists what it would remove. ${TEAM_KEY}`,
    )
    .option(...STORE[0])
    .option(...STORE[1])
    .addOption(
      new Option("--type <type>", "certificate type (required)").choices([
        ...CERTIFICATE_TYPES,
      ]),
    )
    .option(
      "--profile-type <types>",
      "profile types to delete too; repeat or comma-separate",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runWrite(command, nukeSigningInput, options, nukeSigning);
    });

  const KEYCHAIN = [
    "--keychain <path>",
    "the keychain file, such as ~/Library/Keychains/ci.keychain-db (required)",
  ] as const;

  signing
    .command("install")
    .description(
      "macOS only: import a certificate and its private key (from certificates create or signing sync) into a keychain, created with --create-keychain for CI, unlock it, let codesign use the key without a prompt and add it to the search list; copy profiles to Xcode's profiles directory. The keychain password comes from ASC_KEYCHAIN_PASSWORD or --password-env. With --dry-run, checks the files. Needs no App Store Connect key.",
    )
    .option(...KEYCHAIN)
    .option("--create-keychain", "create the keychain; it must not exist")
    .option(
      "--password-env <name>",
      "environment variable holding the keychain password",
      "ASC_KEYCHAIN_PASSWORD",
    )
    .option("--cert <path>", "the certificate (.cer)")
    .option("--key <path>", "its private key (PEM)")
    .option(
      "--profile <paths>",
      "provisioning profiles to install; repeat or comma-separate",
      collectList,
    )
    .option(
      "--profiles-dir <path>",
      "where to install profiles (default: ~/Library/Developer/Xcode/UserData/Provisioning Profiles)",
    )
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(
        command,
        installSigningInput,
        options,
        installSigning,
      );
    });

  signing
    .command("uninstall")
    .description(
      "macOS only: remove a keychain, such as one made by signing install, from the search list and delete it with everything in it. It deletes whichever keychain file is named, except the login keychain. With --dry-run, prints the keychain.",
    )
    .option(...KEYCHAIN)
    .option(...DRY_RUN)
    .action(async (options, command: Command) => {
      await runLocalWrite(
        command,
        uninstallSigningInput,
        options,
        uninstallSigning,
      );
    });
}
