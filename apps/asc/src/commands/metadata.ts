import * as z from "zod";
import type { AscClient, AscDocument } from "../asc/client.ts";
import {
  readVersionState,
  VERSION_EDITABLE_STATES,
} from "../asc/version-state.ts";
import { idSchema, localeSchema } from "../schemas/common.ts";
import { NotEditableError, NotFoundError } from "../utils/errors.ts";

const versionIdSchema = idSchema("versions");

/** The version localisation fields the update request accepts. */
const FIELDS = [
  "description",
  "keywords",
  "promotionalText",
  "whatsNew",
  "supportUrl",
  "marketingUrl",
] as const;

type Field = (typeof FIELDS)[number];

type LocalizationAttributes = { locale?: string } & {
  [K in Field]?: string | null;
};

function listLocalizations(
  client: AscClient,
  versionId: string,
  query: Record<string, string | number>,
) {
  return client.get<AscDocument<LocalizationAttributes>>(
    `/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`,
    {
      "fields[appStoreVersionLocalizations]": ["locale", ...FIELDS],
      ...query,
    },
  );
}

export const metadataInput = z.object({ versionId: versionIdSchema });

/** A version's App Store metadata in every locale it has. */
export async function getMetadata(
  client: AscClient,
  input: z.output<typeof metadataInput>,
) {
  const version = await readVersionState(client, input.versionId);
  // An app has far fewer locales than the 200 one page holds.
  const response = await listLocalizations(client, input.versionId, {
    limit: 200,
  });
  return {
    version,
    localizations: response.data.map(({ id, attributes }) => ({
      id,
      locale: attributes?.locale,
      description: attributes?.description,
      keywords: attributes?.keywords,
      promotionalText: attributes?.promotionalText,
      whatsNew: attributes?.whatsNew,
      supportUrl: attributes?.supportUrl,
      marketingUrl: attributes?.marketingUrl,
    })),
  };
}

const text = z.string().trim().optional();
const url = z.url({ protocol: /^https?$/ }).optional();

export const setMetadataInput = z
  .object({
    versionId: versionIdSchema,
    locale: localeSchema,
    description: text,
    keywords: text,
    promotionalText: text,
    whatsNew: text,
    supportUrl: url,
    marketingUrl: url,
    dryRun: z.boolean().default(false),
  })
  .refine((input) => FIELDS.some((field) => input[field] !== undefined), {
    message:
      "Give at least one field to change, such as --description or --whats-new.",
  });

/**
 * Updates one locale of a version's metadata. Only versions still being
 * prepared, or rejected, accept changes, except promotional text. With
 * `dryRun`, shows the current and new values.
 */
export async function setMetadata(
  client: AscClient,
  input: z.output<typeof setMetadataInput>,
) {
  const version = await readVersionState(client, input.versionId);
  const given = FIELDS.filter((field) => input[field] !== undefined);
  if (
    !VERSION_EDITABLE_STATES.has(version.state ?? "") &&
    given.some((field) => field !== "promotionalText")
  ) {
    throw new NotEditableError(
      `Version ${version.version} is ${version.state}, so its metadata can no longer be changed (only --promotional-text can). Edit a version that is PREPARE_FOR_SUBMISSION or rejected.`,
    );
  }
  const existing = (
    await listLocalizations(client, input.versionId, {
      "filter[locale]": input.locale,
      limit: 1,
    })
  ).data[0];
  if (!existing) {
    throw new NotFoundError(
      `Version ${version.version} has no ${input.locale} metadata; the metadata command lists its locales.`,
    );
  }
  const current: Partial<Record<Field, string | null>> = {};
  const update: Partial<Record<Field, string>> = {};
  for (const field of given) {
    current[field] = existing.attributes?.[field] ?? null;
    update[field] = input[field];
  }
  const changed = given.filter((field) => current[field] !== update[field]);
  const base = {
    action: "metadata",
    version,
    locale: input.locale,
    current,
    update,
  };
  if (input.dryRun) {
    return { dryRun: true, ...base, changes: changed.length > 0 };
  }
  if (changed.length > 0) {
    await client.patch(`/v1/appStoreVersionLocalizations/${existing.id}`, {
      data: {
        type: "appStoreVersionLocalizations",
        id: existing.id,
        attributes: Object.fromEntries(
          changed.map((field) => [field, update[field]]),
        ),
      },
    });
  }
  return { dryRun: false, ...base, versionId: input.versionId, changed };
}
