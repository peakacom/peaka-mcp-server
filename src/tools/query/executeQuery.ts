import { z } from "zod";
import { resolveService } from "../../context";
import { PROJECT_ID_HINT } from "../shared";
import type { ToolRegister } from "../types";
import { handleToolError } from "../../error";
import { pageLimits, pageParameters, pageResult, untilRows } from "./queryResult";

export const registerExecuteQueryTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_execute_query",
    description:
      `Execute a saved query by its ID in the Peaka project. Use peaka_list_queries to find available query IDs. The answer is { columns, rows, returnedRows } with up to pageSize rows (500 by default) that fit one answer (40,000 characters unless the connection allows more; maxChars asks for less); when more rows follow it has a cursor for peaka_read_query_page (the query is not run again).

    ${PROJECT_ID_HINT}`,
    annotations: {
      title: "Execute Query",
      readOnlyHint: true,
      openWorldHint: true,
      destructiveHint: false,
    },
    parameters: z.object({
      projectId: z.string().describe("The Peaka project ID to run against."),
      queryId: z.string(),
      ...pageParameters,
    }),
    execute: async (args, { log, session }) => {
      try {
        const svc = resolveService(session);
        const limits = pageLimits(session, args);
        const started = Date.now();
        const first = await svc.executeQueryAsync(args.projectId, { id: args.queryId }, limits.options);
        const page = await untilRows(svc, args.projectId, first, limits.options, limits.waitMs, started);
        return {
          content: [{ type: "text", text: JSON.stringify(pageResult(page, limits)) }],
        };
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_execute_query" });
      }
    },
  });
};
