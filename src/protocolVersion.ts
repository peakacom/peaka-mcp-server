import type { IncomingHttpHeaders } from "http";

/**
 * Protocol versions the bundled MCP SDK accepts in the `MCP-Protocol-Version`
 * header (its SUPPORTED_PROTOCOL_VERSIONS). Kept as a copy rather than an
 * import because the SDK is only a transitive dependency (through fastmcp);
 * protocolVersion.test.ts fails when the two drift apart.
 */
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
] as const;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function logSafe(value: unknown): string {
  return String(value ?? "").replace(/[\r\n\t"]/g, " ").slice(0, 256);
}

/**
 * The log line for a request whose `MCP-Protocol-Version` the SDK will reject
 * (400 "Unsupported protocol version"), or undefined when the header is absent
 * or supported. Identifies the client by User-Agent so we can tell which
 * clients send versions we do not speak yet and whether they fall back to
 * `initialize` afterwards (DEV-4381). Never includes the Authorization header.
 */
export function unsupportedProtocolVersionLog(
  method: string | undefined,
  headers: IncomingHttpHeaders,
): string | undefined {
  const version = first(headers["mcp-protocol-version"]);
  if (
    version === undefined ||
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version)
  ) {
    return undefined;
  }
  return (
    `[protocol] unsupported version="${logSafe(version)}" method=${logSafe(method)} ` +
    `user_agent="${logSafe(first(headers["user-agent"]))}" ` +
    `authorized=${headers.authorization ? "yes" : "no"}`
  );
}
