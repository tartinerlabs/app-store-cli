import * as z from "zod";
import {
  type AscClient,
  type AscDocument,
  type AscResource,
  related,
} from "../asc/client.ts";
import { appIdSchema, localeSchema } from "../schemas/common.ts";
import { InvalidInputError } from "../utils/errors.ts";
import { buildIdSchema, dryRunSchema } from "./testflight.ts";

// Beta app review, the beta app information it needs, and notifying testers.
// Groups, testers, feedback and build notes are in testflight.ts.

interface ReviewBuildAttributes {
  version?: string;
  processingState?: string;
  expired?: boolean;
}

interface ReviewBuildDocument {
  data: AscResource<ReviewBuildAttributes>;
  included?: AscResource[];
}

interface BetaAppReviewSubmissionAttributes {
  betaReviewState?: string;
  submittedDate?: string | null;
}

interface BuildBetaDetailAttributes {
  externalBuildState?: string;
  internalBuildState?: string;
}

/** A build, its app and its beta app review submission, if it has one. */
async function readReview(client: AscClient, buildId: string) {
  const document = await client.get<ReviewBuildDocument>(
    `/v1/builds/${buildId}`,
    {
      "fields[builds]": [
        "version",
        "processingState",
        "expired",
        "app",
        "betaAppReviewSubmission",
        "buildBetaDetail",
      ],
      include: ["app", "betaAppReviewSubmission", "buildBetaDetail"],
      "fields[apps]": ["name"],
      "fields[betaAppReviewSubmissions]": ["betaReviewState", "submittedDate"],
      "fields[buildBetaDetails]": ["externalBuildState", "internalBuildState"],
    },
  );
  const { data } = document;
  const submissionId = data.relationships?.betaAppReviewSubmission?.data?.id;
  const submission = related<BetaAppReviewSubmissionAttributes>(
    document,
    data,
    "betaAppReviewSubmission",
  );
  const detail = related<BuildBetaDetailAttributes>(
    document,
    data,
    "buildBetaDetail",
  );
  return {
    build: {
      id: data.id,
      version: data.attributes?.version,
      processingState: data.attributes?.processingState,
      expired: data.attributes?.expired,
      appId: data.relationships?.app?.data?.id,
      appName: related<{ name?: string }>(document, data, "app")?.name,
    },
    submission: submissionId
      ? {
          id: submissionId,
          betaReviewState: submission?.betaReviewState,
          submittedDate: submission?.submittedDate,
        }
      : null,
    externalBuildState: detail?.externalBuildState,
    internalBuildState: detail?.internalBuildState,
  };
}

export const betaReviewInput = z.object({ buildId: buildIdSchema });

/**
 * A build's beta app review: the submission's state (WAITING_FOR_REVIEW,
 * IN_REVIEW, REJECTED or APPROVED), null if it was never submitted, and the
 * build's external and internal TestFlight states.
 */
export async function getBetaReview(
  client: AscClient,
  input: z.output<typeof betaReviewInput>,
) {
  return readReview(client, input.buildId);
}

interface BetaAppReviewDetailAttributes {
  contactFirstName?: string | null;
  contactLastName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  demoAccountRequired?: boolean | null;
  demoAccountName?: string | null;
  demoAccountPassword?: string | null;
  notes?: string | null;
}

const REVIEW_CONTACT_FIELDS = {
  contactFirstName: "contact first name",
  contactLastName: "contact last name",
  contactPhone: "contact phone",
  contactEmail: "contact email",
} as const;

/** An app's beta app review details; the password is read only to tell whether it is set. */
async function readReviewDetail(client: AscClient, appId: string) {
  const { data } = await client.get<{
    data: AscResource<BetaAppReviewDetailAttributes>;
  }>(`/v1/apps/${appId}/betaAppReviewDetail`, {
    "fields[betaAppReviewDetails]": [
      ...Object.keys(REVIEW_CONTACT_FIELDS),
      "demoAccountRequired",
      "demoAccountName",
      "demoAccountPassword",
      "notes",
    ],
  });
  return data;
}

/**
 * The beta app review details Apple needs before a submission that are
 * blank. Only which ones are missing is returned: the contact details and
 * the demo account are never printed.
 */
async function missingReviewDetails(client: AscClient, appId: string) {
  const details = (await readReviewDetail(client, appId)).attributes ?? {};
  const blank = (value: string | null | undefined) => !value?.trim();
  const missing: string[] = Object.entries(REVIEW_CONTACT_FIELDS)
    .filter(([field]) =>
      blank(details[field as keyof typeof REVIEW_CONTACT_FIELDS]),
    )
    .map(([, label]) => label);
  if (details.demoAccountRequired) {
    if (blank(details.demoAccountName)) missing.push("demo account name");
    if (blank(details.demoAccountPassword)) {
      missing.push("demo account password");
    }
  }
  return { missing, demoAccountRequired: details.demoAccountRequired ?? false };
}

export const submitBetaReviewInput = z.object({
  buildId: buildIdSchema,
  dryRun: dryRunSchema,
});

/**
 * Submits a build for beta app review, which a build needs before external
 * groups can test it. Refuses a build that is expired, not processed, or
 * whose app has blank review details, naming what is missing. With `dryRun`,
 * only shows the build, its current submission and whether it would submit.
 */
export async function submitBetaReview(
  client: AscClient,
  input: z.output<typeof submitBetaReviewInput>,
) {
  const { build, submission } = await readReview(client, input.buildId);
  const changes = submission === null;
  if (changes) {
    if (build.expired) {
      throw new InvalidInputError(
        `Build ${build.version} has expired; submit a newer build.`,
      );
    }
    if (build.processingState !== "VALID") {
      throw new InvalidInputError(
        `Build ${build.version} is ${build.processingState ?? "not processed"}; only a build that finished processing as VALID can be submitted. Wait for it with builds wait.`,
      );
    }
  }
  const details =
    changes && build.appId
      ? await missingReviewDetails(client, build.appId)
      : undefined;
  if (details && details.missing.length > 0) {
    throw new InvalidInputError(
      `The app's beta app review details are missing: ${details.missing.join(", ")}. Fill them in with testflight review-details set ${build.appId}, then run this again.`,
    );
  }
  if (input.dryRun) {
    return {
      dryRun: true,
      action: "submit-beta-review",
      build,
      submission,
      changes,
    };
  }
  let created = submission;
  if (changes) {
    const response = await client.post<{
      data: AscResource<BetaAppReviewSubmissionAttributes>;
    }>("/v1/betaAppReviewSubmissions", {
      data: {
        type: "betaAppReviewSubmissions",
        relationships: {
          build: { data: { type: "builds", id: input.buildId } },
        },
      },
    });
    created = {
      id: response.data.id,
      betaReviewState: response.data.attributes?.betaReviewState,
      submittedDate: response.data.attributes?.submittedDate,
    };
  }
  return {
    dryRun: false,
    action: "submit-beta-review",
    buildId: input.buildId,
    submission: created,
    changed: changes,
  };
}

interface BetaAppLocalizationAttributes {
  locale?: string;
  description?: string | null;
  feedbackEmail?: string | null;
  marketingUrl?: string | null;
  privacyPolicyUrl?: string | null;
}

const LOCALIZATION_FIELDS = [
  "description",
  "feedbackEmail",
  "marketingUrl",
  "privacyPolicyUrl",
] as const;

async function readBetaLocalizations(client: AscClient, appId: string) {
  const response = await client.get<AscDocument<BetaAppLocalizationAttributes>>(
    `/v1/apps/${appId}/betaAppLocalizations`,
    {
      "fields[betaAppLocalizations]": ["locale", ...LOCALIZATION_FIELDS],
      limit: 200,
    },
  );
  return response.data;
}

/** Review details as printed: whether a demo password is set, never the password. */
function shapeReviewDetail(detail: AscResource<BetaAppReviewDetailAttributes>) {
  const attributes = detail.attributes ?? {};
  return {
    id: detail.id,
    contactFirstName: attributes.contactFirstName ?? null,
    contactLastName: attributes.contactLastName ?? null,
    contactPhone: attributes.contactPhone ?? null,
    contactEmail: attributes.contactEmail ?? null,
    demoAccountRequired: attributes.demoAccountRequired ?? false,
    demoAccountName: attributes.demoAccountName ?? null,
    demoAccountPasswordSet: Boolean(attributes.demoAccountPassword?.trim()),
    notes: attributes.notes ?? null,
  };
}

export const betaInfoInput = z.object({ appId: appIdSchema });

/**
 * An app's TestFlight test information: the beta app description, feedback
 * email and URLs per locale, and the beta app review details. The demo
 * account password is never printed, only whether it is set.
 */
export async function getBetaInfo(
  client: AscClient,
  input: z.output<typeof betaInfoInput>,
) {
  const localizations = await readBetaLocalizations(client, input.appId);
  const detail = await readReviewDetail(client, input.appId);
  return {
    appId: input.appId,
    localizations: localizations.map(({ id, attributes }) => ({
      id,
      locale: attributes?.locale,
      description: attributes?.description ?? null,
      feedbackEmail: attributes?.feedbackEmail ?? null,
      marketingUrl: attributes?.marketingUrl ?? null,
      privacyPolicyUrl: attributes?.privacyPolicyUrl ?? null,
    })),
    reviewDetails: shapeReviewDetail(detail),
  };
}

const urlSchema = z.url({
  protocol: /^https?$/,
  error: "Must be an http or https URL.",
});

export const setBetaInfoInput = z
  .object({
    appId: appIdSchema,
    locale: localeSchema,
    description: z
      .string()
      .trim()
      .max(4000, "The description is longer than 4000 characters.")
      .optional(),
    feedbackEmail: z
      .email({ error: "--feedback-email must be an email address." })
      .optional(),
    marketingUrl: urlSchema.optional(),
    privacyPolicyUrl: urlSchema.optional(),
    dryRun: dryRunSchema,
  })
  .refine(
    (input) => LOCALIZATION_FIELDS.some((field) => input[field] !== undefined),
    "Give at least one of --description, --feedback-email, --marketing-url or --privacy-url.",
  );

/**
 * Sets an app's beta app information for one locale, creating the locale if
 * the app has none for it. With `dryRun`, shows the current and new values.
 */
export async function setBetaInfo(
  client: AscClient,
  input: z.output<typeof setBetaInfoInput>,
) {
  const existing = (await readBetaLocalizations(client, input.appId)).find(
    (localization) => localization.attributes?.locale === input.locale,
  );
  const current = Object.fromEntries(
    LOCALIZATION_FIELDS.map((field) => [
      field,
      existing?.attributes?.[field] ?? null,
    ]),
  );
  const changes = Object.fromEntries(
    LOCALIZATION_FIELDS.filter(
      (field) => input[field] !== undefined && input[field] !== current[field],
    ).map((field) => [field, input[field]]),
  );
  const changed = existing === undefined || Object.keys(changes).length > 0;
  const base = {
    action: "beta-info",
    appId: input.appId,
    locale: input.locale,
    current,
    changes,
  };
  if (input.dryRun) {
    return { dryRun: true, ...base, creates: existing === undefined };
  }
  if (existing && changed) {
    await client.patch(`/v1/betaAppLocalizations/${existing.id}`, {
      data: {
        type: "betaAppLocalizations",
        id: existing.id,
        attributes: changes,
      },
    });
  } else if (!existing) {
    await client.post("/v1/betaAppLocalizations", {
      data: {
        type: "betaAppLocalizations",
        attributes: { locale: input.locale, ...changes },
        relationships: { app: { data: { type: "apps", id: input.appId } } },
      },
    });
  }
  return {
    dryRun: false,
    ...base,
    created: existing === undefined,
    changed,
  };
}

const REVIEW_DETAIL_TEXT_FIELDS = [
  "contactFirstName",
  "contactLastName",
  "contactPhone",
  "contactEmail",
  "demoAccountName",
  "notes",
] as const;

const detailText = z.string().trim().min(1).max(4000);

export const setBetaReviewDetailsInput = z
  .object({
    appId: appIdSchema,
    contactFirstName: detailText.optional(),
    contactLastName: detailText.optional(),
    contactPhone: detailText.optional(),
    contactEmail: z
      .email({ error: "--contact-email must be an email address." })
      .optional(),
    demoAccountRequired: z.boolean().optional(),
    demoAccountName: detailText.optional(),
    /** A secret: sent to Apple, never printed or put in an error. */
    demoAccountPassword: z
      .string({ error: "The demo account password must be text." })
      .min(1, "The demo account password is empty.")
      .max(4000, "The demo account password is too long.")
      .optional(),
    notes: detailText.optional(),
    dryRun: dryRunSchema,
  })
  .refine(
    (input) =>
      REVIEW_DETAIL_TEXT_FIELDS.some((field) => input[field] !== undefined) ||
      input.demoAccountRequired !== undefined ||
      input.demoAccountPassword !== undefined,
    "Give at least one review detail to set.",
  );

/**
 * Sets an app's beta app review details: the contact Apple's reviewers reach,
 * the demo account and notes. The demo account password is sent but never
 * printed. With `dryRun`, shows the current details and what would change.
 */
export async function setBetaReviewDetails(
  client: AscClient,
  input: z.output<typeof setBetaReviewDetailsInput>,
) {
  const detail = await readReviewDetail(client, input.appId);
  const current = shapeReviewDetail(detail);
  const changes: Record<string, string | boolean> = {};
  for (const field of REVIEW_DETAIL_TEXT_FIELDS) {
    const value = input[field];
    if (value !== undefined && value !== current[field]) changes[field] = value;
  }
  if (
    input.demoAccountRequired !== undefined &&
    input.demoAccountRequired !== current.demoAccountRequired
  ) {
    changes.demoAccountRequired = input.demoAccountRequired;
  }
  const required = input.demoAccountRequired ?? current.demoAccountRequired;
  if (required) {
    const missing = [
      ...((input.demoAccountName ?? current.demoAccountName)
        ? []
        : ["--demo-account-name"]),
      ...(input.demoAccountPassword !== undefined ||
      current.demoAccountPasswordSet
        ? []
        : ["--demo-account-password or ASC_DEMO_ACCOUNT_PASSWORD"]),
    ];
    if (missing.length > 0) {
      throw new InvalidInputError(
        `A required demo account needs ${missing.join(" and ")}. Nothing was changed.`,
      );
    }
  }
  const setsPassword = input.demoAccountPassword !== undefined;
  const changed = Object.keys(changes).length > 0 || setsPassword;
  const base = {
    action: "review-details",
    appId: input.appId,
    current,
    changes,
  };
  if (input.dryRun) {
    return { dryRun: true, ...base, setsDemoAccountPassword: setsPassword };
  }
  if (changed) {
    await client.patch(`/v1/betaAppReviewDetails/${detail.id}`, {
      data: {
        type: "betaAppReviewDetails",
        id: detail.id,
        attributes: {
          ...changes,
          ...(setsPassword
            ? { demoAccountPassword: input.demoAccountPassword }
            : {}),
        },
      },
    });
  }
  return {
    dryRun: false,
    ...base,
    changed: Object.keys(changes),
    setDemoAccountPassword: setsPassword,
  };
}

export const notifyInput = z.object({
  buildId: buildIdSchema,
  dryRun: dryRunSchema,
});

/**
 * Sends a build's "new build available" notification to its testers, for an
 * app that does not notify them automatically. With `dryRun`, shows the build.
 */
export async function notifyTesters(
  client: AscClient,
  input: z.output<typeof notifyInput>,
) {
  const { build } = await readReview(client, input.buildId);
  if (build.expired) {
    throw new InvalidInputError(
      `Build ${build.version} has expired; testers cannot install it.`,
    );
  }
  if (input.dryRun) {
    return { dryRun: true, action: "notify", build };
  }
  await client.post("/v1/buildBetaNotifications", {
    data: {
      type: "buildBetaNotifications",
      relationships: { build: { data: { type: "builds", id: input.buildId } } },
    },
  });
  return { dryRun: false, action: "notify", buildId: input.buildId };
}
