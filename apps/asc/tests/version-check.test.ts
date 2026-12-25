import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { AscClient } from "../src/asc/client.ts";
import { AscApiError } from "../src/utils/errors.ts";
import { runCli } from "./team-harness.ts";

/** The metadata lint checks the listing's URLs; answer them without the network. */
const run = (args: string[], client: AscClient) =>
  runCli(args, client, {
    fetch: vi.fn(async () => new Response(null, { status: 200 })),
  });

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const links = { self: "https://api.appstoreconnect.apple.com/v1/x" };

interface Setup {
  state?: string;
  build?: Record<string, unknown> | null;
  released?: boolean;
  localization?: Record<string, unknown>;
  groups?: string[];
  primaryLocale?: string;
  appInfoLocalization?: Record<string, unknown>;
  reviewDetail?: Record<string, unknown> | null;
  noPrice?: boolean;
  available?: boolean;
  territories?: {
    territory: string;
    available: boolean;
    contentStatuses: string[];
  }[];
  contentRights?: string | null;
  primaryCategory?: string | null;
  /** Answers by path, instead of the ones below. */
  answers?: Record<string, () => Promise<unknown>>;
}

const page = (data: unknown[]) => Promise.resolve({ data, links });

/** A client answering every read `versions check` makes for version V1 of app 123. */
function checkClient({
  state = "PREPARE_FOR_SUBMISSION",
  build = {
    version: "42",
    processingState: "VALID",
    expired: false,
    usesNonExemptEncryption: false,
  },
  released = true,
  localization = {
    locale: "en-US",
    description: "An app",
    keywords: "app",
    supportUrl: "https://example.com/help",
    whatsNew: "Fixes",
  },
  groups = ["IPHONE_DYNAMIC_ISLAND_LARGE_PROFILE", "IPAD_PRO_3GEN_129_PROFILE"],
  primaryLocale = "en-US",
  appInfoLocalization = {
    locale: "en-US",
    name: "Example",
    privacyPolicyUrl: "https://example.com/privacy",
  },
  reviewDetail = {
    contactFirstName: "Ada",
    contactLastName: "Lovelace",
    contactPhone: "+44 20 7946 0000",
    contactEmail: "ada@example.com",
    demoAccountRequired: false,
  },
  noPrice = false,
  available = true,
  territories,
  contentRights = "DOES_NOT_USE_THIRD_PARTY_CONTENT",
  primaryCategory = "UTILITIES",
  answers: replaced = {},
}: Setup = {}) {
  const answers: Record<string, () => Promise<unknown>> = {
    "/v1/appStoreVersions/V1": () =>
      Promise.resolve({
        data: {
          type: "appStoreVersions",
          id: "V1",
          attributes: {
            platform: "IOS",
            versionString: "2.0",
            appVersionState: state,
            copyright: `${new Date().getFullYear()} Example Ltd`,
          },
          relationships: {
            app: { data: { type: "apps", id: "123" } },
            build: { data: build ? { type: "builds", id: "B1" } : null },
          },
        },
        included: build
          ? [{ type: "builds", id: "B1", attributes: build }]
          : [],
      }),
    "/v1/reviewSubmissions": () => page([]),
    "/v1/apps/123": () =>
      Promise.resolve({
        data: {
          type: "apps",
          id: "123",
          attributes: {
            primaryLocale,
            contentRightsDeclaration: contentRights,
          },
        },
      }),

    "/v1/apps/123/appStoreVersions": () =>
      page(
        released
          ? [
              {
                type: "appStoreVersions",
                id: "V0",
                attributes: { appVersionState: "READY_FOR_DISTRIBUTION" },
              },
            ]
          : [],
      ),
    "/v1/appStoreVersions/V1/appStoreVersionLocalizations": () =>
      page([
        {
          type: "appStoreVersionLocalizations",
          id: "L1",
          attributes: localization,
        },
      ]),
    "/v1/appStoreVersionLocalizations/L1/placements": () =>
      page(
        groups.map((group, index) => ({
          type: "appAssetLibraryPlacements",
          id: `P${index}`,
          attributes: {
            placementType: "APP_SCREENSHOT",
            placementGroup: group,
            state: "COMPLETE",
          },
        })),
      ),
    "/v1/apps/123/appInfos": () =>
      page([
        {
          type: "appInfos",
          id: "AI2",
          attributes: { state: "PREPARE_FOR_SUBMISSION" },
          relationships: {
            primaryCategory: {
              data: primaryCategory
                ? { type: "appCategories", id: primaryCategory }
                : null,
            },
          },
        },
      ]),
    "/v1/apps/123/inAppPurchasesV2": () => page([]),
    "/v1/appInfos/AI2/appInfoLocalizations": () =>
      page([
        {
          type: "appInfoLocalizations",
          id: "IL1",
          attributes: appInfoLocalization,
        },
      ]),
    "/v1/appInfos/AI2/ageRatingDeclaration": () =>
      Promise.resolve({
        data: {
          type: "ageRatingDeclarations",
          id: "AR2",
          attributes: { gambling: false },
        },
      }),
    "/v1/apps/123/accessibilityDeclarations": () => page([]),
    "/v1/appStoreVersions/V1/appStoreReviewDetail": () =>
      Promise.resolve({
        data: reviewDetail && {
          type: "appStoreReviewDetails",
          id: "RD1",
          attributes: reviewDetail,
        },
      }),
    "/v1/apps/123/appPriceSchedule": () =>
      noPrice
        ? Promise.reject(new AscApiError(404, {}))
        : Promise.resolve({
            data: {
              type: "appPriceSchedules",
              id: "S1",
              relationships: {
                baseTerritory: { data: { type: "territories", id: "USA" } },
              },
            },
          }),
    "/v1/appPriceSchedules/S1/manualPrices": () =>
      page([
        {
          type: "appPrices",
          id: "MP1",
          attributes: { startDate: null },
          relationships: {
            territory: { data: { type: "territories", id: "USA" } },
          },
        },
      ]),
    "/v1/appPriceSchedules/S1/automaticPrices": () => page([]),
    "/v1/apps/123/appAvailabilityV2": () =>
      Promise.resolve({
        data: { type: "appAvailabilities", id: "AV1", attributes: {} },
      }),
    "/v2/appAvailabilities/AV1/territoryAvailabilities": () =>
      page(
        (
          territories ?? [
            { territory: "USA", available, contentStatuses: ["AVAILABLE"] },
          ]
        ).map((item, index) => ({
          type: "territoryAvailabilities",
          id: `TA${index}`,
          attributes: {
            available: item.available,
            contentStatuses: item.contentStatuses,
          },
          relationships: {
            territory: { data: { type: "territories", id: item.territory } },
          },
        })),
      ),
    ...replaced,
  };
  const fail = () => Promise.reject(new Error("unexpected write"));
  const client: AscClient = {
    get: vi.fn((path: string) =>
      (
        answers[path] ??
        (() => Promise.reject(new Error(`unexpected GET ${path}`)))
      )(),
    ) as AscClient["get"],
    post: vi.fn(fail) as AscClient["post"],
    patch: vi.fn(fail) as AscClient["patch"],
    delete: vi.fn(fail),
    upload: vi.fn(fail),
    download: vi.fn(() => Promise.reject(new Error("unexpected download"))),
    downloadSigned: vi.fn(() =>
      Promise.reject(new Error("unexpected download")),
    ),
  };
  return client;
}

describe("versions check", () => {
  it("passes a version with everything in place", async () => {
    const client = checkClient();
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(0);
    const report = result.json();
    expect(report).toMatchObject({
      version: { versionId: "V1", version: "2.0" },
      ready: true,
      blocking: [],
      warnings: [],
      checks: {
        build: { status: "pass" },
        metadata: { status: "pass" },
        screenshots: { status: "pass" },
        reviewDetails: { status: "pass" },
        pricing: { status: "pass" },
        availability: { status: "pass", availableCount: 1 },
        categories: { status: "pass", primaryCategory: "UTILITIES" },
        contentRights: {
          status: "pass",
          contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT",
        },
        metadataLint: { status: "pass", errors: 0, warnings: 0 },
      },
    });
    expect(report.assumptions.length).toBeGreaterThan(0);
    expect(client.post).not.toHaveBeenCalled();
    expect(client.patch).not.toHaveBeenCalled();
  });

  it("reports an app without app info and still lints the version", async () => {
    const client = checkClient({
      localization: {
        locale: "en-US",
        description: "Lorem ipsum",
        keywords: "app",
        supportUrl: "https://example.com/help",
        whatsNew: "Fixes",
      },
      answers: { "/v1/apps/123/appInfos": () => page([]) },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    const report = result.json();
    expect(report.ready).toBe(false);
    expect(report.blocking).toContain("appInfo: the app has no app info.");
    expect(report.checks).toMatchObject({
      appInfo: { status: "fail", appInfoId: null },
      pricing: { status: "pass" },
      metadataLint: { status: "fail" },
    });
    expect(report.blocking.join("\n")).toContain(
      "metadataLint: en-US description:",
    );

    // On its own, the lint still needs the app info.
    const lint = await run(["metadata", "lint", "V1"], client);
    expect(lint.exitCode).toBe(1);
    expect(lint.stderr).toContain("[not_found] App 123 has no app info.");
  });

  it("lists every problem and exits 1", async () => {
    const client = checkClient({
      build: {
        version: "42",
        processingState: "VALID",
        expired: false,
        usesNonExemptEncryption: null,
      },
      localization: { locale: "en-US", description: "An app" },
      groups: [],
      appInfoLocalization: { locale: "en-US", name: "Example" },
      reviewDetail: null,
      noPrice: true,
      available: false,
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[invalid_input]");
    expect(result.stderr).toContain("not ready to submit");
    const report = result.json();
    expect(report.ready).toBe(false);
    expect(report.blocking).toEqual([
      "build: build 42 has not answered the export compliance question; use builds compliance B1.",
      "metadata: en-US has no keywords, supportUrl, whatsNew; use metadata set.",
      "appInfo: en-US has no privacyPolicyUrl; use app-info set AI2.",
      "screenshots: en-US has no screenshots; use screenshots upload.",
      "reviewDetails: contactFirstName, contactLastName, contactPhone, contactEmail blank; use review-details set.",
      "pricing: the app has no price set; use pricing set.",
      "availability: the app is not available in any territory; use availability set.",
    ]);
  });

  it("asks for What's New only once a version has been released", async () => {
    const client = checkClient({
      released: false,
      localization: {
        locale: "en-US",
        description: "An app",
        keywords: "app",
        supportUrl: "https://example.com/help",
      },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(0);
    expect(result.json().checks.metadata.status).toBe("pass");
  });

  it("warns without blocking when a locale has no iPad screenshots", async () => {
    const client = checkClient({
      groups: ["IPHONE_DYNAMIC_ISLAND_LARGE_PROFILE"],
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(0);
    expect(result.json()).toMatchObject({
      ready: true,
      checks: { screenshots: { status: "warn" } },
    });
    expect(result.json().warnings[0]).toContain("no iPad screenshots");
  });

  it("warns without blocking when a locale other than the primary one has no screenshots", async () => {
    const client = checkClient({ groups: [], primaryLocale: "fr-FR" });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(0);
    expect(result.json()).toMatchObject({
      ready: true,
      checks: { screenshots: { status: "warn" } },
    });
    expect(result.json().warnings).toContain(
      "screenshots: en-US has no screenshots; use screenshots upload. The App Store shows the fr-FR screenshots instead.",
    );
  });

  it("warns without blocking on territory statuses that stop sale, such as a missing ICP number", async () => {
    const client = checkClient({
      territories: [
        { territory: "USA", available: true, contentStatuses: ["AVAILABLE"] },
        {
          territory: "CHN",
          available: true,
          contentStatuses: ["ICP_NUMBER_MISSING"],
        },
        {
          territory: "BRA",
          available: true,
          contentStatuses: [
            "PROCESSING_TO_AVAILABLE",
            "BRAZIL_REQUIRED_TAX_ID",
          ],
        },
        {
          territory: "KOR",
          available: false,
          contentStatuses: ["CANNOT_SELL_GAMBLING"],
        },
      ],
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(0);
    const report = result.json();
    expect(report).toMatchObject({
      ready: true,
      blocking: [],
      checks: {
        availability: {
          status: "warn",
          availableCount: 3,
          blockedTerritories: [
            { territory: "CHN", contentStatuses: ["ICP_NUMBER_MISSING"] },
            { territory: "BRA", contentStatuses: ["BRAZIL_REQUIRED_TAX_ID"] },
          ],
        },
      },
    });
    expect(report.warnings).toEqual([
      "availability: CHN reports ICP_NUMBER_MISSING, which can stop the app being sold there; enter the ICP Filing Number in App Store Connect, since the API cannot set it.",
      "availability: BRA reports BRAZIL_REQUIRED_TAX_ID, which can stop the app being sold there.",
    ]);
  });

  it("blocks a version without a primary category or content rights declaration", async () => {
    const client = checkClient({ primaryCategory: null, contentRights: null });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    const report = result.json();
    expect(report.checks.categories.status).toBe("fail");
    expect(report.checks.contentRights.status).toBe("fail");
    expect(report.blocking).toContain(
      "categories: app info AI2 has no primary category; use app-info categories AI2 --primary <category>.",
    );
    expect(report.blocking).toContain(
      "contentRights: the app has no content rights declaration; use apps content-rights 123 --uses-third-party-content or --no-third-party-content.",
    );
  });

  it("blocks on metadata lint errors", async () => {
    const client = checkClient({
      localization: {
        locale: "en-US",
        description: "Lorem ipsum dolor sit amet",
        keywords: "habit,tracker",
        supportUrl: "https://example.com/support",
        whatsNew: "Fixes",
      },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    const report = result.json();
    expect(report.checks.metadataLint.status).toBe("fail");
    expect(
      report.blocking.some((problem: string) =>
        problem.startsWith("metadataLint: en-US description:"),
      ),
    ).toBe(true);
  });

  it("blocks a version already in review", async () => {
    const client = checkClient({ state: "WAITING_FOR_REVIEW" });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    expect(result.json().checks.state.status).toBe("fail");
  });

  it("blocks a version in an open review submission", async () => {
    const client = checkClient({
      state: "REJECTED",
      answers: {
        "/v1/reviewSubmissions": () =>
          page([
            {
              type: "reviewSubmissions",
              id: "RS1",
              attributes: { state: "UNRESOLVED_ISSUES" },
              relationships: {
                appStoreVersionForReview: {
                  data: { type: "appStoreVersions", id: "V1" },
                },
              },
            },
          ]),
      },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    expect(client.get).toHaveBeenCalledWith(
      "/v1/reviewSubmissions",
      expect.objectContaining({
        "filter[app]": "123",
        "filter[platform]": "IOS",
      }),
    );
    const report = result.json();
    expect(report.blocking).toEqual([
      "reviewSubmission: the version is already in review submission RS1 (UNRESOLVED_ISSUES).",
    ]);
    expect(report.checks.reviewSubmission.submission).toEqual({
      id: "RS1",
      state: "UNRESOLVED_ISSUES",
      submittedDate: null,
    });
  });

  it("blocks a version without a build", async () => {
    const result = await run(
      ["versions", "check", "V1"],
      checkClient({ build: null }),
    );
    expect(result.exitCode).toBe(1);
    const report = result.json();
    expect(report.blocking).toEqual([
      "build: no build is attached; use versions attach-build.",
    ]);
    expect(report.checks.build).toMatchObject({ status: "fail", build: null });
  });

  it("blocks a build that is expired or not processed, and still asks about encryption", async () => {
    const build = { version: "42", processingState: "VALID", expired: true };
    const expired = await run(
      ["versions", "check", "V1"],
      checkClient({ build }),
    );
    expect(expired.json().blocking).toEqual([
      "build: build 42 is expired; attach a VALID, unexpired build.",
      "build: build 42 has not answered the export compliance question; use builds compliance B1.",
    ]);

    vi.mocked(console.log).mockClear();
    const processing = await run(
      ["versions", "check", "V1"],
      checkClient({
        build: {
          version: "42",
          processingState: "PROCESSING",
          expired: false,
          usesNonExemptEncryption: false,
        },
      }),
    );
    expect(processing.json().blocking).toEqual([
      "build: build 42 is PROCESSING; attach a VALID, unexpired build.",
    ]);
  });

  it("blocks a version without locales", async () => {
    const client = checkClient({
      answers: {
        "/v1/appStoreVersions/V1/appStoreVersionLocalizations": () => page([]),
      },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    expect(result.json().blocking).toEqual([
      "metadata: the version has no locales.",
    ]);
  });

  it("checks the app info that can be edited, or the first one when none can", async () => {
    const appInfo = (id: string, state: string) => ({
      type: "appInfos",
      id,
      attributes: { state },
    });
    const nameless = () =>
      page([
        {
          type: "appInfoLocalizations",
          id: "IL1",
          attributes: { locale: "en-US" },
        },
      ]);
    const answers = {
      "/v1/appInfos/AI1/appInfoLocalizations": nameless,
      "/v1/appInfos/AI2/appInfoLocalizations": nameless,
      "/v1/appInfos/AI1/ageRatingDeclaration": () =>
        Promise.resolve({ data: { type: "ageRatingDeclarations", id: "AR1" } }),
    };
    const editable = await run(
      ["versions", "check", "V1"],
      checkClient({
        answers: {
          ...answers,
          "/v1/apps/123/appInfos": () =>
            page([
              appInfo("AI1", "READY_FOR_DISTRIBUTION"),
              appInfo("AI2", "PREPARE_FOR_SUBMISSION"),
            ]),
        },
      }),
    );
    expect(editable.json().blocking).toEqual([
      "appInfo: en-US has no name, privacyPolicyUrl; use app-info set AI2.",
      "categories: app info AI2 has no primary category; use app-info categories AI2 --primary <category>.",
    ]);

    vi.mocked(console.log).mockClear();
    const live = await run(
      ["versions", "check", "V1"],
      checkClient({
        answers: {
          ...answers,
          "/v1/apps/123/appInfos": () =>
            page([
              appInfo("AI1", "READY_FOR_DISTRIBUTION"),
              appInfo("AI2", "REPLACED_WITH_NEW_INFO"),
            ]),
        },
      }),
    );
    expect(live.json().blocking).toEqual([
      "appInfo: en-US has no name, privacyPolicyUrl; use app-info set AI1.",
      "categories: app info AI1 has no primary category; use app-info categories AI1 --primary <category>.",
    ]);
  });

  it("accepts a privacy policy text and any screenshot group on tvOS", async () => {
    const client = checkClient({
      groups: ["APPLE_TV_PROFILE"],
      appInfoLocalization: {
        locale: "en-US",
        name: "Example",
        privacyPolicyText: "We keep nothing.",
      },
      answers: {
        "/v1/appStoreVersions/V1": () =>
          Promise.resolve({
            data: {
              type: "appStoreVersions",
              id: "V1",
              attributes: {
                platform: "TV_OS",
                versionString: "2.0",
                appVersionState: "PREPARE_FOR_SUBMISSION",
                copyright: `${new Date().getFullYear()} Example Ltd`,
              },
              relationships: {
                app: { data: { type: "apps", id: "123" } },
                build: { data: { type: "builds", id: "B1" } },
              },
            },
            included: [
              {
                type: "builds",
                id: "B1",
                attributes: {
                  version: "42",
                  processingState: "VALID",
                  expired: false,
                  usesNonExemptEncryption: false,
                },
              },
            ],
          }),
      },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(0);
    expect(client.get).toHaveBeenCalledWith(
      "/v1/apps/123/appStoreVersions",
      expect.objectContaining({ "filter[platform]": "TV_OS" }),
    );
    expect(result.json()).toMatchObject({
      ready: true,
      blocking: [],
      warnings: [],
      checks: {
        appInfo: { status: "pass" },
        screenshots: { status: "pass" },
      },
    });
  });

  it("lists screenshot problems and warnings by locale, and counts only screenshots", async () => {
    const locales = ["en-US", "fr-FR", "de-DE"];
    const placement = (id: string, group: string, state = "COMPLETE") => ({
      type: "appAssetLibraryPlacements",
      id,
      attributes: {
        placementType: "APP_SCREENSHOT",
        placementGroup: group,
        state,
      },
    });
    const client = checkClient({
      answers: {
        "/v1/appStoreVersions/V1/appStoreVersionLocalizations": () =>
          page(
            locales.map((locale, index) => ({
              type: "appStoreVersionLocalizations",
              id: `L${index + 1}`,
              attributes: {
                locale,
                description: "An app",
                keywords: "app",
                supportUrl: "https://example.com/help",
                whatsNew: "Fixes",
              },
            })),
          ),
        "/v1/appStoreVersionLocalizations/L1/placements": () =>
          Promise.resolve({
            data: [
              placement("P1", "IPHONE_67"),
              placement("P2", "IPHONE_67"),
              {
                type: "appAssetLibraryPlacements",
                id: "P3",
                attributes: {
                  placementType: "APP_PREVIEW",
                  placementGroup: "IPHONE_67",
                  state: "COMPLETE",
                },
                relationships: {
                  video: { data: { type: "appAssetLibraryVideos", id: "A3" } },
                },
              },
            ],
            included: [
              {
                type: "appAssetLibraryVideos",
                id: "A3",
                attributes: { fileName: "tour.mov", state: "FAILED" },
              },
            ],
            links,
          }),
        "/v1/appStoreVersionLocalizations/L2/placements": () =>
          page([placement("P4", "IPAD_129", "FAILED")]),
        "/v1/appStoreVersionLocalizations/L3/placements": () => page([]),
      },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    const report = result.json();
    const problems = [
      "en-US has files that failed processing: tour.mov.",
      "fr-FR has files that failed processing: P4.",
    ];
    const warnings = [
      "en-US has no iPad screenshots, which an app that runs on iPad needs.",
      "fr-FR has no iPhone screenshots. The App Store shows the en-US screenshots instead.",
      "de-DE has no screenshots; use screenshots upload. The App Store shows the en-US screenshots instead.",
    ];
    expect(report.blocking).toEqual(
      problems.map((problem) => `screenshots: ${problem}`),
    );
    expect(report.warnings).toEqual(
      warnings.map((warning) => `screenshots: ${warning}`),
    );
    expect(report.checks.screenshots).toEqual({
      status: "fail",
      locales: [
        {
          locale: "en-US",
          groups: [{ placementGroup: "IPHONE_67", count: 2 }],
        },
        {
          locale: "fr-FR",
          groups: [{ placementGroup: "IPAD_129", count: 1 }],
        },
        { locale: "de-DE", groups: [] },
      ],
      problems: [...problems, ...warnings],
    });
  });

  it("blocks when the primary locale has no iPhone screenshots", async () => {
    const client = checkClient({ groups: ["IPAD_PRO_3GEN_129_PROFILE"] });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    expect(client.get).toHaveBeenCalledWith("/v1/apps/123", {
      "fields[apps]": ["primaryLocale", "contentRightsDeclaration"],
    });
    expect(result.json().blocking).toEqual([
      "screenshots: en-US has no iPhone screenshots.",
    ]);
  });

  it("blocks on unanswered age rating and accessibility questions", async () => {
    const client = checkClient({
      answers: {
        "/v1/appInfos/AI2/ageRatingDeclaration": () =>
          Promise.resolve({
            data: {
              type: "ageRatingDeclarations",
              id: "AR2",
              attributes: { gambling: null, contests: null },
            },
          }),
        "/v1/apps/123/accessibilityDeclarations": () =>
          page([
            {
              type: "accessibilityDeclarations",
              id: "AD1",
              attributes: { deviceFamily: "IPHONE", supportsVoiceover: null },
            },
            {
              type: "accessibilityDeclarations",
              id: "AD2",
              attributes: { supportsCaptions: null },
            },
          ]),
      },
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(1);
    expect(result.json().blocking).toEqual([
      "ageRating: unanswered gambling, contests (app info AI2); use age-rating set.",
      "accessibility: unanswered supportsVoiceover (IPHONE); answer them in App Store Connect.",
      "accessibility: unanswered supportsCaptions (AD2); answer them in App Store Connect.",
    ]);
  });

  it("says where EU trader details are set", async () => {
    const client = checkClient({
      territories: [
        {
          territory: "DEU",
          available: true,
          contentStatuses: ["TRADER_STATUS_NOT_PROVIDED"],
        },
      ],
    });
    const result = await run(["versions", "check", "V1"], client);
    expect(result.exitCode).toBe(0);
    expect(result.json().warnings).toEqual([
      "availability: DEU reports TRADER_STATUS_NOT_PROVIDED, which can stop the app being sold there; EU trader details are set in App Store Connect, since the API cannot set them.",
    ]);
  });

  it("reports an app without availability, but stops on any other error than a 404", async () => {
    const failing = (status: number) =>
      checkClient({
        answers: {
          "/v1/apps/123/appAvailabilityV2": () =>
            Promise.reject(new AscApiError(status, {})),
        },
      });
    const missing = await run(["versions", "check", "V1"], failing(404));
    expect(missing.exitCode).toBe(1);
    expect(missing.json().checks.availability).toEqual({
      status: "fail",
      availableCount: 0,
      blockedTerritories: [],
      problems: [
        "the app is not available in any territory; use availability set.",
      ],
    });

    vi.mocked(console.log).mockClear();
    const client = failing(403);
    const refused = await run(["versions", "check", "V1"], client);
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain("[permission]");
    expect(refused.stdout).toBe("");
    // The metadata lint runs after availability, so it was never reached.
    expect(client.get).not.toHaveBeenCalledWith(
      "/v1/apps/123/inAppPurchasesV2",
      expect.anything(),
    );
  });

  it("asks for a privacy policy URL on iOS even when there is a text", async () => {
    const result = await run(
      ["versions", "check", "V1"],
      checkClient({
        appInfoLocalization: {
          locale: "en-US",
          name: "Example",
          privacyPolicyText: "We keep nothing.",
        },
      }),
    );
    expect(result.json().blocking).toEqual([
      "appInfo: en-US has no privacyPolicyUrl; use app-info set AI2.",
    ]);
  });

  it("blocks an app whose price schedule has no manual price", async () => {
    const result = await run(
      ["versions", "check", "V1"],
      checkClient({
        answers: { "/v1/appPriceSchedules/S1/manualPrices": () => page([]) },
      }),
    );
    expect(result.json().blocking).toEqual([
      "pricing: the app has no price set; use pricing set.",
    ]);
  });

  it("passes a lint warning on without blocking", async () => {
    const result = await run(
      ["versions", "check", "V1"],
      checkClient({
        localization: {
          locale: "en-US",
          description: "An app. Coming soon: more",
          keywords: "app",
          supportUrl: "https://example.com/help",
          whatsNew: "Fixes",
        },
      }),
    );
    const { ready, blocking, warnings, checks } = result.json();
    expect(ready).toBe(true);
    expect(blocking).toEqual([]);
    expect(warnings).toEqual([
      expect.stringMatching(/^metadataLint: en-US description: /),
    ]);
    expect(checks.metadataLint.status).toBe("warn");
  });

  it("reads in a fixed order and reports what each check read", async () => {
    const client = checkClient();
    const result = await run(["versions", "check", "V1"], client);
    expect(vi.mocked(client.get).mock.calls.map(([path]) => path)).toEqual([
      "/v1/appStoreVersions/V1",
      "/v1/reviewSubmissions",
      "/v1/apps/123/appStoreVersions",
      "/v1/appStoreVersions/V1",
      "/v1/appStoreVersions/V1/appStoreVersionLocalizations",
      "/v1/apps/123/appInfos",
      "/v1/appInfos/AI2/appInfoLocalizations",
      "/v1/appStoreVersions/V1",
      "/v1/appStoreVersions/V1/appStoreVersionLocalizations",
      "/v1/appStoreVersionLocalizations/L1/placements",
      "/v1/apps/123",
      "/v1/apps/123/appInfos",
      "/v1/appInfos/AI2/ageRatingDeclaration",
      "/v1/apps/123/accessibilityDeclarations",
      "/v1/appStoreVersions/V1/appStoreReviewDetail",
      "/v1/apps/123/appPriceSchedule",
      "/v1/appPriceSchedules/S1/manualPrices",
      "/v1/appPriceSchedules/S1/automaticPrices",
      "/v1/apps/123/appAvailabilityV2",
      "/v2/appAvailabilities/AV1/territoryAvailabilities",
      // The metadata lint reads the listing itself.
      "/v1/appStoreVersions/V1",
      "/v1/apps/123/appInfos",
      "/v1/appStoreVersions/V1",
      "/v1/appStoreVersions/V1/appStoreVersionLocalizations",
      "/v1/appInfos/AI2/appInfoLocalizations",
      "/v1/apps/123/inAppPurchasesV2",
    ]);
    const passed = { status: "pass", problems: [] };
    expect(result.json().checks).toEqual({
      state: { ...passed, state: "PREPARE_FOR_SUBMISSION" },
      build: {
        ...passed,
        build: {
          id: "B1",
          version: "42",
          processingState: "VALID",
          expired: false,
          usesNonExemptEncryption: false,
        },
      },
      reviewSubmission: { ...passed, submission: null },
      metadata: { ...passed, locales: [{ locale: "en-US", missing: [] }] },
      appInfo: {
        ...passed,
        appInfoId: "AI2",
        locales: [{ locale: "en-US", missing: [] }],
      },
      screenshots: {
        ...passed,
        locales: [
          {
            locale: "en-US",
            groups: [
              {
                placementGroup: "IPHONE_DYNAMIC_ISLAND_LARGE_PROFILE",
                count: 1,
              },
              { placementGroup: "IPAD_PRO_3GEN_129_PROFILE", count: 1 },
            ],
          },
        ],
      },
      ageRating: { ...passed, unanswered: [] },
      accessibility: { ...passed, unanswered: [] },
      reviewDetails: { ...passed, reviewDetailId: "RD1", missing: [] },
      pricing: {
        ...passed,
        baseTerritory: { id: "USA" },
        manualPrices: [{ territory: "USA", startDate: null, endDate: null }],
      },
      availability: { ...passed, availableCount: 1, blockedTerritories: [] },
      categories: {
        ...passed,
        appInfoId: "AI2",
        primaryCategory: "UTILITIES",
        secondaryCategory: null,
      },
      contentRights: {
        ...passed,
        contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT",
      },
      metadataLint: { ...passed, errors: 0, warnings: 0 },
    });
  });

  it("makes no request to the listing's URLs with --no-url-check", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    const checked = await runCli(["versions", "check", "V1"], checkClient(), {
      fetch,
    });
    expect(fetch).toHaveBeenCalled();
    expect(checked.json().checks.metadataLint.status).toBe("fail");

    fetch.mockClear();
    vi.mocked(console.log).mockClear();
    const skipped = await runCli(
      ["versions", "check", "V1", "--no-url-check"],
      checkClient(),
      { fetch },
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(skipped.json().checks.metadataLint).toEqual({
      status: "pass",
      errors: 0,
      warnings: 0,
      problems: [],
    });
  });
});
