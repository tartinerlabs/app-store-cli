import { access, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as z from "zod";
import type { AscClient, AscQuery } from "../asc/client.ts";
import { createSigningRequest } from "../asc/csr.ts";
import {
  bundleIdIdSchema,
  type Collection,
  enumValue,
  findIncluded,
  type Linkage,
  linkages,
  paging,
  provisioning,
  type Resource,
  type Single,
} from "../asc/provisioning.ts";
import {
  commaList,
  cursorSchema,
  idSchema,
  limitSchema,
} from "../schemas/common.ts";
import {
  InvalidInputError,
  UnexpectedResponseError,
  UploadIncompleteError,
} from "../utils/errors.ts";

// Certificates, profiles, bundle IDs and devices are Apple's Provisioning
// endpoints. Private keys and profile contents only ever go to files the user
// names: never to stdout, errors or logs.

const certificateIdSchema = idSchema("certificates");

const profileIdSchema = idSchema("profiles");

const deviceIdSchema = idSchema("devices");

/** A file to create; an existing file is never overwritten. */
const outputPath = (option: string) =>
  z
    .string({ error: `Give the file to write with ${option}.` })
    .trim()
    .min(1, `Give the file to write with ${option}.`);

/** Certificate types `certificates create` makes: ones that need only a CSR. */
export const CERTIFICATE_TYPES = [
  "DEVELOPMENT",
  "DISTRIBUTION",
  "IOS_DEVELOPMENT",
  "IOS_DISTRIBUTION",
  "MAC_APP_DEVELOPMENT",
  "MAC_APP_DISTRIBUTION",
  "MAC_INSTALLER_DISTRIBUTION",
  "DEVELOPER_ID_APPLICATION",
  "DEVELOPER_ID_APPLICATION_G2",
] as const;

export const PROFILE_TYPES = [
  "IOS_APP_DEVELOPMENT",
  "IOS_APP_STORE",
  "IOS_APP_ADHOC",
  "IOS_APP_INHOUSE",
  "MAC_APP_DEVELOPMENT",
  "MAC_APP_STORE",
  "MAC_APP_DIRECT",
  "TVOS_APP_DEVELOPMENT",
  "TVOS_APP_STORE",
  "TVOS_APP_ADHOC",
  "TVOS_APP_INHOUSE",
  "MAC_CATALYST_APP_DEVELOPMENT",
  "MAC_CATALYST_APP_STORE",
  "MAC_CATALYST_APP_DIRECT",
] as const;

/** Development and ad hoc profiles name the devices they install on. */
export function needsDevices(profileType: string): boolean {
  return /_(DEVELOPMENT|ADHOC)$/.test(profileType);
}

interface CertificateAttributes {
  name?: string;
  displayName?: string;
  certificateType?: string;
  platform?: string | null;
  serialNumber?: string;
  expirationDate?: string;
  activated?: boolean;
  certificateContent?: string;
}

interface ProfileAttributes {
  name?: string;
  platform?: string;
  profileType?: string;
  profileState?: string;
  uuid?: string;
  createdDate?: string;
  expirationDate?: string;
  profileContent?: string;
}

/** A certificate as the commands print it; its content is left out. */
function shapeCertificate(id: string, cert: CertificateAttributes | undefined) {
  return {
    id,
    name: cert?.name,
    displayName: cert?.displayName,
    type: cert?.certificateType,
    platform: cert?.platform,
    serialNumber: cert?.serialNumber,
    expirationDate: cert?.expirationDate,
    activated: cert?.activated,
  };
}

/** Fails, changing nothing, when the file exists: written files are never overwritten. */
async function ensureAbsent(path: string, option: string): Promise<string> {
  const absolute = resolve(path);
  const exists = await access(absolute).then(
    () => true,
    () => false,
  );
  if (exists) {
    throw new InvalidInputError(
      `${option} ${path} already exists; name a new file. Nothing was changed.`,
    );
  }
  return absolute;
}

/** Writes a new file readable only by the user; fails if it exists. */
async function writeNew(path: string, contents: string | Uint8Array) {
  await writeFile(path, contents, { flag: "wx", mode: 0o600 });
}

function decodeBase64(value: string | undefined, what: string): Uint8Array {
  if (!value) {
    throw new UnexpectedResponseError(
      `App Store Connect did not return the ${what}.`,
    );
  }
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

/** Every linkage of a to-many relationship, following pages. */
async function allLinkages(
  client: AscClient,
  path: string,
): Promise<Linkage[]> {
  const result: Linkage[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const response = await client.get<{
      data: Linkage[];
      links?: { next?: string };
    }>(path, { limit: 200, cursor });
    result.push(...response.data);
    cursor = paging(response).nextCursor;
    if (!cursor) break;
  }
  return result;
}

// ---- Read commands (#62) ----

export const certificatesInput = z.object({
  type: commaList(enumValue),
  limit: limitSchema,
  cursor: cursorSchema,
});

/** Signing certificates: type, serial number and expiry. */
export async function listCertificates(
  client: AscClient,
  input: z.output<typeof certificatesInput>,
) {
  return provisioning(async () => {
    const response = await client.get<Collection<CertificateAttributes>>(
      "/v1/certificates",
      {
        "filter[certificateType]": input.type,
        sort: "displayName",
        limit: input.limit,
        cursor: input.cursor,
      },
    );
    return {
      certificates: response.data.map(({ id, attributes }) =>
        shapeCertificate(id, attributes),
      ),
      ...paging(response),
    };
  });
}

export const profilesInput = z.object({
  type: commaList(enumValue),
  state: commaList(z.enum(["ACTIVE", "INVALID"])),
  name: z.string().trim().min(1).optional(),
  limit: limitSchema,
  cursor: cursorSchema,
});

const PROFILE_QUERY = {
  include: ["bundleId", "certificates", "devices"],
  "fields[profiles]": [
    "name",
    "platform",
    "profileType",
    "profileState",
    "uuid",
    "createdDate",
    "expirationDate",
    "bundleId",
    "certificates",
    "devices",
  ],
  "fields[bundleIds]": ["identifier", "name"],
  "fields[certificates]": [
    "name",
    "displayName",
    "certificateType",
    "platform",
    "serialNumber",
    "expirationDate",
    "activated",
  ],
  "fields[devices]": ["name", "udid", "platform", "status"],
  "limit[certificates]": 50,
  "limit[devices]": 50,
} satisfies AscQuery;

function shapeProfile(
  profile: Resource<ProfileAttributes>,
  included: Resource<Record<string, unknown>>[] | undefined,
) {
  const attributes = profile.attributes;
  const bundle = linkages(profile.relationships?.bundleId)[0];
  const bundleAttributes = bundle ? findIncluded(included, bundle) : undefined;
  const devices = linkages(profile.relationships?.devices);
  return {
    id: profile.id,
    name: attributes?.name,
    type: attributes?.profileType,
    state: attributes?.profileState,
    platform: attributes?.platform,
    uuid: attributes?.uuid,
    createdDate: attributes?.createdDate,
    expirationDate: attributes?.expirationDate,
    bundleId: bundle
      ? {
          id: bundle.id,
          identifier: bundleAttributes?.identifier,
          name: bundleAttributes?.name,
        }
      : undefined,
    certificates: linkages(profile.relationships?.certificates).map((link) =>
      shapeCertificate(
        link.id,
        findIncluded(included, link) as CertificateAttributes | undefined,
      ),
    ),
    deviceCount:
      profile.relationships?.devices?.meta?.paging?.total ?? devices.length,
    devices: devices.map((link) => {
      const device = findIncluded(included, link);
      return {
        id: link.id,
        name: device?.name,
        udid: device?.udid,
        platform: device?.platform,
        status: device?.status,
      };
    }),
  };
}

/** Provisioning profiles with their bundle ID, certificates and devices; never the profile contents. */
export async function listProfiles(
  client: AscClient,
  input: z.output<typeof profilesInput>,
) {
  return provisioning(async () => {
    const response = await client.get<Collection<ProfileAttributes>>(
      "/v1/profiles",
      {
        ...PROFILE_QUERY,
        "filter[profileType]": input.type,
        "filter[profileState]": input.state,
        "filter[name]": input.name,
        sort: "name",
        limit: input.limit,
        cursor: input.cursor,
      },
    );
    return {
      profiles: response.data.map((profile) =>
        shapeProfile(profile, response.included),
      ),
      ...paging(response),
    };
  });
}

// ---- Write commands (#99) ----

const certificateFiles = {
  keyOut: outputPath("--key-out"),
  certOut: outputPath("--cert-out"),
  commonName: z.string().trim().min(1).max(64).default("App Store Connect CLI"),
  dryRun: z.boolean().default(false),
};

export const createCertificateInput = z.object({
  type: z.enum(CERTIFICATE_TYPES, {
    error: `Give --type, one of ${CERTIFICATE_TYPES.join(", ")}.`,
  }),
  ...certificateFiles,
});

export const renewCertificateInput = z.object({
  certificateId: certificateIdSchema,
  ...certificateFiles,
});

async function readCertificate(client: AscClient, certificateId: string) {
  const response = await client.get<Single<CertificateAttributes>>(
    `/v1/certificates/${certificateId}`,
  );
  return shapeCertificate(response.data.id, response.data.attributes);
}

/**
 * Makes a key and CSR and asks Apple for the certificate, returning the key
 * (PKCS#8 PEM) and certificate (DER) for the caller to keep. Nothing is
 * written, so a caller that cannot keep them should revoke the certificate.
 */
export async function requestCertificate(
  client: AscClient,
  type: string,
  commonName: string,
) {
  const { privateKeyPem, csrPem } = await createSigningRequest(commonName);
  const created = await client.post<Single<CertificateAttributes>>(
    "/v1/certificates",
    {
      data: {
        type: "certificates",
        attributes: { certificateType: type, csrContent: csrPem },
      },
    },
  );
  return {
    certificate: shapeCertificate(created.data.id, created.data.attributes),
    privateKeyPem,
    content: () =>
      decodeBase64(created.data.attributes?.certificateContent, "certificate"),
  };
}

/**
 * Makes a key and CSR, writes the key file, then asks Apple for the
 * certificate and writes it. If Apple refuses, the key file is removed.
 */
async function issueCertificate(
  client: AscClient,
  type: string,
  input: { keyOut: string; certOut: string; commonName: string },
) {
  const { privateKeyPem, csrPem } = await createSigningRequest(
    input.commonName,
  );
  await writeNew(input.keyOut, privateKeyPem);
  let created: Single<CertificateAttributes>;
  try {
    created = await client.post<Single<CertificateAttributes>>(
      "/v1/certificates",
      {
        data: {
          type: "certificates",
          attributes: { certificateType: type, csrContent: csrPem },
        },
      },
    );
  } catch (error) {
    await rm(input.keyOut, { force: true });
    throw error;
  }
  const certificate = shapeCertificate(
    created.data.id,
    created.data.attributes,
  );
  try {
    await writeNew(
      input.certOut,
      decodeBase64(created.data.attributes?.certificateContent, "certificate"),
    );
  } catch (error) {
    throw new UploadIncompleteError(
      `Certificate ${certificate.id} was created and its private key written to ${input.keyOut}, but the certificate file was not written; download it from the Apple Developer website.`,
      { cause: error },
    );
  }
  return certificate;
}

/** Paths checked before anything is made: both new and different. */
async function checkCertificateFiles(input: {
  keyOut: string;
  certOut: string;
}) {
  const keyOut = await ensureAbsent(input.keyOut, "--key-out");
  const certOut = await ensureAbsent(input.certOut, "--cert-out");
  if (keyOut === certOut) {
    throw new InvalidInputError(
      "--key-out and --cert-out must be different files.",
    );
  }
  return { keyOut, certOut };
}

/**
 * Creates a signing certificate from a new RSA 2048 key: the key goes to
 * --key-out (PKCS#8 PEM, mode 600), the certificate to --cert-out (DER, as
 * Apple's .cer). With `dryRun`, lists the certificates of that type instead.
 */
export async function createCertificate(
  client: AscClient,
  input: z.output<typeof createCertificateInput>,
) {
  return provisioning(async () => {
    const files = await checkCertificateFiles(input);
    if (input.dryRun) {
      const existing = await client.get<Collection<CertificateAttributes>>(
        "/v1/certificates",
        { "filter[certificateType]": input.type, limit: 200 },
      );
      return {
        dryRun: true,
        action: "create-certificate",
        type: input.type,
        ...files,
        existing: existing.data.map(({ id, attributes }) =>
          shapeCertificate(id, attributes),
        ),
      };
    }
    const certificate = await issueCertificate(client, input.type, {
      ...input,
      ...files,
    });
    return {
      dryRun: false,
      action: "create-certificate",
      certificate,
      ...files,
    };
  });
}

/**
 * Creates a new certificate of the same type as an existing one, for one that
 * is expiring. The old one is left alone: revoke it once nothing uses it.
 */
export async function renewCertificate(
  client: AscClient,
  input: z.output<typeof renewCertificateInput>,
) {
  return provisioning(async () => {
    const files = await checkCertificateFiles(input);
    const replaces = await readCertificate(client, input.certificateId);
    if (!replaces.type) {
      throw new UnexpectedResponseError(
        "App Store Connect did not return the certificate's type.",
      );
    }
    if (input.dryRun) {
      return {
        dryRun: true,
        action: "renew-certificate",
        replaces,
        type: replaces.type,
        ...files,
      };
    }
    const certificate = await issueCertificate(client, replaces.type, {
      ...input,
      ...files,
    });
    return {
      dryRun: false,
      action: "renew-certificate",
      replaces,
      certificate,
      ...files,
      note: "The old certificate still works until it expires or is revoked. Renew the profiles that should use the new one with profiles renew --certificate.",
    };
  });
}

export const revokeCertificateInput = z.object({
  certificateId: certificateIdSchema,
  dryRun: z.boolean().default(false),
});

/** Profiles that include a certificate, which revoking it makes invalid. */
async function profilesUsing(client: AscClient, certificateId: string) {
  const found: { id: string; name?: string; type?: string; state?: string }[] =
    [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const response = await client.get<Collection<ProfileAttributes>>(
      "/v1/profiles",
      {
        include: ["certificates"],
        "fields[profiles]": [
          "name",
          "profileType",
          "profileState",
          "certificates",
        ],
        "fields[certificates]": ["serialNumber"],
        "limit[certificates]": 50,
        limit: 200,
        cursor,
      },
    );
    for (const profile of response.data) {
      if (
        linkages(profile.relationships?.certificates).some(
          (link) => link.id === certificateId,
        )
      ) {
        found.push({
          id: profile.id,
          name: profile.attributes?.name,
          type: profile.attributes?.profileType,
          state: profile.attributes?.profileState,
        });
      }
    }
    cursor = paging(response).nextCursor;
    if (!cursor) break;
  }
  return found;
}

/**
 * Revokes a certificate. Every profile that includes it becomes invalid, so
 * the dry run lists them.
 */
export async function revokeCertificate(
  client: AscClient,
  input: z.output<typeof revokeCertificateInput>,
) {
  return provisioning(async () => {
    const certificate = await readCertificate(client, input.certificateId);
    const affectedProfiles = await profilesUsing(client, input.certificateId);
    if (input.dryRun) {
      return {
        dryRun: true,
        action: "revoke-certificate",
        certificate,
        affectedProfiles,
        warning:
          "Revoking cannot be undone. Every profile listed becomes invalid, and builds signed with this certificate can no longer be installed from those profiles.",
      };
    }
    await client.delete(`/v1/certificates/${input.certificateId}`);
    return {
      dryRun: false,
      action: "revoke-certificate",
      certificate,
      affectedProfiles,
    };
  });
}

const ids = (schema: z.ZodType<string>) => z.array(schema).optional();

export const createProfileInput = z.object({
  name: z
    .string({ error: "Give the profile's name with --name." })
    .trim()
    .min(1),
  type: z.enum(PROFILE_TYPES, {
    error: `Give --type, one of ${PROFILE_TYPES.join(", ")}.`,
  }),
  bundleId: bundleIdIdSchema,
  certificate: z
    .array(certificateIdSchema)
    .min(
      1,
      "Give at least one --certificate id from the certificates command.",
    ),
  device: ids(deviceIdSchema),
  out: outputPath("--out"),
  dryRun: z.boolean().default(false),
});

export const renewProfileInput = z.object({
  profileId: profileIdSchema,
  certificate: ids(certificateIdSchema),
  device: ids(deviceIdSchema),
  out: outputPath("--out"),
  dryRun: z.boolean().default(false),
});

export interface ProfilePlan {
  name: string;
  type: string;
  bundleId: string;
  certificates: string[];
  devices: string[];
}

function checkDevices(plan: ProfilePlan) {
  if (needsDevices(plan.type) && plan.devices.length === 0) {
    throw new InvalidInputError(
      `A ${plan.type} profile needs at least one --device id from the devices command.`,
    );
  }
  if (!needsDevices(plan.type) && plan.devices.length > 0) {
    throw new InvalidInputError(
      `A ${plan.type} profile does not take devices; leave out --device.`,
    );
  }
}

/** Creates the profile and returns it with its contents, which the caller keeps. */
export async function requestProfile(client: AscClient, plan: ProfilePlan) {
  const created = await client.post<Single<ProfileAttributes>>("/v1/profiles", {
    data: {
      type: "profiles",
      attributes: { name: plan.name, profileType: plan.type },
      relationships: {
        bundleId: { data: { type: "bundleIds", id: plan.bundleId } },
        certificates: {
          data: plan.certificates.map((id) => ({ type: "certificates", id })),
        },
        ...(plan.devices.length > 0
          ? {
              devices: {
                data: plan.devices.map((id) => ({ type: "devices", id })),
              },
            }
          : {}),
      },
    },
  });
  const attributes = created.data.attributes;
  const profile = {
    id: created.data.id,
    name: attributes?.name,
    type: attributes?.profileType,
    state: attributes?.profileState,
    uuid: attributes?.uuid,
    expirationDate: attributes?.expirationDate,
  };
  return {
    profile,
    content: () => decodeBase64(attributes?.profileContent, "profile"),
  };
}

/** Creates the profile and writes its contents to `out`. */
async function issueProfile(client: AscClient, plan: ProfilePlan, out: string) {
  const { profile, content } = await requestProfile(client, plan);
  try {
    await writeNew(out, content());
  } catch (error) {
    throw new UploadIncompleteError(
      `Profile ${profile.id} was created, but its file was not written; download it from the Apple Developer website or Xcode.`,
      { cause: error },
    );
  }
  return profile;
}

/**
 * Creates a provisioning profile for a bundle ID, certificates and (for
 * development and ad hoc) devices, and writes it to --out. With `dryRun`,
 * only shows what would be created.
 */
export async function createProfile(
  client: AscClient,
  input: z.output<typeof createProfileInput>,
) {
  return provisioning(async () => {
    const out = await ensureAbsent(input.out, "--out");
    const plan: ProfilePlan = {
      name: input.name,
      type: input.type,
      bundleId: input.bundleId,
      certificates: input.certificate,
      devices: input.device ?? [],
    };
    checkDevices(plan);
    if (input.dryRun) {
      return { dryRun: true, action: "create-profile", profile: plan, out };
    }
    const profile = await issueProfile(client, plan, out);
    return { dryRun: false, action: "create-profile", profile, out };
  });
}

/**
 * Replaces a profile (an invalid or expiring one) with a new one of the same
 * name, type and bundle ID, keeping its certificates and devices unless
 * --certificate or --device name new ones. Apple has no regenerate call and,
 * as far as we know, refuses a duplicate profile name, so the old one is deleted first.
 */
export async function renewProfile(
  client: AscClient,
  input: z.output<typeof renewProfileInput>,
) {
  return provisioning(async () => {
    const out = await ensureAbsent(input.out, "--out");
    const existing = await client.get<Single<ProfileAttributes>>(
      `/v1/profiles/${input.profileId}`,
      {
        include: ["bundleId"],
        "fields[profiles]": [
          "name",
          "profileType",
          "profileState",
          "expirationDate",
          "bundleId",
        ],
        "fields[bundleIds]": ["identifier"],
      },
    );
    const old = existing.data.attributes;
    const bundle = linkages(existing.data.relationships?.bundleId)[0];
    if (!old?.name || !old.profileType || !bundle) {
      throw new UnexpectedResponseError(
        "App Store Connect did not return the profile's name, type and bundle ID.",
      );
    }
    const certificates =
      input.certificate ??
      (
        await allLinkages(
          client,
          `/v1/profiles/${input.profileId}/relationships/certificates`,
        )
      ).map((link) => link.id);
    const devices =
      input.device ??
      (needsDevices(old.profileType)
        ? (
            await allLinkages(
              client,
              `/v1/profiles/${input.profileId}/relationships/devices`,
            )
          ).map((link) => link.id)
        : []);
    if (certificates.length === 0) {
      throw new InvalidInputError(
        "The profile has no certificates left (they may have been revoked); name the new ones with --certificate.",
      );
    }
    const plan: ProfilePlan = {
      name: old.name,
      type: old.profileType,
      bundleId: bundle.id,
      certificates,
      devices,
    };
    checkDevices(plan);
    const replaces = {
      id: existing.data.id,
      name: old.name,
      type: old.profileType,
      state: old.profileState,
      expirationDate: old.expirationDate,
    };
    if (input.dryRun) {
      return {
        dryRun: true,
        action: "renew-profile",
        replaces,
        profile: plan,
        out,
      };
    }
    await client.delete(`/v1/profiles/${input.profileId}`);
    let profile: Awaited<ReturnType<typeof issueProfile>>;
    try {
      profile = await issueProfile(client, plan, out);
    } catch (error) {
      if (error instanceof UploadIncompleteError) throw error;
      throw new UploadIncompleteError(
        `Profile ${input.profileId} was deleted but the new one was not created; create it with profiles create --name "${plan.name}" --type ${plan.type} --bundle-id ${plan.bundleId}.`,
        { cause: error },
      );
    }
    return { dryRun: false, action: "renew-profile", replaces, profile, out };
  });
}

export const deleteProfileInput = z.object({
  profileId: profileIdSchema,
  dryRun: z.boolean().default(false),
});

/** Deletes a provisioning profile. With `dryRun`, only shows which one. */
export async function deleteProfile(
  client: AscClient,
  input: z.output<typeof deleteProfileInput>,
) {
  return provisioning(async () => {
    const response = await client.get<Single<ProfileAttributes>>(
      `/v1/profiles/${input.profileId}`,
      PROFILE_QUERY,
    );
    const profile = shapeProfile(response.data, response.included);
    if (input.dryRun) {
      return {
        dryRun: true,
        action: "delete-profile",
        profile,
        warning: "Deleting cannot be undone.",
      };
    }
    await client.delete(`/v1/profiles/${input.profileId}`);
    return { dryRun: false, action: "delete-profile", profile };
  });
}
