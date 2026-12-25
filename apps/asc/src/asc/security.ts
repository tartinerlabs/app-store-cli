import { LocalCommandError } from "../utils/errors.ts";

const SECURITY = "/usr/bin/security";

/** Quotes one argument for `security -i`, which reads backslash escapes inside double quotes. */
function quote(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * Runs one macOS `security` subcommand through `security -i`, so passwords
 * travel on stdin instead of the command line where `ps` would show them.
 * Each call is its own process, because `security -i` carries on after a
 * failed command. `secrets` are blanked out of any error message.
 */
export async function runSecurity(
  args: string[],
  secrets: string[] = [],
): Promise<string> {
  if (args.some((arg) => /[\r\n\0]/.test(arg))) {
    throw new LocalCommandError(
      `security ${args[0]} was not run: an argument contains a line break.`,
    );
  }
  let result: [stdout: string, stderr: string, code: number];
  try {
    const child = Bun.spawn([SECURITY, "-i"], {
      stdin: Buffer.from(`${args.map(quote).join(" ")}\n`),
      stdout: "pipe",
      stderr: "pipe",
    });
    result = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
  } catch {
    throw new LocalCommandError(`Could not run ${SECURITY}.`);
  }
  const [stdout, stderr, code] = result;
  if (code === 0) return stdout;
  let detail = stderr.trim();
  for (const secret of secrets) {
    if (secret) detail = detail.replaceAll(secret, "***");
  }
  throw new LocalCommandError(
    `security ${args[0]} failed${detail ? `: ${detail.slice(0, 300)}` : "."}`,
  );
}
