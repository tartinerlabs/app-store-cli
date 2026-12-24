import { readFile } from "node:fs/promises";
import * as z from "zod";
import type { AscClient } from "../asc/client.ts";
import {
  bundleIdIdSchema,
  type Collection,
  enumValue,
  findIncluded,
  linkages,
  paging,
  provisioning,
  type Resource,
  type Single,
} from "../asc/provisioning.ts";
import { commaList, cursorSchema, limitSchema } from "../schemas/common.ts";
import {
  InvalidInputError,
  NotFoundError,
  UploadIncompleteError,
} from "../utils/errors.ts";

export const bundleIdsInput = z.object({
  identifier: z.string().trim().min(1).optional(),
  platform: commaList(enumValue),
  limit: limitSchema,
  cursor: cursorSchema,
});

/** Bundle IDs (identifiers) with their enabled capabilities. */
export async function listBundleIds(
  client: AscClient,
  input: z.output<typeof bundleIdsInput>,
) {
  return provisioning(async () => {
    const response = await client.get<
      Collection<{
        name?: string;
        identifier?: string;
        platform?: string;
        seedId?: string;
      }>
    >("/v1/bundleIds", {
      include: ["bundleIdCapabilities"],
      "fields[bundleIds]": [
        "name",
        "identifier",
        "platform",
        "seedId",
        "bundleIdCapabilities",
      ],
      "fields[bundleIdCapabilities]": ["capabilityType", "settings"],
      "limit[bundleIdCapabilities]": 50,
      "filter[identifier]": input.identifier,
      "filter[platform]": input.platform,
      sort: "identifier",
      limit: input.limit,
      cursor: input.cursor,
    });
    return {
      bundleIds: response.data.map(({ id, attributes, relationships }) => ({
        id,
        identifier: attributes?.identifier,
        name: attributes?.name,
        platform: attributes?.platform,
        teamId: attributes?.seedId,
        capabilities: linkages(relationships?.bundleIdCapabilities).map(
          (link) => {
            const capability = findIncluded(response.included, link);
            return {
              type: capability?.capabilityType,
              settings: capability?.settings ?? undefined,
            };
          },
        ),
      })),
      ...paging(response),
    };
  });
}

export const devicesInput = z.object({
  platform: commaList(enumValue),
  status: commaList(z.enum(["ENABLED", "DISABLED"])),
  name: z.string().trim().min(1).optional(),
  limit: limitSchema,
  cursor: cursorSchema,
});

/** Registered devices: name, UDID, platform, model and status. */
export async function listDevices(
  client: AscClient,
  input: z.output<typeof devicesInput>,
) {
  return provisioning(async () => {
    const response = await client.get<
      Collection<{
        name?: string;
        udid?: string;
        platform?: string;
        deviceClass?: string;
        model?: string | null;
        status?: string;
        addedDate?: string;
      }>
    >("/v1/devices", {
      "filter[platform]": input.platform,
      "filter[status]": input.status,
      "filter[name]": input.name,
      sort: "name",
      limit: input.limit,
      cursor: input.cursor,
    });
    return {
      devices: response.data.map(({ id, attributes: device }) => ({
        id,
        name: device?.name,
        udid: device?.udid,
        platform: device?.platform,
        deviceClass: device?.deviceClass,
        model: device?.model,
        status: device?.status,
        addedDate: device?.addedDate,
      })),
      ...paging(response),
    };
  });
}

// ---- Bundle IDs, capabilities and devices (#132) ----

/** Platforms a bundle ID or device is registered for (Apple's BundleIdPlatform). */
export const BUNDLE_ID_PLATFORMS = ["IOS", "MAC_OS", "UNIVERSAL"] as const;

/** Apple's CapabilityType values. */
export const CAPABILITY_TYPES = [
  "ICLOUD",
  "IN_APP_PURCHASE",
  "GAME_CENTER",
  "PUSH_NOTIFICATIONS",
  "WALLET",
  "INTER_APP_AUDIO",
  "MAPS",
  "ASSOCIATED_DOMAINS",
  "PERSONAL_VPN",
  "APP_GROUPS",
  "HEALTHKIT",
  "HOMEKIT",
  "WIRELESS_ACCESSORY_CONFIGURATION",
  "APPLE_PAY",
  "DATA_PROTECTION",
  "SIRIKIT",
  "NETWORK_EXTENSIONS",
  "MULTIPATH",
  "HOT_SPOT",
  "NFC_TAG_READING",
  "CLASSKIT",
  "AUTOFILL_CREDENTIAL_PROVIDER",
  "ACCESS_WIFI_INFORMATION",
  "NETWORK_CUSTOM_PROTOCOL",
  "COREMEDIA_HLS_LOW_LATENCY",
  "SYSTEM_EXTENSION_INSTALL",
  "USER_MANAGEMENT",
  "APPLE_ID_AUTH",
] as const;

const PROFILES_NOTE =
  "Existing profiles do not pick this up on their own: renew the profiles that need it with profiles renew.";

interface BundleIdAttributes {
  name?: string;
  identifier?: string;
  platform?: string;
  seedId?: string;
}

interface CapabilityAttributes {
  capabilityType?: string;
  settings?: unknown;
}

interface DeviceAttributes {
  name?: string;
  udid?: string;
  platform?: string;
  status?: string;
}

function shapeBundleId(id: string, attributes: BundleIdAttributes | undefined) {
  return {
    id,
    identifier: attributes?.identifier,
    name: attributes?.name,
    platform: attributes?.platform,
    teamId: attributes?.seedId,
  };
}

export const createBundleIdInput = z.object({
  identifier: z
    .string({ error: "Give the identifier with --identifier." })
    .trim()
    .regex(
      /^[A-Za-z0-9.-]+(\.\*)?$/,
      "Must be a reverse-DNS identifier such as com.example.app, or a wildcard such as com.example.*.",
    ),
  name: z
    .string({ error: "Give a description with --name." })
    .trim()
    .min(1)
    .max(255),
  platform: z.enum(BUNDLE_ID_PLATFORMS, {
    error: `Give --platform, one of ${BUNDLE_ID_PLATFORMS.join(", ")}.`,
  }),
  dryRun: z.boolean().default(false),
});

/** Registers a bundle ID. With `dryRun`, shows whether the identifier is taken. */
export async function createBundleId(
  client: AscClient,
  input: z.output<typeof createBundleIdInput>,
) {
  return provisioning(async () => {
    const existing = await client.get<Collection<BundleIdAttributes>>(
      "/v1/bundleIds",
      { "filter[identifier]": input.identifier, limit: 200 },
    );
    // Apple's filter matches prefixes too, so compare exactly.
    const taken = existing.data.find(
      (item) => item.attributes?.identifier === input.identifier,
    );
    if (taken) {
      throw new InvalidInputError(
        `${input.identifier} is already registered as bundle ID ${taken.id}. Nothing was changed.`,
      );
    }
    const bundleId = {
      identifier: input.identifier,
      name: input.name,
      platform: input.platform,
    };
    if (input.dryRun) {
      return { dryRun: true, action: "create-bundle-id", bundleId };
    }
    const created = await client.post<Single<BundleIdAttributes>>(
      "/v1/bundleIds",
      { data: { type: "bundleIds", attributes: bundleId } },
    );
    return {
      dryRun: false,
      action: "create-bundle-id",
      bundleId: shapeBundleId(created.data.id, created.data.attributes),
    };
  });
}

export const bundleIdCapabilitiesInput = z.object({
  bundleIdId: bundleIdIdSchema,
});

async function readCapabilities(client: AscClient, bundleIdId: string) {
  // Apple refuses `limit` on this relationship and returns every capability.
  const response = await client.get<Collection<CapabilityAttributes>>(
    `/v1/bundleIds/${bundleIdId}/bundleIdCapabilities`,
  );
  return response.data.map(({ id, attributes }) => ({
    id,
    type: attributes?.capabilityType,
    settings: attributes?.settings ?? undefined,
  }));
}

/** A bundle ID's enabled capabilities with their settings. */
export async function listBundleIdCapabilities(
  client: AscClient,
  input: z.output<typeof bundleIdCapabilitiesInput>,
) {
  return provisioning(async () => ({
    bundleIdId: input.bundleIdId,
    capabilities: await readCapabilities(client, input.bundleIdId),
  }));
}

const capabilitySchema = z.enum(CAPABILITY_TYPES, {
  error: `Give --capability, one of ${CAPABILITY_TYPES.join(", ")}.`,
});

export const enableCapabilityInput = z.object({
  bundleIdId: bundleIdIdSchema,
  capability: capabilitySchema,
  /** KEY=OPTION pairs such as ICLOUD_VERSION=XCODE_6. */
  setting: z
    .array(
      z
        .string()
        .trim()
        .regex(
          /^[A-Z0-9_]{1,60}=[A-Z0-9_]{1,60}$/,
          "Give each --setting as KEY=OPTION, such as DATA_PROTECTION_PERMISSION_LEVEL=COMPLETE_PROTECTION.",
        ),
    )
    .optional(),
  dryRun: z.boolean().default(false),
});

/** Groups KEY=OPTION pairs into Apple's CapabilitySetting list. */
function capabilitySettings(pairs: string[] | undefined) {
  if (!pairs?.length) return undefined;
  const byKey = new Map<string, string[]>();
  for (const pair of pairs) {
    const [key = "", option = ""] = pair.split("=");
    byKey.set(key, [...(byKey.get(key) ?? []), option]);
  }
  return [...byKey].map(([key, options]) => ({
    key,
    options: options.map((option) => ({ key: option, enabled: true })),
  }));
}

/** Turns on a capability for a bundle ID. With `dryRun`, prints the current ones. */
export async function enableCapability(
  client: AscClient,
  input: z.output<typeof enableCapabilityInput>,
) {
  return provisioning(async () => {
    const current = await readCapabilities(client, input.bundleIdId);
    if (current.some((item) => item.type === input.capability)) {
      throw new InvalidInputError(
        `${input.capability} is already enabled for bundle ID ${input.bundleIdId}. To change its settings, disable it and enable it again. Nothing was changed.`,
      );
    }
    const settings = capabilitySettings(input.setting);
    if (input.dryRun) {
      return {
        dryRun: true,
        action: "enable-capability",
        bundleIdId: input.bundleIdId,
        capability: input.capability,
        settings,
        current,
      };
    }
    const created = await client.post<Single<CapabilityAttributes>>(
      "/v1/bundleIdCapabilities",
      {
        data: {
          type: "bundleIdCapabilities",
          attributes: { capabilityType: input.capability, settings },
          relationships: {
            bundleId: { data: { type: "bundleIds", id: input.bundleIdId } },
          },
        },
      },
    );
    return {
      dryRun: false,
      action: "enable-capability",
      bundleIdId: input.bundleIdId,
      capability: {
        id: created.data.id,
        type: created.data.attributes?.capabilityType,
        settings: created.data.attributes?.settings ?? undefined,
      },
      note: PROFILES_NOTE,
    };
  });
}

export const disableCapabilityInput = z.object({
  bundleIdId: bundleIdIdSchema,
  capability: capabilitySchema,
  dryRun: z.boolean().default(false),
});

/** Turns off a capability. With `dryRun`, prints the capability. */
export async function disableCapability(
  client: AscClient,
  input: z.output<typeof disableCapabilityInput>,
) {
  return provisioning(async () => {
    const current = await readCapabilities(client, input.bundleIdId);
    const capability = current.find((item) => item.type === input.capability);
    if (!capability) {
      throw new NotFoundError(
        `${input.capability} is not enabled for bundle ID ${input.bundleIdId}. Nothing was changed.`,
      );
    }
    if (input.dryRun) {
      return {
        dryRun: true,
        action: "disable-capability",
        bundleIdId: input.bundleIdId,
        capability,
      };
    }
    await client.delete(`/v1/bundleIdCapabilities/${capability.id}`);
    return {
      dryRun: false,
      action: "disable-capability",
      bundleIdId: input.bundleIdId,
      capability,
      note: PROFILES_NOTE,
    };
  });
}

/** An iPhone, iPad or Mac UDID: hex digits, with hyphens in newer formats. */
const udidSchema = z
  .string()
  .trim()
  .regex(/^[0-9A-Fa-f-]{20,40}$/, "Must be a device UDID.");

const deviceSchema = z.object({
  name: z.string().trim().min(1).max(50),
  udid: udidSchema,
  platform: z.enum(BUNDLE_ID_PLATFORMS),
});

export const registerDevicesInput = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  udid: udidSchema.optional(),
  platform: z.enum(BUNDLE_ID_PLATFORMS).default("IOS"),
  file: z.string().trim().min(1).optional(),
  dryRun: z.boolean().default(false),
});

/** Apple's device upload file uses `ios` and `mac`; this also takes the API's names. */
function devicePlatform(value: string | undefined, fallback: string): string {
  const platform = (value ?? "").trim().toUpperCase();
  if (!platform) return fallback;
  if (platform === "MAC" || platform === "MACOS") return "MAC_OS";
  return platform;
}

/**
 * Reads a device list: one device per line as `UDID,name[,platform]` (comma
 * or tab separated, as in the file the Developer website takes). A header
 * line and lines starting with # are skipped.
 */
async function readDeviceFile(path: string, fallbackPlatform: string) {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new InvalidInputError(`Could not read the --file ${path}.`);
  }
  const devices: z.output<typeof deviceSchema>[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [udid, name, platform] = line
      .split(/\t|,/)
      .map((cell) => cell.trim());
    if (index === 0 && /^(device id|udid)$/i.test(udid ?? "")) continue;
    const parsed = deviceSchema.safeParse({
      udid,
      name,
      platform: devicePlatform(platform, fallbackPlatform),
    });
    if (!parsed.success) {
      throw new InvalidInputError(
        `Line ${index + 1} of ${path} is not UDID,name[,platform] with platform IOS or MAC_OS. Nothing was changed.`,
      );
    }
    devices.push(parsed.data);
  }
  if (devices.length === 0) {
    throw new InvalidInputError(`${path} lists no devices.`);
  }
  return devices;
}

/** Every registered device, following pages. */
async function allDevices(client: AscClient) {
  const result: Resource<DeviceAttributes>[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const response = await client.get<Collection<DeviceAttributes>>(
      "/v1/devices",
      {
        "fields[devices]": ["name", "udid", "platform", "status"],
        limit: 200,
        cursor,
      },
    );
    result.push(...response.data);
    cursor = paging(response).nextCursor;
    if (!cursor) break;
  }
  return result;
}

/**
 * Registers one device (--name, --udid) or every device in --file, skipping
 * UDIDs already registered. With `dryRun`, prints what it would register.
 */
export async function registerDevices(
  client: AscClient,
  input: z.output<typeof registerDevicesInput>,
) {
  let wanted: z.output<typeof deviceSchema>[];
  if (input.file !== undefined) {
    if (input.name !== undefined || input.udid !== undefined) {
      throw new InvalidInputError(
        "Give --file or --name and --udid, not both.",
      );
    }
    wanted = await readDeviceFile(input.file, input.platform);
  } else {
    if (input.name === undefined || input.udid === undefined) {
      throw new InvalidInputError(
        "Give the device with --name and --udid, or several with --file.",
      );
    }
    wanted = [{ name: input.name, udid: input.udid, platform: input.platform }];
  }
  const seen = new Set<string>();
  for (const device of wanted) {
    const key = device.udid.toLowerCase();
    if (seen.has(key)) {
      throw new InvalidInputError(
        `UDID ${device.udid} is listed twice. Nothing was changed.`,
      );
    }
    seen.add(key);
  }
  return provisioning(async () => {
    const registered = new Map(
      (await allDevices(client)).map((device) => [
        device.attributes?.udid?.toLowerCase(),
        device,
      ]),
    );
    const alreadyRegistered = wanted
      .filter((device) => registered.has(device.udid.toLowerCase()))
      .map((device) => {
        const found = registered.get(device.udid.toLowerCase());
        return {
          id: found?.id,
          name: found?.attributes?.name,
          udid: device.udid,
          status: found?.attributes?.status,
        };
      });
    const toRegister = wanted.filter(
      (device) => !registered.has(device.udid.toLowerCase()),
    );
    if (input.dryRun) {
      return {
        dryRun: true,
        action: "register-devices",
        toRegister,
        alreadyRegistered,
        warning:
          "Each device registered counts against the membership year's device limit, even if it is disabled later; it cannot be removed until the membership year renews.",
      };
    }
    const created: {
      id: string;
      name?: string;
      udid?: string;
      platform?: string;
    }[] = [];
    for (const device of toRegister) {
      try {
        const response = await client.post<Single<DeviceAttributes>>(
          "/v1/devices",
          { data: { type: "devices", attributes: device } },
        );
        created.push({
          id: response.data.id,
          name: response.data.attributes?.name,
          udid: response.data.attributes?.udid,
          platform: response.data.attributes?.platform,
        });
      } catch (error) {
        if (created.length === 0) throw error;
        throw new UploadIncompleteError(
          `Registered ${created.length} of ${toRegister.length} devices (${created.map((item) => item.udid).join(", ")}) before ${device.udid} failed; run the command again to register the rest.`,
          { cause: error },
        );
      }
    }
    return {
      dryRun: false,
      action: "register-devices",
      registered: created,
      alreadyRegistered,
      note: "Existing development and ad hoc profiles do not include new devices: renew them with profiles renew --device.",
    };
  });
}
