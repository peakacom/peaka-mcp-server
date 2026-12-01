import type { IncomingHttpHeaders } from "http";
import { jwtVerify, decodeJwt, type JWTPayload, type JWTVerifyGetKey } from "jose";
import type { PeakaSession } from "./types";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_SECONDS } from "./constants";
import { answerCharsFrom } from "./answerBudget";

export type TokenErrorKind = "invalid_token" | "insufficient_scope";

/**
 * Read-only opt-in via the `readonly` query parameter on the MCP endpoint
 * (e.g. `/mcp?readonly=true`). Present-and-truthy (`true`, `1`, or bare
 * `?readonly`) turns it on; anything else, including `readonly=false` and an
 * absent param, leaves the connection at full access. Caller-asserted and
 * strictly subtractive — it only ever hides write tools.
 */
function isReadonlyRequest(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const value = new URL(url, "http://localhost").searchParams.get("readonly");
    return value === "true" || value === "1" || value === "";
  } catch {
    return false;
  }
}

/**
 * Per-connection request timeout from the `timeoutSeconds` query parameter on
 * the MCP endpoint (e.g. `/mcp?timeoutSeconds=120`), returned in ms. Lets a
 * slow or on-prem deployment be tuned from the URL without a rebuild. Falls
 * back to {@link DEFAULT_TIMEOUT_MS} when absent, invalid (non-numeric, zero,
 * or negative), or above {@link MAX_TIMEOUT_SECONDS}.
 */
function timeoutMsFromRequest(url: string | undefined): number {
  if (!url) return DEFAULT_TIMEOUT_MS;
  try {
    const raw = new URL(url, "http://localhost").searchParams.get(
      "timeoutSeconds"
    );
    if (!raw) return DEFAULT_TIMEOUT_MS;
    const seconds = Number(raw);
    return Number.isFinite(seconds) &&
      seconds > 0 &&
      seconds <= MAX_TIMEOUT_SECONDS
      ? seconds * 1000
      : DEFAULT_TIMEOUT_MS;
  } catch {
    return DEFAULT_TIMEOUT_MS;
  }
}

/**
 * Raised by {@link verifyAccessToken} when a token fails validation. `kind`
 * maps to the OAuth `WWW-Authenticate` error and the HTTP status the transport
 * should return (401 for `invalid_token`, 403 for `insufficient_scope`).
 *
 * `code`/`claim` carry the underlying jose failure so the caller can log
 * precisely which check failed (e.g. code=ERR_JWT_CLAIM_VALIDATION_FAILED,
 * claim="iss"/"aud"; code=ERR_JWT_EXPIRED; code=ERR_JWS_SIGNATURE_VERIFICATION_FAILED).
 */
export class TokenError extends Error {
  readonly kind: TokenErrorKind;
  readonly description: string;
  readonly code?: string;
  readonly claim?: string;

  constructor(
    kind: TokenErrorKind,
    description: string,
    detail?: { code?: string; claim?: string },
  ) {
    super(description);
    this.name = "TokenError";
    this.kind = kind;
    this.description = description;
    this.code = detail?.code;
    this.claim = detail?.claim;
  }
}

export interface AuthConfig {
  issuer: string;
  jwksUri: string;
  /** Any one of these satisfies the scope gate (a token for Peaka data access). */
  requiredScopes: string[];
  /**
   * Expected audience (the MCP resource). Optional and OFF by default: the
   * Peaka OAuth server currently sets `aud` to the client_id rather than the
   * resource (see DEV-3849), so enabling this would reject every real token.
   * Set OAUTH_RESOURCE only once the authorization server binds `aud` to the
   * resource, then the confused-deputy check turns on automatically.
   */
  audience?: string;
}

/** Reads and validates the OAuth config from the environment. Fails fast. */
export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const issuer = env.OAUTH_ISSUER;
  const jwksUri = env.OAUTH_JWKS_URI;
  if (!issuer) {
    throw new Error("OAUTH_ISSUER is not set in the environment");
  }
  if (!jwksUri) {
    throw new Error("OAUTH_JWKS_URI is not set in the environment");
  }
  return {
    issuer,
    jwksUri,
    // OAUTH_REQUIRED_SCOPE picks the coarse scope(s); the fine-grained
    // catalog's universal base is always accepted besides them, because every
    // project-restricted token carries project:read and no deployment should
    // have to learn that through an env change (DEV-4237).
    requiredScopes: [
      ...(env.OAUTH_REQUIRED_SCOPE || "user_access").split(/[\s,]+/).filter(Boolean),
      "project:read",
    ],
    audience: env.OAUTH_RESOURCE || undefined,
  };
}

/** Normalizes the scope claim, tolerating both a space-delimited `scope`
 * string and a `scope`/`scp` array (Peaka emits an array). */
function extractScopes(payload: JWTPayload): string[] {
  const raw =
    (payload as Record<string, unknown>).scope ??
    (payload as Record<string, unknown>).scp;
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") return raw.split(" ").filter(Boolean);
  return [];
}

/**
 * Verifies a bearer access token against the authorization server's JWKS.
 * Pure and side-effect free so it can be unit tested with an injected key set.
 * Throws {@link TokenError} on any failure; returns the session on success.
 */
export async function verifyAccessToken(
  token: string,
  config: AuthConfig,
  keySet: JWTVerifyGetKey,
): Promise<PeakaSession> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, keySet, {
      issuer: config.issuer,
      algorithms: ["RS256"],
      ...(config.audience ? { audience: config.audience } : {}),
    }));
  } catch (err) {
    const e = err as { code?: unknown; claim?: unknown; message?: unknown };
    throw new TokenError(
      "invalid_token",
      typeof e?.message === "string" ? e.message : "Token verification failed",
      {
        code: typeof e?.code === "string" ? e.code : undefined,
        claim: typeof e?.claim === "string" ? e.claim : undefined,
      },
    );
  }

  const scopes = extractScopes(payload);
  if (!config.requiredScopes.some((scope) => scopes.includes(scope))) {
    throw new TokenError(
      "insufficient_scope",
      `Token is missing a required scope (any of: ${config.requiredScopes.join(", ")})`,
    );
  }

  return {
    accessToken: token,
    subject: typeof payload.sub === "string" ? payload.sub : undefined,
    scopes,
    claims: payload,
  };
}

/** Header values may be `string | string[]`; take the first, before any comma. */
function firstHeader(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.split(",")[0].trim();
}

/**
 * Builds the OAuth protected-resource metadata URL on the MCP server's own
 * origin, derived from the (proxy-)forwarded request host.
 *
 * A request that arrived on the project-preselected form (/p/{projectId}/mcp,
 * rewritten by the front proxy, which states the original path in its own
 * header — client-sent values never survive it) gets the RFC 9728
 * path-inserted metadata URL, so discovery hands the client the per-project
 * resource and the consent screen preselects that project (DEV-4244).
 */
export function resourceMetadataUrl(headers: IncomingHttpHeaders): string {
  const proto = firstHeader(headers["x-forwarded-proto"]);
  const host = firstHeader(headers["x-forwarded-host"]) ?? headers.host;
  if (!host) {
    throw new Error("Cannot determine request host for OAuth metadata");
  }
  const forwardedPath = firstHeader(headers["x-peaka-forwarded-path"]);
  const projectPath =
    forwardedPath && /^\/p\/[A-Za-z0-9_-]+\/mcp$/.test(forwardedPath)
      ? forwardedPath
      : "";
  return new URL(
    `/.well-known/oauth-protected-resource${projectPath}`,
    `${proto ?? "https"}://${host}`,
  ).toString();
}

/** Strips characters that would break a quoted `WWW-Authenticate` value. */
function sanitize(value: string): string {
  return value.replace(/["\r\n]/g, " ").trim();
}

interface Challenge {
  status: number;
  error?: string;
  description: string;
  resourceMetadata: string;
  scope?: string;
}

/** Constructs the 401/403 `Response` carrying the `WWW-Authenticate` challenge. */
export function buildChallenge(c: Challenge): Response {
  const params: string[] = [];
  if (c.error) {
    params.push(`error="${c.error}"`);
    params.push(`error_description="${sanitize(c.description)}"`);
  }
  if (c.scope) params.push(`scope="${c.scope}"`);
  params.push(`resource_metadata="${c.resourceMetadata}"`);

  return new Response(
    JSON.stringify({
      error: c.error ?? "unauthorized",
      error_description: c.description,
    }),
    {
      status: c.status,
      statusText: c.status === 403 ? "Forbidden" : "Unauthorized",
      headers: {
        "WWW-Authenticate": `Bearer ${params.join(", ")}`,
        "Content-Type": "application/json",
      },
    },
  );
}

/** Makes a value safe to embed in a single log line: no control chars, bounded. */
function logSafe(value: unknown): string {
  return String(value ?? "").replace(/[\r\n\t]/g, " ").slice(0, 256);
}

/**
 * Decodes (WITHOUT verifying) only the identifier claims we log for diagnostics.
 * Never returns `sub`/`email`/`jti` or the token itself.
 */
function presentedIdentifiers(token: string): { iss: string; aud: string; scope: string } {
  try {
    const p = decodeJwt(token);
    return {
      iss: logSafe(p.iss),
      aud: logSafe(Array.isArray(p.aud) ? p.aud.join(",") : p.aud),
      scope: logSafe(extractScopes(p).join(" ")),
    };
  } catch {
    return { iss: "", aud: "", scope: "" };
  }
}

/** The connection's answer size from the `maxAnswerChars` query parameter on the MCP endpoint (CUS-79). */
function answerCharsFromRequest(url: string | undefined): number {
  if (!url) return answerCharsFrom(undefined);
  try {
    return answerCharsFrom(new URL(url, "http://localhost").searchParams.get("maxAnswerChars") ?? undefined);
  } catch {
    return answerCharsFrom(undefined);
  }
}

/**
 * Builds the fastmcp `authenticate` handler: rejects missing/invalid tokens
 * with a transport-level 401 and insufficient-scope with a 403, before any
 * tool or the Partner API is ever reached.
 *
 * Every rejection is logged (stderr, `[auth]`-prefixed) with the specific
 * failure — for `invalid_token`, the jose code/claim plus the expected vs
 * presented `iss`/`aud` so config mismatches (e.g. an issuer with/without an
 * explicit `:443` port) are obvious. The bearer token is never logged.
 */
export function createAuthenticator(config: AuthConfig, keySet: JWTVerifyGetKey) {
  return async (request: {
    headers: IncomingHttpHeaders;
    url?: string;
  }): Promise<PeakaSession> => {
    const resourceMetadata = resourceMetadataUrl(request.headers);
    const readonly = isReadonlyRequest(request.url);
    const timeoutMs = timeoutMsFromRequest(request.url);
    const answerChars = answerCharsFromRequest(request.url);
    const host = logSafe(
      firstHeader(request.headers["x-forwarded-host"]) ?? request.headers.host,
    );
    const authHeader = request.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) {
      // A missing token is expected traffic (discovery, unauthenticated scans),
      // not an auth failure worth logging; only presented-but-rejected tokens are.
      throw buildChallenge({
        status: 401,
        description: "Missing Bearer token",
        resourceMetadata,
      });
    }

    const token = authHeader.slice(7);
    try {
      const session = await verifyAccessToken(token, config, keySet);
      return { ...session, readonly, timeoutMs, answerChars };
    } catch (err) {
      if (err instanceof TokenError) {
        const presented = presentedIdentifiers(token);
        if (err.kind === "insufficient_scope") {
          console.warn(
            `[auth] 403 insufficient_scope required="${logSafe(config.requiredScopes.join(" "))}" ` +
              `presented_scope="${presented.scope}" host=${host}`,
          );
          throw buildChallenge({
            status: 403,
            error: "insufficient_scope",
            description: err.description,
            resourceMetadata,
            scope: config.requiredScopes.join(" "),
          });
        }
        console.warn(
          `[auth] 401 invalid_token code=${logSafe(err.code ?? "n/a")} ` +
            `claim=${logSafe(err.claim ?? "n/a")} reason="${logSafe(err.description)}" ` +
            `expected_iss="${logSafe(config.issuer)}" presented_iss="${presented.iss}" ` +
            `expected_aud="${logSafe(config.audience ?? "(unchecked)")}" presented_aud="${presented.aud}" ` +
            `host=${host}`,
        );
        throw buildChallenge({
          status: 401,
          error: "invalid_token",
          description: err.description,
          resourceMetadata,
        });
      }
      throw err;
    }
  };
}
