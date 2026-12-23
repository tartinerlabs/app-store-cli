import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { createProgram } from "../src/cli.ts";
import {
  CHECKOUT,
  type StepRunner,
  updateCheckout,
} from "../src/commands/update.ts";
import { CredentialsError, LocalCommandError } from "../src/utils/errors.ts";

async function run(args: string[], runStep: StepRunner) {
  let stderr = "";
  // asc update must not ask for an App Store Connect key.
  const program = createProgram(
    () => {
      throw new CredentialsError("no key");
    },
    { runStep },
  );
  const all = (command: Command): Command[] => [
    command,
    ...command.commands.flatMap(all),
  ];
  for (const command of all(program)) {
    command.exitOverride().configureOutput({
      writeErr: (text) => {
        stderr += text;
      },
    });
  }
  const exitCode = await program
    .parseAsync(args, { from: "user" })
    .then(() => 0)
    .catch((error: { exitCode?: number }) => error.exitCode ?? 1);
  const stdout = vi
    .mocked(console.log)
    .mock.calls.map(([text]) => text)
    .join("\n");
  return { exitCode, stdout, stderr };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("asc update", () => {
  it("finds the repository root", () => {
    expect(existsSync(join(CHECKOUT, "bun.lock"))).toBe(true);
  });

  it("refuses to run anywhere but its checkout", async () => {
    const runStep = vi.fn<StepRunner>();
    for (const dryRun of [false, true]) {
      await expect(
        updateCheckout({ dryRun }, runStep, tmpdir()),
      ).rejects.toBeInstanceOf(LocalCommandError);
    }
    expect(runStep).not.toHaveBeenCalled();
  });

  it("finds the checkout of a compiled binary through a link, not from a copy", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "asc-binary-")));
    try {
      const checkout = join(root, "checkout");
      const binary = join(checkout, "apps/asc/dist/asc");
      // The real build script, writing here so the installed binary is left alone.
      execFileSync(process.execPath, ["run", "build", `--outfile=${binary}`], {
        cwd: join(CHECKOUT, "apps/asc"),
        stdio: "pipe",
      });
      await mkdir(join(checkout, "apps/asc/src/commands"), { recursive: true });
      await writeFile(join(checkout, "apps/asc/src/commands/update.ts"), "");
      const bin = join(root, "bin");
      await mkdir(bin);
      await symlink(binary, join(bin, "asc"));
      await copyFile(binary, join(bin, "copy"));
      const update = (name: string) =>
        spawnSync(join(bin, name), ["update", "--dry-run"], {
          cwd: root,
          encoding: "utf8",
        });

      const linked = update("asc");
      expect(linked.status).toBe(0);
      expect(JSON.parse(linked.stdout)).toMatchObject({
        dryRun: true,
        checkout,
      });

      const copied = update("copy");
      expect(copied.status).toBe(1);
      expect(copied.stderr).toContain("Link to the binary there");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("only prints the steps with --dry-run", async () => {
    const runStep = vi.fn<StepRunner>();
    const { exitCode, stdout, stderr } = await run(
      ["update", "--dry-run"],
      runStep,
    );
    expect(exitCode).toBe(0);
    expect(runStep).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toEqual({
      dryRun: true,
      checkout: CHECKOUT,
      steps: [
        "git pull --ff-only",
        "bun install --frozen-lockfile",
        "bun run build",
      ],
    });
    expect(stderr).toContain("Dry run");
  });

  it("pulls, installs and builds in the checkout", async () => {
    const runStep = vi.fn<StepRunner>(async () => {});
    const { exitCode, stdout } = await run(["update"], runStep);
    expect(exitCode).toBe(0);
    expect(runStep.mock.calls).toEqual([
      ["git", ["pull", "--ff-only"], CHECKOUT],
      ["bun", ["install", "--frozen-lockfile"], CHECKOUT],
      ["bun", ["run", "build"], CHECKOUT],
    ]);
    expect(JSON.parse(stdout).dryRun).toBe(false);
  });

  it("stops at the first failing step", async () => {
    const runStep = vi.fn<StepRunner>(async (command) => {
      if (command === "git") {
        throw new LocalCommandError("git pull --ff-only failed.");
      }
    });
    const { exitCode, stderr } = await run(["update"], runStep);
    expect(exitCode).toBe(1);
    expect(runStep).toHaveBeenCalledTimes(1);
    expect(stderr).toContain("[unavailable] git pull --ff-only failed.");
  });
});
