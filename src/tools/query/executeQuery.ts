import { z } from "zod";
import { resolveService } from "../../context";
import { PROJECT_ID_HINT } from "../shared";
import type { ToolRegister } from "../types";
import { handleToolError } from "../../error";
import { PAGE_OPTIONS, pageResult, untilRows } from "./queryResult";

export const registerExecuteQueryTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_execute_query",
    description:
      `Execute a saved query by its ID in the Peaka project. Use peaka_list_queries to find available query IDs. The answer is { columns, rows, returnedRows } with up to 500 rows that fit one answer; when more rows follow it has a cursor for peaka_read_query_page (the query is not run again).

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
    }),
    execute: async (args, { log, session }) => {
      try {
        const svc = resolveService(session);
        const first = await svc.executeQueryAsync(args.projectId, { id: args.queryId }, PAGE_OPTIONS);
        const page = await untilRows(svc, args.projectId, first);
        return {
          content: [{ type: "text", text: JSON.stringify(pageResult(page)) }],
        };
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_execute_query" });
      }
    },
  });
};
