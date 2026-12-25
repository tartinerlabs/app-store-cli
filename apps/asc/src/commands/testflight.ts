import { readFile, writeFile } from "node:fs/promises";
import * as z from "zod";
import {
  type AscClient,
  type AscDocument,
  type AscResource,
  pageInfo,
  related,
} from "../asc/client.ts";
import { splitCsv } from "../asc/reports.ts";
import {
  appIdSchema,
  cursorSchema,
  idSchema,
  limitSchema,
} from "../schemas/common.ts";
import {
  classifyError,
  InvalidInputError,
  UploadIncompleteError,
} from "../utils/errors.ts";

export const groupIdSchema = idSchema("testflight groups");

export const buildIdSchema = idSchema("builds");

interface BetaGroupAttributes {
  name?: string;
  createdDate?: string;
  isInternalGroup?: boolean;
  hasAccessToAllBuilds?: boolean | null;
  feedbackEnabled?: boolean;
  publicLinkEnabled?: boolean | null;
  publicLink?: string | null;
  publicLinkLimitEnabled?: boolean | null;
  publicLinkLimit?: number | null;
}

export const betaGroupsInput = z.object({
  appId: appIdSchema,
  internal: z.boolean().optional(),
  limit: limitSchema,
  cursor: cursorSchema,
});

/** An app's TestFlight groups, by name. */
export async function listBetaGroups(
  client: AscClient,
  input: z.output<typeof betaGroupsInput>,
) {
  const response = await client.get<AscDocument<BetaGroupAttributes>>(
    "/v1/betaGroups",
    {
      "filter[app]": input.appId,
      "filter[isInternalGroup]": input.internal,
      sort: "name",
      "fields[betaGroups]": [
        "name",
        "createdDate",
        "isInternalGroup",
        "hasAccessToAllBuilds",
        "feedbackEnabled",
        "publicLinkEnabled",
        "publicLink",
        "publicLinkLimitEnabled",
        "publicLinkLimit",
      ],
      limit: input.limit,
      cursor: input.cursor,
    },
  );
  return {
    groups: response.data.map(({ id, attributes: group }) => ({
      id,
      name: group?.name,
      internal: group?.isInternalGroup,
      hasAccessToAllBuilds: group?.hasAccessToAllBuilds,
      feedbackEnabled: group?.feedbackEnabled,
      publicLinkEnabled: group?.publicLinkEnabled,
      publicLink: group?.publicLink,
      publicLinkLimit: group?.publicLinkLimitEnabled
        ? group.publicLinkLimit
        : null,
      createdDate: group?.createdDate,
    })),
    ...pageInfo(response),
  };
}

interface BetaTesterAttributes {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  inviteType?: string;
  state?: string;
}

export const betaTestersInput = z.object({
  appId: appIdSchema,
  group: groupIdSchema.optional(),
  inviteType: z.enum(["EMAIL", "PUBLIC_LINK"]).optional(),
  limit: limitSchema,
  cursor: cursorSchema,
});

/** An app's TestFlight testers, or one group's, with how they were invited and how far they got. */
export async function listBetaTesters(
  client: AscClient,
  input: z.output<typeof betaTestersInput>,
) {
  const response = await client.get<AscDocument<BetaTesterAttributes>>(
    "/v1/betaTesters",
    {
      // Apple allows one relationship filter here; a group belongs to one app.
      ...(input.group
        ? { "filter[betaGroups]": input.group }
        : { "filter[apps]": input.appId }),
      "filter[inviteType]": input.inviteType,
      sort: "lastName",
      "fields[betaTesters]": [
        "firstName",
        "lastName",
        "email",
        "inviteType",
        "state",
      ],
      limit: input.limit,
      cursor: input.cursor,
    },
  );
  return {
    testers: response.data.map(({ id, attributes: tester }) => ({
      id,
      firstName: tester?.firstName,
      lastName: tester?.lastName,
      email: tester?.email,
      inviteType: tester?.inviteType,
      state: tester?.state,
    })),
    ...pageInfo(response),
  };
}

/** Feedback attributes we print. The tester's email and time zone are left out. */
interface FeedbackAttributes {
  createdDate?: string;
  comment?: string | null;
  deviceModel?: string;
  deviceFamily?: string;
  devicePlatform?: string;
  osVersion?: string;
  appPlatform?: string;
  locale?: string;
  architecture?: string;
  connectionType?: string;
  batteryPercentage?: number | null;
  appUptimeInMilliseconds?: number | null;
  /** Screenshot feedback only. */
  screenshots?: unknown;
}

export const FEEDBACK_TYPES = ["crash", "screenshot"] as const;

const FEEDBACK_PATHS = {
  crash: "betaFeedbackCrashSubmissions",
  screenshot: "betaFeedbackScreenshotSubmissions",
} as const;

export const betaFeedbackInput = z.object({
  appId: appIdSchema,
  type: z.enum(FEEDBACK_TYPES, { error: "Give --type crash or screenshot." }),
  build: buildIdSchema.optional(),
  limit: limitSchema,
  cursor: cursorSchema,
});

/** Crash or screenshot feedback from TestFlight testers, newest first, with the build it was sent from. */
export async function listBetaFeedback(
  client: AscClient,
  input: z.output<typeof betaFeedbackInput>,
) {
  const response = await client.get<AscDocument<FeedbackAttributes>>(
    `/v1/apps/${input.appId}/${FEEDBACK_PATHS[input.type]}`,
    {
      "filter[build]": input.build,
      sort: "-createdDate",
      include: "build",
      "fields[builds]": ["version"],
      limit: input.limit,
      cursor: input.cursor,
    },
  );
  return {
    feedback: response.data.map((item) => {
      const feedback = item.attributes;
      return {
        id: item.id,
        type: input.type,
        createdDate: feedback?.createdDate,
        comment: feedback?.comment,
        build: {
          id: item.relationships?.build?.data?.id,
          version: related<{ version?: string }>(response, item, "build")
            ?.version,
        },
        deviceModel: feedback?.deviceModel,
        deviceFamily: feedback?.deviceFamily,
        devicePlatform: feedback?.devicePlatform,
        osVersion: feedback?.osVersion,
        appPlatform: feedback?.appPlatform,
        locale: feedback?.locale,
        architecture: feedback?.architecture,
        connectionType: feedback?.connectionType,
        batteryPercentage: feedback?.batteryPercentage,
        appUptimeInMilliseconds: feedback?.appUptimeInMilliseconds,
        ...(input.type === "screenshot"
          ? { screenshots: feedback?.screenshots }
          : {}),
      };
    }),
    ...pageInfo(response),
  };
}

export const dryRunSchema = z.boolean().default(false);

interface GroupDocument {
  data: AscResource<BetaGroupAttributes>;
}

/** The group a write changes, as the dry run shows it, and the app it belongs to. */
async function readGroup(client: AscClient, groupId: string) {
  const { data } = await client.get<GroupDocument>(
    `/v1/betaGroups/${groupId}`,
    {
      "fields[betaGroups]": [
        "name",
        "isInternalGroup",
        "hasAccessToAllBuilds",
        "app",
      ],
      include: "app",
      "fields[apps]": ["name"],
    },
  );
  return {
    group: {
      id: data.id,
      name: data.attributes?.name,
      internal: data.attributes?.isInternalGroup,
      hasAccessToAllBuilds: data.attributes?.hasAccessToAllBuilds,
    },
    appId: data.relationships?.app?.data?.id,
  };
}

interface BuildDocument {
  data: AscResource<{ version?: string }>;
}

/** The build a write changes, as the dry run shows it, and the app it belongs to. */
async function readBuild(client: AscClient, buildId: string) {
  const { data } = await client.get<BuildDocument>(`/v1/builds/${buildId}`, {
    "fields[builds]": ["version", "app"],
    include: "app",
    "fields[apps]": ["bundleId"],
  });
  return {
    build: { id: data.id, version: data.attributes?.version },
    appId: data.relationships?.app?.data?.id,
  };
}

/** The first tester matching the filters, if any. */
async function findTester(client: AscClient, filters: Record<string, string>) {
  const response = await client.get<AscDocument<BetaTesterAttributes>>(
    "/v1/betaTesters",
    { ...filters, "fields[betaTesters]": ["state"], limit: 1 },
  );
  return response.data[0]?.id;
}

const emailsSchema = z
  .array(z.email({ error: "Each --email must be an email address." }))
  .min(1, "Give at least one tester with --email.")
  .max(50, "Give at most 50 emails at a time.");

export const addTestersInput = z.object({
  group: groupIdSchema,
  emails: emailsSchema,
  dryRun: dryRunSchema,
});

/**
 * Adds testers to a group by email. Apple keeps a tester record per app, so
 * someone already testing the app is added to the group and anyone else is
 * invited. With `dryRun`, only shows what would happen to each email.
 */
export async function addTesters(
  client: AscClient,
  input: z.output<typeof addTestersInput>,
) {
  const { group, appId } = await readGroup(client, input.group);
  const testers: {
    email: string;
    testerId?: string;
    change: "none" | "add" | "invite";
  }[] = [];
  for (const email of input.emails) {
    const inGroup = await findTester(client, {
      "filter[email]": email,
      "filter[betaGroups]": input.group,
    });
    if (inGroup) {
      testers.push({ email, testerId: inGroup, change: "none" });
      continue;
    }
    const existing = appId
      ? await findTester(client, {
          "filter[email]": email,
          "filter[apps]": appId,
        })
      : undefined;
    testers.push(
      existing
        ? { email, testerId: existing, change: "add" }
        : { email, change: "invite" },
    );
  }
  if (input.dryRun) {
    return { dryRun: true, action: "add-testers", group, testers };
  }
  const toAdd = testers.filter((tester) => tester.change === "add");
  if (toAdd.length > 0) {
    await client.post(
      `/v1/betaGroups/${input.group}/relationships/betaTesters`,
      {
        data: toAdd.map((tester) => ({
          type: "betaTesters",
          id: tester.testerId,
        })),
      },
    );
  }
  const done = toAdd.map((tester) => `added ${tester.email}`);
  for (const tester of testers) {
    if (tester.change !== "invite") continue;
    try {
      const created = await client.post<{ data: AscResource }>(
        "/v1/betaTesters",
        {
          data: {
            type: "betaTesters",
            attributes: { email: tester.email },
            relationships: {
              betaGroups: { data: [{ type: "betaGroups", id: input.group }] },
            },
          },
        },
      );
      tester.testerId = created.data.id;
    } catch (error) {
      if (done.length === 0) throw error;
      throw new UploadIncompleteError(
        `Adding testers stopped at ${tester.email}; already done: ${done.join(", ")}. Run the command again to finish, without ${tester.email} if Apple refuses it.`,
        { cause: error },
      );
    }
    done.push(`invited ${tester.email}`);
  }
  return {
    dryRun: false,
    action: "add-testers",
    groupId: input.group,
    testers,
  };
}

export const removeTestersInput = addTestersInput;

/**
 * Removes testers from a group by email; they lose access to the group's
 * builds. With `dryRun`, only shows which emails are in the group.
 */
export async function removeTesters(
  client: AscClient,
  input: z.output<typeof removeTestersInput>,
) {
  const { group } = await readGroup(client, input.group);
  const testers: {
    email: string;
    testerId?: string;
    change: "none" | "remove";
  }[] = [];
  for (const email of input.emails) {
    const testerId = await findTester(client, {
      "filter[email]": email,
      "filter[betaGroups]": input.group,
    });
    testers.push(
      testerId
        ? { email, testerId, change: "remove" }
        : { email, change: "none" },
    );
  }
  if (input.dryRun) {
    return { dryRun: true, action: "remove-testers", group, testers };
  }
  const toRemove = testers.filter((tester) => tester.change === "remove");
  if (toRemove.length > 0) {
    await client.delete(
      `/v1/betaGroups/${input.group}/relationships/betaTesters`,
      {
        data: toRemove.map((tester) => ({
          type: "betaTesters",
          id: tester.testerId,
        })),
      },
    );
  }
  return {
    dryRun: false,
    action: "remove-testers",
    groupId: input.group,
    testers,
  };
}

export const addBuildInput = z.object({
  group: groupIdSchema,
  buildId: buildIdSchema,
  dryRun: dryRunSchema,
});

/**
 * Lets a group test a build. External groups can only get a build that passed
 * beta review. With `dryRun`, only shows the group, the build and whether the
 * group already has it.
 */
export async function addBuildToGroup(
  client: AscClient,
  input: z.output<typeof addBuildInput>,
) {
  const { group, appId } = await readGroup(client, input.group);
  const { build, appId: buildApp } = await readBuild(client, input.buildId);
  if (!appId || buildApp !== appId) {
    throw new InvalidInputError(
      `Build ${input.buildId} belongs to app ${buildApp ?? "unknown"}, not app ${appId ?? "unknown"} of group ${group.name}.`,
    );
  }
  const inGroup = await client.get<AscDocument<unknown>>("/v1/builds", {
    "filter[betaGroups]": input.group,
    "filter[id]": input.buildId,
    "fields[builds]": ["version"],
    limit: 1,
  });
  const changes = inGroup.data.length === 0;
  if (input.dryRun) {
    return { dryRun: true, action: "add-build", group, build, changes };
  }
  if (changes) {
    await client.post(`/v1/betaGroups/${input.group}/relationships/builds`, {
      data: [{ type: "builds", id: input.buildId }],
    });
  }
  return {
    dryRun: false,
    action: "add-build",
    groupId: input.group,
    buildId: input.buildId,
    changed: changes,
  };
}

export const notesInput = z.object({
  buildId: buildIdSchema,
  locale: z
    .string({ error: "Give the notes' language with --locale, such as en-US." })
    .trim()
    .regex(
      /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/,
      "Must be a locale such as en-US or zh-Hans.",
    ),
  whatsNew: z
    .string()
    .trim()
    .min(1, "The notes are empty.")
    .max(4000, "The notes are longer than 4000 characters."),
  dryRun: dryRunSchema,
});

/**
 * Sets a build's "What to Test" notes for one locale, creating that locale's
 * notes if the build has none. With `dryRun`, shows the current notes and the
 * new ones.
 */
export async function setBuildNotes(
  client: AscClient,
  input: z.output<typeof notesInput>,
) {
  const { build } = await readBuild(client, input.buildId);
  const existing = (
    await client.get<AscDocument<{ whatsNew?: string | null }>>(
      "/v1/betaBuildLocalizations",
      {
        "filter[build]": input.buildId,
        "filter[locale]": input.locale,
        "fields[betaBuildLocalizations]": ["whatsNew", "locale"],
        limit: 1,
      },
    )
  ).data[0];
  const current = existing?.attributes?.whatsNew ?? null;
  const changes = current !== input.whatsNew;
  const base = {
    action: "notes",
    build,
    locale: input.locale,
    current,
    whatsNew: input.whatsNew,
  };
  if (input.dryRun) {
    return {
      dryRun: true,
      ...base,
      creates: existing === undefined,
      changes,
    };
  }
  if (existing && changes) {
    await client.patch(`/v1/betaBuildLocalizations/${existing.id}`, {
      data: {
        type: "betaBuildLocalizations",
        id: existing.id,
        attributes: { whatsNew: input.whatsNew },
      },
    });
  } else if (!existing) {
    await client.post("/v1/betaBuildLocalizations", {
      data: {
        type: "betaBuildLocalizations",
        attributes: { locale: input.locale, whatsNew: input.whatsNew },
        relationships: {
          build: { data: { type: "builds", id: input.buildId } },
        },
      },
    });
  }
  return {
    dryRun: false,
    ...base,
    buildId: input.buildId,
    changed: changes,
  };
}

/** Apple caps a public link at 10,000 testers. */
const publicLinkLimitSchema = z.coerce
  .number()
  .int()
  .min(1, "--public-link-limit must be at least 1.")
  .max(10000, "--public-link-limit must be at most 10000.");

const groupNameSchema = z
  .string({ error: "Give the group's name with --name." })
  .trim()
  .min(1, "Give the group's name with --name.")
  .max(100, "The group name is longer than 100 characters.");

export const createGroupInput = z
  .object({
    appId: appIdSchema,
    name: groupNameSchema,
    internal: z.boolean({ error: "Give --internal or --external." }),
    allBuilds: z.boolean().optional(),
    publicLink: z.boolean().optional(),
    publicLinkLimit: publicLinkLimitSchema.optional(),
    feedback: z.boolean().optional(),
    dryRun: dryRunSchema,
  })
  .refine((input) => !input.internal || !input.publicLink, {
    message: "Only external groups have a public link.",
  })
  .refine((input) => input.internal || input.allBuilds === undefined, {
    message: "--all-builds is for internal groups only.",
  })
  .refine((input) => input.publicLinkLimit === undefined || input.publicLink, {
    message: "--public-link-limit needs --public-link.",
  });

/**
 * Creates a TestFlight group. Refuses a name the app already uses. With
 * `dryRun`, shows the group that would be created.
 */
export async function createGroup(
  client: AscClient,
  input: z.output<typeof createGroupInput>,
) {
  const existing = await client.get<AscDocument<BetaGroupAttributes>>(
    "/v1/betaGroups",
    {
      "filter[app]": input.appId,
      "filter[name]": input.name,
      "fields[betaGroups]": ["name"],
      limit: 1,
    },
  );
  if (existing.data.length > 0) {
    throw new InvalidInputError(
      `The app already has a group named "${input.name}" (${existing.data[0]?.id}). Nothing was changed.`,
    );
  }
  const attributes = {
    name: input.name,
    isInternalGroup: input.internal,
    ...(input.allBuilds === undefined
      ? {}
      : { hasAccessToAllBuilds: input.allBuilds }),
    ...(input.publicLink === undefined
      ? {}
      : { publicLinkEnabled: input.publicLink }),
    ...(input.publicLinkLimit === undefined
      ? {}
      : {
          publicLinkLimitEnabled: true,
          publicLinkLimit: input.publicLinkLimit,
        }),
    ...(input.feedback === undefined
      ? {}
      : { feedbackEnabled: input.feedback }),
  };
  if (input.dryRun) {
    return {
      dryRun: true,
      action: "create-group",
      appId: input.appId,
      group: attributes,
    };
  }
  const created = await client.post<{ data: AscResource<BetaGroupAttributes> }>(
    "/v1/betaGroups",
    {
      data: {
        type: "betaGroups",
        attributes,
        relationships: { app: { data: { type: "apps", id: input.appId } } },
      },
    },
  );
  return {
    dryRun: false,
    action: "create-group",
    appId: input.appId,
    groupId: created.data.id,
    publicLink: created.data.attributes?.publicLink ?? null,
  };
}

export const deleteGroupInput = z.object({
  group: groupIdSchema,
  dryRun: dryRunSchema,
});

/**
 * Deletes a TestFlight group; its testers lose access to the builds they got
 * through it. This cannot be undone. With `dryRun`, shows the group.
 */
export async function deleteGroup(
  client: AscClient,
  input: z.output<typeof deleteGroupInput>,
) {
  const { group, appId } = await readGroup(client, input.group);
  const base = { action: "delete-group", group, appId };
  if (input.dryRun) {
    return {
      dryRun: true,
      ...base,
      note: "Deleting a group cannot be undone; its testers lose access to the builds they got through it.",
    };
  }
  await client.delete(`/v1/betaGroups/${input.group}`);
  return { dryRun: false, ...base, groupId: input.group };
}

export const setGroupInput = z
  .object({
    group: groupIdSchema,
    name: groupNameSchema.optional(),
    publicLink: z.boolean().optional(),
    /** A number sets the limit; false removes it. */
    publicLinkLimit: z
      .union([z.literal(false), publicLinkLimitSchema])
      .optional(),
    feedback: z.boolean().optional(),
    dryRun: dryRunSchema,
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.publicLink !== undefined ||
      input.publicLinkLimit !== undefined ||
      input.feedback !== undefined,
    "Give at least one of --name, --public-link, --public-link-limit or --feedback.",
  );

/**
 * Renames a group or changes its public link, public link limit or feedback
 * setting. Refuses a public link on an internal group. With `dryRun`, shows
 * the current settings and what would change.
 */
export async function setGroup(
  client: AscClient,
  input: z.output<typeof setGroupInput>,
) {
  const { data } = await client.get<GroupDocument>(
    `/v1/betaGroups/${input.group}`,
    {
      "fields[betaGroups]": [
        "name",
        "isInternalGroup",
        "feedbackEnabled",
        "publicLinkEnabled",
        "publicLinkLimitEnabled",
        "publicLinkLimit",
      ],
    },
  );
  const group = data.attributes ?? {};
  const current = {
    name: group.name,
    internal: group.isInternalGroup,
    feedbackEnabled: group.feedbackEnabled ?? null,
    publicLinkEnabled: group.publicLinkEnabled ?? false,
    publicLinkLimit: group.publicLinkLimitEnabled
      ? (group.publicLinkLimit ?? null)
      : null,
  };
  const touchesLink =
    input.publicLink === true || typeof input.publicLinkLimit === "number";
  if (current.internal && touchesLink) {
    throw new InvalidInputError(
      "Only external groups have a public link. Nothing was changed.",
    );
  }
  const changes: Partial<BetaGroupAttributes> = {};
  if (input.name !== undefined && input.name !== current.name) {
    changes.name = input.name;
  }
  if (
    input.publicLink !== undefined &&
    input.publicLink !== current.publicLinkEnabled
  ) {
    changes.publicLinkEnabled = input.publicLink;
  }
  if (input.publicLinkLimit === false && current.publicLinkLimit !== null) {
    changes.publicLinkLimitEnabled = false;
  } else if (
    typeof input.publicLinkLimit === "number" &&
    input.publicLinkLimit !== current.publicLinkLimit
  ) {
    changes.publicLinkLimitEnabled = true;
    changes.publicLinkLimit = input.publicLinkLimit;
  }
  if (
    input.feedback !== undefined &&
    input.feedback !== current.feedbackEnabled
  ) {
    changes.feedbackEnabled = input.feedback;
  }
  const changed = Object.keys(changes).length > 0;
  if (input.dryRun) {
    return {
      dryRun: true,
      action: "set-group",
      group: { id: data.id, ...current },
      changes,
    };
  }
  if (changed) {
    await client.patch(`/v1/betaGroups/${input.group}`, {
      data: { type: "betaGroups", id: input.group, attributes: changes },
    });
  }
  return {
    dryRun: false,
    action: "set-group",
    groupId: input.group,
    current,
    changes,
    changed: Object.keys(changes),
  };
}

const MAX_IMPORT_ROWS = 1000;

export const importTestersInput = z.object({
  appId: appIdSchema,
  file: z.string({ error: "Give the CSV file with --file." }).min(1),
  groups: z
    .array(groupIdSchema)
    .min(1, "Give at least one group with --group.")
    .max(20, "Give at most 20 groups."),
  dryRun: dryRunSchema,
});

interface ImportRow {
  row: number;
  email: string;
  firstName?: string;
  lastName?: string;
}

/** The header names a column may have, compared without case, spaces, dashes or underscores. */
const CSV_COLUMNS = {
  email: ["email", "emailaddress"],
  firstName: ["firstname", "givenname"],
  lastName: ["lastname", "familyname", "surname"],
};

/**
 * Reads testers from a CSV file whose header names an email column and,
 * optionally, first and last name columns. Row numbers count the header as
 * row 1, as a spreadsheet does. Errors name rows, never their emails.
 */
async function readTesterCsv(path: string): Promise<ImportRow[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new InvalidInputError(`Could not read the --file ${path}.`);
  }
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const normalise = (name: string) => name.toLowerCase().replace(/[\s_-]/g, "");
  const header = splitCsv(lines[0] ?? "").map(normalise);
  const index = (names: string[]) =>
    header.findIndex((name) => names.includes(name));
  const columns = {
    email: index(CSV_COLUMNS.email),
    firstName: index(CSV_COLUMNS.firstName),
    lastName: index(CSV_COLUMNS.lastName),
  };
  if (columns.email < 0) {
    throw new InvalidInputError(
      "The CSV file's first line must be a header with an email column (and optionally firstName and lastName).",
    );
  }
  const rows: ImportRow[] = [];
  const invalid: number[] = [];
  const seen = new Set<string>();
  lines.slice(1).forEach((line, offset) => {
    if (line.trim() === "") return;
    const fields = splitCsv(line).map((field) => field.trim());
    const row = offset + 2;
    const email = fields[columns.email] ?? "";
    if (!z.email().safeParse(email).success) {
      invalid.push(row);
      return;
    }
    const key = email.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const firstName = fields[columns.firstName] || undefined;
    const lastName = fields[columns.lastName] || undefined;
    rows.push({
      row,
      email,
      ...(columns.firstName >= 0 && firstName ? { firstName } : {}),
      ...(columns.lastName >= 0 && lastName ? { lastName } : {}),
    });
  });
  if (invalid.length > 0) {
    throw new InvalidInputError(
      `These rows have no valid email address: ${invalid.slice(0, 20).join(", ")}${invalid.length > 20 ? " and more" : ""}. Nothing was changed.`,
    );
  }
  if (rows.length === 0) {
    throw new InvalidInputError("The CSV file has no testers.");
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new InvalidInputError(
      `The CSV file has ${rows.length} testers; import at most ${MAX_IMPORT_ROWS} at a time.`,
    );
  }
  return rows;
}

/** The ids of the groups a tester is in. */
async function testerGroupIds(client: AscClient, testerId: string) {
  const response = await client.get<{ data: { id: string }[] }>(
    `/v1/betaTesters/${testerId}/relationships/betaGroups`,
    { limit: 200 },
  );
  return new Set(response.data.map((group) => group.id));
}

/**
 * Adds every tester in a CSV file to one or more of an app's groups. Someone
 * already testing the app joins the groups they are not in; anyone else is
 * invited into all of them. Each row's result names the row, not the email.
 * With `dryRun`, only shows what would happen to each row.
 */
export async function importTesters(
  client: AscClient,
  input: z.output<typeof importTestersInput>,
) {
  const groupIds = [...new Set(input.groups)];
  const groups = [];
  for (const id of groupIds) {
    const { group, appId } = await readGroup(client, id);
    if (appId !== input.appId) {
      throw new InvalidInputError(
        `Group ${id} belongs to another app. Nothing was changed.`,
      );
    }
    groups.push(group);
  }
  const rows = await readTesterCsv(input.file);
  const plan: {
    source: ImportRow;
    testerId?: string;
    change: "none" | "add" | "invite";
    groups: string[];
  }[] = [];
  for (const source of rows) {
    const testerId = await findTester(client, {
      "filter[email]": source.email,
      "filter[apps]": input.appId,
    });
    if (!testerId) {
      plan.push({ source, change: "invite", groups: groupIds });
      continue;
    }
    const current = await testerGroupIds(client, testerId);
    const missing = groupIds.filter((id) => !current.has(id));
    plan.push({
      source,
      testerId,
      change: missing.length > 0 ? "add" : "none",
      groups: missing,
    });
  }
  const report = (
    item: (typeof plan)[number],
    extra: { error?: string } = {},
  ) => ({
    row: item.source.row,
    change: item.change,
    groups: item.groups,
    ...(item.testerId ? { testerId: item.testerId } : {}),
    ...extra,
  });
  const summary = (items: typeof plan) => ({
    invite: items.filter((item) => item.change === "invite").length,
    add: items.filter((item) => item.change === "add").length,
    none: items.filter((item) => item.change === "none").length,
  });
  if (input.dryRun) {
    return {
      dryRun: true,
      action: "import-testers",
      appId: input.appId,
      groups,
      summary: summary(plan),
      rows: plan.map((item) => report(item)),
    };
  }
  const results = [];
  let failed = 0;
  for (const item of plan) {
    try {
      if (item.change === "add" && item.testerId) {
        await client.post(
          `/v1/betaTesters/${item.testerId}/relationships/betaGroups`,
          { data: item.groups.map((id) => ({ type: "betaGroups", id })) },
        );
      } else if (item.change === "invite") {
        const { email, firstName, lastName } = item.source;
        const created = await client.post<{ data: AscResource }>(
          "/v1/betaTesters",
          {
            data: {
              type: "betaTesters",
              attributes: { email, firstName, lastName },
              relationships: {
                betaGroups: {
                  data: item.groups.map((id) => ({ type: "betaGroups", id })),
                },
              },
            },
          },
        );
        item.testerId = created.data.id;
      }
      results.push(report(item));
    } catch (error) {
      failed++;
      const { kind, message } = classifyError(error);
      results.push(report(item, { error: `[${kind}] ${message}` }));
    }
  }
  return {
    dryRun: false,
    action: "import-testers",
    appId: input.appId,
    summary: summary(plan),
    failed,
    rows: results,
  };
}

export const exportTestersInput = z.object({
  appId: appIdSchema,
  group: groupIdSchema.optional(),
  out: z.string({ error: "Name the file to write with --out." }).min(1),
  format: z.enum(["csv", "json"]).optional(),
});

/** One CSV field, quoted when it needs to be; a leading =, +, - or @ is prefixed so spreadsheets do not run it. */
function csvField(value: string | null | undefined): string {
  let text = value ?? "";
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Writes an app's testers, or one group's, to a new file the user names, as
 * CSV or JSON. Names and emails go only to that file (mode 600), never to
 * stdout; the result says where it wrote and how many testers.
 */
export async function exportTesters(
  client: AscClient,
  input: z.output<typeof exportTestersInput>,
) {
  if (input.group) {
    const { appId } = await readGroup(client, input.group);
    if (appId !== input.appId) {
      throw new InvalidInputError(
        `Group ${input.group} belongs to another app.`,
      );
    }
  }
  const testers: Awaited<ReturnType<typeof listBetaTesters>>["testers"] = [];
  let cursor: string | undefined;
  do {
    const page = await listBetaTesters(client, {
      appId: input.appId,
      group: input.group,
      limit: 200,
      cursor,
    });
    testers.push(...page.testers);
    cursor = page.hasMore ? page.nextCursor : undefined;
  } while (cursor);
  const format =
    input.format ??
    (input.out.toLowerCase().endsWith(".json") ? "json" : "csv");
  const contents =
    format === "json"
      ? `${JSON.stringify(testers, null, 2)}\n`
      : `${[
          "id,email,firstName,lastName,inviteType,state",
          ...testers.map((tester) =>
            [
              tester.id,
              tester.email,
              tester.firstName,
              tester.lastName,
              tester.inviteType,
              tester.state,
            ]
              .map(csvField)
              .join(","),
          ),
        ].join("\n")}\n`;
  try {
    await writeFile(input.out, contents, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new InvalidInputError(
        `--out ${input.out} already exists; name a new file.`,
      );
    }
    throw new InvalidInputError(`Could not write --out ${input.out}.`);
  }
  return {
    appId: input.appId,
    group: input.group ?? null,
    file: input.out,
    format,
    count: testers.length,
  };
}
