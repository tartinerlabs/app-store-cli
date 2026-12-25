import * as z from "zod";
import type { AscClient, AscDocument, AscResource } from "../asc/client.ts";
import {
  listPlacements,
  orderPlacements,
  placeFiles,
  PLACEMENT_FIELDS,
  PLACEMENT_TYPES,
  type PlacementAttributes,
  planUpload,
  shapePlacement,
  showPlanned,
} from "../asc/media.ts";
import {
  readVersionState,
  VERSION_EDITABLE_STATES,
} from "../asc/version-state.ts";
import { idSchema, localeSchema } from "../schemas/common.ts";
import {
  InvalidInputError,
  NotEditableError,
  NotFoundError,
  UnexpectedResponseError,
  UploadIncompleteError,
} from "../utils/errors.ts";

/**
 * Screenshots and app previews through Apple's App Asset Library: a file is
 * uploaded to the app's library as an image or video, then placed on a
 * version localization with a placement type and a placement group (the
 * device family). The set-based appScreenshotSets and appPreviewSets
 * resources are deprecated in favour of this.
 */

const versionIdSchema = idSchema("versions");

const placementIdSchema = idSchema("screenshots");

/** The version's localizations, optionally only one locale. */
async function listLocalizations(
  client: AscClient,
  versionId: string,
  locale?: string,
) {
  const response = await client.get<AscDocument<{ locale?: string }>>(
    `/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`,
    {
      "fields[appStoreVersionLocalizations]": ["locale"],
      "filter[locale]": locale,
      limit: 200,
    },
  );
  return response.data.map(({ id, attributes }) => ({
    id,
    locale: attributes?.locale ?? "",
  }));
}

async function editableVersion(client: AscClient, versionId: string) {
  const version = await readVersionState(client, versionId);
  if (!VERSION_EDITABLE_STATES.has(version.state ?? "")) {
    throw new NotEditableError(
      `Version ${version.version} is ${version.state}, so its screenshots and previews can no longer be changed. Use a version that is PREPARE_FOR_SUBMISSION or rejected.`,
    );
  }
  return version;
}

/** Groups placements by placement type and group, keeping display order. */
function byGroup(placements: ReturnType<typeof shapePlacement>[]) {
  const groups = new Map<
    string,
    {
      placementType?: string;
      placementGroup?: string;
      placements: Omit<
        ReturnType<typeof shapePlacement>,
        "placementType" | "placementGroup"
      >[];
    }
  >();
  for (const { placementType, placementGroup, ...rest } of placements) {
    const key = `${placementType} ${placementGroup}`;
    const group = groups.get(key) ?? {
      placementType,
      placementGroup,
      placements: [],
    };
    group.placements.push(rest);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export const screenshotsInput = z.object({
  versionId: versionIdSchema,
  locale: localeSchema.optional(),
});

/** A version's screenshots and previews per locale and device group, in display order. */
export async function getScreenshots(
  client: AscClient,
  input: z.output<typeof screenshotsInput>,
) {
  const version = await readVersionState(client, input.versionId);
  const localizations = await listLocalizations(
    client,
    input.versionId,
    input.locale,
  );
  if (input.locale !== undefined && localizations.length === 0) {
    throw new NotFoundError(
      `Version ${version.version} has no ${input.locale} localization; the metadata command lists its locales.`,
    );
  }
  const result = [];
  for (const localization of localizations) {
    result.push({
      ...localization,
      groups: byGroup(await listPlacements(client, localization.id)),
    });
  }
  return { version, localizations: result };
}

export const uploadInput = z.object({
  versionId: versionIdSchema,
  dir: z
    .string({ error: "Give the folder to upload with --dir." })
    .trim()
    .min(1, "Give the folder to upload with --dir."),
  dryRun: z.boolean().default(false),
});

/**
 * Uploads a folder of screenshots and app previews to a version: one
 * subfolder per locale, each file placed in the device group its name names
 * or, for a screenshot, the one its pixel size fits. Files are added after
 * those already there, in file name order. With `dryRun`, shows where each
 * file would go.
 */
export async function uploadScreenshots(
  client: AscClient,
  input: z.output<typeof uploadInput>,
) {
  const version = await editableVersion(client, input.versionId);
  const target = {
    localizationType: "appStoreVersionLocalizations",
    relationship: "appStoreVersionLocalization",
    feature: "APP_STORE_VERSIONS",
    label: `Version ${version.version}`,
    localesCommand: "metadata",
    localizations: await listLocalizations(client, input.versionId),
  } as const;
  const { files, skipped } = await planUpload(client, input.dir, target);
  if (input.dryRun) {
    return {
      dryRun: true,
      action: "upload",
      version,
      files: showPlanned(files),
      skipped,
    };
  }
  const { data: versionData } = await client.get<{ data: AscResource }>(
    `/v1/appStoreVersions/${input.versionId}`,
    { "fields[appStoreVersions]": ["app"], include: "app" },
  );
  const appId = versionData.relationships?.app?.data?.id;
  if (!appId) {
    throw new UnexpectedResponseError(
      "App Store Connect did not say which app the version belongs to.",
    );
  }
  return {
    dryRun: false,
    action: "upload",
    versionId: input.versionId,
    uploaded: await placeFiles(client, appId, target, files),
    skipped,
  };
}

const placementGroupSchema = z
  .string({ error: "Give the device group with --group." })
  .trim()
  .regex(
    /^[A-Z0-9_]{1,100}$/,
    "Must be a device group from the screenshots command, such as IPHONE_DYNAMIC_ISLAND_LARGE_PROFILE.",
  );

export const reorderInput = z.object({
  versionId: versionIdSchema,
  locale: localeSchema,
  group: placementGroupSchema,
  placements: z
    .array(placementIdSchema)
    .min(1, "Give the placement ids in their new order with --placement.")
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "Give each placement id once.",
    }),
  dryRun: z.boolean().default(false),
});

/**
 * Sets the display order of one locale's screenshots, or previews, in one
 * device group. The ids must be all of that group's screenshots, or all of
 * its previews. With `dryRun`, shows the current and new order.
 */
export async function reorderScreenshots(
  client: AscClient,
  input: z.output<typeof reorderInput>,
) {
  const version = await editableVersion(client, input.versionId);
  const localization = (
    await listLocalizations(client, input.versionId, input.locale)
  )[0];
  if (!localization) {
    throw new NotFoundError(
      `Version ${version.version} has no ${input.locale} localization; the metadata command lists its locales.`,
    );
  }
  const inGroup = await listPlacements(client, localization.id, input.group);
  const byId = new Map(inGroup.map((placement) => [placement.id, placement]));
  const unknown = input.placements.filter((id) => !byId.has(id));
  if (unknown.length > 0) {
    throw new NotFoundError(
      `${input.locale} has no ${unknown.join(", ")} in ${input.group}; the screenshots command lists them.`,
    );
  }
  const placementType = byId.get(input.placements[0] ?? "")?.placementType;
  const current = inGroup.filter(
    (placement) => placement.placementType === placementType,
  );
  if (
    current.length !== input.placements.length ||
    input.placements.some((id) => byId.get(id)?.placementType !== placementType)
  ) {
    throw new InvalidInputError(
      `Give every ${placementType} in ${input.group} exactly once, and nothing else: ${current.map(({ id }) => id).join(", ")}.`,
    );
  }
  const show = ({ id, fileName }: { id: string; fileName?: string }) => ({
    id,
    fileName,
  });
  const order = input.placements.map((id) => show(byId.get(id) ?? { id }));
  const changes = current.some(
    ({ id }, index) => input.placements[index] !== id,
  );
  const base = {
    action: "reorder",
    version,
    locale: input.locale,
    placementGroup: input.group,
    placementType,
    current: current.map(show),
  };
  if (input.dryRun) return { dryRun: true, ...base, order, changes };
  if (changes) {
    await orderPlacements(
      client,
      localization.id,
      input.group,
      input.placements,
    );
  }
  return {
    dryRun: false,
    ...base,
    versionId: input.versionId,
    order: input.placements,
    changed: changes,
  };
}

export const deleteInput = z.object({
  placements: z
    .array(placementIdSchema)
    .min(1, "Give at least one placement id from the screenshots command.")
    .max(50),
  dryRun: z.boolean().default(false),
});

/**
 * Removes screenshots and previews from a version that can still be edited.
 * The files stay in the app's asset library. With `dryRun`, shows each one
 * with its version and locale.
 */
export async function deleteScreenshots(
  client: AscClient,
  input: z.output<typeof deleteInput>,
) {
  const placements = [];
  const versions = new Map<
    string,
    { versionId: string; version?: string; locale?: string }
  >();
  for (const id of new Set(input.placements)) {
    const response = await client.get<{
      data: AscResource<PlacementAttributes>;
      included?: AscResource[];
    }>(`/v1/appAssetLibraryPlacements/${id}`, {
      ...PLACEMENT_FIELDS,
      "fields[appAssetLibraryPlacements]": [
        ...PLACEMENT_FIELDS["fields[appAssetLibraryPlacements]"],
        "appStoreVersionLocalization",
      ],
      include: [...PLACEMENT_FIELDS.include, "appStoreVersionLocalization"],
    });
    const placement = shapePlacement(response, response.data);
    if (
      !(PLACEMENT_TYPES as readonly string[]).includes(
        placement.placementType ?? "",
      )
    ) {
      throw new InvalidInputError(
        `${id} is a ${placement.placementType} placement, not a screenshot or app preview.`,
      );
    }
    // Custom product pages and experiments have placements of the same types.
    const localizationId =
      response.data.relationships?.appStoreVersionLocalization?.data?.id;
    if (!localizationId) {
      throw new InvalidInputError(
        `${id} is not on an App Store version localization, so this command does not remove it.`,
      );
    }
    let parent = versions.get(localizationId);
    if (!parent) {
      const { data: localization } = await client.get<{
        data: AscResource<{ locale?: string }>;
      }>(`/v1/appStoreVersionLocalizations/${localizationId}`, {
        "fields[appStoreVersionLocalizations]": ["locale", "appStoreVersion"],
        include: "appStoreVersion",
      });
      const versionId = localization.relationships?.appStoreVersion?.data?.id;
      if (!versionId) {
        throw new UnexpectedResponseError(
          "App Store Connect did not say which version the placement belongs to.",
        );
      }
      const version = await editableVersion(client, versionId);
      parent = {
        versionId,
        version: version.version,
        locale: localization.attributes?.locale,
      };
      versions.set(localizationId, parent);
    }
    placements.push({ ...placement, ...parent });
  }
  const base = { action: "delete", placements };
  if (input.dryRun) return { dryRun: true, ...base };
  const deleted: string[] = [];
  for (const { id } of placements) {
    try {
      await client.delete(`/v1/appAssetLibraryPlacements/${id}`);
    } catch (error) {
      if (deleted.length === 0) throw error;
      // The same command would stop at the first deleted id, so list the rest.
      const rest = placements.slice(deleted.length).map((item) => item.id);
      throw new UploadIncompleteError(
        `Deleted ${deleted.length} of ${placements.length} (${deleted.join(", ")}) before ${id} failed. To finish, run screenshots delete with only the rest: ${rest.join(" ")}`,
        { cause: error },
      );
    }
    deleted.push(id);
  }
  return { dryRun: false, ...base, deleted };
}
