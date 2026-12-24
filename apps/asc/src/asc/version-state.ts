import type { AscClient, AscResource } from "./client.ts";

interface VersionAttributes {
  platform?: string;
  versionString?: string;
  appVersionState?: string;
}

/**
 * `appVersionState` values whose metadata can still be edited. Promotional
 * text can be changed in any state.
 *
 * Assumption: Apple's API docs do not say which states accept a PATCH to
 * appStoreVersionLocalizations; this list and the promotional text exception
 * follow App Store Connect's behaviour and are unverified against the API.
 */
export const VERSION_EDITABLE_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY",
]);

/**
 * App info `state` values that still accept changes.
 *
 * Assumption: Apple's API docs do not say which states accept a PATCH to
 * appInfoLocalizations; this list follows App Store Connect's behaviour and
 * is unverified against the API.
 */
export const APP_INFO_EDITABLE_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
]);

/** The version as the metadata commands print it. */
export async function readVersionState(client: AscClient, versionId: string) {
  const { data } = await client.get<{ data: AscResource<VersionAttributes> }>(
    `/v1/appStoreVersions/${versionId}`,
    {
      "fields[appStoreVersions]": [
        "platform",
        "versionString",
        "appVersionState",
      ],
    },
  );
  return {
    id: data.id,
    version: data.attributes?.versionString,
    platform: data.attributes?.platform,
    state: data.attributes?.appVersionState,
  };
}
