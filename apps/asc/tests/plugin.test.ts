import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "bun:test";

const read = (file: string) =>
  JSON.parse(
    readFileSync(resolve(import.meta.dir, "../../..", file), "utf8"),
  ) as Record<string, unknown>;

describe("agent plugin", () => {
  it("has the same details in both manifests and the version of the tools", () => {
    const { $schema, ...portable } = read("plugin.json");
    expect($schema).toBeString();
    const { skills, ...claude } = read("skills/.claude-plugin/plugin.json");
    expect(skills).toEqual(["./asc", "./aso"]);
    expect(portable).toEqual(claude);
    expect(portable.version).toBe(read("package.json").version);
  });
});
