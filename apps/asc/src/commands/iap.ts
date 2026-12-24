import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import * as z from "zod";
import {
  allPages,
  type AscClient,
  type AscDocument,
  type AscQuery,
  type AscResource,
  pageInfo,
  related,
  type UploadOperation,
} from "../asc/client.ts";
import {
  dateSchema,
  equalizations,
  inlinePrices,
  nearestPricePoint,
  overridesSchema,
  planSchedule,
  type PricePoint,
  priceSchema,
  readManualPrices,
  resolvePrices,
  territorySchema,
  today,
} from "../asc/prices.ts";
import {
  addToReview,
  reviewDraft,
  type ReviewItem,
  submitForReview,
} from "../asc/review-submission.ts";
import {
  appIdSchema,
  commaList,
  cursorSchema,
  idSchema,
  limitSchema,
  localeSchema,
  PLATFORMS,
} from "../schemas/common.ts";
import {
  AscApiError,
  InvalidInputError,
  NotEditableError,
  NotFoundError,
  UnexpectedResponseError,
  UploadIncompleteError,
} from "../utils/errors.ts";

/**
 * In-app purchases and auto-renewable subscriptions: reading each
 * product's type or period, review state, localizations, availability,
 * current prices by territory and offers, and creating products and
 * subscription groups with their localizations, prices, availability and
 * review screenshots, then submitting them. Offers are in
 * `subscription-offers.ts`.
 *
 * Attributes are copied from Apple's responses through an allowlist rather
 * than asked for with sparse fieldsets, so an attribute Apple renames or
 * drops leaves a gap instead of failing the request. Offer code redemption
 * codes are never read: offer codes are listed with their counts only.
 */

export const IAP_TYPES = [
  "CONSUMABLE",
  "NON_CONSUMABLE",
  "NON_RENEWING_SUBSCRIPTION",
] as const;

/** Review states of in-app purchases and subscriptions, as Apple lists them. */
export const PRODUCT_STATES = [
  "MISSING_METADATA",
  "WAITING_FOR_UPLOAD",
  "PROCESSING_CONTENT",
  "READY_TO_SUBMIT",
  "WAITING_FOR_REVIEW",
  "IN_REVIEW",
  "DEVELOPER_ACTION_NEEDED",
  "PENDING_BINARY_APPROVAL",
  "APPROVED",
  "DEVELOPER_REMOVED_FROM_SALE",
  "REMOVED_FROM_SALE",
  "REJECTED",
] as const;

type Attributes = Record<string, unknown>;

/** The listed attributes of a resource, with those Apple left out as null. */
function pick<Key extends string>(
  resource: AscResource<Attributes>,
  keys: readonly Key[],
): Record<Key, unknown> {
  return Object.fromEntries(
    keys.map((key) => [key, resource.attributes?.[key] ?? null]),
  ) as Record<Key, unknown>;
}

const IAP_KEYS = [
  "name",
  "productId",
  "inAppPurchaseType",
  "state",
  "familySharable",
  "contentHosting",
  "reviewNote",
] as const;

const SUBSCRIPTION_KEYS = [
  "name",
  "productId",
  "state",
  "subscriptionPeriod",
  "groupLevel",
  "familySharable",
  "reviewNote",
] as const;

const LOCALIZATION_KEYS = ["locale", "name", "description"] as const;

/** In-app purchase offer code settings and counts; never the codes. */
const IAP_OFFER_CODE_KEYS = [
  "name",
  "active",
  "customerEligibilities",
  "productionCodeCount",
  "sandboxCodeCount",
] as const;

/** Subscription offer code settings and counts; never the codes. */
const SUBSCRIPTION_OFFER_CODE_KEYS = [
  "name",
  "active",
  "customerEligibilities",
  "offerEligibility",
  "offerMode",
  "duration",
  "numberOfPeriods",
  "autoRenewEnabled",
  "totalNumberOfCodes",
  "productionCodeCount",
  "sandboxCodeCount",
] as const;

const PROMOTIONAL_OFFER_KEYS = [
  "name",
  "offerCode",
  "offerMode",
  "duration",
  "numberOfPeriods",
] as const;

const WIN_BACK_KEYS = [
  "referenceName",
  "offerId",
  "offerMode",
  "duration",
  "periodCount",
  "startDate",
  "endDate",
  "priority",
  "promotionIntent",
  "customerEligibilityPaidSubscriptionDurationInMonths",
  "customerEligibilityTimeSinceLastSubscribedInMonths",
  "customerEligibilityWaitBetweenOffersInMonths",
] as const;

function shapeIap(resource: AscResource<Attributes>) {
  const { name, ...rest } = pick(resource, IAP_KEYS);
  return { id: resource.id, referenceName: name, ...rest };
}

function shapeSubscription(resource: AscResource<Attributes>) {
  const { name, ...rest } = pick(resource, SUBSCRIPTION_KEYS);
  return { id: resource.id, referenceName: name, ...rest };
}

/** Whether a date range holds today; a missing end is open. */
function inEffect(startDate: unknown, endDate: unknown, on: string): boolean {
  const start = typeof startDate === "string" ? startDate.slice(0, 10) : null;
  const end = typeof endDate === "string" ? endDate.slice(0, 10) : null;
  return (start === null || start <= on) && (end === null || end > on);
}

/** Resolves undefined when Apple answers 404, as it does for something never set up. */
async function unlessMissing<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof AscApiError && error.status === 404) return undefined;
    throw error;
  }
}

async function readList(
  client: AscClient,
  path: string,
  query: AscQuery = {},
): Promise<AscDocument<Attributes>> {
  return allPages<Attributes>(client, path, { limit: 200, ...query });
}

/** Whether new territories are added automatically, and the territories the product is sold in. */
async function readAvailability(
  client: AscClient,
  path: string,
  territoriesPath: (id: string) => string,
) {
  const availability = await unlessMissing(
    client.get<{ data: AscResource<Attributes> }>(path),
  );
  if (!availability) return null;
  const territories = await readList(
    client,
    territoriesPath(availability.data.id),
  );
  return {
    availableInNewTerritories:
      availability.data.attributes?.availableInNewTerritories ?? null,
    territoryCount: territories.data.length,
    territories: territories.data.map((territory) => territory.id),
  };
}

/**
 * Each plan type's availability: whether new territories are added
 * automatically, and the territories the plan is sold in. Null when none is
 * set up.
 */
async function readPlanAvailabilities(client: AscClient, base: string) {
  const plans = await unlessMissing(
    readList(client, `${base}/planAvailabilities`),
  );
  if (!plans || plans.data.length === 0) return null;
  const result = [];
  for (const plan of plans.data) {
    const territories = await readList(
      client,
      `/v1/subscriptionPlanAvailabilities/${plan.id}/availableTerritories`,
    );
    result.push({
      planType: plan.attributes?.planType ?? null,
      availableInNewTerritories:
        plan.attributes?.availableInNewTerritories ?? null,
      territoryCount: territories.data.length,
      territories: territories.data.map((territory) => territory.id),
    });
  }
  return result;
}

/**
 * What differs between in-app purchases, subscriptions and subscription
 * groups. Each has versions holding its display names and descriptions,
 * which go through App Review; the prices, availability, review note and
 * review screenshot stay on the product.
 */
interface VersionKind {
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

const IAP_KIND: VersionKind = {
  label: "In-app purchase",
  path: "/v2/inAppPurchases",
  type: "inAppPurchases",
  parent: "inAppPurchase",
  versionType: "inAppPurchaseVersions",
  reviewItem: "inAppPurchaseVersion",
  localizationType: "inAppPurchaseLocalizations",
  fields: ["name", "description"],
  localize: "iap localize",
};

const SUBSCRIPTION_KIND: VersionKind = {
  label: "Subscription",
  path: "/v1/subscriptions",
  type: "subscriptions",
  parent: "subscription",
  versionType: "subscriptionVersions",
  reviewItem: "subscriptionVersion",
  localizationType: "subscriptionLocalizations",
  fields: ["name", "description"],
  localize: "subscriptions localize",
};

const GROUP_KIND: VersionKind = {
  label: "Subscription group",
  path: "/v1/subscriptionGroups",
  type: "subscriptionGroups",
  parent: "subscriptionGroup",
  versionType: "subscriptionGroupVersions",
  reviewItem: "subscriptionGroupVersion",
  localizationType: "subscriptionGroupLocalizations",
  fields: ["name", "customAppName"],
  localize: "subscriptions group localize",
};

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
async function readText(client: AscClient, kind: VersionKind, id: string) {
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

export const iapListInput = z.object({
  appId: appIdSchema,
  type: commaList(z.enum(IAP_TYPES)),
  state: commaList(z.enum(PRODUCT_STATES)),
  limit: limitSchema,
  cursor: cursorSchema,
});

/** An app's in-app purchases: reference name, product ID, type and review state. */
export async function listIaps(
  client: AscClient,
  input: z.output<typeof iapListInput>,
) {
  const response = await client.get<AscDocument<Attributes>>(
    `/v1/apps/${input.appId}/inAppPurchasesV2`,
    {
      "filter[inAppPurchaseType]": input.type,
      "filter[state]": input.state,
      limit: input.limit,
      cursor: input.cursor,
    },
  );
  return {
    inAppPurchases: response.data.map(shapeIap),
    ...pageInfo(response),
  };
}

export const iapInput = z.object({ iapId: idSchema("iap") });

/**
 * One in-app purchase with its versions, the newest version's
 * localizations, availability, the prices in effect today in each
 * territory, the base territory, and its offer codes with their counts.
 */
export async function getIap(
  client: AscClient,
  input: z.output<typeof iapInput>,
) {
  const base = `/v2/inAppPurchases/${input.iapId}`;
  const { data } = await client.get<{ data: AscResource<Attributes> }>(base);
  const text = await readText(client, IAP_KIND, input.iapId);
  const availability = await readAvailability(
    client,
    `${base}/inAppPurchaseAvailability`,
    (id) => `/v1/inAppPurchaseAvailabilities/${id}/availableTerritories`,
  );
  const prices = await readIapPrices(client, base);
  const offerCodes = await unlessMissing(
    readList(client, `${base}/offerCodes`),
  );
  return {
    inAppPurchase: shapeIap(data),
    ...text,
    availability,
    ...prices,
    offerCodes: (offerCodes?.data ?? []).map((item) => ({
      id: item.id,
      ...pick(item, IAP_OFFER_CODE_KEYS),
    })),
  };
}

/** The price schedule's base territory and the prices in effect today, set by hand or derived by Apple. */
async function readIapPrices(client: AscClient, base: string) {
  const schedule = await unlessMissing(
    client.get<{ data: AscResource; included?: AscResource[] }>(
      `${base}/iapPriceSchedule`,
      { include: ["baseTerritory"] },
    ),
  );
  if (!schedule) return { baseTerritory: null, prices: [] };
  const query = { include: ["inAppPurchasePricePoint", "territory"] };
  const id = schedule.data.id;
  const on = today();
  const prices = [];
  for (const [kind, manual] of [
    ["manualPrices", true],
    ["automaticPrices", false],
  ] as const) {
    const document = await readList(
      client,
      `/v1/inAppPurchasePriceSchedules/${id}/${kind}`,
      query,
    );
    for (const price of document.data) {
      if (!inEffect(price.attributes?.startDate, price.attributes?.endDate, on))
        continue;
      prices.push({
        ...shapePrice(document, price, "inAppPurchasePricePoint"),
        manual,
      });
    }
  }
  return {
    baseTerritory: {
      id: schedule.data.relationships?.baseTerritory?.data?.id ?? null,
      currency:
        related<{ currency?: string }>(schedule, schedule.data, "baseTerritory")
          ?.currency ?? null,
    },
    prices: sortByTerritory(prices),
  };
}

function shapePrice(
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

function sortByTerritory<T extends { territory: string | null }>(
  items: T[],
): T[] {
  return items.sort((a, b) =>
    (a.territory ?? "").localeCompare(b.territory ?? ""),
  );
}

export const subscriptionsInput = z.object({ appId: appIdSchema });

/** An app's subscription groups, each with its subscriptions' product ID, period, level and review state. */
export async function listSubscriptions(
  client: AscClient,
  input: z.output<typeof subscriptionsInput>,
) {
  const groups = await readList(
    client,
    `/v1/apps/${input.appId}/subscriptionGroups`,
  );
  const result = [];
  for (const group of groups.data) {
    const subscriptions = await readList(
      client,
      `/v1/subscriptionGroups/${group.id}/subscriptions`,
    );
    result.push({
      id: group.id,
      referenceName: group.attributes?.referenceName ?? null,
      subscriptions: subscriptions.data
        .map(shapeSubscription)
        .sort(
          (a, b) =>
            Number(a.groupLevel ?? Infinity) - Number(b.groupLevel ?? Infinity),
        ),
    });
  }
  return { appId: input.appId, subscriptionGroups: result };
}

export const subscriptionInput = z.object({
  subscriptionId: idSchema("subscriptions"),
});

/**
 * One subscription with its versions, the newest version's localizations,
 * availability, the price in effect today and any scheduled change in each
 * territory, introductory offers in effect or scheduled, promotional offers,
 * offer codes with their counts and win-back offers that have not ended.
 */
export async function getSubscription(
  client: AscClient,
  input: z.output<typeof subscriptionInput>,
) {
  const base = `/v1/subscriptions/${input.subscriptionId}`;
  const on = today();
  const { data } = await client.get<{ data: AscResource<Attributes> }>(base);
  const text = await readText(client, SUBSCRIPTION_KIND, input.subscriptionId);
  const availability = await readPlanAvailabilities(client, base);
  const prices = await readSubscriptionPrices(client, input.subscriptionId, on);
  const introductory = await readList(client, `${base}/introductoryOffers`, {
    include: ["subscriptionPricePoint", "territory"],
  });
  const promotional = await readList(client, `${base}/promotionalOffers`);
  const offerCodes = await readList(client, `${base}/offerCodes`);
  const winBack = await unlessMissing(
    readList(client, `${base}/winBackOffers`),
  );
  return {
    subscription: shapeSubscription(data),
    ...text,
    availability,
    ...prices,
    introductoryOffers: sortByTerritory(
      introductory.data
        .filter((offer) =>
          // Scheduled offers are kept with those in effect; only ended ones are left out.
          inEffect(null, offer.attributes?.endDate, on),
        )
        .map((offer) => ({
          id: offer.id,
          territory: offer.relationships?.territory?.data?.id ?? null,
          offerMode: offer.attributes?.offerMode ?? null,
          duration: offer.attributes?.duration ?? null,
          numberOfPeriods: offer.attributes?.numberOfPeriods ?? null,
          customerPrice:
            related<{ customerPrice?: string }>(
              introductory,
              offer,
              "subscriptionPricePoint",
            )?.customerPrice ?? null,
          startDate: offer.attributes?.startDate ?? null,
          endDate: offer.attributes?.endDate ?? null,
        })),
    ),
    promotionalOffers: promotional.data.map((item) => ({
      id: item.id,
      ...pick(item, PROMOTIONAL_OFFER_KEYS),
    })),
    offerCodes: offerCodes.data.map((item) => ({
      id: item.id,
      ...pick(item, SUBSCRIPTION_OFFER_CODE_KEYS),
    })),
    winBackOffers: (winBack?.data ?? [])
      .filter((item) => inEffect(null, item.attributes?.endDate, on))
      .map((item) => ({ id: item.id, ...pick(item, WIN_BACK_KEYS) })),
  };
}

/** A volume pricing tier: from `minQuantity` seats, each seat costs this price point. */
interface PriceTier {
  minQuantity: number | null;
  pricePointId: string | null;
  customerPrice: string | null;
  proceeds: string | null;
}

/** The IDs of the resources a to-many relationship names. */
function relatedIds(resource: AscResource<unknown>, name: string): string[] {
  const data: unknown = resource.relationships?.[name]?.data;
  return Array.isArray(data) ? data.map((item: { id: string }) => item.id) : [];
}

/**
 * A subscription's volume pricing tiers by tier ID, with each tier's price.
 * Prices only name their tiers, so the tiers and their price points are read
 * from `/v1/subscriptionPriceTiers`.
 */
async function readPriceTiers(
  client: AscClient,
  subscriptionId: string,
): Promise<Map<string, PriceTier>> {
  const document = await readList(client, "/v1/subscriptionPriceTiers", {
    "filter[subscription]": [subscriptionId],
    include: ["subscriptionPricePoint"],
  });
  return new Map(
    document.data.map((tier) => {
      const point = related<{ customerPrice?: string; proceeds?: string }>(
        document,
        tier,
        "subscriptionPricePoint",
      );
      return [
        tier.id,
        {
          minQuantity: (tier.attributes?.minQuantity as number) ?? null,
          pricePointId:
            tier.relationships?.subscriptionPricePoint?.data?.id ?? null,
          customerPrice: point?.customerPrice ?? null,
          proceeds: point?.proceeds ?? null,
        },
      ];
    }),
  );
}

/**
 * Each territory's price in effect today (the latest start on or before
 * today) and its scheduled changes, with any volume pricing tiers. Apple
 * keeps a subscription's past prices in the same list.
 */
export async function readSubscriptionPrices(
  client: AscClient,
  subscriptionId: string,
  on: string,
) {
  const document = await readList(
    client,
    `/v1/subscriptions/${subscriptionId}/prices`,
    {
      include: ["subscriptionPricePoint", "territory", "additionalPriceTiers"],
      "limit[additionalPriceTiers]": 50,
    },
  );
  const tiers = document.data.some(
    (price) => relatedIds(price, "additionalPriceTiers").length > 0,
  )
    ? await readPriceTiers(client, subscriptionId)
    : new Map<string, PriceTier>();
  const current = new Map<
    string,
    ReturnType<typeof shapePrice> & { additionalPriceTiers?: PriceTier[] }
  >();
  const scheduled = [];
  for (const price of document.data) {
    const tierIds = relatedIds(price, "additionalPriceTiers");
    const shaped = {
      ...shapePrice(document, price, "subscriptionPricePoint"),
      ...(tierIds.length > 0
        ? {
            additionalPriceTiers: tierIds.map(
              (id) =>
                tiers.get(id) ?? {
                  minQuantity: null,
                  pricePointId: null,
                  customerPrice: null,
                  proceeds: null,
                },
            ),
          }
        : {}),
    };
    const start = shaped.startDate?.slice(0, 10) ?? null;
    if (start !== null && start > on) {
      scheduled.push(shaped);
      continue;
    }
    const key = shaped.territory ?? "";
    const held = current.get(key);
    if (!held || (held.startDate ?? "") < (shaped.startDate ?? "")) {
      current.set(key, shaped);
    }
  }
  return {
    prices: sortByTerritory([...current.values()]),
    scheduledPrices: sortByTerritory(scheduled),
  };
}

// ---------------------------------------------------------------------------
// Writes: creating products, their localizations, prices, availability,
// review screenshots and submissions. Each reads what it changes first and,
// with `dryRun`, returns that with the planned change.

export const SUBSCRIPTION_PERIODS = [
  "ONE_WEEK",
  "ONE_MONTH",
  "TWO_MONTHS",
  "THREE_MONTHS",
  "SIX_MONTHS",
  "ONE_YEAR",
] as const;

/** Monthly plans pay an annual subscription in instalments; UPFRONT is the usual plan. */
export const PLAN_TYPES = ["UPFRONT", "MONTHLY"] as const;

const productIdSchema = z
  .string({ error: "Give the product ID with --product-id." })
  .trim()
  .regex(
    /^[A-Za-z0-9._-]{1,100}$/,
    "A product ID uses letters, digits, periods, hyphens and underscores, such as com.example.coins.",
  );

const referenceNameSchema = z
  .string({ error: "Give the reference name with --reference-name." })
  .trim()
  .min(1)
  .max(64, "Apple limits reference names to 64 characters.");

const reviewNoteSchema = z
  .string()
  .max(4000, "Apple limits review notes to 4000 characters.");

const territoriesInput = {
  territories: z.array(territorySchema).max(200).default([]),
  all: z.boolean().default(false),
  availableInNewTerritories: z.boolean().optional(),
};

function relationship(type: string, id: string) {
  return { data: { type, id } };
}

/** Attributes whose new value differs from the current one; at least one change is required. */
function changes(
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

export const createIapInput = z.object({
  appId: appIdSchema,
  type: z.enum(IAP_TYPES, {
    error: `Give the type with --type: ${IAP_TYPES.join(", ")}.`,
  }),
  productId: productIdSchema,
  referenceName: referenceNameSchema,
  familySharable: z.boolean().optional(),
  reviewNote: reviewNoteSchema.optional(),
  dryRun: z.boolean().default(false),
});

/** Creates an in-app purchase; localize, price and make it available before submitting it. */
export async function createIap(
  client: AscClient,
  input: z.output<typeof createIapInput>,
) {
  const attributes = {
    name: input.referenceName,
    productId: input.productId,
    inAppPurchaseType: input.type,
    familySharable: input.familySharable,
    reviewNote: input.reviewNote,
  };
  if (input.dryRun) return { dryRun: true, appId: input.appId, attributes };
  const { data } = await client.post<{ data: AscResource<Attributes> }>(
    "/v2/inAppPurchases",
    {
      data: {
        type: "inAppPurchases",
        attributes,
        relationships: { app: relationship("apps", input.appId) },
      },
    },
  );
  return { dryRun: false, inAppPurchase: shapeIap(data) };
}

export const setIapInput = z.object({
  iapId: idSchema("iap"),
  referenceName: referenceNameSchema.optional(),
  reviewNote: reviewNoteSchema.optional(),
  familySharable: z.boolean().optional(),
  dryRun: z.boolean().default(false),
});

/** Changes an in-app purchase's reference name, review note or family sharing. */
export async function setIap(
  client: AscClient,
  input: z.output<typeof setIapInput>,
) {
  const path = `/v2/inAppPurchases/${input.iapId}`;
  const { data } = await client.get<{ data: AscResource<Attributes> }>(path);
  const changed = changes(data.attributes ?? {}, {
    name: input.referenceName,
    reviewNote: input.reviewNote,
    familySharable: input.familySharable,
  });
  const plan = { inAppPurchase: shapeIap(data), changes: changed };
  if (input.dryRun) return { dryRun: true, ...plan };
  const base = { dryRun: false, ...plan, current: plan.inAppPurchase };
  if (Object.keys(changed).length === 0) return base;
  const updated = await client.patch<{ data: AscResource<Attributes> }>(path, {
    data: { type: "inAppPurchases", id: input.iapId, attributes: changed },
  });
  return { ...base, inAppPurchase: shapeIap(updated.data) };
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
async function localize(client: AscClient, target: LocalizeTarget) {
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

const nameSchema = z
  .string({ error: "Give the display name with --name." })
  .trim()
  .min(1)
  .max(35, "Apple limits display names to 35 characters.");

const descriptionSchema = z
  .string()
  .max(55, "Apple limits descriptions to 55 characters.");

export const localizeIapInput = z.object({
  iapId: idSchema("iap"),
  locale: localeSchema,
  name: nameSchema,
  description: descriptionSchema.optional(),
  dryRun: z.boolean().default(false),
});

/** Sets one locale's display name and description of an in-app purchase. */
export async function localizeIap(
  client: AscClient,
  input: z.output<typeof localizeIapInput>,
) {
  return {
    iapId: input.iapId,
    ...(await localize(client, {
      kind: IAP_KIND,
      id: input.iapId,
      locale: input.locale,
      values: { name: input.name, description: input.description },
      dryRun: input.dryRun,
    })),
  };
}

export const priceIapInput = z.object({
  iapId: idSchema("iap"),
  baseTerritory: territorySchema,
  price: priceSchema,
  override: overridesSchema,
  startDate: dateSchema.optional(),
  dropScheduled: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});

/**
 * Replaces an in-app purchase's price schedule: the base territory's price,
 * which Apple equalizes to every other territory, and territories priced by
 * hand. Old scheduled changes are kept unless `dropScheduled`.
 */
export async function priceIap(
  client: AscClient,
  input: z.output<typeof priceIapInput>,
) {
  const base = `/v2/inAppPurchases/${input.iapId}`;
  const schedule = await unlessMissing(
    client.get<{ data: AscResource }>(`${base}/iapPriceSchedule`, {
      include: ["baseTerritory"],
      "fields[territories]": ["currency"],
    }),
  );
  const existing = schedule
    ? await readManualPrices(
        client,
        `/v1/inAppPurchasePriceSchedules/${schedule.data.id}/manualPrices`,
        "inAppPurchasePricePoint",
      )
    : [];
  const points = await resolvePrices(
    client,
    `${base}/pricePoints`,
    input.baseTerritory,
    input.price,
    input.override,
  );
  const planned = planSchedule(
    existing,
    points.map((point) => ({
      territory: point.territory,
      pricePointId: point.id,
      customerPrice: point.customerPrice,
    })),
    input.startDate ?? null,
    input.dropScheduled,
    today(),
  );
  const plan = {
    iapId: input.iapId,
    baseTerritory: {
      current: schedule?.data.relationships?.baseTerritory?.data?.id ?? null,
      new: input.baseTerritory,
    },
    matchedPrices: points,
    currentManualPrices: existing,
    newManualPrices: planned,
  };
  if (input.dryRun) return { dryRun: true, ...plan };
  const iap = relationship("inAppPurchases", input.iapId);
  await client.post("/v1/inAppPurchasePriceSchedules", {
    data: {
      type: "inAppPurchasePriceSchedules",
      relationships: {
        inAppPurchase: iap,
        baseTerritory: relationship("territories", input.baseTerritory),
        manualPrices: {
          data: planned.map((_, index) => ({
            type: "inAppPurchasePrices",
            id: `\${price-${index}}`,
          })),
        },
      },
    },
    included: inlinePrices(
      "inAppPurchasePrices",
      {
        relationship: "inAppPurchasePricePoint",
        type: "inAppPurchasePricePoints",
      },
      planned,
      { inAppPurchaseV2: iap },
    ),
  });
  return { dryRun: false, ...plan };
}

/** The territories asked for, or every App Store territory for `all`. */
async function chooseTerritories(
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

function territoryChanges(current: string[], wanted: string[]) {
  const before = new Set(current);
  const after = new Set(wanted);
  return {
    adding: wanted.filter((code) => !before.has(code)),
    removing: current.filter((code) => !after.has(code)),
  };
}

export const iapAvailabilityInput = z.object({
  iapId: idSchema("iap"),
  ...territoriesInput,
  dryRun: z.boolean().default(false),
});

/** Sets the territories an in-app purchase is sold in, replacing the current list. */
export async function setIapAvailability(
  client: AscClient,
  input: z.output<typeof iapAvailabilityInput>,
) {
  const current = await readAvailability(
    client,
    `/v2/inAppPurchases/${input.iapId}/inAppPurchaseAvailability`,
    (id) => `/v1/inAppPurchaseAvailabilities/${id}/availableTerritories`,
  );
  const territories = await chooseTerritories(client, input);
  const availableInNewTerritories =
    input.availableInNewTerritories ??
    (current?.availableInNewTerritories as boolean | null) ??
    false;
  const plan = {
    iapId: input.iapId,
    current,
    availableInNewTerritories,
    territoryCount: territories.length,
    ...territoryChanges(current?.territories ?? [], territories),
  };
  if (input.dryRun) return { dryRun: true, ...plan };
  await client.post("/v1/inAppPurchaseAvailabilities", {
    data: {
      type: "inAppPurchaseAvailabilities",
      attributes: { availableInNewTerritories },
      relationships: {
        inAppPurchase: relationship("inAppPurchases", input.iapId),
        availableTerritories: {
          data: territories.map((id) => ({ type: "territories", id })),
        },
      },
    },
  });
  return { dryRun: false, ...plan };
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
async function readReviewScreenshot(client: AscClient, currentPath: string) {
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
async function uploadReviewScreenshot(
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

/** The screenshot App Review sees for an in-app purchase, or null when none is set. */
export async function getIapReviewScreenshot(
  client: AscClient,
  input: z.output<typeof reviewScreenshotReadInput>,
) {
  return {
    iapId: input.id,
    screenshot: await readReviewScreenshot(
      client,
      `/v2/inAppPurchases/${input.id}/appStoreReviewScreenshot`,
    ),
  };
}

/** Uploads the screenshot App Review sees for an in-app purchase, replacing any old one. */
export async function uploadIapReviewScreenshot(
  client: AscClient,
  input: z.output<typeof reviewScreenshotInput>,
) {
  return {
    iapId: input.id,
    ...(await uploadReviewScreenshot(client, {
      type: "inAppPurchaseAppStoreReviewScreenshots",
      parent: {
        relationship: "inAppPurchaseV2",
        type: "inAppPurchases",
        id: input.id,
      },
      currentPath: `/v2/inAppPurchases/${input.id}/appStoreReviewScreenshot`,
      file: input.file,
      dryRun: input.dryRun,
    })),
  };
}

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

function wasApproved(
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
function partToSubmit(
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

const submitInput = {
  app: z
    .string({ error: "Give the app with --app, an id from the apps command." })
    .pipe(appIdSchema),
  platform: z.enum(PLATFORMS).default("IOS"),
  draftOnly: z.boolean().default(false),
  withDraftItems: z.boolean().default(false),
  dryRun: z.boolean().default(false),
};

function listPurchases(client: AscClient, appId: string) {
  return readList(client, `/v1/apps/${appId}/inAppPurchasesV2`, WITH_VERSIONS);
}

/** The versions of purchases that are the app's first of their type, by id, with what they are the first of. */
function firstPurchases(purchases: AscDocument<Attributes>) {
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
async function listGroups(client: AscClient, appId: string) {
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
function firstSubscriptions(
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
async function submitProduct(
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

export const submitIapInput = z.object({
  iapId: idSchema("iap"),
  ...submitInput,
});

/**
 * Submits an in-app purchase's new version for review, or with `draftOnly`
 * adds it to the draft. Apple takes the first purchase of each type only
 * with a new app version.
 */
export async function submitIap(
  client: AscClient,
  input: z.output<typeof submitIapInput>,
) {
  const purchases = await listPurchases(client, input.app);
  const purchase = purchases.data.find(({ id }) => id === input.iapId);
  if (!purchase) {
    throw new InvalidInputError(
      `In-app purchase ${input.iapId} does not belong to app ${input.app}; give its own app with --app.`,
    );
  }
  return submitProduct(
    client,
    input,
    [partToSubmit(IAP_KIND, purchases, purchase)],
    { inAppPurchase: shapeIap(purchase) },
    firstPurchases(purchases),
  );
}

export const createSubscriptionGroupInput = z.object({
  appId: appIdSchema,
  referenceName: referenceNameSchema,
  dryRun: z.boolean().default(false),
});

/** Creates a subscription group; add subscriptions to it with subscriptions create. */
export async function createSubscriptionGroup(
  client: AscClient,
  input: z.output<typeof createSubscriptionGroupInput>,
) {
  const groups = await readList(
    client,
    `/v1/apps/${input.appId}/subscriptionGroups`,
  );
  if (
    groups.data.some(
      (group) => group.attributes?.referenceName === input.referenceName,
    )
  ) {
    throw new InvalidInputError(
      `App ${input.appId} already has a subscription group named ${input.referenceName}.`,
    );
  }
  const plan = {
    appId: input.appId,
    referenceName: input.referenceName,
    existingGroups: groups.data.length,
  };
  if (input.dryRun) return { dryRun: true, ...plan };
  const { data } = await client.post<{ data: AscResource }>(
    "/v1/subscriptionGroups",
    {
      data: {
        type: "subscriptionGroups",
        attributes: { referenceName: input.referenceName },
        relationships: { app: relationship("apps", input.appId) },
      },
    },
  );
  return { dryRun: false, ...plan, id: data.id };
}

export const localizeSubscriptionGroupInput = z.object({
  groupId: idSchema("subscriptions"),
  locale: localeSchema,
  name: nameSchema,
  customAppName: z.string().trim().min(1).max(30).optional(),
  dryRun: z.boolean().default(false),
});

/** Sets one locale's display name, and optionally the app name shown with it, of a subscription group. */
export async function localizeSubscriptionGroup(
  client: AscClient,
  input: z.output<typeof localizeSubscriptionGroupInput>,
) {
  return {
    groupId: input.groupId,
    ...(await localize(client, {
      kind: GROUP_KIND,
      id: input.groupId,
      locale: input.locale,
      values: { name: input.name, customAppName: input.customAppName },
      dryRun: input.dryRun,
    })),
  };
}

const groupLevelSchema = z.coerce.number().int().min(1).max(100);

export const createSubscriptionInput = z.object({
  groupId: idSchema("subscriptions"),
  productId: productIdSchema,
  referenceName: referenceNameSchema,
  period: z.enum(SUBSCRIPTION_PERIODS, {
    error: `Give the period with --period: ${SUBSCRIPTION_PERIODS.join(", ")}.`,
  }),
  groupLevel: groupLevelSchema.optional(),
  familySharable: z.boolean().optional(),
  reviewNote: reviewNoteSchema.optional(),
  dryRun: z.boolean().default(false),
});

/** Creates an auto-renewable subscription in a group, at a level (1 is the highest). */
export async function createSubscription(
  client: AscClient,
  input: z.output<typeof createSubscriptionInput>,
) {
  const existing = await readList(
    client,
    `/v1/subscriptionGroups/${input.groupId}/subscriptions`,
  );
  const attributes = {
    name: input.referenceName,
    productId: input.productId,
    subscriptionPeriod: input.period,
    groupLevel: input.groupLevel,
    familySharable: input.familySharable,
    reviewNote: input.reviewNote,
  };
  const plan = {
    groupId: input.groupId,
    attributes,
    groupSubscriptions: existing.data.map(shapeSubscription),
  };
  if (input.dryRun) return { dryRun: true, ...plan };
  const { data } = await client.post<{ data: AscResource<Attributes> }>(
    "/v1/subscriptions",
    {
      data: {
        type: "subscriptions",
        attributes,
        relationships: {
          group: relationship("subscriptionGroups", input.groupId),
        },
      },
    },
  );
  return { dryRun: false, ...plan, subscription: shapeSubscription(data) };
}

export const setSubscriptionInput = z.object({
  subscriptionId: idSchema("subscriptions"),
  referenceName: referenceNameSchema.optional(),
  period: z.enum(SUBSCRIPTION_PERIODS).optional(),
  groupLevel: groupLevelSchema.optional(),
  familySharable: z.boolean().optional(),
  reviewNote: reviewNoteSchema.optional(),
  dryRun: z.boolean().default(false),
});

/** Changes a subscription's reference name, period, level, family sharing or review note. */
export async function setSubscription(
  client: AscClient,
  input: z.output<typeof setSubscriptionInput>,
) {
  const path = `/v1/subscriptions/${input.subscriptionId}`;
  const { data } = await client.get<{ data: AscResource<Attributes> }>(path);
  const changed = changes(data.attributes ?? {}, {
    name: input.referenceName,
    subscriptionPeriod: input.period,
    groupLevel: input.groupLevel,
    familySharable: input.familySharable,
    reviewNote: input.reviewNote,
  });
  const plan = { subscription: shapeSubscription(data), changes: changed };
  if (input.dryRun) return { dryRun: true, ...plan };
  const base = { dryRun: false, ...plan, current: plan.subscription };
  if (Object.keys(changed).length === 0) return base;
  const updated = await client.patch<{ data: AscResource<Attributes> }>(path, {
    data: {
      type: "subscriptions",
      id: input.subscriptionId,
      attributes: changed,
    },
  });
  return { ...base, subscription: shapeSubscription(updated.data) };
}

export const localizeSubscriptionInput = z.object({
  subscriptionId: idSchema("subscriptions"),
  locale: localeSchema,
  name: nameSchema,
  description: descriptionSchema.optional(),
  dryRun: z.boolean().default(false),
});

/** Sets one locale's display name and description of a subscription. */
export async function localizeSubscription(
  client: AscClient,
  input: z.output<typeof localizeSubscriptionInput>,
) {
  return {
    subscriptionId: input.subscriptionId,
    ...(await localize(client, {
      kind: SUBSCRIPTION_KIND,
      id: input.subscriptionId,
      locale: input.locale,
      values: { name: input.name, description: input.description },
      dryRun: input.dryRun,
    })),
  };
}

/**
 * A subscription price for every territory: the base territory's nearest
 * price point, Apple's equalized points for the others, and the overrides
 * matched in their own territories. `territories` limits the result.
 */
export async function planSubscriptionPrices(
  client: AscClient,
  subscriptionId: string,
  input: {
    baseTerritory: string;
    price: number;
    override: { territory: string; price: number }[];
  },
  territories?: string[],
): Promise<PricePoint[]> {
  const pointsPath = `/v1/subscriptions/${subscriptionId}/pricePoints`;
  const [base, ...overrides] = await resolvePrices(
    client,
    pointsPath,
    input.baseTerritory,
    input.price,
    input.override,
  );
  if (!base) return [];
  const byTerritory = new Map<string, PricePoint>([[base.territory, base]]);
  for (const point of await equalizations(
    client,
    `/v1/subscriptionPricePoints/${base.id}/equalizations`,
  )) {
    if (!byTerritory.has(point.territory)) {
      byTerritory.set(point.territory, point);
    }
  }
  for (const point of overrides) byTerritory.set(point.territory, point);
  const wanted = territories ? new Set(territories) : undefined;
  return [...byTerritory.values()]
    .filter((point) => !wanted || wanted.has(point.territory))
    .sort((a, b) => a.territory.localeCompare(b.territory));
}

/**
 * `--tier 5=8.99`: from 5 seats, each seat costs the base territory's price
 * point nearest to 8.99. Apple takes up to four tiers beside the base price.
 */
export const tiersSchema = z
  .array(
    z
      .string()
      .trim()
      .regex(
        /^\d+=\d+(\.\d+)?$/,
        "Each --tier must be a seat count and per-seat price such as 5=8.99.",
      )
      .transform((value) => {
        const [quantity = "", price = ""] = value.split("=");
        return { minQuantity: Number(quantity), price: Number(price) };
      }),
  )
  .max(4, "Apple takes at most four additional price tiers.")
  .refine(
    (tiers) => tiers.every((tier) => tier.minQuantity >= 2),
    "A tier's seat count must be at least 2; the base price covers one seat.",
  )
  .refine(
    (tiers) =>
      new Set(tiers.map((tier) => tier.minQuantity)).size === tiers.length,
    "Give each tier's seat count once.",
  )
  .transform((tiers) => tiers.sort((a, b) => a.minQuantity - b.minQuantity))
  .default([]);

export const priceSubscriptionInput = z
  .object({
    subscriptionId: idSchema("subscriptions"),
    baseTerritory: territorySchema,
    price: priceSchema,
    override: overridesSchema,
    tier: tiersSchema,
    startDate: dateSchema.optional(),
    preserveCurrentPrice: z.boolean().default(true),
    dryRun: z.boolean().default(false),
  })
  .refine((input) => input.tier.length === 0 || input.override.length === 0, {
    message:
      "--tier and --override cannot be combined: Apple equalizes the tiers from the base territory's price.",
    path: ["tier"],
  });

/** A tier of a new price: from `minQuantity` seats, each seat costs `pricePointId`. */
interface PlannedTier {
  minQuantity: number;
  pricePointId: string;
  customerPrice: string | null;
  proceeds: string | null;
}

/**
 * Volume pricing tiers for every territory: each tier's nearest price point
 * in the base territory, then Apple's tier equalization for the others
 * (`/v1/subscriptionPriceTierEqualizations`, which computes and stores
 * nothing). The equalization names price points only, so their prices come
 * from each base tier point's own equalizations.
 */
async function planPriceTiers(
  client: AscClient,
  subscriptionId: string,
  base: PricePoint,
  tiers: { minQuantity: number; price: number }[],
): Promise<Map<string, PlannedTier[]>> {
  const byTerritory = new Map<string, PlannedTier[]>();
  if (tiers.length === 0) return byTerritory;
  const pointsPath = `/v1/subscriptions/${subscriptionId}/pricePoints`;
  const baseTiers: PlannedTier[] = [];
  const prices = new Map<string, PricePoint>();
  for (const tier of tiers) {
    const point = await nearestPricePoint(
      client,
      pointsPath,
      base.territory,
      tier.price,
    );
    baseTiers.push({
      minQuantity: tier.minQuantity,
      pricePointId: point.id,
      customerPrice: point.customerPrice,
      proceeds: point.proceeds,
    });
    for (const equal of await equalizations(
      client,
      `/v1/subscriptionPricePoints/${point.id}/equalizations`,
    )) {
      prices.set(equal.id, equal);
    }
  }
  byTerritory.set(base.territory, baseTiers);
  const result = await client.post<{
    data?: AscResource<{
      equalizedPrices?: {
        territoryId?: string;
        additionalPriceTiers?: {
          minQuantity: number;
          subscriptionPricePointId: string;
        }[];
      }[];
    }>;
  }>("/v1/subscriptionPriceTierEqualizations", {
    data: {
      type: "subscriptionPriceTierEqualizations",
      attributes: {
        additionalPriceTiers: baseTiers.map((tier) => ({
          minQuantity: tier.minQuantity,
          subscriptionPricePointId: tier.pricePointId,
        })),
      },
      relationships: {
        subscription: relationship("subscriptions", subscriptionId),
        basePricePoint: relationship("subscriptionPricePoints", base.id),
      },
    },
  });
  for (const entry of result?.data?.attributes?.equalizedPrices ?? []) {
    if (!entry.territoryId || entry.territoryId === base.territory) continue;
    byTerritory.set(
      entry.territoryId,
      (entry.additionalPriceTiers ?? []).map((tier) => ({
        minQuantity: tier.minQuantity,
        pricePointId: tier.subscriptionPricePointId,
        customerPrice:
          prices.get(tier.subscriptionPricePointId)?.customerPrice ?? null,
        proceeds: prices.get(tier.subscriptionPricePointId)?.proceeds ?? null,
      })),
    );
  }
  return byTerritory;
}

/**
 * How each new price changes existing subscribers' prices, from Apple's
 * price change preview (`/v1/subscriptionPriceChangePreviews`, which
 * computes and stores nothing), for the territories already priced.
 */
async function previewPriceChange(
  client: AscClient,
  subscriptionId: string,
  planned: PricePoint[],
  tiers: Map<string, PlannedTier[]>,
  startDate: string,
): Promise<Map<string, string | null>> {
  if (planned.length === 0) return new Map();
  const result = await client.post<{
    data?: AscResource<{
      changeResults?: { territoryId?: string; changeType?: string }[];
    }>;
  }>("/v1/subscriptionPriceChangePreviews", {
    data: {
      type: "subscriptionPriceChangePreviews",
      attributes: {
        proposedChanges: planned.map((point) => ({
          territoryId: point.territory,
          startDate,
          basePricePointId: point.id,
          ...((tiers.get(point.territory) ?? []).length > 0
            ? {
                additionalPriceTiers: (tiers.get(point.territory) ?? []).map(
                  (tier) => ({
                    minQuantity: tier.minQuantity,
                    subscriptionPricePointId: tier.pricePointId,
                  }),
                ),
              }
            : {}),
        })),
      },
      relationships: {
        subscription: relationship("subscriptions", subscriptionId),
      },
    },
  });
  return new Map(
    (result?.data?.attributes?.changeResults ?? []).flatMap((change) =>
      change.territoryId
        ? [[change.territoryId, change.changeType ?? null] as const]
        : [],
    ),
  );
}

/**
 * Prices a subscription in every territory from the base territory's price,
 * one price per territory as Apple's API takes them, with any volume
 * pricing tiers. For a live subscription, existing subscribers keep their
 * price after an increase unless `preserveCurrentPrice` is false; then Apple
 * tells them of the change, and asks for their consent where the law requires
 * it. After a decrease, Apple renews them at the lower price either way. The
 * dry run shows Apple's preview of that change for each territory already
 * priced.
 */
export async function priceSubscription(
  client: AscClient,
  input: z.output<typeof priceSubscriptionInput>,
) {
  const base = `/v1/subscriptions/${input.subscriptionId}`;
  const { data } = await client.get<{ data: AscResource<Attributes> }>(base);
  const current = await readSubscriptionPrices(
    client,
    input.subscriptionId,
    today(),
  );
  const planned = await planSubscriptionPrices(
    client,
    input.subscriptionId,
    input,
  );
  const basePoint = planned.find(
    (point) => point.territory === input.baseTerritory,
  );
  const tiers = basePoint
    ? await planPriceTiers(client, input.subscriptionId, basePoint, input.tier)
    : new Map<string, PlannedTier[]>();
  const plan = {
    subscription: shapeSubscription(data),
    startDate: input.startDate ?? null,
    preserveCurrentPrice: input.preserveCurrentPrice,
    currentPrices: current.prices,
    scheduledPrices: current.scheduledPrices,
    ...(input.tier.length > 0
      ? {
          territoriesWithoutTiers: planned
            .filter((point) => !tiers.get(point.territory)?.length)
            .map((point) => point.territory),
        }
      : {}),
  };
  const newPrices = (changes?: Map<string, string | null>) =>
    planned.map((point) => ({
      territory: point.territory,
      customerPrice: point.customerPrice,
      proceeds: point.proceeds,
      ...(point.requestedPrice === undefined
        ? {}
        : { requestedPrice: point.requestedPrice }),
      ...(tiers.get(point.territory)?.length
        ? { additionalPriceTiers: tiers.get(point.territory) }
        : {}),
      ...(changes?.has(point.territory)
        ? { changeType: changes.get(point.territory) }
        : {}),
    }));
  if (input.dryRun) {
    const priced = new Set(current.prices.map((price) => price.territory));
    const changes = await previewPriceChange(
      client,
      input.subscriptionId,
      planned.filter((point) => priced.has(point.territory)),
      tiers,
      input.startDate ?? today(),
    );
    return { dryRun: true, ...plan, newPrices: newPrices(changes) };
  }
  const done: string[] = [];
  try {
    for (const point of planned) {
      const pointTiers = tiers.get(point.territory) ?? [];
      await client.post("/v1/subscriptionPrices", {
        data: {
          type: "subscriptionPrices",
          attributes: {
            startDate: input.startDate ?? null,
            preserveCurrentPrice: input.preserveCurrentPrice,
          },
          relationships: {
            subscription: relationship("subscriptions", input.subscriptionId),
            territory: relationship("territories", point.territory),
            subscriptionPricePoint: relationship(
              "subscriptionPricePoints",
              point.id,
            ),
            ...(pointTiers.length > 0
              ? {
                  additionalPriceTiers: {
                    data: pointTiers.map((_, index) => ({
                      type: "subscriptionPriceTiers",
                      id: `\${tier-${index}}`,
                    })),
                  },
                }
              : {}),
          },
        },
        ...(pointTiers.length > 0
          ? {
              included: pointTiers.map((tier, index) => ({
                type: "subscriptionPriceTiers",
                id: `\${tier-${index}}`,
                attributes: { minQuantity: tier.minQuantity },
                relationships: {
                  subscriptionPricePoint: relationship(
                    "subscriptionPricePoints",
                    tier.pricePointId,
                  ),
                },
              })),
            }
          : {}),
      });
      done.push(point.territory);
    }
  } catch (error) {
    throw new UploadIncompleteError(
      `Pricing stopped partway: ${done.length} of ${planned.length} territories were priced${done.length > 0 ? ` (${done.join(", ")})` : ""}. Run the command again to finish.`,
      { cause: error },
    );
  }
  return { dryRun: false, ...plan, newPrices: newPrices() };
}

export const subscriptionAvailabilityInput = z.object({
  subscriptionId: idSchema("subscriptions"),
  ...territoriesInput,
  planType: z.enum(PLAN_TYPES).default("UPFRONT"),
  dryRun: z.boolean().default(false),
});

/**
 * Sets the territories a subscription plan is sold in, replacing the current
 * list, through Apple's subscription plan availabilities (which replaced
 * subscription availabilities).
 */
export async function setSubscriptionAvailability(
  client: AscClient,
  input: z.output<typeof subscriptionAvailabilityInput>,
) {
  const plans = await unlessMissing(
    readList(
      client,
      `/v1/subscriptions/${input.subscriptionId}/planAvailabilities`,
      { include: ["availableTerritories"], "limit[availableTerritories]": 50 },
    ),
  );
  const existing = plans?.data.find(
    (item) => (item.attributes?.planType ?? "UPFRONT") === input.planType,
  );
  const currentTerritories = existing
    ? (
        await readList(
          client,
          `/v1/subscriptionPlanAvailabilities/${existing.id}/availableTerritories`,
        )
      ).data.map((item) => item.id)
    : [];
  const territories = await chooseTerritories(client, input);
  const availableInNewTerritories =
    input.availableInNewTerritories ??
    (existing?.attributes?.availableInNewTerritories as boolean | undefined) ??
    false;
  const plan = {
    subscriptionId: input.subscriptionId,
    planType: input.planType,
    current: existing
      ? {
          id: existing.id,
          availableInNewTerritories:
            existing.attributes?.availableInNewTerritories ?? null,
          territoryCount: currentTerritories.length,
        }
      : null,
    availableInNewTerritories,
    territoryCount: territories.length,
    ...territoryChanges(currentTerritories, territories),
  };
  if (input.dryRun) return { dryRun: true, ...plan };
  const availableTerritories = {
    data: territories.map((id) => ({ type: "territories", id })),
  };
  if (existing) {
    await client.patch(`/v1/subscriptionPlanAvailabilities/${existing.id}`, {
      data: {
        type: "subscriptionPlanAvailabilities",
        id: existing.id,
        attributes: { availableInNewTerritories },
        relationships: { availableTerritories },
      },
    });
  } else {
    await client.post("/v1/subscriptionPlanAvailabilities", {
      data: {
        type: "subscriptionPlanAvailabilities",
        attributes: { availableInNewTerritories, planType: input.planType },
        relationships: {
          subscription: relationship("subscriptions", input.subscriptionId),
          availableTerritories,
        },
      },
    });
  }
  return { dryRun: false, ...plan };
}

/** The screenshot App Review sees for a subscription, or null when none is set. */
export async function getSubscriptionReviewScreenshot(
  client: AscClient,
  input: z.output<typeof reviewScreenshotReadInput>,
) {
  return {
    subscriptionId: input.id,
    screenshot: await readReviewScreenshot(
      client,
      `/v1/subscriptions/${input.id}/appStoreReviewScreenshot`,
    ),
  };
}

/** Uploads the screenshot App Review sees for a subscription, replacing any old one. */
export async function uploadSubscriptionReviewScreenshot(
  client: AscClient,
  input: z.output<typeof reviewScreenshotInput>,
) {
  return {
    subscriptionId: input.id,
    ...(await uploadReviewScreenshot(client, {
      type: "subscriptionAppStoreReviewScreenshots",
      parent: {
        relationship: "subscription",
        type: "subscriptions",
        id: input.id,
      },
      currentPath: `/v1/subscriptions/${input.id}/appStoreReviewScreenshot`,
      file: input.file,
      dryRun: input.dryRun,
    })),
  };
}

export const submitSubscriptionInput = z.object({
  subscriptionId: idSchema("subscriptions"),
  ...submitInput,
});

/**
 * Submits a subscription's new version for review, or with `draftOnly` adds
 * it to the draft. A group that was never approved goes with it, or Apple
 * refuses the submission. Apple takes an app's first subscription only with
 * a new app version.
 */
export async function submitSubscription(
  client: AscClient,
  input: z.output<typeof submitSubscriptionInput>,
) {
  const { document, groups } = await listGroups(client, input.app);
  const found = groups.find(({ subscriptions }) =>
    subscriptions.data.some(({ id }) => id === input.subscriptionId),
  );
  const subscription = found?.subscriptions.data.find(
    ({ id }) => id === input.subscriptionId,
  );
  if (!found || !subscription) {
    throw new InvalidInputError(
      `Subscription ${input.subscriptionId} does not belong to app ${input.app}; give its own app with --app.`,
    );
  }
  const { group, subscriptions, approved } = found;
  const part = partToSubmit(SUBSCRIPTION_KIND, subscriptions, subscription);
  return submitProduct(
    client,
    input,
    approved || wasApproved(document, group)
      ? [part]
      : [partToSubmit(GROUP_KIND, document, group), part],
    { subscription: shapeSubscription(subscription) },
    firstSubscriptions(groups),
  );
}
