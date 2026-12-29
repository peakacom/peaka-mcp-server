import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as groups from "./index";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

// A tool added without its README entry or its line in the MCP bundle's manifest goes unnoticed otherwise.
describe("tool documentation", () => {
  const names: string[] = [];
  const server = { addTool: (tool: { name: string }) => names.push(tool.name) };
  for (const register of Object.values(groups)) {
    if (typeof register === "function") (register as (s: unknown) => void)(server);
  }

  it("names every tool in the README and the manifest, and no tool that is gone", () => {
    expect(names.length).toBeGreaterThan(40);
    const tools = [...new Set(names)].sort();
    const listed = (JSON.parse(read("manifest.json")).tools as { name: string }[]).map((tool) => tool.name);
    expect([...listed].sort()).toEqual(tools);
    const readme = read("README.md");
    expect(tools.filter((name) => !readme.includes(`\`${name}\``))).toEqual([]);
  });
});
