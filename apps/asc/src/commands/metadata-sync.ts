import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import * as z from "zod";
import {
  type AscClient,
  type AscDocument,
  type AscResource,
  related,
} from "../asc/client.ts";
import {
  listPlacements,
  orderPlacements,
  placeFiles,
  type PlannedFile,
  planUpload,
  showPlanned,
  type UploadTarget,
} from "../asc/media.ts";
import {
  APP_INFO_EDITABLE_STATES,
  readVersionState,
  VERSION_EDITABLE_STATES,
} from "../asc/version-state.ts";
import { appIdSchema, idSchema, PLATFORMS } from "../schemas/common.ts";
import {
  InvalidInputError,
  NotEditableError,
  NotFoundError,
  UnexpectedResponseError,
  UploadIncompleteError,
} from "../utils/errors.ts";
import {
  type LintDependencies,
  lintListing,
  lintOptions,
  type Listing,
} from "./metadata-lint.ts";

/**
 * `metadata pull` and `metadata push`: a whole App Store listing as a folder.
 *
 *   <folder>/version.json          {"copyright": "2026 Example Ltd"}
 *   <folder>/<locale>/metadata.json  the version and app info fields
 *   <folder>/<locale>/<GROUP>-<NN>-<name>.png|.jpg|.mp4|...
 *
 * A screenshot or preview names its device group and its position, so its
 * display type (image or video), group and order are clear from its name.
 */

/** The version localization fields, as `metadata set` takes them. */
const VERSION_FIELDS = [
  "description",
  "keywords",
  "promotionalText",
  "whatsNew",
  "supportUrl",
  "marketingUrl",
] as const;

/** The app info localization fields, as `app-info set` takes them. */
const APP_INFO_FIELDS = [
  "name",
  "subtitle",
  "privacyPolicyUrl",
  "privacyChoicesUrl",
  "privacyPolicyText",
] as const;

type VersionField = (typeof VERSION_FIELDS)[number];

type AppInfoField = (typeof APP_INFO_FIELDS)[number];

type Field = VersionField | AppInfoField;

const METADATA_FILE = "metadata.json";

const VERSION_FILE = "version.json";

const LOCALE_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** The `<GROUP>-<NN>-` prefix `metadata pull` gives a file name. */
const PULL_PREFIX = /^[A-Z0-9_]+-\d+-/;

const fieldValue = z.string().nullable().optional();

const metadataFileSchema = z.strictObject(
  Object.fromEntries(
    [...VERSION_FIELDS, ...APP_INFO_FIELDS].map((field) => [field, fieldValue]),
  ) as Record<Field, typeof fieldValue>,
);

const versionFileSchema = z.strictObject({ copyright: fieldValue });

/** A field's value with empty meaning none. */
const value = (raw: unknown) =>
  typeof raw === "string" && raw !== "" ? raw : null;

/** A file name without the prefix `metadata pull` adds, so pulled and placed files match. */
export const baseName = (file: string) => file.replace(PULL_PREFIX, "");

const byName = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true });

async function readJson<T extends z.ZodType>(
  path: string,
  schema: T,
): Promise<z.output<T> | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return undefined;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InvalidInputError(`${path} is not valid JSON.`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new InvalidInputError(`${path}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** A listing folder: the copyright (undefined without version.json) and each locale's fields. */
export async function readFolder(dir: string) {
  let entries: string[];
  try {
    entries = (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort(byName);
  } catch {
    throw new NotFoundError(`Could not read the folder ${dir}.`);
  }
  const bad = entries.filter((name) => !LOCALE_PATTERN.test(name));
  if (bad.length > 0) {
    throw new InvalidInputError(
      `${dir} has folders that are not locales: ${bad.join(", ")}. Name each locale's folder after it, such as en-US.`,
    );
  }
  if (entries.length === 0) {
    throw new InvalidInputError(
      `${dir} has no locale folders; metadata pull writes one per locale, such as en-US.`,
    );
  }
  const version = await readJson(join(dir, VERSION_FILE), versionFileSchema);
  const locales = [];
  for (const locale of entries) {
    const fields =
      (await readJson(join(dir, locale, METADATA_FILE), metadataFileSchema)) ??
      {};
    locales.push({
      locale,
      fields: fields as Partial<Record<Field, string | null>>,
    });
  }
  return { copyright: version?.copyright, locales };
}

/** The app info being prepared or rejected, else the live one, if the app has any. */
async function findAppInfo(client: AscClient, appId: string) {
  const response = await client.get<AscDocument<{ state?: string }>>(
    `/v1/apps/${appId}/appInfos`,
    { "fields[appInfos]": ["state"], limit: 200 },
  );
  const appInfo =
    response.data.find(({ attributes }) =>
      APP_INFO_EDITABLE_STATES.has(attributes?.state ?? ""),
    ) ?? response.data[0];
  return appInfo && { id: appInfo.id, state: appInfo.attributes?.state };
}

/** The app info `metadata push` writes to; refuses an app that has none. */
export async function pickAppInfo(client: AscClient, appId: string) {
  const appInfo = await findAppInfo(client, appId);
  if (!appInfo) {
    throw new NotFoundError(`App ${appId} has no app info.`);
  }
  return appInfo;
}

/** The version given, or the platform's version being prepared or rejected, else its live one. */
async function pickVersion(
  client: AscClient,
  appId: string,
  platform: string,
  versionId?: string,
) {
  if (versionId) {
    // The app info comes from the app, so another app's version would mix two listings.
    const versionApp = await versionAppId(client, versionId);
    if (versionApp !== appId) {
      throw new InvalidInputError(
        `Version ${versionId} belongs to app ${versionApp}, not app ${appId}.`,
      );
    }
    return readVersionState(client, versionId);
  }
  const response = await client.get<
    AscDocument<{ versionString?: string; appVersionState?: string }>
  >(`/v1/apps/${appId}/appStoreVersions`, {
    "filter[platform]": platform,
    "fields[appStoreVersions]": ["versionString", "appVersionState"],
    limit: 200,
  });
  const state = (version: (typeof response.data)[number]) =>
    version.attributes?.appVersionState ?? "";
  const version =
    response.data.find((item) => VERSION_EDITABLE_STATES.has(state(item))) ??
    response.data.find((item) => state(item) === "READY_FOR_DISTRIBUTION") ??
    response.data[0];
  if (!version) {
    throw new NotFoundError(
      `App ${appId} has no ${platform} version; the versions command lists them.`,
    );
  }
  return readVersionState(client, version.id);
}

interface RemoteLocale {
  locale: string;
  versionLocalizationId?: string;
  appInfoLocalizationId?: string;
  fields: Partial<Record<Field, string | null>>;
}

/** A version's and an app info's localizations, if it is given, merged by locale, and the version's copyright. */
export async function readListing(
  client: AscClient,
  versionId: string,
  appInfoId: string | undefined,
) {
  const { data: version } = await client.get<{
    data: AscResource<{ copyright?: string | null }>;
  }>(`/v1/appStoreVersions/${versionId}`, {
    "fields[appStoreVersions]": ["copyright"],
  });
  const versionLocalizations = await client.get<
    AscDocument<
      { locale?: string } & Partial<Record<VersionField, string | null>>
    >
  >(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`, {
    "fields[appStoreVersionLocalizations]": ["locale", ...VERSION_FIELDS],
    limit: 200,
  });
  const appInfoLocalizations = appInfoId
    ? await client.get<
        AscDocument<
          { locale?: string } & Partial<Record<AppInfoField, string | null>>
        >
      >(`/v1/appInfos/${appInfoId}/appInfoLocalizations`, {
        "fields[appInfoLocalizations]": ["locale", ...APP_INFO_FIELDS],
        limit: 200,
      })
    : { data: [] };
  const locales = new Map<string, RemoteLocale>();
  const entry = (locale: string) => {
    const existing = locales.get(locale) ?? { locale, fields: {} };
    locales.set(locale, existing);
    return existing;
  };
  for (const { id, attributes } of versionLocalizations.data) {
    const item = entry(attributes?.locale ?? "");
    item.versionLocalizationId = id;
    for (const field of VERSION_FIELDS) {
      item.fields[field] = value(attributes?.[field]);
    }
  }
  for (const { id, attributes } of appInfoLocalizations.data) {
    const item = entry(attributes?.locale ?? "");
    item.appInfoLocalizationId = id;
    for (const field of APP_INFO_FIELDS) {
      item.fields[field] = value(attributes?.[field]);
    }
  }
  return {
    copyright: value(version.attributes?.copyright),
    locales: [...locales.values()].sort((a, b) => byName(a.locale, b.locale)),
  };
}

const platformSchema = z.enum(PLATFORMS).default("IOS");

export const pullInput = z.object({
  appId: appIdSchema,
  dir: z
    .string({ error: "Give the folder to write with --dir." })
    .trim()
    .min(1, "Give the folder to write with --dir."),
  versionId: idSchema("versions").optional(),
  platform: platformSchema,
  media: z.boolean().default(true),
});

interface MediaAttributes {
  fileName?: string;
  imageAsset?: { templateUrl?: string; width?: number; height?: number } | null;
  videoAsset?: string | null;
}

/** A localization's placements with the URLs their files can be downloaded from. */
async function placementsWithAssets(client: AscClient, localizationId: string) {
  const response = await client.get<
    AscDocument<{ placementType?: string; placementGroup?: string }>
  >(`/v1/appStoreVersionLocalizations/${localizationId}/placements`, {
    "filter[placementType]": ["APP_SCREENSHOT", "APP_PREVIEW"],
    sort: "placementGroupPosition",
    limit: 200,
    "fields[appAssetLibraryPlacements]": [
      "placementType",
      "placementGroup",
      "image",
      "video",
    ],
    "fields[appAssetLibraryImages]": ["fileName", "imageAsset"],
    "fields[appAssetLibraryVideos]": ["fileName", "videoAsset"],
    include: ["image", "video"],
  });
  return response.data.map((placement) => {
    const image = related<MediaAttributes>(response, placement, "image");
    const video = related<MediaAttributes>(response, placement, "video");
    const asset = image ?? video;
    const fileName = asset?.fileName ?? placement.id;
    let url: string | undefined;
    if (image?.imageAsset?.templateUrl) {
      const { templateUrl, width, height } = image.imageAsset;
      const format = extname(fileName).toLowerCase() === ".png" ? "png" : "jpg";
      url = templateUrl
        .replace("{w}", String(width ?? ""))
        .replace("{h}", String(height ?? ""))
        .replace("{f}", format);
    } else if (video?.videoAsset) {
      url = video.videoAsset;
    }
    return {
      id: placement.id,
      placementType: placement.attributes?.placementType ?? "",
      placementGroup: placement.attributes?.placementGroup ?? "",
      fileName,
      url,
    };
  });
}

/**
 * Writes an app's listing into a new folder: version.json with the
 * copyright, and per locale metadata.json with the version and app info
 * fields and, unless `media` is false, its screenshots and previews.
 */
export async function pullMetadata(
  client: AscClient,
  input: z.output<typeof pullInput>,
) {
  const existing = await readdir(input.dir).catch(() => []);
  if (existing.length > 0) {
    throw new InvalidInputError(
      `${input.dir} is not empty; pull into a new folder so no old file is mixed in.`,
    );
  }
  const version = await pickVersion(
    client,
    input.appId,
    input.platform,
    input.versionId,
  );
  const appInfo = await pickAppInfo(client, input.appId);
  const listing = await readListing(client, version.id, appInfo.id);
  await mkdir(input.dir, { recursive: true });
  await writeFile(
    join(input.dir, VERSION_FILE),
    `${JSON.stringify({ copyright: listing.copyright }, null, 2)}\n`,
    { flag: "wx" },
  );
  const files: string[] = [];
  const skipped: { locale: string; fileName: string; reason: string }[] = [];
  for (const locale of listing.locales) {
    const folder = join(input.dir, locale.locale);
    await mkdir(folder);
    const fields = Object.fromEntries(
      [...VERSION_FIELDS, ...APP_INFO_FIELDS].map((field) => [
        field,
        locale.fields[field] ?? null,
      ]),
    );
    await writeFile(
      join(folder, METADATA_FILE),
      `${JSON.stringify(fields, null, 2)}\n`,
      { flag: "wx" },
    );
    if (!input.media || !locale.versionLocalizationId) continue;
    const positions = new Map<string, number>();
    for (const placement of await placementsWithAssets(
      client,
      locale.versionLocalizationId,
    )) {
      if (!placement.url) {
        skipped.push({
          locale: locale.locale,
          fileName: placement.fileName,
          reason: "Apple gave no download URL; it may still be processing.",
        });
        continue;
      }
      const key = `${placement.placementType} ${placement.placementGroup}`;
      const position = (positions.get(key) ?? 0) + 1;
      positions.set(key, position);
      const name = `${placement.placementGroup}-${String(position).padStart(2, "0")}-${baseName(placement.fileName)}`;
      await writeFile(
        join(folder, name),
        await client.downloadSigned(placement.url),
        {
          flag: "wx",
        },
      );
      files.push(`${locale.locale}/${name}`);
    }
  }
  return {
    dir: input.dir,
    version,
    appInfo,
    locales: listing.locales.map(({ locale }) => locale),
    files,
    skipped,
  };
}

export const pushInput = z.object({
  appId: appIdSchema,
  dir: z.string().trim().min(1, "Give the folder from metadata pull."),
  versionId: idSchema("versions").optional(),
  platform: platformSchema,
  syncScreenshots: z.boolean().default(false),
  ignoreLint: z.boolean().default(false),
  ...lintOptions,
  dryRun: z.boolean().default(false),
});

interface FieldChange {
  field: Field;
  change: "added" | "changed" | "removed";
  from: string | null;
  to: string | null;
}

function diff<F extends Field>(
  fields: readonly F[],
  local: Partial<Record<Field, string | null>>,
  remote: Partial<Record<Field, string | null>>,
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of fields) {
    // A field the file leaves out is left as it is.
    if (!(field in local)) continue;
    const to = value(local[field]);
    const from = value(remote[field]);
    if (to === from) continue;
    changes.push({
      field,
      change: from === null ? "added" : to === null ? "removed" : "changed",
      from,
      to,
    });
  }
  return changes;
}

const attributes = (changes: FieldChange[]) =>
  Object.fromEntries(changes.map(({ field, to }) => [field, to]));

type Placement = Awaited<ReturnType<typeof listPlacements>>[number];

const mediaKey = (type: string | undefined, group: string | undefined) =>
  `${type} ${group}`;

/** Stops a push whose folder has lint errors, naming the first ten. */
function refuseLintErrors(lint: Awaited<ReturnType<typeof lintListing>>) {
  if (lint.errors === 0) return;
  const shown = lint.findings
    .filter(({ severity }) => severity === "error")
    .slice(0, 10)
    .map(
      ({ locale, field, rule, message }) =>
        `${locale ? `${locale} ` : ""}${field} (${rule}): ${message}`,
    );
  throw new InvalidInputError(
    `The metadata lint found ${lint.errors} error(s), so nothing was pushed: ${shown.join(" ")} Fix them, turn a rule off with --rule <name>=off, or pass --ignore-lint.`,
  );
}

/** A folder locale's field changes; an id is missing when App Store Connect has no such localization yet. */
interface LocaleChanges {
  locale: string;
  versionLocalizationId?: string;
  appInfoLocalizationId?: string;
  version: FieldChange[];
  appInfo: FieldChange[];
}

/** What the folder changes in the listing's text: the copyright, if it differs, and each locale's fields. */
function compareListing(
  folder: Awaited<ReturnType<typeof readFolder>>,
  remote: Awaited<ReturnType<typeof readListing>>,
) {
  const remoteByLocale = new Map(
    remote.locales.map((item) => [item.locale, item]),
  );
  const copyright =
    folder.copyright === undefined ||
    value(folder.copyright) === remote.copyright
      ? undefined
      : { from: remote.copyright, to: value(folder.copyright) };
  const locales = folder.locales.map(({ locale, fields }): LocaleChanges => {
    const current = remoteByLocale.get(locale);
    return {
      locale,
      versionLocalizationId: current?.versionLocalizationId,
      appInfoLocalizationId: current?.appInfoLocalizationId,
      version: diff(VERSION_FIELDS, fields, current?.fields ?? {}),
      appInfo: diff(APP_INFO_FIELDS, fields, current?.fields ?? {}),
    };
  });
  return { copyright, locales };
}

/** An app info localization cannot be created without a name. */
function refuseUnnamedLocales(locales: LocaleChanges[]) {
  for (const item of locales) {
    if (!item.appInfoLocalizationId && item.appInfo.length > 0) {
      if (!item.appInfo.some(({ field, to }) => field === "name" && to)) {
        throw new InvalidInputError(
          `${item.locale} is a new app info locale, so its metadata.json needs a name.`,
        );
      }
    }
  }
}

/** Each folder locale's placements now: none for a version localization yet to be created. */
async function readPlacements(client: AscClient, locales: LocaleChanges[]) {
  const existing = new Map<string, Placement[]>();
  for (const { locale, versionLocalizationId } of locales) {
    existing.set(
      locale,
      versionLocalizationId
        ? await listPlacements(client, versionLocalizationId)
        : [],
    );
  }
  return existing;
}

/**
 * Compares the folder's screenshots and previews with the placements: files
 * whose name matches one are already there. `matched` maps each of those, as
 * `<locale>/<file>`, to its placement id; `all` holds every file. `removing`
 * is empty without `syncScreenshots`.
 */
async function planMedia(
  client: AscClient,
  input: Pick<z.output<typeof pushInput>, "dir" | "syncScreenshots">,
  target: UploadTarget,
  existing: Map<string, Placement[]>,
) {
  const all: PlannedFile[] = [];
  const matched = new Map<string, string>();
  const unmatched = new Map(
    [...existing].map(([locale, placements]) => [locale, [...placements]]),
  );
  const { files: adding, skipped } = await planUpload(
    client,
    input.dir,
    target,
    {
      include(file) {
        all.push(file);
        const pool = unmatched.get(file.locale) ?? [];
        const index = pool.findIndex(
          (placement) =>
            mediaKey(placement.placementType, placement.placementGroup) ===
              mediaKey(file.placementType, file.placementGroup) &&
            baseName(placement.fileName ?? "") === baseName(file.file),
        );
        if (index === -1) return true;
        const [placement] = pool.splice(index, 1);
        matched.set(`${file.locale}/${file.file}`, placement?.id ?? "");
        return false;
      },
      // Read after every file is matched, before the limit check.
      removing: input.syncScreenshots
        ? {
            has: (id: string) =>
              [...unmatched.values()].some((pool) =>
                pool.some((placement) => placement.id === id),
              ),
          }
        : undefined,
      allowEmpty: true,
    },
  );
  const removing = input.syncScreenshots
    ? [...unmatched].flatMap(([locale, pool]) =>
        pool.map(({ id, placementType, placementGroup, fileName }) => ({
          locale,
          id,
          placementType,
          placementGroup,
          fileName,
        })),
      )
    : [];
  return { all, matched, adding, removing, skipped };
}

type MediaPlan = Awaited<ReturnType<typeof planMedia>>;

/** Each type and group whose order, after removing and appending, differs from the folder's. */
function planReorders(
  locales: LocaleChanges[],
  existing: Map<string, Placement[]>,
  { all, matched, removing }: MediaPlan,
) {
  return locales.flatMap(({ locale }) => {
    const kept = (existing.get(locale) ?? []).filter(
      ({ id }) => !removing.some((item) => item.id === id),
    );
    const groups = new Map<string, PlannedFile[]>();
    for (const file of all.filter((item) => item.locale === locale)) {
      const key = mediaKey(file.placementType, file.placementGroup);
      groups.set(key, [...(groups.get(key) ?? []), file]);
    }
    return [...groups.values()].flatMap((files) => {
      const first = files[0];
      if (!first) return [];
      const key = mediaKey(first.placementType, first.placementGroup);
      const wanted = files.map(({ file }) => file);
      const keptHere = kept.filter(
        (placement) =>
          mediaKey(placement.placementType, placement.placementGroup) === key,
      );
      const byPlacement = new Map(
        [...matched].map(([name, id]) => [id, name.slice(locale.length + 1)]),
      );
      const result = [
        ...keptHere.map(({ id }) => byPlacement.get(id) ?? id),
        ...files
          .filter(({ file }) => !matched.has(`${locale}/${file}`))
          .map(({ file }) => file),
      ];
      if (result.every((name, index) => name === wanted[index])) return [];
      return [
        {
          locale,
          placementType: first.placementType,
          placementGroup: first.placementGroup ?? "",
          order: wanted,
        },
      ];
    });
  });
}

/** Everything a push writes. */
interface PushChanges {
  copyright: ReturnType<typeof compareListing>["copyright"];
  locales: LocaleChanges[];
  media: MediaPlan;
  reorders: ReturnType<typeof planReorders>;
}

/** A version past review takes only promotional text. */
function refuseClosedVersion(
  version: Awaited<ReturnType<typeof pickVersion>>,
  { copyright, locales, media, reorders }: PushChanges,
) {
  if (VERSION_EDITABLE_STATES.has(version.state ?? "")) return;
  const blocked = [
    ...(copyright ? ["copyright"] : []),
    ...locales.flatMap(
      ({ locale, versionLocalizationId, version: changes }) => [
        ...(versionLocalizationId || changes.length === 0
          ? []
          : [`${locale} (new locale)`]),
        ...changes
          .filter(({ field }) => field !== "promotionalText")
          .map(({ field }) => `${locale} ${field}`),
      ],
    ),
    ...(media.adding.length + media.removing.length + reorders.length > 0
      ? ["screenshots and previews"]
      : []),
  ];
  if (blocked.length > 0) {
    throw new NotEditableError(
      `Version ${version.version} is ${version.state}, so only promotional text can change; the folder also changes ${blocked.join(", ")}. Push to a version that is PREPARE_FOR_SUBMISSION or rejected with --version-id.`,
    );
  }
}

/** An app info takes changes only while it is prepared or rejected. */
function refuseClosedAppInfo(
  appInfo: Awaited<ReturnType<typeof pickAppInfo>>,
  locales: LocaleChanges[],
) {
  if (
    !APP_INFO_EDITABLE_STATES.has(appInfo.state ?? "") &&
    locales.some(({ appInfo: changes }) => changes.length > 0)
  ) {
    throw new NotEditableError(
      `App info ${appInfo.id} is ${appInfo.state}, so its name, subtitle and privacy links can no longer change. Create a new version so App Store Connect opens an app info to edit.`,
    );
  }
}

/** The changes as the dry run and the result print them, without the locales that stay as they are. */
function showPlan({
  copyright,
  locales,
  media: { adding, removing },
  reorders,
}: PushChanges) {
  return {
    copyright,
    locales: locales
      .map(
        ({
          locale,
          versionLocalizationId,
          appInfoLocalizationId,
          version: v,
          appInfo: a,
        }) => ({
          locale,
          ...(versionLocalizationId ||
          (v.length === 0 && !adding.some((f) => f.locale === locale))
            ? {}
            : { createVersionLocalization: true }),
          ...(appInfoLocalizationId || a.length === 0
            ? {}
            : { createAppInfoLocalization: true }),
          version: v,
          appInfo: a,
          add: showPlanned(adding.filter((file) => file.locale === locale)),
          remove: removing.filter((item) => item.locale === locale),
          reorder: reorders.filter((item) => item.locale === locale),
        }),
      )
      .filter(
        (item) =>
          "createVersionLocalization" in item ||
          "createAppInfoLocalization" in item ||
          item.version.length +
            item.appInfo.length +
            item.add.length +
            item.remove.length +
            item.reorder.length >
            0,
      ),
  };
}

/** Updates the locale's version localization, or creates it if it has fields or files to hold, and returns a created one's id. */
async function writeVersionLocalization(
  client: AscClient,
  versionId: string,
  item: LocaleChanges,
  hasFiles: boolean,
) {
  const needsVersion = item.version.length > 0 || hasFiles;
  if (item.versionLocalizationId && item.version.length > 0) {
    await client.patch(
      `/v1/appStoreVersionLocalizations/${item.versionLocalizationId}`,
      {
        data: {
          type: "appStoreVersionLocalizations",
          id: item.versionLocalizationId,
          attributes: attributes(item.version),
        },
      },
    );
  } else if (!item.versionLocalizationId && needsVersion) {
    const created = await client.post<{ data: AscResource }>(
      "/v1/appStoreVersionLocalizations",
      {
        data: {
          type: "appStoreVersionLocalizations",
          attributes: { locale: item.locale, ...attributes(item.version) },
          relationships: {
            appStoreVersion: {
              data: { type: "appStoreVersions", id: versionId },
            },
          },
        },
      },
    );
    return created.data.id;
  }
  return undefined;
}

/** Updates or creates the locale's app info localization, if its fields change. */
async function writeAppInfoLocalization(
  client: AscClient,
  appInfoId: string,
  item: LocaleChanges,
) {
  if (item.appInfo.length === 0) return;
  if (item.appInfoLocalizationId) {
    await client.patch(
      `/v1/appInfoLocalizations/${item.appInfoLocalizationId}`,
      {
        data: {
          type: "appInfoLocalizations",
          id: item.appInfoLocalizationId,
          attributes: attributes(item.appInfo),
        },
      },
    );
  } else {
    await client.post("/v1/appInfoLocalizations", {
      data: {
        type: "appInfoLocalizations",
        attributes: { locale: item.locale, ...attributes(item.appInfo) },
        relationships: {
          appInfo: { data: { type: "appInfos", id: appInfoId } },
        },
      },
    });
  }
}

const fieldNames = (changes: FieldChange[]) =>
  changes.map(({ field }) => field).join(", ");

/**
 * Writes the copyright and each locale's fields, adding each to `written`
 * once Apple took it; returns the created version localizations' ids by locale.
 */
async function writeText(
  client: AscClient,
  { versionId, appInfoId }: { versionId: string; appInfoId: string },
  { copyright, locales, media }: PushChanges,
  written: string[],
) {
  if (copyright) {
    await client.patch(`/v1/appStoreVersions/${versionId}`, {
      data: {
        type: "appStoreVersions",
        id: versionId,
        attributes: { copyright: copyright.to },
      },
    });
    written.push("copyright");
  }
  const createdIds = new Map<string, string>();
  for (const item of locales) {
    const createdId = await writeVersionLocalization(
      client,
      versionId,
      item,
      media.adding.some((file) => file.locale === item.locale),
    );
    if (createdId !== undefined) {
      createdIds.set(item.locale, createdId);
      written.push(`${item.locale} added to the version`);
    }
    if (item.version.length > 0) {
      written.push(`${item.locale} ${fieldNames(item.version)}`);
    }
    await writeAppInfoLocalization(client, appInfoId, item);
    if (item.appInfo.length > 0) {
      written.push(`${item.locale} ${fieldNames(item.appInfo)}`);
    }
  }
  return createdIds;
}

/** Puts each reordered group in the folder's order; `placementIds` is keyed as `matched` is. */
async function writeOrder(
  client: AscClient,
  { locales, reorders }: PushChanges,
  placementIds: Map<string, string>,
  written: string[],
) {
  for (const { locale, placementGroup, order } of reorders) {
    // Only a localization that was already there has placements to reorder.
    const localizationId =
      locales.find((item) => item.locale === locale)?.versionLocalizationId ??
      "";
    await orderPlacements(
      client,
      localizationId,
      placementGroup,
      order.map((file) => placementIds.get(`${locale}/${file}`) ?? ""),
    );
    written.push(`order of ${locale} ${placementGroup}`);
  }
}

/** Removes, uploads and reorders screenshots and previews, adding each step to `written`; returns the uploaded files. */
async function writeMedia(
  client: AscClient,
  { appId, target }: { appId: string; target: UploadTarget },
  changes: PushChanges,
  createdIds: Map<string, string>,
  written: string[],
) {
  const { matched, adding, removing } = changes.media;
  for (const { id, locale, fileName } of removing) {
    await client.delete(`/v1/appAssetLibraryPlacements/${id}`);
    written.push(`removed ${locale}/${fileName ?? id}`);
  }
  const files = adding.map((file) => ({
    ...file,
    localizationId: file.localizationId || (createdIds.get(file.locale) ?? ""),
  }));
  const uploaded =
    files.length > 0
      ? await placeFiles(client, appId, target, files, {
          rerunSkipsPlaced: true,
        })
      : [];
  written.push(...uploaded.map(({ locale, file }) => `${locale}/${file}`));
  const placementIds = new Map([
    ...matched,
    ...uploaded.map(
      ({ locale, file, placementId }) =>
        [`${locale}/${file}`, placementId] as [string, string],
    ),
  ]);
  await writeOrder(client, changes, placementIds, written);
  return uploaded;
}

/** Writes the text, then the media; if a request fails after another was taken, says what was written. */
async function writeChanges(
  client: AscClient,
  ids: { appId: string; versionId: string; appInfoId: string },
  target: UploadTarget,
  changes: PushChanges,
) {
  const written: string[] = [];
  try {
    const createdIds = await writeText(client, ids, changes, written);
    const uploaded = await writeMedia(
      client,
      { appId: ids.appId, target },
      changes,
      createdIds,
      written,
    );
    return { createdIds, uploaded };
  } catch (error) {
    if (written.length === 0) throw error;
    // placeFiles already says to run the command again.
    const advice =
      error instanceof UploadIncompleteError
        ? ""
        : " Run the same push again to write the rest; it skips what is already there.";
    throw new UploadIncompleteError(
      `The push stopped partway. Already written: ${written.join("; ")}.${advice}`,
      { cause: error },
    );
  }
}

/**
 * Compares a folder from `metadata pull` with App Store Connect and applies
 * only the differences: fields, copyright, new locales and files not yet
 * placed. With `syncScreenshots`, also removes placements the folder does
 * not have and reorders to the folder's order. The lint runs first and stops
 * the push on errors unless `ignoreLint`. With `dryRun`, prints the plan.
 */
export async function pushMetadata(
  client: AscClient,
  input: z.output<typeof pushInput>,
  dependencies: LintDependencies,
) {
  const folder = await readFolder(input.dir);
  const lint = await lintListing(folder, input, dependencies);
  if (!input.ignoreLint) refuseLintErrors(lint);

  const version = await pickVersion(
    client,
    input.appId,
    input.platform,
    input.versionId,
  );
  const appInfo = await pickAppInfo(client, input.appId);
  const remote = await readListing(client, version.id, appInfo.id);
  const { copyright, locales } = compareListing(folder, remote);
  refuseUnnamedLocales(locales);

  const target: UploadTarget = {
    localizationType: "appStoreVersionLocalizations",
    relationship: "appStoreVersionLocalization",
    feature: "APP_STORE_VERSIONS",
    label: `Version ${version.version}`,
    localesCommand: "metadata",
    localizations: locales.map(({ locale, versionLocalizationId }) => ({
      locale,
      id: versionLocalizationId ?? "",
    })),
  };
  const existing = await readPlacements(client, locales);
  const media = await planMedia(client, input, target, existing);
  const reorders = input.syncScreenshots
    ? planReorders(locales, existing, media)
    : [];

  const pending = { copyright, locales, media, reorders };
  refuseClosedVersion(version, pending);
  refuseClosedAppInfo(appInfo, locales);

  const plan = showPlan(pending);
  const base = {
    action: "metadata-push",
    version,
    appInfo,
    lint,
    plan,
    skipped: media.skipped.filter(
      (path) => !path.endsWith(`/${METADATA_FILE}`),
    ),
  };
  if (input.dryRun) {
    return {
      dryRun: true,
      ...base,
      changes: Boolean(copyright) || plan.locales.length > 0,
    };
  }

  const { createdIds, uploaded } = await writeChanges(
    client,
    { appId: input.appId, versionId: version.id, appInfoId: appInfo.id },
    target,
    pending,
  );
  return {
    dryRun: false,
    ...base,
    versionId: version.id,
    appInfoId: appInfo.id,
    copyright: copyright?.to,
    locales: plan.locales.map(({ locale, version: v, appInfo: a }) => ({
      locale,
      created: createdIds.has(locale),
      changed: [...v, ...a].map(({ field }) => field),
    })),
    uploaded,
    removed: media.removing,
    reordered: reorders.map(({ locale, placementType, placementGroup }) => ({
      locale,
      placementType,
      placementGroup,
    })),
  };
}

export const lintInput = z
  .object({
    versionId: idSchema("versions").optional(),
    dir: z.string().trim().min(1).optional(),
    ...lintOptions,
  })
  .refine(
    (input) => (input.versionId === undefined) !== (input.dir === undefined),
    {
      message: "Give either a version id or --dir <folder>, not both.",
    },
  );

/** The version's app id. */
export async function versionAppId(client: AscClient, versionId: string) {
  const { data } = await client.get<{ data: AscResource }>(
    `/v1/appStoreVersions/${versionId}`,
    { "fields[appStoreVersions]": ["app"], include: "app" },
  );
  const appId = data.relationships?.app?.data?.id;
  if (!appId) {
    throw new UnexpectedResponseError(
      "App Store Connect did not say which app the version belongs to.",
    );
  }
  return appId;
}

/**
 * Lints a version's listing in every locale (with its app info and in-app
 * purchase names), or a folder from `metadata pull`. An app without app info
 * is refused, unless `appInfoOptional` leaves its fields out.
 */
export async function lintMetadata(
  client: AscClient | undefined,
  input: z.output<typeof lintInput>,
  dependencies: LintDependencies,
  { appInfoOptional = false } = {},
) {
  let listing: Listing;
  let source: Record<string, string>;
  if (input.dir !== undefined) {
    const folder = await readFolder(input.dir);
    listing = folder;
    source = { dir: input.dir };
  } else {
    if (!client || !input.versionId) {
      throw new InvalidInputError("Give a version id or --dir <folder>.");
    }
    const appId = await versionAppId(client, input.versionId);
    const appInfo = appInfoOptional
      ? await findAppInfo(client, appId)
      : await pickAppInfo(client, appId);
    const remote = await readListing(client, input.versionId, appInfo?.id);
    const iaps = await client.get<AscDocument<{ name?: string }>>(
      `/v1/apps/${appId}/inAppPurchasesV2`,
      { "fields[inAppPurchases]": ["name"], limit: 200 },
    );
    listing = {
      copyright: remote.copyright,
      locales: remote.locales,
      inAppPurchases: iaps.data.map(({ id, attributes }) => ({
        id,
        name: attributes?.name,
      })),
    };
    source = {
      versionId: input.versionId,
      ...(appInfo && { appInfoId: appInfo.id }),
    };
  }
  return { ...source, ...(await lintListing(listing, input, dependencies)) };
}
