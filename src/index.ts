#!/usr/bin/env node
import { FastMCP } from "fastmcp";
import { createRemoteJWKSet } from "jose";
import "dotenv/config";
import { PEAKA_SQL_RULE_SET, PEAKA_ARTIFACT_TEMPLATE, DEFAULT_PORT, PEAKA_MCP_VERSION, PEAKA_SERVER_INSTRUCTIONS } from "./constants";
import type { PeakaSession } from "./types";
import { getMode } from "./context";
import { budgetedServer } from "./tools/budget";
import { loadAuthConfig, createAuthenticator } from "./auth";
import { startFrontProxy } from "./projectPath";
import {
  registerQueryTools,
  registerMetadataTools,
  registerCacheTools,
  registerListTools,
  registerTableTools,
  registerConnectionTools,
  registerSemanticTools,
} from "./tools";

const mode = getMode();

const authenticate =
  mode === "httpStream"
    ? (() => {
        const config = loadAuthConfig();
        const jwks = createRemoteJWKSet(new URL(config.jwksUri));
        return createAuthenticator(config, jwks);
      })()
    : undefined;

const server = new FastMCP<PeakaSession>({
  name: "Peaka",
  version: PEAKA_MCP_VERSION,
  instructions: PEAKA_SERVER_INSTRUCTIONS,
  // No tool uses roots. Left on, fastmcp sends roots/list after initialize to
  // any client advertising roots.listChanged; over stateless HTTP there is no
  // stream to deliver it on, so it only ever times out (DEV-4381).
  roots: { enabled: false },
  ...(mode === "httpStream" && {
    authenticate,
    health: {
      enabled: true,
    },
  }),
});

// Every tool answer within the response budget (DEV-4186).
const tools = budgetedServer(server);
registerQueryTools(tools);
registerMetadataTools(tools);
registerCacheTools(tools);
registerListTools(tools);
registerTableTools(tools);
registerConnectionTools(tools);
registerSemanticTools(tools);

server.addResource({
  uri: "file:///peaka_sql_query_rule_set.txt",
  name: "peaka_sql_query_rule_set",
  description:
    "Peaka SQL Query Rule Set is guidelines for writing sql queries for Peaka.",
  mimeType: "text/plain",
  async load() {
    return {
      text: PEAKA_SQL_RULE_SET,
    };
  },
});

server.addResource({
  uri: "file:///peaka_artifact_template.txt",
  name: "peaka_artifact_template",
  description:
    "Style guide and HTML template for generating visual reports, dashboards, and artifacts from Peaka query results.",
  mimeType: "text/plain",
  async load() {
    return {
      text: PEAKA_ARTIFACT_TEMPLATE,
    };
  },
});

const onStartError = (error: unknown) => {
  console.error("Failed to start Peaka MCP server: ", error);
  process.exit(1);
};

if (mode === "httpStream") {
  // fastmcp matches its stream endpoint path exactly, so it listens on the
  // loopback and the front proxy owns the public port: it rewrites the
  // project-preselected form /p/{projectId}/mcp to /mcp (DEV-4244) and passes
  // everything else through.
  const publicPort = process.env.PORT ? Number(process.env.PORT) : DEFAULT_PORT;
  const internalPort = publicPort + 1;
  server
    .start({
      transportType: "httpStream",
      httpStream: {
        port: internalPort,
        stateless: true,
        host: "127.0.0.1",
      },
    })
    .then(() =>
      startFrontProxy({ publicPort, publicHost: "0.0.0.0", internalPort }),
    )
    .catch(onStartError);
} else {
  server.start({ transportType: "stdio" }).catch(onStartError);
}
