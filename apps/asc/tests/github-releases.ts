import { vi } from "bun:test";
import type { Fetch } from "../src/asc/client.ts";

const RELEASES = "https://github.com/tartinerlabs/app-store-cli/releases";

/** GitHub with one release, or none; `replace` changes a file of it, or removes it when undefined. */
export function githubReleases(
  version: string | undefined,
  replace: Record<string, string | undefined> = {},
) {
  const files: Record<string, string | undefined> = {
    "asc-darwin-arm64": "new asc-darwin-arm64",
    "aso-darwin-arm64": "new aso-darwin-arm64",
  };
  files.SHA256SUMS = Object.entries(files)
    .map(
      ([name, text]) =>
        `${new Bun.CryptoHasher("sha256").update(text!).digest("hex")}  ${name}\n`,
    )
    .join("");
  Object.assign(files, replace);
  return vi.fn<Fetch>(async (input) => {
    const url = String(input);
    if (url.startsWith(`${RELEASES}/latest?`)) {
      const location = version ? `${RELEASES}/tag/v${version}` : RELEASES;
      return new Response(null, { status: 302, headers: { location } });
    }
    const file = files[url.replace(`${RELEASES}/download/v${version}/`, "")];
    return new Response(file, { status: file === undefined ? 404 : 200 });
  });
}
