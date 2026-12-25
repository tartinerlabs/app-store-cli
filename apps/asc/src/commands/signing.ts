import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as z from "zod";
import type { AscClient } from "../asc/client.ts";
import { provisioning } from "../asc/provisioning.ts";
import {
  decryptFile,
  encryptFile,
  openGitStore,
  type SigningStore,
} from "../asc/store.ts";
import {
  AscApiError,
  classifyError,
  InvalidInputError,
  NotFoundError,
  UploadIncompleteError,
} from "../utils/errors.ts";
import {
  CERTIFICATE_TYPES,
  needsDevices,
  PROFILE_TYPES,
  type ProfilePlan,
  requestCertificate,
  requestProfile,
} from "./provisioning.ts";

// A signing store keeps one team's certificates, private keys and profiles,
// each encrypted (see src/asc/store.ts), as:
//
//   certs/<CERTIFICATE_TYPE>/<certificate-id>.cer.enc   certificate (DER)
//   certs/<CERTIFICATE_TYPE>/<certificate-id>.key.enc   private key (PKCS#8 PEM)
//   profiles/<PROFILE_TYPE>/<bundle-identifier>/<profile-id>.mobileprovision.enc
//
// The passphrase comes from an environment variable and is never stored,
// printed or logged; decrypted files go only to the --out-dir the user names.

const PASSPHRASE_ENV = "ASC_SIGNING_PASSPHRASE";

const MIN_PASSPHRASE = 12;

interface Linkage {
  type: string;
  id: string;
}

interface Single<Attributes> {
  data: {
    id: string;
    attributes?: Attributes;
    relationships?: Record<
      string,
      { data?: Linkage | Linkage[] | null } | undefined
    >;
  };
}

interface Collection<Attributes> {
  data: Single<Attributes>["data"][];
}

const storeOptions = {
  gitUrl: z
    .string({ error: "Give the store's repository with --git-url." })
    .trim()
    .min(1, "Give the store's repository with --git-url."),
  branch: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._/-]{1,100}$/, "Must be a branch name.")
    .optional(),
};

/** A bundle identifier such as com.example.app; it is also a store directory. */
const identifierSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/,
    "Must be a bundle identifier such as com.example.app.",
  );

export const syncSigningInput = z.object({
  ...storeOptions,
  type: z.enum(CERTIFICATE_TYPES, {
    error: `Give --type, one of ${CERTIFICATE_TYPES.join(", ")}.`,
  }),
  profileType: z.enum(PROFILE_TYPES).optional(),
  bundleId: z.array(identifierSchema).optional(),
  outDir: z.string().trim().min(1).optional(),
  readonly: z.boolean().default(false),
  renewWithinDays: z.coerce.number().int().min(0).max(365).default(30),
  passphraseEnv: z
    .string()
    .trim()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "Must be an environment variable name.")
    .default(PASSPHRASE_ENV),
  commonName: z.string().trim().min(1).max(64).default("App Store Connect CLI"),
  dryRun: z.boolean().default(false),
});

function readPassphrase(name: string): string {
  const passphrase = process.env[name];
  if (!passphrase) {
    throw new InvalidInputError(
      `Set the signing store passphrase in the ${name} environment variable.`,
    );
  }
  if (passphrase.length < MIN_PASSPHRASE) {
    throw new InvalidInputError(
      `The passphrase in ${name} must be at least ${MIN_PASSPHRASE} characters.`,
    );
  }
  return passphrase;
}

/** Reads a resource, or undefined when Apple no longer has it. */
async function readOrGone<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AscApiError && error.status === 404) return undefined;
    throw error;
  }
}

function linkages(value: { data?: Linkage | Linkage[] | null } | undefined) {
  const data = value?.data;
  if (!data) return [];
  return Array.isArray(data) ? data : [data];
}

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

interface CertificateState {
  id: string;
  type: string;
  expirationDate?: string;
  status: "current" | "create" | "created";
}

interface ProfileState {
  identifier: string;
  type: string;
  id?: string;
  name: string;
  uuid?: string;
  expirationDate?: string;
  status: "current" | "create" | "created";
}

/** A usable certificate with its contents and private key, decrypted. */
interface SigningCertificate {
  certificate: CertificateState;
  certificateDer: Uint8Array;
  privateKeyPem: Uint8Array;
}

/** A profile a sync keeps: its name at Apple and its directory in the store. */
interface ProfileTarget {
  identifier: string;
  type: string;
  name: string;
  directory: string;
}

/** A profile to create, with the Apple IDs it needs. */
interface ProfileRequest extends ProfileTarget {
  bundleId: string;
  devices: string[];
}

/** A profile the store already has, with its contents, or one to create. */
type PlannedProfile =
  | { profile: ProfileState; content: Uint8Array }
  | { profile: ProfileState; request: ProfileRequest };

/** What makes a stored profile usable: its certificate and the time it must outlast. */
interface ProfileNeeds {
  certificate: CertificateState | undefined;
  threshold: number;
}

/** The open store and the passphrase that encrypts its files. */
interface StoreAccess {
  store: SigningStore;
  passphrase: string;
}

const expiresAfter = (expiration: string | undefined, time: number) =>
  expiration !== undefined && Date.parse(expiration) > time;

/** Where the store keeps a certificate and its private key. */
const certificatePaths = (type: string, id: string) => ({
  cer: `certs/${type}/${id}.cer.enc`,
  key: `certs/${type}/${id}.key.enc`,
});

/**
 * The stored certificate that expires last, if Apple still has it, and in
 * `removed` the files of those that have expired or that Apple no longer has.
 */
async function findStoredCertificate(
  client: AscClient,
  store: SigningStore,
  type: string,
  { now, threshold }: { now: number; threshold: number },
) {
  const removed: string[] = [];
  const stored = await store.list(`certs/${type}`);
  let certificate: CertificateState | undefined;
  for (const path of stored.filter((item) => item.endsWith(".cer.enc"))) {
    const id = fileName(path).replace(/\.cer\.enc$/, "");
    const { key } = certificatePaths(type, id);
    const found = await readOrGone(() =>
      client.get<Single<{ expirationDate?: string }>>(`/v1/certificates/${id}`),
    );
    const expiration = found?.data.attributes?.expirationDate;
    if (!found || (expiration && Date.parse(expiration) <= now)) {
      removed.push(path, key);
      continue;
    }
    if (
      stored.includes(key) &&
      expiresAfter(expiration, threshold) &&
      (!certificate?.expirationDate ||
        Date.parse(expiration ?? "") > Date.parse(certificate.expirationDate))
    ) {
      certificate = { id, type, expirationDate: expiration, status: "current" };
    }
  }
  return { certificate, removed };
}

async function loadStoredCertificate(
  { store, passphrase }: StoreAccess,
  certificate: CertificateState,
): Promise<SigningCertificate> {
  const { cer, key } = certificatePaths(certificate.type, certificate.id);
  const certificateDer = await decryptFile(
    passphrase,
    cer,
    await store.read(cer),
  );
  const privateKeyPem = await decryptFile(
    passphrase,
    key,
    await store.read(key),
  );
  return { certificate, certificateDer, privateKeyPem };
}

/** Creates a certificate on App Store Connect and saves it to the store at once. */
async function createStoredCertificate(
  client: AscClient,
  { store, passphrase }: StoreAccess,
  { type, commonName }: { type: string; commonName: string },
): Promise<SigningCertificate> {
  const issued = await requestCertificate(client, type, commonName);
  const certificate: CertificateState = {
    id: issued.certificate.id,
    type,
    expirationDate: issued.certificate.expirationDate,
    status: "created",
  };
  const certificateDer = issued.content();
  const privateKeyPem = new TextEncoder().encode(issued.privateKeyPem);
  const { cer, key } = certificatePaths(type, certificate.id);
  await store.write(cer, await encryptFile(passphrase, cer, certificateDer));
  await store.write(key, await encryptFile(passphrase, key, privateKeyPem));
  // Kept right away: without the store, the new private key is lost.
  try {
    await store.save(`Add ${type} certificate`);
  } catch (error) {
    throw new UploadIncompleteError(
      `Created certificate ${certificate.id} on App Store Connect, but the signing store was not updated, so its private key is lost: revoke it with certificates revoke and run signing sync again.`,
      { cause: error },
    );
  }
  return { certificate, certificateDer, privateKeyPem };
}

/**
 * The first stored profile that is active, not expiring and signed by the
 * certificate, with its path, and in `removed` the paths of all the others.
 * None is usable with a certificate that was just created.
 */
async function findStoredProfile(
  client: AscClient,
  store: SigningStore,
  { identifier, type, name, directory }: ProfileTarget,
  { certificate, threshold }: ProfileNeeds,
) {
  const removed: string[] = [];
  let current: { profile: ProfileState; path: string } | undefined;
  for (const path of await store.list(directory)) {
    const id = fileName(path).replace(/\.mobileprovision\.enc$/, "");
    const found = await readOrGone(() =>
      client.get<
        Single<{
          name?: string;
          profileState?: string;
          expirationDate?: string;
          uuid?: string;
        }>
      >(`/v1/profiles/${id}`, {
        include: ["certificates"],
        "fields[profiles]": [
          "name",
          "profileState",
          "expirationDate",
          "uuid",
          "certificates",
        ],
        "limit[certificates]": 50,
      }),
    );
    const attributes = found?.data.attributes;
    const signedBy = linkages(found?.data.relationships?.certificates);
    if (
      !current &&
      certificate?.status === "current" &&
      attributes?.profileState === "ACTIVE" &&
      expiresAfter(attributes.expirationDate, threshold) &&
      signedBy.some((link) => link.id === certificate.id)
    ) {
      const profile: ProfileState = {
        identifier,
        type,
        id,
        name: attributes.name ?? name,
        uuid: attributes.uuid,
        expirationDate: attributes.expirationDate,
        status: "current",
      };
      current = { profile, path };
    } else {
      removed.push(path);
    }
  }
  return { current, removed };
}

/** Apple's ID for a registered bundle identifier. */
async function findBundleId(client: AscClient, identifier: string) {
  const bundle = await client.get<Collection<{ identifier?: string }>>(
    "/v1/bundleIds",
    { "filter[identifier]": identifier, limit: 200 },
  );
  const bundleId = bundle.data.find(
    (item) => item.attributes?.identifier === identifier,
  );
  if (!bundleId) {
    throw new NotFoundError(
      `${identifier} is not a registered bundle ID; register it with bundle-ids create.`,
    );
  }
  return bundleId.id;
}

/**
 * The enabled devices for a profile type that names devices; none for others.
 * Refuses if there are none to name, so call it before the first write.
 */
async function profileDevices(client: AscClient, type: string) {
  if (!needsDevices(type)) return [];
  const platform = type.startsWith("MAC_") ? "MAC_OS" : "IOS";
  const enabled = await client.get<Collection<unknown>>("/v1/devices", {
    "filter[status]": "ENABLED",
    "filter[platform]": platform,
    limit: 200,
  });
  if (enabled.data.length === 0) {
    throw new InvalidInputError(
      `A ${type} profile needs at least one enabled ${platform} device, and the team has none. Register one with devices register, or enable one on Apple's developer website, then run signing sync again. Nothing was changed.`,
    );
  }
  return enabled.data.map((device) => device.id);
}

/** Requests a profile, first deleting the old ones with exactly its name. */
async function replaceProfile(client: AscClient, plan: ProfilePlan) {
  const { name } = plan;
  // Apple refuses a second profile with the same name: replace ours.
  // Unverified: whether the filter is exact, and an app's profile name
  // starts its extensions' names, so compare it before deleting.
  const named = await client.get<Collection<{ name?: string }>>(
    "/v1/profiles",
    { "filter[name]": name, "fields[profiles]": ["name"], limit: 200 },
  );
  const deleted: string[] = [];
  try {
    for (const old of named.data) {
      if (old.attributes?.name !== name) continue;
      await client.delete(`/v1/profiles/${old.id}`);
      deleted.push(old.id);
    }
    return await requestProfile(client, plan);
  } catch (error) {
    if (deleted.length === 0) throw error;
    throw new UploadIncompleteError(
      `The old profile ${name} (${deleted.join(", ")}) was already deleted and has no replacement yet; run signing sync again to create it.`,
      { cause: error },
    );
  }
}

/** Creates a profile and writes it to the store, which the caller saves. */
async function createStoredProfile(
  client: AscClient,
  { store, passphrase }: StoreAccess,
  { identifier, type, name, directory, bundleId, devices }: ProfileRequest,
  certificateId: string,
) {
  const issued = await replaceProfile(client, {
    name,
    type,
    bundleId,
    certificates: [certificateId],
    devices,
  });
  const content = issued.content();
  const path = `${directory}/${issued.profile.id}.mobileprovision.enc`;
  try {
    await store.write(path, await encryptFile(passphrase, path, content));
  } catch (error) {
    // The profiles created before this one may still be saved: leave no
    // incomplete file among them.
    await store.remove(path);
    throw error;
  }
  const profile: ProfileState = {
    identifier,
    type,
    id: issued.profile.id,
    name,
    uuid: issued.profile.uuid,
    expirationDate: issued.profile.expirationDate,
    status: "created",
  };
  return { profile, content };
}

/**
 * Finds the profile of each --bundle-id in the store, or what creating it
 * takes. Writes nothing and makes every check that can refuse, so it runs
 * before the first write. `removed` is what the store no longer needs.
 */
async function planProfiles(
  client: AscClient,
  { store, passphrase }: StoreAccess,
  input: z.output<typeof syncSigningInput>,
  needs: ProfileNeeds,
) {
  const planned: PlannedProfile[] = [];
  const removed: string[] = [];
  let devices: string[] | undefined;
  // A repeated one would delete the profile just created for the first.
  for (const identifier of new Set(input.bundleId)) {
    const type = input.profileType as string;
    const name = `asc ${type} ${identifier}`;
    const directory = `profiles/${type}/${identifier}`;
    const target = { identifier, type, name, directory };
    const stored = await findStoredProfile(client, store, target, needs);
    removed.push(...stored.removed);
    if (stored.current) {
      const { profile, path } = stored.current;
      planned.push({
        profile,
        content: await decryptFile(passphrase, path, await store.read(path)),
      });
      continue;
    }
    if (input.readonly) {
      throw new InvalidInputError(
        `The signing store has no usable ${type} profile for ${identifier}. Run signing sync without --readonly where creating one is allowed. Nothing was changed.`,
      );
    }
    devices ??= await profileDevices(client, type);
    const bundleId = await findBundleId(client, identifier);
    planned.push({
      profile: { identifier, type, name, status: "create" },
      request: { ...target, bundleId, devices },
    });
  }
  return { planned, removed };
}

/**
 * Creates the planned profiles the store does not have and writes them to it.
 * If one fails, saves those created before it, since the caller will not.
 */
async function createProfiles(
  client: AscClient,
  access: StoreAccess,
  planned: PlannedProfile[],
  certificateId: string,
) {
  const profiles: { profile: ProfileState; content: Uint8Array }[] = [];
  for (const item of planned) {
    if ("content" in item) {
      profiles.push(item);
      continue;
    }
    try {
      profiles.push(
        // Inside the try, or a 403 loses the hint about team keys.
        await provisioning(() =>
          createStoredProfile(client, access, item.request, certificateId),
        ),
      );
    } catch (error) {
      const created = createdProfiles(profiles.map(({ profile }) => profile));
      if (created.length === 0) throw error;
      const outcome = await access.store
        .save(`Add ${item.request.type} profiles`)
        .then(
          () =>
            "and saved what was created in the signing store; run signing sync again to create the rest.",
          (saveError) =>
            `but the signing store could not be saved (${classifyError(saveError).message}); run signing sync again, which replaces what was created.`,
        );
      throw new UploadIncompleteError(
        `Created ${created.join(", ")} before the one for ${item.request.identifier} failed, ${outcome}`,
        { cause: error },
      );
    }
  }
  return profiles;
}

const createdProfiles = (profiles: ProfileState[]) =>
  profiles
    .filter((profile) => profile.status === "created")
    .map((profile) => `profile ${profile.id}`);

/**
 * Makes the store hold a usable certificate of --type and, for each
 * --bundle-id, a usable --profile-type profile signed by it, creating or
 * renewing what is missing, expired, expiring within --renew-within-days or
 * no longer on Apple's side; then writes the decrypted files to --out-dir.
 * With --readonly it never creates anything and fails if the store is not
 * usable. With `dryRun` it only reports the plan and writes no files.
 */
export async function syncSigning(
  client: AscClient,
  input: z.output<typeof syncSigningInput>,
) {
  if (input.bundleId?.length && !input.profileType) {
    throw new InvalidInputError("Give --profile-type with --bundle-id.");
  }
  const passphrase = readPassphrase(input.passphraseEnv);
  const write = !input.dryRun && !input.readonly;
  const now = Date.now();
  const threshold = now + input.renewWithinDays * 86_400_000;

  return provisioning(async () => {
    const store = await openGitStore({
      url: input.gitUrl,
      branch: input.branch,
    });
    try {
      const access = { store, passphrase };
      const stored = await findStoredCertificate(client, store, input.type, {
        now,
        threshold,
      });
      let signing: SigningCertificate | undefined;
      if (stored.certificate) {
        signing = await loadStoredCertificate(access, stored.certificate);
      } else if (input.readonly) {
        throw new InvalidInputError(
          `The signing store has no ${input.type} certificate valid for more than ${input.renewWithinDays} days. Run signing sync without --readonly where creating one is allowed. Nothing was changed.`,
        );
      }
      // Without a certificate, no stored profile counts as usable.
      const { planned, removed: unused } = await planProfiles(
        client,
        access,
        input,
        { certificate: stored.certificate, threshold },
      );
      if (write) {
        signing ??= await createStoredCertificate(client, access, input);
      }
      const certificate = signing?.certificate;
      const synced =
        write && certificate
          ? await createProfiles(client, access, planned, certificate.id)
          : planned;
      const profiles = synced.map(({ profile }) => profile);

      const removed = [...stored.removed, ...unused];
      const result = {
        action: "signing-sync",
        readonly: input.readonly,
        certificate: certificate ?? {
          type: input.type,
          status: "create" as const,
        },
        profiles,
        removedFromStore: [...new Set(removed)],
      };
      if (input.dryRun) {
        return { dryRun: true, ...result };
      }

      let committed = false;
      if (write) {
        const created = createdProfiles(profiles);
        const newCertificate =
          certificate?.status === "created" ? certificate.id : undefined;
        for (const path of removed) await store.remove(path);
        committed =
          (await saveStore(
            store,
            `Sync ${input.type} signing${input.profileType ? ` and ${input.profileType} profiles` : ""}`,
            { created, newCertificate },
          )) ||
          created.length > 0 ||
          newCertificate !== undefined;
      }

      const files = await writeOutputs(input.outDir, {
        certificate,
        certificateDer: signing?.certificateDer,
        privateKeyPem: signing?.privateKeyPem,
        profileType: input.profileType,
        profileFiles: synced.flatMap((item) =>
          "content" in item
            ? [{ identifier: item.profile.identifier, content: item.content }]
            : [],
        ),
      });
      return { dryRun: false, ...result, committed, files };
    } finally {
      await store.close();
    }
  });
}

/**
 * Saves the store; if that fails after creating something, says what was
 * made. A new certificate is already in the store by then, with its key.
 */
async function saveStore(
  store: SigningStore,
  message: string,
  {
    created,
    newCertificate,
  }: { created: string[]; newCertificate: string | undefined },
): Promise<boolean> {
  try {
    return await store.save(message);
  } catch (error) {
    if (created.length === 0 && !newCertificate) throw error;
    const parts = [
      created.length > 0
        ? `Created ${created.join(", ")} on App Store Connect, but the signing store was not updated with them; run signing sync again, which replaces them.`
        : "The signing store was not cleaned up; run signing sync again.",
      ...(newCertificate
        ? [
            `The new certificate ${newCertificate} and its private key are already in the store: do not revoke it.`,
          ]
        : []),
    ];
    throw new UploadIncompleteError(parts.join(" "), { cause: error });
  }
}

/** Writes the decrypted files to the directory the user named, readable only by them. */
async function writeOutputs(
  outDir: string | undefined,
  outputs: {
    certificate: CertificateState | undefined;
    certificateDer: Uint8Array | undefined;
    privateKeyPem: Uint8Array | undefined;
    profileType: string | undefined;
    profileFiles: { identifier: string; content: Uint8Array }[];
  },
) {
  if (!outDir) return undefined;
  const directory = resolve(outDir);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const save = async (name: string, data: Uint8Array) => {
    const path = join(directory, name);
    // Not Bun.write: in Bun 1.5.0 it ignores `mode`, so others could read the file until chmod.
    await writeFile(path, data, { mode: 0o600 });
    await chmod(path, 0o600);
    return path;
  };
  const { certificate, certificateDer, privateKeyPem } = outputs;
  return {
    certificate:
      certificate && certificateDer
        ? await save(`${certificate.id}.cer`, certificateDer)
        : undefined,
    privateKey:
      certificate && privateKeyPem
        ? await save(`${certificate.id}.key`, privateKeyPem)
        : undefined,
    profiles: await Promise.all(
      outputs.profileFiles.map((file) =>
        save(
          `${file.identifier}.${outputs.profileType}.mobileprovision`,
          file.content,
        ),
      ),
    ),
  };
}

export const nukeSigningInput = z.object({
  ...storeOptions,
  type: z.enum(CERTIFICATE_TYPES, {
    error: `Give --type, one of ${CERTIFICATE_TYPES.join(", ")}.`,
  }),
  profileType: z.array(z.enum(PROFILE_TYPES)).optional(),
  dryRun: z.boolean().default(false),
});

async function removeAll(store: SigningStore, directories: string[]) {
  const paths: string[] = [];
  for (const directory of directories)
    paths.push(...(await store.list(directory)));
  return paths;
}

/**
 * Revokes every certificate of --type on App Store Connect, deletes every
 * profile of each --profile-type, and removes them from the store. With
 * `dryRun`, lists what it would remove.
 */
export async function nukeSigning(
  client: AscClient,
  input: z.output<typeof nukeSigningInput>,
) {
  return provisioning(async () => {
    const store = await openGitStore({
      url: input.gitUrl,
      branch: input.branch,
    });
    try {
      const certificates = await client.get<
        Collection<{
          name?: string;
          serialNumber?: string;
          expirationDate?: string;
        }>
      >("/v1/certificates", {
        "filter[certificateType]": input.type,
        limit: 200,
      });
      const profiles = input.profileType?.length
        ? await client.get<Collection<{ name?: string; profileType?: string }>>(
            "/v1/profiles",
            { "filter[profileType]": input.profileType, limit: 200 },
          )
        : { data: [] };
      const storeFiles = await removeAll(store, [
        `certs/${input.type}`,
        ...(input.profileType ?? []).map((type) => `profiles/${type}`),
      ]);
      const plan = {
        action: "signing-nuke",
        certificates: certificates.data.map(({ id, attributes }) => ({
          id,
          name: attributes?.name,
          serialNumber: attributes?.serialNumber,
          expirationDate: attributes?.expirationDate,
        })),
        profiles: profiles.data.map(({ id, attributes }) => ({
          id,
          name: attributes?.name,
          type: attributes?.profileType,
        })),
        storeFiles,
      };
      if (input.dryRun) {
        return {
          dryRun: true,
          ...plan,
          warning: `This revokes every ${input.type} certificate of the team, including ones made outside this store, and deletes the profiles listed. It cannot be undone: builds signed with these certificates can no longer be installed from these profiles, and every machine needs signing sync again.`,
        };
      }
      const done: string[] = [];
      try {
        for (const profile of plan.profiles) {
          await readOrGone(() => client.delete(`/v1/profiles/${profile.id}`));
          done.push(`profile ${profile.id}`);
        }
        for (const certificate of plan.certificates) {
          await readOrGone(() =>
            client.delete(`/v1/certificates/${certificate.id}`),
          );
          done.push(`certificate ${certificate.id}`);
        }
        for (const path of storeFiles) await store.remove(path);
        await store.save(`Remove ${input.type} signing`);
      } catch (error) {
        if (done.length === 0) throw error;
        throw new UploadIncompleteError(
          `Removed ${done.join(", ")} before stopping; run signing nuke again to finish.`,
          { cause: error },
        );
      }
      return { dryRun: false, ...plan };
    } finally {
      await store.close();
    }
  });
}
