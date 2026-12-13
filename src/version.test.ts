import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PEAKA_MCP_VERSION } from "./constants";

const readJson = (file: string) =>
  JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));

// The npm package, the MCP bundle and the version the server reports must agree;
// the Drone npm-publish step also checks package.json against the release tag.
describe("version", () => {
  it("is the same in package.json, manifest.json and constants.ts", () => {
    expect(readJson("package.json").version).toBe(PEAKA_MCP_VERSION);
    expect(readJson("manifest.json").version).toBe(PEAKA_MCP_VERSION);
  });
});
