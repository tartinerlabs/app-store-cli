import { Command, Option } from "commander";
import {
  BUNDLE_ID_PLATFORMS,
  bundleIdCapabilitiesInput,
  bundleIdsInput,
  CAPABILITY_TYPES,
  createBundleId,
  createBundleIdInput,
  devicesInput,
  disableCapability,
  disableCapabilityInput,
  enableCapability,
  enableCapabilityInput,
  listBundleIdCapabilities,
  listBundleIds,
  listDevices,
  registerDevices,
  registerDevicesInput,
} from "../commands/identifiers.ts";
import {
  CERTIFICATE_TYPES,
  certificatesInput,
  createCertificate,
  createCertificateInput,
  createProfile,
  createProfileInput,
  deleteProfile,
  deleteProfileInput,
  listCertificates,
  listProfiles,
  PROFILE_TYPES,
  profilesInput,
  renewCertificate,
  renewCertificateInput,
  renewProfile,
  renewProfileInput,
  revokeCertificate,
  revokeCertificateInput,
} from "../commands/provisioning.ts";
import type { CliContext } from "./context.ts";
import {
  collectList,
  COMMON_NAME,
  CURSOR,
  DRY_RUN,
  LIMIT,
  TEAM_KEY,
} from "./options.ts";

export function registerProvisioning(
  program: Command,
  { run, runWrite }: CliContext,
): void {
  const KEY_OUT = [
    "--key-out <path>",
    "new file for the private key (PKCS#8 PEM, readable only by you); never overwritten (required)",
  ] as const;
  const CERT_OUT = [
    "--cert-out <path>",
    "new file for the certificate (DER .cer); never overwritten (required)",
  ] as const;

  const certificates = program
    .command("certificates")
    .description(
      `Signing certificates: type, platform, serial number and expiry. ${TEAM_KEY}`,
    )
    .option(
      "--type <types>",
      "only these certificate types, comma-separated, such as DISTRIBUTION,IOS_DISTRIBUTION",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, certificatesInput, options, listCertificates);
    });

  certificates
    .command("create")
    .description(
      `Create a certificate from a new RSA 2048 private key, writing the key and the certificate to the files you name. The key is never printed. With --dry-run, checks the files and lists the existing certificates of that type. ${TEAM_KEY}`,
    )
    .addOption(
      new Option("--type <type>", "certificate type (required)").choices([
        ...CERTIFICATE_TYPES,
      ]),
    )
    .option(...KEY_OUT)
    .option(...CERT_OUT)
    .option(...COMMON_NAME)
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `certificates` also has --type, so Commander gives it the value.
      await runWrite(
        command,
        createCertificateInput,
        command.optsWithGlobals(),
        createCertificate,
      );
    });

  certificates
    .command("renew")
    .description(
      `Create a replacement for an expiring certificate: a new certificate of the same type from a new private key. The old one keeps working until it expires or is revoked. With --dry-run, prints the certificate it replaces. ${TEAM_KEY}`,
    )
    .argument(
      "<certificate-id>",
      "certificate id from the certificates command",
    )
    .option(...KEY_OUT)
    .option(...CERT_OUT)
    .option(...COMMON_NAME)
    .option(...DRY_RUN)
    .action(async (certificateId: string, options, command: Command) => {
      await runWrite(
        command,
        renewCertificateInput,
        { certificateId, ...options },
        renewCertificate,
      );
    });

  certificates
    .command("revoke")
    .description(
      `Revoke a certificate. This cannot be undone and makes every profile that includes it invalid; with --dry-run, prints the certificate and those profiles. ${TEAM_KEY}`,
    )
    .argument(
      "<certificate-id>",
      "certificate id from the certificates command",
    )
    .option(...DRY_RUN)
    .action(async (certificateId: string, options, command: Command) => {
      await runWrite(
        command,
        revokeCertificateInput,
        { certificateId, dryRun: options.dryRun },
        revokeCertificate,
      );
    });

  const profiles = program
    .command("profiles")
    .description(
      `Provisioning profiles: type, state, expiry, bundle ID, certificates and devices (up to 50 of each shown). Never prints the profile contents. ${TEAM_KEY}`,
    )
    .option(
      "--type <types>",
      "only these profile types, comma-separated, such as IOS_APP_STORE",
    )
    .option("--state <states>", "only ACTIVE or INVALID profiles")
    .option("--name <name>", "only the profile with this name")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, profilesInput, options, listProfiles);
    });

  profiles
    .command("create")
    .description(
      `Create a provisioning profile for a bundle ID and certificates (and, for development and ad hoc profiles, devices) and write it to --out. With --dry-run, prints what it would create. ${TEAM_KEY}`,
    )
    .option(
      "--name <name>",
      "the profile's name, unique in the team (required)",
    )
    .addOption(
      new Option("--type <type>", "profile type (required)").choices([
        ...PROFILE_TYPES,
      ]),
    )
    .option(
      "--bundle-id <id>",
      "bundle ID resource id from the bundle-ids command (required)",
    )
    .option(
      "--certificate <ids>",
      "certificate ids from the certificates command; repeat or comma-separate (required)",
      collectList,
    )
    .option(
      "--device <ids>",
      "device ids from the devices command, for development and ad hoc profiles; repeat or comma-separate",
      collectList,
    )
    .option(
      "--out <path>",
      "new file for the profile; never overwritten (required)",
    )
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `profiles` also has --type and --name, so Commander gives it those values.
      const options = command.optsWithGlobals();
      await runWrite(
        command,
        createProfileInput,
        { ...options, certificate: options.certificate ?? [] },
        createProfile,
      );
    });

  profiles
    .command("renew")
    .description(
      `Replace an invalid or expiring profile: deletes it and creates one with the same name, type, bundle ID, certificates and devices (or the ones you give), written to --out. With --dry-run, prints the profile it replaces and what it would create. ${TEAM_KEY}`,
    )
    .argument("<profile-id>", "profile id from the profiles command")
    .option(
      "--certificate <ids>",
      "use these certificates instead; repeat or comma-separate",
      collectList,
    )
    .option(
      "--device <ids>",
      "use these devices instead; repeat or comma-separate",
      collectList,
    )
    .option(
      "--out <path>",
      "new file for the profile; never overwritten (required)",
    )
    .option(...DRY_RUN)
    .action(async (profileId: string, options, command: Command) => {
      await runWrite(
        command,
        renewProfileInput,
        { profileId, ...options },
        renewProfile,
      );
    });

  profiles
    .command("delete")
    .description(
      `Delete a provisioning profile. This cannot be undone; with --dry-run, prints the profile. ${TEAM_KEY}`,
    )
    .argument("<profile-id>", "profile id from the profiles command")
    .option(...DRY_RUN)
    .action(async (profileId: string, options, command: Command) => {
      await runWrite(
        command,
        deleteProfileInput,
        { profileId, dryRun: options.dryRun },
        deleteProfile,
      );
    });

  const bundleIds = program
    .command("bundle-ids")
    .description(
      `Bundle IDs (App IDs) with their capabilities. Use the id as --bundle-id in profiles create. ${TEAM_KEY}`,
    )
    .option(
      "--identifier <bundle-id>",
      "only this identifier, such as com.example.app",
    )
    .option(
      "--platform <platforms>",
      "only these platforms, such as IOS,MAC_OS",
    )
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, bundleIdsInput, options, listBundleIds);
    });

  bundleIds
    .command("create")
    .description(
      `Register a bundle ID. With --dry-run, checks that the identifier is free. ${TEAM_KEY}`,
    )
    .option(
      "--identifier <bundle-id>",
      "reverse-DNS identifier such as com.example.app (required)",
    )
    .option(
      "--name <name>",
      "a description shown on the Developer website (required)",
    )
    .addOption(
      new Option("--platform <platform>", "platform (required)").choices([
        ...BUNDLE_ID_PLATFORMS,
      ]),
    )
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `bundle-ids` also has --identifier and --platform.
      await runWrite(
        command,
        createBundleIdInput,
        command.optsWithGlobals(),
        createBundleId,
      );
    });

  bundleIds
    .command("capabilities")
    .description(
      `A bundle ID's enabled capabilities and their settings. ${TEAM_KEY}`,
    )
    .argument(
      "<bundle-id-id>",
      "bundle ID resource id from the bundle-ids command",
    )
    .action(async (bundleIdId: string, _options, command: Command) => {
      await run(
        command,
        bundleIdCapabilitiesInput,
        { bundleIdId },
        listBundleIdCapabilities,
      );
    });

  const CAPABILITY = new Option(
    "--capability <type>",
    "capability type (required)",
  ).choices([...CAPABILITY_TYPES]);

  bundleIds
    .command("enable")
    .description(
      `Turn on a capability for a bundle ID, with --setting KEY=OPTION where it has settings. Existing profiles do not pick it up until renewed. With --dry-run, prints the current capabilities. ${TEAM_KEY}`,
    )
    .argument(
      "<bundle-id-id>",
      "bundle ID resource id from the bundle-ids command",
    )
    .addOption(CAPABILITY)
    .option(
      "--setting <key=option>",
      "a setting such as ICLOUD_VERSION=XCODE_6 or APPLE_ID_AUTH_APP_CONSENT=PRIMARY_APP_CONSENT; repeatable",
      collectList,
    )
    .option(...DRY_RUN)
    .action(async (bundleIdId: string, options, command: Command) => {
      await runWrite(
        command,
        enableCapabilityInput,
        { bundleIdId, ...options },
        enableCapability,
      );
    });

  bundleIds
    .command("disable")
    .description(
      `Turn off a capability for a bundle ID. With --dry-run, prints the capability. ${TEAM_KEY}`,
    )
    .argument(
      "<bundle-id-id>",
      "bundle ID resource id from the bundle-ids command",
    )
    .addOption(CAPABILITY)
    .option(...DRY_RUN)
    .action(async (bundleIdId: string, options, command: Command) => {
      await runWrite(
        command,
        disableCapabilityInput,
        { bundleIdId, ...options },
        disableCapability,
      );
    });

  const devices = program
    .command("devices")
    .description(
      `Registered devices: name, UDID, platform, model and status. Use the id as --device in profiles create. ${TEAM_KEY}`,
    )
    .option(
      "--platform <platforms>",
      "only these platforms, such as IOS,MAC_OS",
    )
    .option("--status <statuses>", "only ENABLED or DISABLED devices")
    .option("--name <name>", "only devices with this name")
    .option(...(LIMIT as [string, string, string]))
    .option(...CURSOR)
    .action(async (options, command: Command) => {
      await run(command, devicesInput, options, listDevices);
    });

  devices
    .command("register")
    .description(
      `Register a device (--name and --udid) or every device in --file, skipping UDIDs already registered. Each counts against the yearly device limit and cannot be removed until the membership year renews. With --dry-run, prints what it would register. ${TEAM_KEY}`,
    )
    .option("--name <name>", "the device's name")
    .option("--udid <udid>", "the device's UDID")
    .addOption(
      new Option(
        "--platform <platform>",
        "platform, and the default for --file lines without one (default: IOS)",
      ).choices([...BUNDLE_ID_PLATFORMS]),
    )
    .option(
      "--file <path>",
      "a file with one UDID,name[,platform] per line (comma or tab separated, platform ios or mac)",
    )
    .option(...DRY_RUN)
    .action(async (_options, command: Command) => {
      // `devices` also has --name and --platform.
      await runWrite(
        command,
        registerDevicesInput,
        command.optsWithGlobals(),
        registerDevices,
      );
    });
}
