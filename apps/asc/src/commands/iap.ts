import * as z from "zod";
import {
  type AscClient,
  type AscDocument,
  type AscResource,
  pageInfo,
  related,
} from "../asc/client.ts";
import {
  dateSchema,
  inlinePrices,
  overridesSchema,
  planSchedule,
  priceSchema,
  readManualPrices,
  resolvePrices,
  territorySchema,
  today,
} from "../asc/prices.ts";
import {
  type Attributes,
  changes,
  chooseTerritories,
  descriptionSchema,
  firstPurchases,
  inEffect,
  listPurchases,
  localize,
  nameSchema,
  partToSubmit,
  pick,
  productIdSchema,
  readList,
  readReviewScreenshot,
  readText,
  referenceNameSchema,
  relationship,
  reviewNoteSchema,
  reviewScreenshotInput,
  reviewScreenshotReadInput,
  shapePrice,
  sortByTerritory,
  submitInput,
  submitProduct,
  territoriesInput,
  territoryChanges,
  unlessMissing,
  uploadReviewScreenshot,
  type VersionKind,
} from "../asc/purchases.ts";
import {
  appIdSchema,
  commaList,
  cursorSchema,
  idSchema,
  limitSchema,
  localeSchema,
} from "../schemas/common.ts";
import { InvalidInputError } from "../utils/errors.ts";

/**
 * In-app purchases: reading each product's type, review state,
 * localizations, availability, current prices by territory and offer codes,
 * and creating, changing and submitting them. Subscriptions are in
 * `subscriptions.ts` and their offers in `subscription-offers.ts`; what
 * both kinds of product share is in `src/asc/purchases.ts`. Offer code
 * redemption codes are never read: offer codes are listed with their counts
 * only.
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

const IAP_KEYS = [
  "name",
  "productId",
  "inAppPurchaseType",
  "state",
  "familySharable",
  "contentHosting",
  "reviewNote",
] as const;

/** In-app purchase offer code settings and counts; never the codes. */
const IAP_OFFER_CODE_KEYS = [
  "name",
  "active",
  "customerEligibilities",
  "productionCodeCount",
  "sandboxCodeCount",
] as const;

function shapeIap(resource: AscResource<Attributes>) {
  const { name, ...rest } = pick(resource, IAP_KEYS);
  return { id: resource.id, referenceName: name, ...rest };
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
