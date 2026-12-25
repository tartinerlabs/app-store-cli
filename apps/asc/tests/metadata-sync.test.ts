import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { AscClient } from "../src/asc/client.ts";
import { AscApiError } from "../src/utils/errors.ts";
import { runCli as run } from "./team-harness.ts";

let dir: string;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  dir = await mkdtemp(join(tmpdir(), "asc-metadata-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const noFetch = vi.fn(() => Promise.reject(new Error("unexpected fetch")));
const NOW = Date.UTC(2026, 10, 27);
const options = { fetch: noFetch as unknown as typeof fetch, now: () => NOW };

interface Setup {
  /** The app V1 belongs to. */
  versionApp?: string;
  versionState?: string;
  appInfoState?: string;
  placements?: {
    id: string;
    type?: string;
    group: string;
    fileName: string;
  }[];
}

/** App 123 with version V1 (en-US only) and app info AI1 (en-US). */
function listingClient({
  versionApp = "123",
  versionState = "PREPARE_FOR_SUBMISSION",
  appInfoState = "PREPARE_FOR_SUBMISSION",
  placements = [],
}: Setup = {}) {
  let next = 0;
  const get = vi.fn((path: string) => {
    const body = ((): unknown => {
      switch (path) {
        case "/v1/apps/123/appStoreVersions":
          return {
            data: [
              {
                type: "appStoreVersions",
                id: "V0",
                attributes: { appVersionState: "READY_FOR_DISTRIBUTION" },
              },
              {
                type: "appStoreVersions",
                id: "V1",
                attributes: { appVersionState: versionState },
              },
            ],
          };
        case "/v1/appStoreVersions/V1":
          return {
            data: {
              type: "appStoreVersions",
              id: "V1",
              attributes: {
                versionString: "2.0",
                platform: "IOS",
                appVersionState: versionState,
                copyright: "2025 Example Ltd",
              },
              relationships: {
                app: { data: { type: "apps", id: versionApp } },
              },
            },
          };
        case "/v1/apps/123/appInfos":
          return {
            data: [
              {
                type: "appInfos",
                id: "AI1",
                attributes: { state: appInfoState },
              },
            ],
          };
        case "/v1/appStoreVersions/V1/appStoreVersionLocalizations":
          return {
            data: [
              {
                type: "appStoreVersionLocalizations",
                id: "VL1",
                attributes: {
                  locale: "en-US",
                  description: "A puzzle game.",
                  keywords: "puzzle,game",
                  promotionalText: "Play now",
                  whatsNew: "Fixes",
                  supportUrl: "https://example.com/support",
                  marketingUrl: null,
                },
              },
            ],
          };
        case "/v1/appInfos/AI1/appInfoLocalizations":
          return {
            data: [
              {
                type: "appInfoLocalizations",
                id: "IL1",
                attributes: {
                  locale: "en-US",
                  name: "Puzzler",
                  subtitle: "Brain teasers",
                  privacyPolicyUrl: "https://example.com/privacy",
                },
              },
            ],
          };
        case "/v1/appStoreVersionLocalizations/VL1/placements":
          return {
            data: placements.map(({ id, type, group }) => ({
              type: "appAssetLibraryPlacements",
              id,
              attributes: {
                placementType: type ?? "APP_SCREENSHOT",
                placementGroup: group,
              },
              relationships: {
                image: {
                  data: { type: "appAssetLibraryImages", id: `I${id}` },
                },
              },
            })),
            included: placements.map(({ id, fileName }) => ({
              type: "appAssetLibraryImages",
              id: `I${id}`,
              attributes: {
                fileName,
                state: "COMPLETE",
                imageAsset: {
                  templateUrl: `https://is1.example.com/${id}/{w}x{h}bb.{f}`,
                  width: 1290,
                  height: 2796,
                },
              },
            })),
          };
        case "/v1/appAssetLibraryRefData":
          return {
            data: [
              {
                type: "appAssetLibraryRefData",
                id: "R",
                attributes: {
                  placementTypes: [
                    {
                      placementTypeId: "APP_SCREENSHOT",
                      specMappings: [
                        { placementGroupId: "IPHONE_67", specs: [] },
                      ],
                    },
                  ],
                  features: [
                    {
                      featureId: "APP_STORE_VERSIONS",
                      placementPolicies: [
                        {
                          placementType: "APP_SCREENSHOT",
                          groupLimits: [
                            { groupIds: ["IPHONE_67"], maxCount: 3 },
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          };
        case "/v1/apps/123/assetLibrary":
          return { data: { type: "appAssetLibraries", id: "LIB" } };
        default:
          throw new Error(`unexpected GET ${path}`);
      }
    })();
    return Promise.resolve(body);
  });
  const post = vi.fn((path: string) => {
    next += 1;
    if (path === "/v1/appAssetLibraryImages") {
      return Promise.resolve({
        data: {
          type: "appAssetLibraryImages",
          id: `IMG${next}`,
          attributes: {
            uploadOperations: [
              {
                method: "PUT",
                url: "https://upload.example.com",
                offset: 0,
                length: 3,
              },
            ],
          },
        },
      });
    }
    return Promise.resolve({ data: { type: "x", id: `NEW${next}` } });
  });
  const client = {
    get,
    post,
    patch: vi.fn(() => Promise.resolve({})),
    delete: vi.fn(() => Promise.resolve(undefined)),
    upload: vi.fn(() => Promise.resolve()),
    download: vi.fn(() => Promise.reject(new Error("unexpected download"))),
    downloadSigned: vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3]))),
  } as unknown as AscClient;
  return { client, get, post };
}

/** listingClient, whose version also has fr-FR (VL2, with the `french` screenshots) and whose app info also has ja (IL2). */
function severalLocalesClient({
  french = [],
  ...setup
}: Setup & { french?: { id: string; fileName: string }[] } = {}) {
  const mocked = listingClient(setup);
  const answer = mocked.get.getMockImplementation();
  mocked.get.mockImplementation(async (path) => {
    if (path === "/v1/appStoreVersionLocalizations/VL2/placements") {
      return {
        data: french.map(({ id }) => ({
          type: "appAssetLibraryPlacements",
          id,
          attributes: {
            placementType: "APP_SCREENSHOT",
            placementGroup: "IPHONE_67",
          },
          relationships: {
            image: { data: { type: "appAssetLibraryImages", id: `I${id}` } },
          },
        })),
        included: french.map(({ id, fileName }) => ({
          type: "appAssetLibraryImages",
          id: `I${id}`,
          attributes: { fileName },
        })),
      };
    }
    const body = (await answer?.(path)) as { data: unknown[] };
    if (path === "/v1/appStoreVersions/V1/appStoreVersionLocalizations") {
      body.data.push({
        type: "appStoreVersionLocalizations",
        id: "VL2",
        attributes: { locale: "fr-FR", description: "Un jeu." },
      });
    }
    if (path === "/v1/appInfos/AI1/appInfoLocalizations") {
      body.data.push({
        type: "appInfoLocalizations",
        id: "IL2",
        attributes: { locale: "ja", name: "パズラー" },
      });
    }
    return body;
  });
  return mocked;
}

/** Each request a mocked write method was given, in order. */
const sent = (method: unknown) =>
  (method as { mock: { calls: unknown[][] } }).mock.calls;

async function writeListing(
  fields: Record<string, unknown>,
  copyright = "2026 Example Ltd",
  files: string[] = [],
) {
  await writeFile(join(dir, "version.json"), JSON.stringify({ copyright }));
  for (const [locale, values] of Object.entries(fields)) {
    await mkdir(join(dir, locale), { recursive: true });
    await writeFile(join(dir, locale, "metadata.json"), JSON.stringify(values));
  }
  for (const file of files) {
    await writeFile(join(dir, file), new Uint8Array([1, 2, 3]));
  }
}

describe("metadata pull", () => {
  it("writes the editable version's listing and screenshots into a new folder", async () => {
    const { client } = listingClient({
      placements: [
        { id: "P1", group: "IPHONE_67", fileName: "home.png" },
        { id: "P2", group: "IPHONE_67", fileName: "IPHONE_67-02-list.png" },
      ],
    });
    const out = join(dir, "listing");
    const result = await run(
      ["metadata", "pull", "123", "--dir", out],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      version: { id: "V1" },
      appInfo: { id: "AI1" },
      locales: ["en-US"],
      files: ["en-US/IPHONE_67-01-home.png", "en-US/IPHONE_67-02-list.png"],
    });
    expect(
      JSON.parse(await readFile(join(out, "version.json"), "utf8")),
    ).toEqual({
      copyright: "2025 Example Ltd",
    });
    expect(
      JSON.parse(await readFile(join(out, "en-US", "metadata.json"), "utf8")),
    ).toMatchObject({
      name: "Puzzler",
      description: "A puzzle game.",
      marketingUrl: null,
      privacyChoicesUrl: null,
    });
    expect(client.downloadSigned).toHaveBeenCalledWith(
      "https://is1.example.com/P1/1290x2796bb.png",
    );
  });

  it("refuses a folder that is not empty", async () => {
    await writeFile(join(dir, "old.txt"), "x");
    const { client } = listingClient();
    const result = await run(
      ["metadata", "pull", "123", "--dir", dir],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[invalid_input]");
    expect(result.stderr).toContain("not empty");
  });
});

describe("metadata pull and push with --version-id", () => {
  it("take a version of the app", async () => {
    const { client } = listingClient();
    const result = await run(
      [
        "metadata",
        "pull",
        "123",
        "--dir",
        join(dir, "listing"),
        "--version-id",
        "V1",
      ],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).version.id).toBe("V1");
  });

  it("refuse another app's version before reading or writing a listing", async () => {
    await writeListing({ "en-US": { name: "Puzzler", description: "New." } });
    const out = join(dir, "listing");
    for (const args of [
      ["pull", "123", "--dir", out],
      ["push", "123", dir, "--ignore-lint"],
    ]) {
      const { client } = listingClient({ versionApp: "999" });
      const result = await run(
        ["metadata", ...args, "--version-id", "V1"],
        client,
        options,
      );
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("[invalid_input]");
      expect(result.stderr).toContain("belongs to app 999, not app 123");
      expect(client.patch).not.toHaveBeenCalled();
      expect(client.post).not.toHaveBeenCalled();
    }
    expect(await readdir(dir)).not.toContain("listing");
  });
});

describe("metadata push", () => {
  it("plans only the differences and writes nothing with --dry-run", async () => {
    await writeListing(
      {
        "en-US": {
          description: "A better puzzle game.",
          keywords: "puzzle,game",
          marketingUrl: "https://example.com",
          subtitle: null,
        },
        "fr-FR": { name: "Puzzleur", description: "Un jeu." },
      },
      "2026 Example Ltd",
      ["en-US/IPHONE_67-01-home.png", "en-US/IPHONE_67-02-new.png"],
    );
    const { client } = listingClient({
      placements: [{ id: "P1", group: "IPHONE_67", fileName: "home.png" }],
    });
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check", "--dry-run"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain("Dry run");
    const output = JSON.parse(result.stdout);
    expect(output.plan.copyright).toEqual({
      from: "2025 Example Ltd",
      to: "2026 Example Ltd",
    });
    const [en, fr] = output.plan.locales;
    expect(en.version).toEqual([
      {
        field: "description",
        change: "changed",
        from: "A puzzle game.",
        to: "A better puzzle game.",
      },
      {
        field: "marketingUrl",
        change: "added",
        from: null,
        to: "https://example.com",
      },
    ]);
    expect(en.appInfo).toEqual([
      { field: "subtitle", change: "removed", from: "Brain teasers", to: null },
    ]);
    expect(en.add.map(({ file }: { file: string }) => file)).toEqual([
      "IPHONE_67-02-new.png",
    ]);
    expect(fr).toMatchObject({
      locale: "fr-FR",
      createVersionLocalization: true,
      createAppInfoLocalization: true,
    });
    expect(client.patch).not.toHaveBeenCalled();
    expect(client.post).not.toHaveBeenCalled();
  });

  it("applies the differences and syncs screenshots when asked", async () => {
    await writeListing(
      { "en-US": { promotionalText: "New season" } },
      "2025 Example Ltd",
      [
        "en-US/IPHONE_67-01-new.png",
        "en-US/IPHONE_67-02-home.png",
        "en-US/notes.txt",
      ],
    );
    const { client, post } = listingClient({
      placements: [
        { id: "P1", group: "IPHONE_67", fileName: "home.png" },
        { id: "P2", group: "IPHONE_67", fileName: "gone.png" },
      ],
    });
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check", "--sync-screenshots"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(client.patch).toHaveBeenCalledWith(
      "/v1/appStoreVersionLocalizations/VL1",
      {
        data: {
          type: "appStoreVersionLocalizations",
          id: "VL1",
          attributes: { promotionalText: "New season" },
        },
      },
    );
    expect(client.delete).toHaveBeenCalledWith(
      "/v1/appAssetLibraryPlacements/P2",
    );
    const ordering = post.mock.calls.find(
      ([path]) => path === "/v1/appAssetLibraryPlacementOrderingRequests",
    ) as unknown as [
      string,
      {
        data: {
          relationships: { orderedPlacements: { data: { id: string }[] } };
        };
      },
    ];
    const newPlacement = JSON.parse(result.stdout).uploaded[0].placementId;
    expect(
      ordering[1].data.relationships.orderedPlacements.data.map(({ id }) => id),
    ).toEqual([newPlacement, "P1"]);
    expect(JSON.parse(result.stdout)).toMatchObject({
      dryRun: false,
      version: { id: "V1" },
      lint: { errors: 0 },
      skipped: ["en-US/notes.txt"],
      removed: [
        {
          locale: "en-US",
          id: "P2",
          placementType: "APP_SCREENSHOT",
          placementGroup: "IPHONE_67",
          fileName: "gone.png",
        },
      ],
      plan: {
        locales: [
          {
            locale: "en-US",
            version: [
              {
                field: "promotionalText",
                change: "changed",
                from: "Play now",
                to: "New season",
              },
            ],
          },
        ],
      },
    });
  });

  it("creates a new locale and places its screenshots on the localization it just created", async () => {
    await writeListing(
      {
        "en-US": {},
        "fr-FR": { name: "Puzzleur", subtitle: "", description: "Un jeu." },
      },
      "2025 Example Ltd",
      ["fr-FR/IPHONE_67-01-accueil.png"],
    );
    const { client, get } = listingClient();
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check", "--sync-screenshots"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    const [
      versionLocalization,
      appInfoLocalization,
      image,
      placement,
      ...rest
    ] = sent(client.post);
    expect(versionLocalization).toEqual([
      "/v1/appStoreVersionLocalizations",
      {
        data: {
          type: "appStoreVersionLocalizations",
          attributes: { locale: "fr-FR", description: "Un jeu." },
          relationships: {
            appStoreVersion: { data: { type: "appStoreVersions", id: "V1" } },
          },
        },
      },
    ]);
    expect(appInfoLocalization).toEqual([
      "/v1/appInfoLocalizations",
      {
        data: {
          type: "appInfoLocalizations",
          attributes: { locale: "fr-FR", name: "Puzzleur" },
          relationships: {
            appInfo: { data: { type: "appInfos", id: "AI1" } },
          },
        },
      },
    ]);
    expect(image?.[0]).toBe("/v1/appAssetLibraryImages");
    expect(placement).toEqual([
      "/v1/appAssetLibraryPlacements",
      {
        data: {
          type: "appAssetLibraryPlacements",
          attributes: {
            placementType: "APP_SCREENSHOT",
            placementGroup: "IPHONE_67",
          },
          relationships: {
            image: { data: { type: "appAssetLibraryImages", id: "IMG3" } },
            appStoreVersionLocalization: {
              data: { type: "appStoreVersionLocalizations", id: "NEW1" },
            },
          },
        },
      },
    ]);
    expect(rest).toEqual([]);
    // Only the image's commit: nothing in en-US differs.
    expect(sent(client.patch).map(([path]) => path)).toEqual([
      "/v1/appAssetLibraryImages/IMG3",
    ]);
    expect(client.delete).not.toHaveBeenCalled();
    // A locale without a localization has no placements to read.
    expect(
      get.mock.calls.filter(([path]) => path.endsWith("/placements")),
    ).toHaveLength(1);
    expect(result.json()).toMatchObject({
      dryRun: false,
      locales: [
        { locale: "fr-FR", created: true, changed: ["description", "name"] },
      ],
      uploaded: [
        {
          locale: "fr-FR",
          file: "IPHONE_67-01-accueil.png",
          placementId: "NEW4",
        },
      ],
      removed: [],
      reordered: [],
    });
  });

  it("creates only the localization a locale is missing", async () => {
    await writeListing(
      { "fr-FR": { name: "Puzzleur", description: "Un beau jeu." }, ja: {} },
      "2025 Example Ltd",
      ["ja/IPHONE_67-01-home.png"],
    );
    const { client } = severalLocalesClient();
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(sent(client.patch)[0]).toEqual([
      "/v1/appStoreVersionLocalizations/VL2",
      {
        data: {
          type: "appStoreVersionLocalizations",
          id: "VL2",
          attributes: { description: "Un beau jeu." },
        },
      },
    ]);
    expect(sent(client.post).slice(0, 2)).toEqual([
      [
        "/v1/appInfoLocalizations",
        {
          data: {
            type: "appInfoLocalizations",
            attributes: { locale: "fr-FR", name: "Puzzleur" },
            relationships: {
              appInfo: { data: { type: "appInfos", id: "AI1" } },
            },
          },
        },
      ],
      [
        "/v1/appStoreVersionLocalizations",
        {
          data: {
            type: "appStoreVersionLocalizations",
            attributes: { locale: "ja" },
            relationships: {
              appStoreVersion: { data: { type: "appStoreVersions", id: "V1" } },
            },
          },
        },
      ],
    ]);
    const { plan, locales } = result.json();
    expect(plan.locales[0]).not.toHaveProperty("createVersionLocalization");
    expect(plan.locales[0].createAppInfoLocalization).toBe(true);
    expect(plan.locales[1].createVersionLocalization).toBe(true);
    expect(plan.locales[1]).not.toHaveProperty("createAppInfoLocalization");
    expect(locales).toEqual([
      { locale: "fr-FR", created: false, changed: ["description", "name"] },
      { locale: "ja", created: true, changed: [] },
    ]);
  });

  it("writes the copyright, then each locale's version and app info fields", async () => {
    await writeListing({
      "en-US": { description: "A better puzzle game.", subtitle: null },
    });
    const { client } = listingClient();
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(sent(client.patch)).toEqual([
      [
        "/v1/appStoreVersions/V1",
        {
          data: {
            type: "appStoreVersions",
            id: "V1",
            attributes: { copyright: "2026 Example Ltd" },
          },
        },
      ],
      [
        "/v1/appStoreVersionLocalizations/VL1",
        {
          data: {
            type: "appStoreVersionLocalizations",
            id: "VL1",
            attributes: { description: "A better puzzle game." },
          },
        },
      ],
      [
        "/v1/appInfoLocalizations/IL1",
        {
          data: {
            type: "appInfoLocalizations",
            id: "IL1",
            attributes: { subtitle: null },
          },
        },
      ],
    ]);
    expect(client.post).not.toHaveBeenCalled();
    expect(result.json()).toMatchObject({
      copyright: "2026 Example Ltd",
      plan: { copyright: { from: "2025 Example Ltd", to: "2026 Example Ltd" } },
    });
  });

  it("writes nothing when the folder matches the listing", async () => {
    await writeListing(
      { "en-US": { description: "A puzzle game.", name: "Puzzler" } },
      "2025 Example Ltd",
      ["en-US/IPHONE_67-01-home.png"],
    );
    for (const extra of [["--dry-run"], []]) {
      const { client } = listingClient({
        placements: [
          { id: "P1", group: "IPHONE_67", fileName: "home.png" },
          { id: "P2", group: "IPHONE_67", fileName: "kept.png" },
        ],
      });
      const result = await run(
        ["metadata", "push", "123", dir, "--no-url-check", ...extra],
        client,
        options,
      );
      expect(result.exitCode).toBe(0);
      expect(client.patch).not.toHaveBeenCalled();
      expect(client.post).not.toHaveBeenCalled();
      expect(client.delete).not.toHaveBeenCalled();
    }
    const [dryRun, real] = vi
      .mocked(console.log)
      .mock.calls.map(([text]) => JSON.parse(text as string));
    expect(dryRun).toMatchObject({ changes: false, plan: { locales: [] } });
    expect(real).toMatchObject({ dryRun: false, locales: [], uploaded: [] });
  });

  it("reorders only the locales whose order differs from the folder's", async () => {
    await writeListing({ "en-US": {}, "fr-FR": {} }, "2025 Example Ltd", [
      "en-US/IPHONE_67-01-home.png",
      "en-US/IPHONE_67-02-list.png",
      "fr-FR/IPHONE_67-01-home.png",
      "fr-FR/IPHONE_67-02-list.png",
    ]);
    for (const extra of [["--dry-run"], []]) {
      vi.mocked(console.log).mockClear();
      const { client, get } = severalLocalesClient({
        placements: [
          { id: "P1", group: "IPHONE_67", fileName: "home.png" },
          { id: "P2", group: "IPHONE_67", fileName: "list.png" },
        ],
        french: [
          { id: "P3", fileName: "list.png" },
          { id: "P4", fileName: "home.png" },
        ],
      });
      const result = await run(
        [
          "metadata",
          "push",
          "123",
          dir,
          "--no-url-check",
          "--sync-screenshots",
          ...extra,
        ],
        client,
        options,
      );
      expect(result.exitCode).toBe(0);
      const { plan, reordered } = result.json();
      expect(plan.locales).toMatchObject([
        {
          locale: "fr-FR",
          add: [],
          remove: [],
          reorder: [
            {
              placementGroup: "IPHONE_67",
              order: ["IPHONE_67-01-home.png", "IPHONE_67-02-list.png"],
            },
          ],
        },
      ]);
      if (extra.length > 0) {
        expect(client.post).not.toHaveBeenCalled();
        continue;
      }
      expect(reordered).toEqual([
        {
          locale: "fr-FR",
          placementType: "APP_SCREENSHOT",
          placementGroup: "IPHONE_67",
        },
      ]);
      expect(sent(client.post)).toEqual([
        [
          "/v1/appAssetLibraryPlacementOrderingRequests",
          {
            data: {
              type: "appAssetLibraryPlacementOrderingRequests",
              attributes: { placementGroup: "IPHONE_67" },
              relationships: {
                orderedPlacements: {
                  data: [
                    { type: "appAssetLibraryPlacements", id: "P4" },
                    { type: "appAssetLibraryPlacements", id: "P3" },
                  ],
                },
                appStoreVersionLocalization: {
                  data: { type: "appStoreVersionLocalizations", id: "VL2" },
                },
              },
            },
          },
        ],
      ]);
      // Nothing is uploaded, so the asset library is not needed.
      expect(get).not.toHaveBeenCalledWith("/v1/apps/123/assetLibrary");
      expect(client.delete).not.toHaveBeenCalled();
    }
  });

  it("does not count what --sync-screenshots removes against a group's limit", async () => {
    await writeListing({ "en-US": {} }, "2025 Example Ltd", [
      "en-US/IPHONE_67-01-home.png",
      "en-US/IPHONE_67-02-list.png",
      "en-US/IPHONE_67-03-new.png",
    ]);
    const placements = ["home.png", "gone.png", "list.png"].map(
      (fileName, index) => ({ id: `P${index}`, group: "IPHONE_67", fileName }),
    );
    const push = ["metadata", "push", "123", dir, "--no-url-check"];
    const kept = listingClient({ placements });
    const refused = await run(push, kept.client, options);
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain(
      "has 3 APP_SCREENSHOT and the folder adds 1, past App Store Connect's limit of 3",
    );
    expect(kept.client.post).not.toHaveBeenCalled();
    const synced = listingClient({ placements });
    const result = await run(
      [...push, "--sync-screenshots"],
      synced.client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(sent(synced.client.delete)).toEqual([
      ["/v1/appAssetLibraryPlacements/P1"],
    ]);
    expect(sent(synced.client.post).map(([path]) => path)).toEqual([
      "/v1/appAssetLibraryImages",
      "/v1/appAssetLibraryPlacements",
    ]);
    // Removing first keeps the group within Apple's limit throughout.
    const [removed] = vi.mocked(synced.client.delete).mock.invocationCallOrder;
    const [added] = vi.mocked(synced.client.post).mock.invocationCallOrder;
    expect(removed).toBeLessThan(added ?? 0);

    // Nothing is removed when every placement has its file, so the limit holds.
    const full = listingClient({
      placements: ["home.png", "list.png", "play.png"].map(
        (fileName, index) => ({
          id: `P${index}`,
          group: "IPHONE_67",
          fileName,
        }),
      ),
    });
    await writeListing({}, "2025 Example Ltd", ["en-US/IPHONE_67-04-play.png"]);
    const over = await run(
      [...push, "--sync-screenshots"],
      full.client,
      options,
    );
    expect(over.exitCode).toBe(1);
    expect(over.stderr).toContain(
      "has 3 APP_SCREENSHOT and the folder adds 1, past App Store Connect's limit of 3",
    );
    expect(full.client.delete).not.toHaveBeenCalled();
    expect(full.client.post).not.toHaveBeenCalled();
  });

  it("keeps the copyright without a version.json and creates no empty locale", async () => {
    await writeListing({ "en-US": {}, "fr-FR": {} });
    await rm(join(dir, "version.json"));
    const { client } = listingClient();
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(client.patch).not.toHaveBeenCalled();
    expect(client.post).not.toHaveBeenCalled();
  });

  it("says to run the same push again when a file fails", async () => {
    await writeListing({ "en-US": {} }, "2025 Example Ltd", [
      "en-US/IPHONE_67-01-home.png",
      "en-US/IPHONE_67-02-menu.png",
    ]);
    const { client, post } = listingClient();
    const answer = post.getMockImplementation();
    let placements = 0;
    post.mockImplementation((path) =>
      path === "/v1/appAssetLibraryPlacements" && ++placements === 2
        ? Promise.reject(new AscApiError(503, undefined))
        : (answer?.(path) as never),
    );
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check"],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Stopped at en-US/IPHONE_67-02-menu.png");
    expect(result.stderr).toMatch(
      /Already placed: en-US\/IPHONE_67-01-home\.png \(NEW\d+\)\. Run the command again with the folder unchanged/,
    );
    // Taking placed files out of the folder deletes them with --sync-screenshots.
    expect(result.stderr).not.toContain("leave them out");
  });

  it("says what it wrote when it stops partway", async () => {
    const files = [
      "en-US/IPHONE_67-01-list.png",
      "en-US/IPHONE_67-02-home.png",
    ];
    await writeListing(
      {
        "en-US": { description: "New text.", keywords: "new", name: "Puzzle" },
        "fr-FR": { description: "Un jeu.", name: "Puzzle" },
      },
      undefined,
      files,
    );
    const push = async (
      refuse: (method: string, path: string, body?: unknown) => boolean,
    ) => {
      const { client } = listingClient({
        placements: ["home.png", "gone.png", "list.png"].map(
          (fileName, index) => ({
            id: `P${index}`,
            group: "IPHONE_67",
            fileName,
          }),
        ),
      });
      const refusing =
        (method: "post" | "patch" | "delete") =>
        (path: string, body?: unknown) =>
          refuse(method, path, body)
            ? Promise.reject(new AscApiError(503, undefined))
            : (client[method] as (...args: unknown[]) => unknown)(path, body);
      const result = await run(
        [
          "metadata",
          "push",
          "123",
          dir,
          "--no-url-check",
          "--ignore-lint",
          "--sync-screenshots",
        ],
        {
          ...client,
          post: refusing("post"),
          patch: refusing("patch"),
          delete: refusing("delete"),
        } as AscClient,
        options,
      );
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("[unavailable]");
      return result.stderr;
    };
    const again = "Run the same push again to write the rest";
    const text =
      "Already written: copyright; en-US description, keywords; en-US name";

    // Nothing was written, so only Apple's error.
    const first = await push((_, path) => path === "/v1/appStoreVersions/V1");
    expect(first).not.toContain("Already written");

    const locale = await push(
      (method, path) =>
        method === "post" && path === "/v1/appStoreVersionLocalizations",
    );
    expect(locale).toContain(`${text}. ${again}`);

    const appInfo = await push(
      (method, path) =>
        method === "post" && path === "/v1/appInfoLocalizations",
    );
    expect(appInfo).toContain(
      `${text}; fr-FR added to the version; fr-FR description. ${again}`,
    );

    const order = await push(
      (_, path) => path === "/v1/appAssetLibraryPlacementOrderingRequests",
    );
    expect(order).toContain(
      `fr-FR description; fr-FR name; removed en-US/gone.png. ${again}`,
    );
  });

  it("says what it wrote before a file that fails", async () => {
    await writeListing({ "en-US": {} }, "2026 Example Ltd", [
      "en-US/IPHONE_67-01-home.png",
    ]);
    const { client, post } = listingClient();
    post.mockImplementation(() =>
      Promise.reject(new AscApiError(503, undefined)),
    );
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check"],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Stopped at en-US/IPHONE_67-01-home.png");
    expect(result.stderr).toContain("Already written: copyright.");
    // The advice to run it again comes once, from the upload.
    expect(result.stderr.match(/again/g)).toHaveLength(1);
  });

  it("stops on lint errors before reading App Store Connect", async () => {
    await writeListing({ "en-US": { description: "Lorem ipsum dolor." } });
    const { client, get } = listingClient();
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check", "--dry-run"],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("placeholder");
    expect(get).not.toHaveBeenCalled();
  });

  it("refuses non-promotional changes to a version past review", async () => {
    await writeListing(
      { "en-US": { whatsNew: "More fixes" } },
      "2025 Example Ltd",
    );
    const { client } = listingClient({
      versionState: "READY_FOR_DISTRIBUTION",
    });
    const result = await run(
      [
        "metadata",
        "push",
        "123",
        dir,
        "--no-url-check",
        "--version-id",
        "V1",
        "--dry-run",
      ],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[invalid_input]");
    expect(result.stderr).toContain("en-US whatsNew");
  });

  it("names every change a version past review no longer takes", async () => {
    await writeListing(
      {
        "en-US": {
          promotionalText: "New season",
          keywords: "puzzle",
          subtitle: "Puzzles",
        },
        "fr-FR": { promotionalText: "Nouvelle saison" },
      },
      "2026 Example Ltd",
      ["en-US/IPHONE_67-01-home.png"],
    );
    // The app info is closed too: the version's refusal comes first.
    const { client } = listingClient({
      versionState: "READY_FOR_DISTRIBUTION",
      appInfoState: "READY_FOR_DISTRIBUTION",
    });
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check", "--version-id", "V1"],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "the folder also changes copyright, en-US keywords, fr-FR (new locale), screenshots and previews.",
    );
    expect(client.patch).not.toHaveBeenCalled();
    expect(client.post).not.toHaveBeenCalled();
  });

  it("still pushes promotional text to a version past review", async () => {
    await writeListing(
      { "en-US": { promotionalText: "New season", name: "Puzzler" } },
      "2025 Example Ltd",
    );
    const { client } = listingClient({
      versionState: "READY_FOR_DISTRIBUTION",
      appInfoState: "READY_FOR_DISTRIBUTION",
    });
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check", "--version-id", "V1"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(sent(client.patch)).toEqual([
      [
        "/v1/appStoreVersionLocalizations/VL1",
        {
          data: {
            type: "appStoreVersionLocalizations",
            id: "VL1",
            attributes: { promotionalText: "New season" },
          },
        },
      ],
    ]);
  });

  it("refuses app info fields when no app info can be edited", async () => {
    await writeListing({
      "en-US": { description: "A better puzzle game.", name: "Puzzler 2" },
    });
    for (const extra of [["--dry-run"], []]) {
      const { client } = listingClient({
        appInfoState: "READY_FOR_DISTRIBUTION",
      });
      const result = await run(
        ["metadata", "push", "123", dir, "--no-url-check", ...extra],
        client,
        options,
      );
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        "App info AI1 is READY_FOR_DISTRIBUTION, so its name",
      );
      expect(client.patch).not.toHaveBeenCalled();
    }
  });

  it("refuses a new app info locale without a name before planning screenshots", async () => {
    await writeListing({ "fr-FR": { subtitle: "Casse-tête" } });
    const { client, get } = listingClient({
      versionState: "READY_FOR_DISTRIBUTION",
    });
    const result = await run(
      [
        "metadata",
        "push",
        "123",
        dir,
        "--no-url-check",
        "--version-id",
        "V1",
        "--dry-run",
      ],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "fr-FR is a new app info locale, so its metadata.json needs a name.",
    );
    expect(get).not.toHaveBeenCalledWith(
      "/v1/appAssetLibraryRefData",
      expect.anything(),
    );
  });

  it("pushes past lint errors with --ignore-lint", async () => {
    await writeListing(
      { "en-US": { description: "Lorem ipsum dolor." } },
      "2025 Example Ltd",
    );
    const { client } = listingClient();
    const result = await run(
      ["metadata", "push", "123", dir, "--no-url-check", "--ignore-lint"],
      client,
      options,
    );
    expect(result.exitCode).toBe(0);
    expect(result.json().lint.errors).toBeGreaterThan(0);
    expect(sent(client.patch)).toHaveLength(1);
  });

  it("rejects unknown fields in metadata.json", async () => {
    await writeListing({ "en-US": { descripton: "typo" } });
    const { client } = listingClient();
    const result = await run(
      ["metadata", "push", "123", dir, "--dry-run"],
      client,
      options,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("descripton");
    expect(await readdir(dir)).toContain("en-US");
  });
});
