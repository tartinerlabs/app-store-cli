import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

const SCRIPT = resolve(import.meta.dir, "../../../install.sh");
const TOOLS = ["asc", "aso"];

let root: string;
let bin: string;
let release: string;

function executable(path: string, text: string) {
  writeFileSync(path, `#!/bin/sh\n${text}\n`);
  chmodSync(path, 0o755);
}

const sum = (tool: string) => {
  const file = `${tool}-darwin-arm64`;
  const hash = new Bun.CryptoHasher("sha256")
    .update(readFileSync(join(release, file)))
    .digest("hex");
  return `${hash}  ${file}\n`;
};

/** Runs install.sh with a home folder of its own, on what looks like an Apple silicon Mac. */
function install() {
  const { status, stderr } = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { HOME: root, PATH: `${join(root, "stubs")}:${process.env.PATH}` },
  });
  return { status, stderr };
}

const installed = (tool: string) => readFileSync(join(bin, tool), "utf8");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "asc-install-"));
  bin = join(root, ".local/bin");
  release = join(root, "release");
  const stubs = join(root, "stubs");
  for (const folder of [bin, release, stubs]) {
    mkdirSync(folder, { recursive: true });
  }
  executable(join(stubs, "uname"), "echo Darwin arm64");
  // Called as: curl -fsSL -o <file> <url>
  executable(join(stubs, "curl"), `cp "${release}/\${4##*/}" "$3"`);
  for (const tool of TOOLS) {
    executable(join(release, `${tool}-darwin-arm64`), `echo new ${tool}`);
    writeFileSync(join(bin, tool), `old ${tool}`);
  }
  writeFileSync(join(release, "SHA256SUMS"), TOOLS.map(sum).join(""));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function expectUntouched() {
  expect(readdirSync(bin).sort()).toEqual(TOOLS);
  for (const tool of TOOLS) expect(installed(tool)).toBe(`old ${tool}`);
}

describe("install.sh", () => {
  it("installs both tools and replaces a link, not the file behind it", () => {
    const built = join(root, "built");
    writeFileSync(built, "built");
    rmSync(join(bin, "asc"));
    symlinkSync(built, join(bin, "asc"));

    expect(install()).toEqual({ status: 0, stderr: "" });
    expect(readdirSync(bin).sort()).toEqual(TOOLS);
    for (const tool of TOOLS) expect(installed(tool)).toContain(`new ${tool}`);
    expect(readFileSync(built, "utf8")).toBe("built");
  });

  it("installs nothing unless both tools have a matching checksum", () => {
    const wrong = `${"0".repeat(64)}  aso-darwin-arm64\n`;
    for (const sums of ["", sum("asc"), sum("aso"), sum("asc") + wrong]) {
      writeFileSync(join(release, "SHA256SUMS"), sums);
      const { status, stderr } = install();
      expect(status).toBe(1);
      expect(stderr).toContain("does not match its checksum");
      expectUntouched();
    }
  });

  it("installs nothing when a download fails", () => {
    rmSync(join(release, "aso-darwin-arm64"));
    const { status, stderr } = install();
    expect(status).toBe(1);
    expect(stderr).toContain("could not download aso-darwin-arm64");
    expectUntouched();
  });

  it("replaces asc last, so asc update can finish a stopped install", () => {
    executable(
      join(root, "stubs/mv"),
      'case "$3" in */asc) exit 1 ;; *) exec /bin/mv "$@" ;; esac',
    );
    expect(install().status).toBe(1);
    expect(installed("aso")).toContain("new aso");
    expect(installed("asc")).toBe("old asc");
  });
});
