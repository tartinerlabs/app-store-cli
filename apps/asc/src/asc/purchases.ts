import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import * as z from "zod";
import { appIdSchema, idSchema, PLATFORMS } from "../schemas/common.ts";
import {
  AscApiError,
  InvalidInputError,
  NotEditableError,
  NotFoundError,
  UnexpectedResponseError,
  UploadIncompleteError,
} from "../utils/errors.ts";
import {
  allPages,
  type AscClient,
  type AscDocument,
  type AscQuery,
  type AscResource,
  related,
  type UploadOperation,
} from "./client.ts";
import { territorySchema } from "./prices.ts";
import {
  addToReview,
  reviewDraft,
  type ReviewItem,
  submitForReview,
} from "./review-submission.ts";

/**
 * What in-app purchases and subscriptions share: localized versions, review
 * screenshots, territories and submitting for review.
 *
 * Attributes are copied from Apple's responses through an allowlist rather
 * than asked for with sparse fieldsets, so an attribute Apple renames or
 * drops leaves a gap instead of failing the request. Offer code redemption
 * codes are never read: offer codes are listed with their counts only.
 */

export type Attributes = Record<string, unknown>;

/** The listed attributes of a resource, with those Apple left out as null. */
export function pick<Key extends string>(
  resource: AscResource<Attributes>,
  keys: readonly Key[],
): Record<Key, unknown> {
  return Object.fromEntries(
    keys.map((key) => [key, resource.attributes?.[key] ?? null]),
  ) as Record<Key, unknown>;
}

const LOCALIZATION_KEYS = ["locale", "name", "description"] as const;

/** Whether a date range holds today; a missing end is open. */
export function inEffect(
  startDate: unknown,
  endDate: unknown,
  on: string,
): boolean {
  const start = typeof startDate === "string" ? startDate.slice(0, 10) : null;
  const end = typeof endDate === "string" ? endDate.slice(0, 10) : null;
  return (start === null || start <= on) && (end === null || end > on);
}

/** Resolves undefined when Apple answers 404, as it does for something never set up. */
export async function unlessMissing<T>(
  read: Promise<T>,
): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof AscApiError && error.status === 404) return undefined;
    throw error;
  }
}

export async function readList(
  client: AscClient,
  path: string,
  query: AscQuery = {},
): Promise<AscDocument<Attributes>> {
  return allPages<Attributes>(client, path, { limit: 200, ...query });
}

/**
 * What differs between in-app purchases, subscriptions and subscription
 * groups. Each has versions holding its display names and descriptions,
 * which go through App Review; the prices, availability, review note and
 * review screenshot stay on the product.
 */
export interface VersionKind {
  /** What messages call one, such as "In-app purchase". */
  label: string;
  path: string;
  type: string;
  /** The version's relationship to it. */
  parent: string;
  versionType: string;
  /** The review submission item's relationship to the version. */
  reviewItem: ReviewItem["relationship"];
  localizationType: string;
  /** The text of a localization. */
  fields: readonly string[];
  /** The command that changes its text. */
  localize: string;
}

/** States of a version that App Review approved; a change of text needs a new version after them. */
const RELEASED_STATES = new Set(["APPROVED", "REPLACED_WITH_NEW_VERSION"]);

/** What to do about a version that is waiting for or in review, or ACCEPTED while another item of its submission was rejected. */
const WAIT_FOR_REVIEW =
  "Wait until App Review finishes. If it rejected something else in the same submission, resubmit or remove that in App Store Connect.";

function shapeVersion(resource: AscResource<Attributes>) {
  return { id: resource.id, ...pick(resource, ["version", "state"]) };
}

type ProductVersion = ReturnType<typeof shapeVersion>;

const newestFirst = (a: ProductVersion, b: ProductVersion) =>
  Number(b.version ?? 0) - Number(a.version ?? 0);

/** The versions a list of products or groups included for one of them, newest first. */
function includedVersions(
  document: AscDocument<Attributes>,
  resource: AscResource<Attributes>,
): ProductVersion[] {
  const ids = new Set(relatedIds(resource, "versions"));
  return (document.included ?? [])
    .filter((item) => ids.has(item.id))
    .map(shapeVersion)
    .sort(newestFirst);
}

/** A product's or group's versions, newest first. */
async function listVersions(
  client: AscClient,
  kind: VersionKind,
  id: string,
): Promise<ProductVersion[]> {
  const { data } = await readList(client, `${kind.path}/${id}/versions`);
  return data.map(shapeVersion).sort(newestFirst);
}

async function listLocalizations(
  client: AscClient,
  kind: VersionKind,
  versionId: string,
) {
  const { data } = await readList(
    client,
    `/v1/${kind.versionType}/${versionId}/localizations`,
  );
  return data;
}

/** A product's versions and states, and the newest version's text. */
export async function readText(
  client: AscClient,
  kind: VersionKind,
  id: string,
) {
  const versions = await listVersions(client, kind, id);
  const localizations = versions[0]
    ? await listLocalizations(client, kind, versions[0].id)
    : [];
  return {
    versions,
    localizations: localizations.map((item) => ({
      id: item.id,
      ...pick(item, LOCALIZATION_KEYS),
    })),
  };
}

export function shapePrice(
  document: AscDocument<Attributes>,
  price: AscResource<Attributes>,
  pricePoint: string,
) {
  const point = related<{ customerPrice?: string; proceeds?: string }>(
    document,
    price,
    pricePoint,
  );
  return {
    territory: price.relationships?.territory?.data?.id ?? null,
    currency:
      related<{ currency?: string }>(document, price, "territory")?.currency ??
      null,
    customerPrice: point?.customerPrice ?? null,
    proceeds: point?.proceeds ?? null,
    startDate: (price.attributes?.startDate as string | null) ?? null,
  };
}

export function sortByTerritory<T extends { territory: string | null }>(
  items: T[],
): T[] {
  return items.sort((a, b) =>
    (a.territory ?? "").localeCompare(b.territory ?? ""),
  );
}

/** The IDs of the resources a to-many relationship names. */
export function relatedIds(
  resource: AscResource<unknown>,
  name: string,
): string[] {
  const data: unknown = resource.relationships?.[name]?.data;
  return Array.isArray(data) ? data.map((item: { id: string }) => item.id) : [];
}

export const productIdSchema = z
  .string({ error: "Give the product ID with --product-id." })
  .trim()
  .regex(
    /^[A-Za-z0-9._-]{1,100}$/,
    "A product ID uses letters, digits, periods, hyphens and underscores, such as com.example.coins.",
  );

export const referenceNameSchema = z
  .string({ error: "Give the reference name with --reference-name." })
  .trim()
  .min(1)
  .max(64, "Apple limits reference names to 64 characters.");

export const reviewNoteSchema = z
  .string()
  .max(4000, "Apple limits review notes to 4000 characters.");

export const territoriesInput = {
  territories: z.array(territorySchema).max(200).default([]),
  all: z.boolean().default(false),
  availableInNewTerritories: z.boolean().optional(),
};

export function relationship(type: string, id: string) {
  return { data: { type, id } };
}

/** Attributes whose new value differs from the current one; at least one change is required. */
export function changes(
  current: Attributes,
  wanted: Record<string, unknown>,
): Record<string, unknown> {
  const given = Object.entries(wanted).filter(
    ([, value]) => value !== undefined,
  );
  if (given.length === 0) {
    throw new InvalidInputError("Give at least one value to change.");
  }
  return Object.fromEntries(
    given.filter(([key, value]) => current[key] !== value),
  );
}

interface LocalizeTarget {
  kind: VersionKind;
  id: string;
  locale: string;
  values: Record<string, string | undefined>;
  dryRun: boolean;
}

/**
 * Version states that accept changes of text.
 *
 * Assumption: Apple's guides call only PREPARE_FOR_SUBMISSION open for
 * editing, but App Store Connect edits a rejected or withdrawn version too,
 * and Apple refuses a new version while one of those exists.
 */
const EDITABLE_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
]);

/**
 * Creates the locale's localization, or changes the one that exists, in the
 * newest version, or in a new one when the newest is approved.
 *
 * Unverified: Apple says a new version captures the current text. What it
 * did not copy is taken from the approved version for this locale, and
 * reported as `notCopied` for the others until they are set, so neither is
 * lost unseen, even when an earlier run stopped after creating the version.
 */
export async function localize(client: AscClient, target: LocalizeTarget) {
  const { kind, id, locale } = target;
  const versions = await listVersions(client, kind, id);
  const [latest] = versions;
  const newVersion = !latest || RELEASED_STATES.has(String(latest.state));
  if (!newVersion && !EDITABLE_STATES.has(String(latest.state))) {
    throw new NotEditableError(
      `${kind.label} ${id} has version ${latest.version}, which is ${latest.state}, so its text cannot change. ${
        latest.state === "READY_FOR_REVIEW"
          ? "Remove it from the review submission being prepared in App Store Connect first."
          : WAIT_FOR_REVIEW
      }`,
    );
  }
  const approved = versions.find(({ state }) =>
    RELEASED_STATES.has(String(state)),
  );
  const live = approved
    ? await listLocalizations(client, kind, approved.id)
    : [];
  const before = newVersion
    ? live
    : await listLocalizations(client, kind, latest.id);
  const inLocale = (items: typeof live) =>
    items.find((item) => item.attributes?.locale === locale);
  const notCopied = (items: typeof live) => {
    const missing = live
      .map((item) => String(item.attributes?.locale))
      .filter(
        (item) =>
          item !== locale &&
          !items.some(({ attributes }) => attributes?.locale === item),
      );
    return missing.length > 0 ? { notCopied: missing } : {};
  };
  const existing = inLocale(before);
  const values = Object.fromEntries(
    Object.entries(target.values).filter(([, value]) => value !== undefined),
  );
  // A new localization keeps the approved text of a field that was not given.
  const text = {
    ...Object.fromEntries(
      kind.fields.flatMap((field) => {
        const value = inLocale(live)?.attributes?.[field];
        return value ? [[field, value]] : [];
      }),
    ),
    ...values,
  };
  const changed = existing ? changes(existing.attributes ?? {}, values) : text;
  const anyChange = Object.keys(changed).length > 0;
  const plan = {
    locale,
    action: existing ? "update" : "create",
    version: latest ?? null,
    newVersion: newVersion && anyChange,
    current: existing
      ? { id: existing.id, ...(existing.attributes ?? {}) }
      : null,
    changes: changed,
    ...notCopied(before),
  };
  if (target.dryRun || !anyChange) return { dryRun: target.dryRun, ...plan };

  /** Changes the localization `current` of a version, or adds one to it. */
  const save = async (versionId: string, current: typeof existing) => {
    const type = kind.localizationType;
    if (current) {
      await client.patch(`/v2/${type}/${current.id}`, {
        data: { type, id: current.id, attributes: changed },
      });
      return current.id;
    }
    const { data } = await client.post<{ data: AscResource }>(`/v2/${type}`, {
      data: {
        type,
        attributes: { locale, ...text },
        relationships: { version: relationship(kind.versionType, versionId) },
      },
    });
    return data.id;
  };
  if (!newVersion) {
    return { dryRun: false, ...plan, id: await save(latest.id, existing) };
  }
  const { data } = await client.post<{ data: AscResource<Attributes> }>(
    `/v1/${kind.versionType}`,
    {
      data: {
        type: kind.versionType,
        relationships: { [kind.parent]: relationship(kind.type, id) },
      },
    },
  );
  const version = shapeVersion(data);
  try {
    const copied = await listLocalizations(client, kind, version.id);
    return {
      dryRun: false,
      ...plan,
      ...notCopied(copied),
      createdVersion: version,
      id: await save(version.id, inLocale(copied)),
    };
  } catch (error) {
    throw new UploadIncompleteError(
      `Version ${version.version} (${version.id}) of ${kind.label.toLowerCase()} ${id} was created, but its ${locale} text was not saved; run the command again to finish.`,
      { cause: error },
    );
  }
}

export const nameSchema = z
  .string({ error: "Give the display name with --name." })
  .trim()
  .min(1)
  .max(35, "Apple limits display names to 35 characters.");

export const descriptionSchema = z
  .string()
  .max(55, "Apple limits descriptions to 55 characters.");

/** The territories asked for, or every App Store territory for `all`. */
export async function chooseTerritories(
  client: AscClient,
  input: { territories: string[]; all: boolean },
): Promise<string[]> {
  if (input.all === input.territories.length > 0) {
    throw new InvalidInputError(
      "Give the territories with --territory, such as USA,GBR, or --all for every territory.",
    );
  }
  if (!input.all) return [...new Set(input.territories)].sort();
  const all = await readList(client, "/v1/territories");
  return all.data.map((item) => item.id).sort();
}

export function territoryChanges(current: string[], wanted: string[]) {
  const before = new Set(current);
  const after = new Set(wanted);
  return {
    adding: wanted.filter((code) => !before.has(code)),
    removing: current.filter((code) => !after.has(code)),
  };
}

interface ScreenshotAttributes {
  fileName?: string;
  fileSize?: number;
  uploadOperations?: UploadOperation[];
  assetDeliveryState?: { state?: string } | null;
  // Checked against a live in-app purchase review screenshot.
  imageAsset?: { width?: number; height?: number } | null;
}

/** The product's review screenshot, or null when Apple answers 404 (none set). */
export async function readReviewScreenshot(
  client: AscClient,
  currentPath: string,
) {
  const current = await unlessMissing(
    client.get<{ data: AscResource<ScreenshotAttributes> | null }>(currentPath),
  );
  const screenshot = current?.data ?? null;
  if (!screenshot) return null;
  const attributes = screenshot.attributes ?? {};
  return {
    id: screenshot.id,
    fileName: attributes.fileName ?? null,
    fileSize: attributes.fileSize ?? null,
    width: attributes.imageAsset?.width ?? null,
    height: attributes.imageAsset?.height ?? null,
    state: attributes.assetDeliveryState?.state ?? null,
  };
}

interface ScreenshotTarget {
  type: string;
  parent: { relationship: string; type: string; id: string };
  currentPath: string;
  file: string;
  dryRun: boolean;
}

/**
 * Replaces the review screenshot: reserves the file, sends the parts Apple
 * lists (only to Apple's URLs), then commits it with its MD5. The old
 * screenshot is deleted first, since a product has one.
 */
export async function uploadReviewScreenshot(
  client: AscClient,
  target: ScreenshotTarget,
) {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await readFile(target.file));
  } catch {
    throw new NotFoundError(`Could not read the file ${target.file}.`);
  }
  if (bytes.length === 0) {
    throw new InvalidInputError(`${basename(target.file)} is empty.`);
  }
  const old = await readReviewScreenshot(client, target.currentPath);
  const plan = {
    file: basename(target.file),
    fileSize: bytes.length,
    replaces: old,
  };
  if (target.dryRun) return { dryRun: true, ...plan };
  if (old) await client.delete(`/v1/${target.type}/${old.id}`);
  let reserved: { data: AscResource<ScreenshotAttributes> };
  try {
    reserved = await client.post(`/v1/${target.type}`, {
      data: {
        type: target.type,
        attributes: { fileName: plan.file, fileSize: bytes.length },
        relationships: {
          [target.parent.relationship]: relationship(
            target.parent.type,
            target.parent.id,
          ),
        },
      },
    });
  } catch (error) {
    if (!old) throw error;
    throw new UploadIncompleteError(
      `The old screenshot (${old.id}) was already deleted, so the product has none until an upload succeeds.`,
      { cause: error },
    );
  }
  const id = reserved.data.id;
  try {
    const operations = reserved.data.attributes?.uploadOperations ?? [];
    if (operations.length === 0) {
      throw new UnexpectedResponseError(
        "App Store Connect reserved the screenshot but gave no upload operations.",
      );
    }
    for (const operation of operations) {
      const { offset = 0, length = 0 } = operation;
      if (offset < 0 || length <= 0 || offset + length > bytes.length) {
        throw new UnexpectedResponseError(
          "App Store Connect asked for a part outside the file.",
        );
      }
      await client.upload(operation, bytes.slice(offset, offset + length));
    }
    await client.patch(`/v1/${target.type}/${id}`, {
      data: {
        type: target.type,
        id,
        attributes: {
          uploaded: true,
          sourceFileChecksum: createHash("md5").update(bytes).digest("hex"),
        },
      },
    });
  } catch (error) {
    throw new UploadIncompleteError(
      `The screenshot was reserved as ${id} but not committed${old ? ", and the old one was already deleted" : ""}. Run the upload again.`,
      { cause: error },
    );
  }
  return { dryRun: false, ...plan, id };
}

export const reviewScreenshotInput = z.object({
  id: idSchema("iap or subscriptions"),
  file: z.string({ error: "Give the image with --file." }).min(1),
  dryRun: z.boolean().default(false),
});

export const reviewScreenshotReadInput = z.object({
  id: idSchema("iap or subscriptions"),
});

/** Version states Apple accepts in a review submission; READY_FOR_REVIEW is one already in a draft. */
const SUBMITTABLE_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "READY_FOR_REVIEW",
]);

/**
 * States of a product that Apple has approved at some point. Taken from
 * the state names; that a REMOVED_FROM_SALE product was always approved
 * first is unverified.
 */
const APPROVED_BEFORE = new Set([
  "APPROVED",
  "DEVELOPER_REMOVED_FROM_SALE",
  "REMOVED_FROM_SALE",
]);

export function wasApproved(
  document: AscDocument<Attributes>,
  resource: AscResource<Attributes>,
): boolean {
  return (
    APPROVED_BEFORE.has(String(resource.attributes?.state)) ||
    includedVersions(document, resource).some(({ state }) =>
      RELEASED_STATES.has(String(state)),
    )
  );
}

/** Asks for each listed product's or group's versions. */
const WITH_VERSIONS = { include: ["versions"], "limit[versions]": 50 };

/** A version to submit, with the product or group it belongs to. */
interface SubmitPart {
  kind: VersionKind;
  name: string;
  version: ProductVersion;
}

/** The product's or group's newest version, when it can go to review. */
export function partToSubmit(
  kind: VersionKind,
  document: AscDocument<Attributes>,
  resource: AscResource<Attributes>,
): SubmitPart {
  const { name, referenceName, state } = resource.attributes ?? {};
  const called = `${kind.label} ${String(name ?? referenceName ?? resource.id)}`;
  if (state === "MISSING_METADATA") {
    throw new InvalidInputError(
      `${called} is MISSING_METADATA: it still needs a localization (a subscription's group needs one too), price, availability or review screenshot.`,
    );
  }
  const [version] = includedVersions(document, resource);
  if (!version || RELEASED_STATES.has(String(version.state))) {
    throw new InvalidInputError(
      `${called} has no new version to submit${version ? `: version ${version.version} is ${version.state}` : ""}. Set its text with ${kind.localize}, which starts one.`,
    );
  }
  if (!SUBMITTABLE_STATES.has(String(version.state))) {
    throw new NotEditableError(
      `${called} has version ${version.version}, which is ${version.state}. ${
        version.state === "REJECTED"
          ? "Edit and resubmit it in App Store Connect."
          : WAIT_FOR_REVIEW
      }`,
    );
  }
  return { kind, name: called, version };
}

export const submitInput = {
  app: z
    .string({ error: "Give the app with --app, an id from the apps command." })
    .pipe(appIdSchema),
  platform: z.enum(PLATFORMS).default("IOS"),
  draftOnly: z.boolean().default(false),
  withDraftItems: z.boolean().default(false),
  dryRun: z.boolean().default(false),
};

export function listPurchases(client: AscClient, appId: string) {
  return readList(client, `/v1/apps/${appId}/inAppPurchasesV2`, WITH_VERSIONS);
}

/** The versions of purchases that are the app's first of their type, by id, with what they are the first of. */
export function firstPurchases(purchases: AscDocument<Attributes>) {
  const type = (item: AscResource<Attributes>) =>
    String(item.attributes?.inAppPurchaseType);
  const approved = new Set(
    purchases.data.filter((item) => wasApproved(purchases, item)).map(type),
  );
  return new Map(
    purchases.data
      .filter((item) => !approved.has(type(item)))
      .flatMap((item) =>
        includedVersions(purchases, item).map(
          ({ id }) => [id, `${type(item)} in-app purchase`] as const,
        ),
      ),
  );
}

/** The app's subscription groups, each with its subscriptions. */
export async function listGroups(client: AscClient, appId: string) {
  const document = await readList(
    client,
    `/v1/apps/${appId}/subscriptionGroups`,
    WITH_VERSIONS,
  );
  const groups = [];
  for (const group of document.data) {
    const subscriptions = await readList(
      client,
      `/v1/subscriptionGroups/${group.id}/subscriptions`,
      WITH_VERSIONS,
    );
    groups.push({
      group,
      subscriptions,
      /** Whether one of its subscriptions was approved. */
      approved: subscriptions.data.some((item) =>
        wasApproved(subscriptions, item),
      ),
    });
  }
  return { document, groups };
}

/** As `firstPurchases`, for subscriptions: all of them until the app's first is approved. */
export function firstSubscriptions(
  groups: Awaited<ReturnType<typeof listGroups>>["groups"],
) {
  return new Map(
    groups.some(({ approved }) => approved)
      ? []
      : groups.flatMap(({ subscriptions }) =>
          subscriptions.data.flatMap((item) =>
            includedVersions(subscriptions, item).map(
              ({ id }) => [id, "subscription"] as const,
            ),
          ),
        ),
  );
}

/**
 * Sends versions of a product for review as items of the app's review
 * submission being prepared, or of a new one; with `draftOnly`, leaves it
 * unsubmitted. `first` is what `firstPurchases` or `firstSubscriptions`
 * returned: Apple takes those only with a new app version, so without one,
 * neither the product nor anything already in the draft may be among them.
 * Apple's guides send that case to the website; other developers report that
 * the API takes it when one submission holds both.
 *
 * Unverified: neither that nor a submission holding only products, which
 * Apple documents, was tried on the real API.
 */
export async function submitProduct(
  client: AscClient,
  input: z.output<z.ZodObject<typeof submitInput>>,
  parts: SubmitPart[],
  product: Record<string, unknown>,
  first: Map<string, string>,
) {
  const draft = await reviewDraft(
    client,
    input.app,
    input.platform,
    parts.map(({ kind, version }) => ({
      relationship: kind.reviewItem,
      type: kind.versionType,
      id: version.id,
    })),
    {
      allowOthers: input.draftOnly || input.withDraftItems,
      allowFlag: "--with-draft-items",
    },
  );
  const elsewhere = parts.find(
    ({ version }) =>
      version.state === "READY_FOR_REVIEW" &&
      draft.missing.some(({ id }) => id === version.id),
  );
  if (elsewhere) {
    throw new InvalidInputError(
      `${elsewhere.name} is already in another review submission being prepared, not the one for ${input.platform}. Give that one's --platform, or submit or remove it in App Store Connect.`,
    );
  }
  const inDraft = (name: string) =>
    draft.others.some(({ relationship }) => relationship === name);
  if (!input.draftOnly && !inDraft("appStoreVersion")) {
    const own = parts.map(({ version }) => first.get(version.id)).find(Boolean);
    // The draft may hold products of the other kind, which were not read yet.
    const others = new Map(first);
    if (inDraft("inAppPurchaseVersion") && !("inAppPurchase" in product)) {
      const purchases = await listPurchases(client, input.app);
      for (const entry of firstPurchases(purchases)) others.set(...entry);
    }
    if (inDraft("subscriptionVersion") && !("subscription" in product)) {
      const { groups } = await listGroups(client, input.app);
      for (const entry of firstSubscriptions(groups)) others.set(...entry);
    }
    const held = draft.others.map(({ id }) => others.get(id)).find(Boolean);
    if (own || held) {
      throw new InvalidInputError(
        `${own ? "This is" : `Review submission ${draft.id} holds`} the app's first ${own ?? held}, which Apple reviews only with a new app version. Add ${own ? "it" : "this"} to the draft with --draft-only and the version's --platform, then send it all with versions submit --with-draft-items.`,
      );
    }
  }
  const plan = {
    action: input.draftOnly ? "add-to-draft" : "submit",
    appId: input.app,
    ...product,
    versions: parts.map(({ kind, version }) => ({
      type: kind.versionType,
      ...version,
    })),
    // A draft made on the website may have no platform yet.
    platform: draft.id ? draft.platform : input.platform,
    draftItems: draft.others,
  };
  if (input.dryRun) {
    return { dryRun: true, ...plan, reviewSubmissionId: draft.id ?? null };
  }
  try {
    const sent = input.draftOnly
      ? {
          reviewSubmissionId: await addToReview(
            client,
            input.app,
            input.platform,
            draft,
          ),
        }
      : await submitForReview(client, input.app, input.platform, draft);
    return { dryRun: false, ...plan, ...sent };
  } catch (error) {
    if (!draft.id) throw error;
    throw new UploadIncompleteError(
      `Review submission ${draft.id} ${draft.missing.length > 0 ? "may not hold all of this yet" : "holds this, but Apple did not confirm that it was submitted"}. Run the same command again to finish, or finish it in App Store Connect.`,
      { cause: error },
    );
  }
}
