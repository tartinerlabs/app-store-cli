import * as z from "zod";
import {
  allPages,
  type AscClient,
  type AscDocument,
  type AscQuery,
  type AscResource,
  related,
} from "../asc/client.ts";
import {
  dateSchema,
  inlinePrices,
  overridesSchema,
  planSchedule,
  type PriceAttributes,
  priceSchema,
  readManualPrices,
  resolvePrices,
  territorySchema,
  today,
} from "../asc/prices.ts";
import { appIdSchema, commaList } from "../schemas/common.ts";
import { AscApiError } from "../utils/errors.ts";

export const pricingInput = z.object({
  appId: appIdSchema,
  territory: commaList(territorySchema),
});

/**
 * An app's price schedule: its base territory, the prices set by hand
 * (usually the base territory's, current and scheduled) and the prices
 * Apple derives from them for every other territory.
 */
export async function getPricing(
  client: AscClient,
  input: z.output<typeof pricingInput>,
) {
  const schedule = await client.get<{
    data: AscResource;
    included?: AscResource[];
  }>(`/v1/apps/${input.appId}/appPriceSchedule`, {
    include: ["baseTerritory"],
    "fields[territories]": ["currency"],
  });
  const baseTerritory = schedule.data.relationships?.baseTerritory?.data?.id;
  const query: AscQuery = {
    include: ["appPricePoint", "territory"],
    "fields[appPrices]": [
      "manual",
      "startDate",
      "endDate",
      "appPricePoint",
      "territory",
    ],
    "fields[appPricePoints]": ["customerPrice", "proceeds"],
    "fields[territories]": ["currency"],
    "filter[territory]": input.territory,
    limit: 200,
  };
  const shape = (document: AscDocument<PriceAttributes>) =>
    document.data.map((price) => {
      const point = related<{ customerPrice?: string; proceeds?: string }>(
        document,
        price,
        "appPricePoint",
      );
      return {
        territory: price.relationships?.territory?.data?.id,
        currency: related<{ currency?: string }>(document, price, "territory")
          ?.currency,
        customerPrice: point?.customerPrice,
        proceeds: point?.proceeds,
        startDate: price.attributes?.startDate ?? null,
        endDate: price.attributes?.endDate ?? null,
      };
    });
  const scheduleId = schedule.data.id;
  const manual = await allPages<PriceAttributes>(
    client,
    `/v1/appPriceSchedules/${scheduleId}/manualPrices`,
    query,
  );
  const automatic = await allPages<PriceAttributes>(
    client,
    `/v1/appPriceSchedules/${scheduleId}/automaticPrices`,
    query,
  );
  return {
    appId: input.appId,
    baseTerritory: {
      id: baseTerritory,
      currency: related<{ currency?: string }>(
        schedule,
        schedule.data,
        "baseTerritory",
      )?.currency,
    },
    manualPrices: shape(manual),
    automaticPrices: shape(automatic),
  };
}

export const setPricingInput = z.object({
  appId: appIdSchema,
  baseTerritory: territorySchema,
  price: priceSchema,
  override: overridesSchema,
  startDate: dateSchema.optional(),
  dropScheduled: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});

/**
 * Replaces an app's price schedule: the base territory's price (Apple
 * derives every other territory's from it) and any territories priced by
 * hand, from a start date or now. With `dryRun`, shows the current manual
 * prices and the planned ones, with the price point each price matched.
 */
export async function setPricing(
  client: AscClient,
  input: z.output<typeof setPricingInput>,
) {
  const current = await client
    .get<{ data: AscResource }>(`/v1/apps/${input.appId}/appPriceSchedule`, {
      include: ["baseTerritory"],
      "fields[territories]": ["currency"],
    })
    .catch((error: unknown) => {
      // An app never priced has no schedule.
      if (error instanceof AscApiError && error.status === 404) return null;
      throw error;
    });
  const existing = current
    ? await readManualPrices(
        client,
        `/v1/appPriceSchedules/${current.data.id}/manualPrices`,
        "appPricePoint",
      )
    : [];
  const points = await resolvePrices(
    client,
    `/v1/apps/${input.appId}/appPricePoints`,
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
    appId: input.appId,
    baseTerritory: {
      current: current?.data.relationships?.baseTerritory?.data?.id ?? null,
      new: input.baseTerritory,
    },
    matchedPrices: points,
    currentManualPrices: existing,
    newManualPrices: planned,
  };
  if (input.dryRun) return { dryRun: true, ...plan };
  await client.post("/v1/appPriceSchedules", {
    data: {
      type: "appPriceSchedules",
      relationships: {
        app: { data: { type: "apps", id: input.appId } },
        baseTerritory: {
          data: { type: "territories", id: input.baseTerritory },
        },
        manualPrices: {
          data: planned.map((_, index) => ({
            type: "appPrices",
            id: `\${price-${index}}`,
          })),
        },
      },
    },
    included: inlinePrices(
      "appPrices",
      { relationship: "appPricePoint", type: "appPricePoints" },
      planned,
    ),
  });
  return { dryRun: false, ...plan };
}
