import { InvalidInputError } from "../utils/errors.ts";
import type { AscClient, AscDocument, AscResource } from "./client.ts";

/** An item that goes for review: its review submission item relationship and resource. */
export interface ReviewItem {
  relationship:
    | "appStoreVersion"
    | "appCustomProductPageVersion"
    | "appStoreVersionExperimentV2"
    | "appEvent"
    | "inAppPurchaseVersion"
    | "subscriptionVersion"
    | "subscriptionGroupVersion";
  type: string;
  id: string;
}

/** A review submission to add items to: one being prepared, or without an `id`, one still to be created. */
export interface ReviewDraft {
  id?: string;
  platform: string | null;
  /** The items asked for that it does not hold yet. */
  missing: ReviewItem[];
  /** What else it holds. */
  others: { relationship?: string; id: string }[];
}

/**
 * The relationships a review submission item names its content by, from
 * Apple's `ReviewSubmissionItem` relationships. Apple only returns a
 * relationship's data when the request includes it. Checked against the
 * live `GET /v1/reviewSubmissions/{id}/items`: it refuses
 * `appStoreVersionExperiment` together with `appStoreVersionExperimentV2`,
 * so only the V2 one (which page tests use) is asked for.
 */
const REVIEW_ITEM_RELATIONSHIPS = [
  "appStoreVersion",
  "appCustomProductPageVersion",
  "appStoreVersionExperimentV2",
  "appEvent",
  "backgroundAssetVersion",
  "inAppPurchaseVersion",
  "subscriptionVersion",
  "subscriptionGroupVersion",
  "retentionMessageVersion",
  "gameCenterAchievementVersion",
  "gameCenterActivityVersion",
  "gameCenterChallengeVersion",
  "gameCenterLeaderboardSetVersion",
  "gameCenterLeaderboardVersion",
  "appAssetLibraryImage",
  "appAssetLibraryVideo",
];

/**
 * The app's review submission being prepared for the platform, if any,
 * which of the items it still lacks, and what else it holds. Apple
 * also returns a draft with no platform (the website makes one when an
 * in-app purchase is added for review) for any platform filter, so a draft
 * for the platform is preferred and one with no platform is used only when
 * there is none; more than one candidate is refused. Throws when the draft
 * holds anything else, which submitting would send for review too, unless
 * `allowOthers`; `allowFlag` names the option that allows them.
 */
export async function reviewDraft(
  client: AscClient,
  appId: string,
  platform: string,
  items: ReviewItem[],
  options: { allowOthers?: boolean; allowFlag?: string } = {},
): Promise<ReviewDraft> {
  const drafts = await client.get<AscDocument<{ platform?: string | null }>>(
    "/v1/reviewSubmissions",
    {
      "filter[app]": appId,
      "filter[platform]": platform,
      "filter[state]": "READY_FOR_REVIEW",
      "fields[reviewSubmissions]": ["platform", "state"],
      limit: 200,
    },
  );
  const forPlatform = drafts.data.filter(
    (entry) => entry.attributes?.platform === platform,
  );
  const candidates =
    forPlatform.length > 0
      ? forPlatform
      : drafts.data.filter((entry) => !entry.attributes?.platform);
  if (candidates.length > 1) {
    throw new InvalidInputError(
      `The app has ${candidates.length} review submissions being prepared for ${platform}: ${candidates
        .map((entry) => entry.id)
        .join(", ")}. Submit or remove all but one in App Store Connect first.`,
    );
  }
  const draft = candidates[0];
  if (!draft) {
    return { platform: null, missing: items, others: [] };
  }
  const held = await client.get<AscDocument<unknown>>(
    `/v1/reviewSubmissions/${draft.id}/items`,
    {
      "fields[reviewSubmissionItems]": ["state", ...REVIEW_ITEM_RELATIONSHIPS],
      include: REVIEW_ITEM_RELATIONSHIPS,
      limit: 200,
    },
  );
  const holds = (entry: AscResource<unknown>, item: ReviewItem) =>
    entry.relationships?.[item.relationship]?.data?.id === item.id;
  const missing = items.filter(
    (item) => !held.data.some((entry) => holds(entry, item)),
  );
  const others = held.data
    .filter((entry) => !items.some((item) => holds(entry, item)))
    .map((entry) => {
      const [relationship, content] =
        Object.entries(entry.relationships ?? {}).find(
          ([, value]) => value?.data?.id,
        ) ?? [];
      return content?.data?.id
        ? { relationship, id: content.data.id }
        : { relationship: "reviewSubmissionItem", id: entry.id };
    });
  const draftPlatform = draft.attributes?.platform ?? null;
  if (others.length > 0 && !options.allowOthers) {
    throw new InvalidInputError(
      `The app's review submission ${draft.id} (${draftPlatform ?? "no platform yet"}) is being prepared with ${others.length} other item(s), which submitting would send for review too: ${others
        .map((other) => `${other.relationship} ${other.id}`)
        .join(", ")}. Submit or remove them in App Store Connect first${
        options.allowFlag
          ? `, or pass ${options.allowFlag} to submit them with this one`
          : ""
      }.`,
    );
  }
  return { id: draft.id, platform: draftPlatform, missing, others };
}

/**
 * Adds the missing items to the draft from `reviewDraft`, creating the
 * review submission if there is none, without submitting it. Keeps `draft`
 * up to date after each request, so a caller can say how far it got.
 */
export async function addToReview(
  client: AscClient,
  appId: string,
  platform: string,
  draft: ReviewDraft,
): Promise<string> {
  if (!draft.id) {
    const created = await client.post<{ data: AscResource }>(
      "/v1/reviewSubmissions",
      {
        data: {
          type: "reviewSubmissions",
          attributes: { platform },
          relationships: { app: { data: { type: "apps", id: appId } } },
        },
      },
    );
    draft.id = created.data.id;
  }
  for (const item of draft.missing) {
    await client.post("/v1/reviewSubmissionItems", {
      data: {
        type: "reviewSubmissionItems",
        relationships: {
          reviewSubmission: {
            data: { type: "reviewSubmissions", id: draft.id },
          },
          [item.relationship]: { data: { type: item.type, id: item.id } },
        },
      },
    });
    draft.missing = draft.missing.filter((entry) => entry !== item);
  }
  return draft.id;
}

/** Adds the missing items to the draft with `addToReview`, and submits it. */
export async function submitForReview(
  client: AscClient,
  appId: string,
  platform: string,
  draft: ReviewDraft,
) {
  const submissionId = await addToReview(client, appId, platform, draft);
  const submitted = await client.patch<{
    data: AscResource<{ state?: string }>;
  }>(`/v1/reviewSubmissions/${submissionId}`, {
    data: {
      type: "reviewSubmissions",
      id: submissionId,
      attributes: { submitted: true },
    },
  });
  return {
    reviewSubmissionId: submissionId,
    state: submitted?.data?.attributes?.state,
  };
}
