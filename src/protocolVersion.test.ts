import { describe, expect, it } from "vitest";
import { SUPPORTED_PROTOCOL_VERSIONS as SDK_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import {
  SUPPORTED_PROTOCOL_VERSIONS,
  unsupportedProtocolVersionLog,
} from "./protocolVersion";

describe("unsupportedProtocolVersionLog", () => {
  it("matches the bundled SDK's supported versions", () => {
    expect([...SUPPORTED_PROTOCOL_VERSIONS]).toEqual(SDK_VERSIONS);
  });

  it("is silent without the header or with a supported version", () => {
    expect(unsupportedProtocolVersionLog("POST", {})).toBeUndefined();
    expect(
      unsupportedProtocolVersionLog("POST", { "mcp-protocol-version": "2025-06-18" }),
    ).toBeUndefined();
  });

  it("logs an unsupported version with the client's user agent", () => {
    const line = unsupportedProtocolVersionLog("POST", {
      "mcp-protocol-version": "2026-07-28",
      "user-agent": "claude-code/3.1",
      authorization: "Bearer secret-token",
    });
    expect(line).toBe(
      '[protocol] unsupported version="2026-07-28" method=POST user_agent="claude-code/3.1" authorized=yes',
    );
    expect(line).not.toContain("secret-token");
  });

  it("neutralises control characters and quotes", () => {
    const line = unsupportedProtocolVersionLog("POST", {
      "mcp-protocol-version": "x\"\nforged",
      "user-agent": undefined,
    });
    expect(line).toBe('[protocol] unsupported version="x  forged" method=POST user_agent="" authorized=no');
  });
});
