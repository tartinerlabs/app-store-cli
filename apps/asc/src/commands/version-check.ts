import * as z from "zod";
import type { AscClient, AscResource } from "../asc/client.ts";
import {
  APP_INFO_EDITABLE_STATES,
  VERSION_EDITABLE_STATES,
} from "../asc/version-state.ts";
import { idSchema } from "../schemas/common.ts";
import { AscApiError } from "../utils/errors.ts";
import { getAppInfo } from "./app-info.ts";
import { getAvailability } from "./availability.ts";
import { getMetadata } from "./metadata.ts";
import type { Finding, LintDependencies } from "./metadata-lint.ts";
import { lintMetadata } from "./metadata-sync.ts";
import { getPricing } from "./pricing.ts";
import {
  missingAccessibilityAnswers,
  missingAgeRatingAnswers,
  openSubmission,
  readVersion,
} from "./release.ts";
import { missingReviewDetails, readReviewDetail } from "./review-details.ts";
import { getScreenshots } from "./screenshots.ts";
import { listVersions, versionsInput } from "./versions.ts";

/**
 * Reads everything a submission needs and reports what blocks it, without
 * changing anything. Each check reuses the read command it mirrors.
 */

type Status = "pass" | "fail" | "warn" | "not_available";

/** What one check found: problems block submission, warnings do not, and the details go in the report. */
interface Outcome<T extends object> {
  problems: string[];
  warnings: string[];
  details: T;
}

type Version = Awaited<ReturnType<typeof readVersion>>;
type AppInfo = Awaited<ReturnType<typeof getAppInfo>>["appInfos"][number];
type LocaleScreenshots = Awaited<
  ReturnType<typeof getScreenshots>
>["localizations"][number];

/** Version states after which What's New is required: an earlier version reached the App Store. */
const RELEASED_STATES = ["READY_FOR_DISTRIBUTION", "REPLACED_WITH_NEW_VERSION"];

/** Fields every version locale needs; What's New is added for an update. */
const REQUIRED_METADATA = ["description", "keywords", "supportUrl"] as const;

const ASSUMPTIONS = [
  "Required version metadata per locale: description, keywords and support URL, plus What's New once an earlier version of the app has been released on the platform.",
  "Required app info per locale: name and privacy policy URL (or privacy policy text on tvOS).",
  "Screenshots: the app's primary locale needs at least one screenshot, and on iOS one of them must be in an iPhone device group (a group whose name starts with IPHONE); another locale without them shows the primary locale's, so that is a warning. iPad screenshots are required only when the app runs on iPad, which the API does not say, so a primary locale without them is a warning.",
  "Accessibility declarations: an unfinished declaration blocks, as versions submit refuses it; an app without declarations passes.",
  "Pricing and availability: the app needs a price schedule with a manual price and at least one territory where it is available.",
  "Territory statuses: an available territory whose content statuses include anything other than an on-sale, pre-order or processing status (such as ICP_NUMBER_MISSING for China mainland, BRAZIL_REQUIRED_TAX_ID, TRADER_STATUS_NOT_PROVIDED or a CANNOT_SELL_* rating) is a warning, since it stops sale in that territory rather than App Review. Territories the app is not available in are not checked.",
  "Categories and content rights: the app info needs a primary category, and the app needs a content rights declaration.",
  "Metadata lint: the metadata lint runs with its default rules; its errors block and its warnings are warnings. With --no-url-check it makes no requests to the listing's URLs.",
];

/**
 * Territory content statuses that mean the app is, or is about to be, on
 * sale or pre-order. Any other status Apple reports, such as
 * ICP_NUMBER_MISSING for China mainland or a CANNOT_SELL_* rating, can stop
 * sale in that territory, so it is a warning; one Apple adds later is too.
 */
const SELLING_STATUSES = new Set([
  "AVAILABLE",
  "AVAILABLE_FOR_PREORDER",
  "AVAILABLE_FOR_PREORDER_ON_DATE",
  "AVAILABLE_FOR_SALE_UNRELEASED_APP",
  "PREORDER_ON_UNRELEASED_APP",
  "PROCESSING_TO_AVAILABLE",
  "PROCESSING_TO_PRE_ORDER",
  "PROCESSING_TO_NOT_AVAILABLE",
]);

/** Where to fix statuses that App Store Connect's API cannot set. */
function territoryHint(statuses: string[]): string {
  if (statuses.some((status) => status.startsWith("ICP_NUMBER_"))) {
    return "; enter the ICP Filing Number in App Store Connect, since the API cannot set it";
  }
  if (statuses.some((status) => status.startsWith("TRADER_STATUS_"))) {
    return "; EU trader details are set in App Store Connect, since the API cannot set them";
  }
  return "";
}

export const checkInput = z.object({
  versionId: idSchema("versions"),
  checkUrls: z.boolean().default(true),
});

/** Runs a read, turning Apple's 404 into undefined, for resources an app may not have yet. */
async function orMissing<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AscApiError && error.status === 404) return undefined;
    throw error;
  }
}

function checkState(version: Version) {
  return {
    problems: VERSION_EDITABLE_STATES.has(version.state ?? "")
      ? []
      : [
          `the version is ${version.state}; only a version that is PREPARE_FOR_SUBMISSION or rejected can be submitted.`,
        ],
    warnings: [],
    details: { state: version.state },
  };
}

function checkBuild({ build }: Version) {
  const problems: string[] = [];
  if (!build) {
    problems.push("no build is attached; use versions attach-build.");
  } else {
    if (build.processingState !== "VALID" || build.expired) {
      problems.push(
        `build ${build.version} is ${build.expired ? "expired" : build.processingState}; attach a VALID, unexpired build.`,
      );
    }
    if (build.usesNonExemptEncryption == null) {
      problems.push(
        `build ${build.version} has not answered the export compliance question; use builds compliance ${build.id}.`,
      );
    }
  }
  return { problems, warnings: [], details: { build } };
}

async function checkReviewSubmission(client: AscClient, version: Version) {
  const submission = await openSubmission(client, version);
  return {
    problems: submission
      ? [
          `the version is already in review submission ${submission.id} (${submission.state}).`,
        ]
      : [],
    warnings: [],
    details: { submission: submission ?? null },
  };
}

/** The fields each version locale needs: What's New too when the app was released on the platform before. */
async function readRequiredMetadata(client: AscClient, version: Version) {
  const released = await listVersions(
    client,
    versionsInput.parse({
      appId: version.appId,
      platform: version.platform,
      state: RELEASED_STATES.join(","),
      limit: 1,
    }),
  );
  const isUpdate = released.versions.some((entry) => entry.id !== version.id);
  return isUpdate
    ? [...REQUIRED_METADATA, "whatsNew" as const]
    : REQUIRED_METADATA;
}

async function checkMetadata(client: AscClient, version: Version) {
  const required = await readRequiredMetadata(client, version);
  const metadata = await getMetadata(client, { versionId: version.id });
  const locales = metadata.localizations.map((localization) => ({
    locale: localization.locale,
    missing: required.filter((field) => !localization[field]),
  }));
  return {
    problems: [
      ...(locales.length === 0 ? ["the version has no locales."] : []),
      ...locales
        .filter((entry) => entry.missing.length > 0)
        .map(
          (entry) =>
            `${entry.locale} has no ${entry.missing.join(", ")}; use metadata set.`,
        ),
    ],
    warnings: [],
    details: { locales },
  };
}

/** The app info that can still be edited, or the first one when none can. */
async function readAppInfo(client: AscClient, appId: string) {
  const { appInfos } = await getAppInfo(client, { appId });
  return (
    appInfos.find((info) => APP_INFO_EDITABLE_STATES.has(info.state ?? "")) ??
    appInfos[0]
  );
}

function checkAppInfo(
  appInfo: AppInfo | undefined,
  platform: Version["platform"],
) {
  const locales = (appInfo?.localizations ?? []).map((localization) => ({
    locale: localization.locale,
    missing: [
      ...(localization.name ? [] : ["name"]),
      ...(localization.privacyPolicyUrl ||
      (platform === "TV_OS" && localization.privacyPolicyText)
        ? []
        : ["privacyPolicyUrl"]),
    ],
  }));
  return {
    problems: [
      ...(appInfo ? [] : ["the app has no app info."]),
      ...locales
        .filter((entry) => entry.missing.length > 0)
        .map(
          (entry) =>
            `${entry.locale} has no ${entry.missing.join(", ")}; use app-info set ${appInfo?.id}.`,
        ),
    ],
    warnings: [],
    details: { appInfoId: appInfo?.id ?? null, locales },
  };
}

/** The app attributes the screenshots and content rights checks need. */
async function readApp(client: AscClient, appId: string) {
  const { data: app } = await client.get<{
    data: AscResource<{
      primaryLocale?: string;
      contentRightsDeclaration?: string | null;
    }>;
  }>(`/v1/apps/${appId}`, {
    "fields[apps]": ["primaryLocale", "contentRightsDeclaration"],
  });
  return {
    primaryLocale: app.attributes?.primaryLocale,
    contentRightsDeclaration: app.attributes?.contentRightsDeclaration ?? null,
  };
}

function checkLocaleScreenshots(
  localization: LocaleScreenshots,
  platform: Version["platform"],
  primaryLocale: string | undefined,
) {
  const problems: string[] = [];
  const warnings: string[] = [];
  // A locale without its own screenshots shows the primary language's, so only the primary locale must have them.
  const primary = localization.locale === primaryLocale;
  const flag = primary ? problems : warnings;
  const fallback = primary
    ? ""
    : ` The App Store shows the ${primaryLocale} screenshots instead.`;
  const groups = localization.groups.filter(
    (group) => group.placementType === "APP_SCREENSHOT",
  );
  const names = groups.map((group) => group.placementGroup ?? "");
  const failed = localization.groups.flatMap((group) =>
    group.placements
      .filter(
        (placement) =>
          placement.state === "FAILED" || placement.assetState === "FAILED",
      )
      .map((placement) => placement.fileName ?? placement.id),
  );
  if (groups.length === 0) {
    flag.push(
      `${localization.locale} has no screenshots; use screenshots upload.${fallback}`,
    );
  } else if (
    platform === "IOS" &&
    !names.some((name) => name.startsWith("IPHONE"))
  ) {
    flag.push(`${localization.locale} has no iPhone screenshots.${fallback}`);
  }
  if (
    primary &&
    platform === "IOS" &&
    groups.length > 0 &&
    !names.some((name) => name.startsWith("IPAD"))
  ) {
    warnings.push(
      `${localization.locale} has no iPad screenshots, which an app that runs on iPad needs.`,
    );
  }
  if (failed.length > 0) {
    problems.push(
      `${localization.locale} has files that failed processing: ${failed.join(", ")}.`,
    );
  }
  return {
    problems,
    warnings,
    details: {
      locale: localization.locale,
      groups: groups.map((group) => ({
        placementGroup: group.placementGroup,
        count: group.placements.length,
      })),
    },
  };
}

function checkScreenshots(
  localizations: LocaleScreenshots[],
  platform: Version["platform"],
  primaryLocale: string | undefined,
) {
  const outcomes = localizations.map((localization) =>
    checkLocaleScreenshots(localization, platform, primaryLocale),
  );
  return {
    problems: outcomes.flatMap((entry) => entry.problems),
    warnings: outcomes.flatMap((entry) => entry.warnings),
    details: { locales: outcomes.map((entry) => entry.details) },
  };
}

async function checkAgeRating(client: AscClient, appId: string) {
  const unanswered = await missingAgeRatingAnswers(client, appId);
  return {
    problems: unanswered.map(
      (entry) =>
        `unanswered ${entry.questions.join(", ")} (app info ${entry.appInfoId}); use age-rating set.`,
    ),
    warnings: [],
    details: { unanswered },
  };
}

async function checkAccessibility(client: AscClient, appId: string) {
  const unanswered = await missingAccessibilityAnswers(client, appId);
  return {
    problems: unanswered.map(
      (entry) =>
        `unanswered ${entry.questions.join(", ")} (${entry.deviceFamily ?? entry.declarationId}); answer them in App Store Connect.`,
    ),
    warnings: [],
    details: { unanswered },
  };
}

async function checkReviewDetails(client: AscClient, versionId: string) {
  const detail = await readReviewDetail(client, versionId);
  const missing = missingReviewDetails(detail);
  return {
    problems:
      missing.length > 0
        ? [`${missing.join(", ")} blank; use review-details set.`]
        : [],
    warnings: [],
    details: { reviewDetailId: detail?.id ?? null, missing },
  };
}

async function checkPricing(client: AscClient, appId: string) {
  const pricing = await orMissing(() =>
    getPricing(client, { appId, territory: undefined }),
  );
  return {
    problems:
      !pricing || pricing.manualPrices.length === 0
        ? ["the app has no price set; use pricing set."]
        : [],
    warnings: [],
    details: {
      baseTerritory: pricing?.baseTerritory ?? null,
      manualPrices: pricing?.manualPrices ?? [],
    },
  };
}

async function checkAvailability(client: AscClient, appId: string) {
  const availability = await orMissing(() =>
    getAvailability(client, { appId }),
  );
  const blockedTerritories = (availability?.territories ?? [])
    .filter((item) => item.available)
    .map((item) => ({
      territory: item.territory ?? null,
      contentStatuses: item.contentStatuses.filter(
        (status) => !SELLING_STATUSES.has(status),
      ),
    }))
    .filter((item) => item.contentStatuses.length > 0);
  return {
    problems:
      !availability || availability.availableCount === 0
        ? ["the app is not available in any territory; use availability set."]
        : [],
    warnings: blockedTerritories.map(
      ({ territory, contentStatuses }) =>
        `${territory} reports ${contentStatuses.join(", ")}, which can stop the app being sold there${territoryHint(contentStatuses)}.`,
    ),
    details: {
      availableCount: availability?.availableCount ?? 0,
      blockedTerritories,
    },
  };
}

function checkCategories(appInfo: AppInfo | undefined) {
  const primaryCategory = appInfo?.categories.primaryCategory ?? null;
  return {
    problems:
      appInfo && !primaryCategory
        ? [
            `app info ${appInfo.id} has no primary category; use app-info categories ${appInfo.id} --primary <category>.`,
          ]
        : [],
    warnings: [],
    details: {
      appInfoId: appInfo?.id ?? null,
      primaryCategory,
      secondaryCategory: appInfo?.categories.secondaryCategory ?? null,
    },
  };
}

function checkContentRights(
  appId: string,
  contentRightsDeclaration: string | null,
) {
  return {
    problems: contentRightsDeclaration
      ? []
      : [
          `the app has no content rights declaration; use apps content-rights ${appId} --uses-third-party-content or --no-third-party-content.`,
        ],
    warnings: [],
    details: { contentRightsDeclaration },
  };
}

/** Runs the metadata lint with its default rules; its errors block. */
async function checkMetadataLint(
  client: AscClient,
  { versionId, checkUrls }: z.output<typeof checkInput>,
  dependencies: LintDependencies,
) {
  const lint = await lintMetadata(
    client,
    { versionId, rules: [], checkUrls },
    dependencies,
    // The app info check reports a missing one.
    { appInfoOptional: true },
  );
  const describe = (finding: Finding) =>
    `${finding.locale ? `${finding.locale} ` : ""}${finding.field}: ${finding.message}`;
  return {
    problems: lint.findings
      .filter((finding) => finding.severity === "error")
      .map(describe),
    warnings: lint.findings
      .filter((finding) => finding.severity === "warning")
      .map(describe),
    details: { errors: lint.errors, warnings: lint.warnings },
  };
}

/** Reports whether a version is ready to submit for App Review, and what to fix if not. */
export async function checkVersion(
  client: AscClient,
  input: z.output<typeof checkInput>,
  dependencies: LintDependencies,
) {
  const version = await readVersion(client, input.versionId);
  const { appId, id: versionId, platform } = version;
  const blocking: string[] = [];
  const warnings: string[] = [];
  // Adds what a check found to both lists, so their order is the order of the calls below.
  const result = <T extends object>(
    name: string,
    { problems, warnings: warn, details }: Outcome<T>,
  ) => {
    blocking.push(...problems.map((problem) => `${name}: ${problem}`));
    warnings.push(...warn.map((problem) => `${name}: ${problem}`));
    const status: Status =
      problems.length > 0 ? "fail" : warn.length > 0 ? "warn" : "pass";
    return { status, ...details, problems: [...problems, ...warn] };
  };

  const state = result("state", checkState(version));
  const build = result("build", checkBuild(version));
  const reviewSubmission = result(
    "reviewSubmission",
    await checkReviewSubmission(client, version),
  );
  const metadata = result("metadata", await checkMetadata(client, version));

  // The categories check uses this app info too, and the content rights check the app read below.
  const appInfo = await readAppInfo(client, appId);
  const appInfoCheck = result("appInfo", checkAppInfo(appInfo, platform));
  const { localizations } = await getScreenshots(client, { versionId });
  const app = await readApp(client, appId);
  const screenshots = result(
    "screenshots",
    checkScreenshots(localizations, platform, app.primaryLocale),
  );

  const ageRating = result("ageRating", await checkAgeRating(client, appId));
  const accessibility = result(
    "accessibility",
    await checkAccessibility(client, appId),
  );
  const reviewDetails = result(
    "reviewDetails",
    await checkReviewDetails(client, versionId),
  );
  const pricing = result("pricing", await checkPricing(client, appId));
  const availability = result(
    "availability",
    await checkAvailability(client, appId),
  );
  const categories = result("categories", checkCategories(appInfo));
  const contentRights = result(
    "contentRights",
    checkContentRights(appId, app.contentRightsDeclaration),
  );
  const metadataLint = result(
    "metadataLint",
    await checkMetadataLint(
      client,
      { versionId, checkUrls: input.checkUrls },
      dependencies,
    ),
  );

  return {
    version: {
      appId,
      versionId,
      version: version.version,
      platform,
      state: version.state,
    },
    ready: blocking.length === 0,
    blocking,
    warnings,
    checks: {
      state,
      build,
      reviewSubmission,
      metadata,
      appInfo: appInfoCheck,
      screenshots,
      ageRating,
      accessibility,
      reviewDetails,
      pricing,
      availability,
      categories,
      contentRights,
      metadataLint,
    },
    assumptions: ASSUMPTIONS,
  };
}
