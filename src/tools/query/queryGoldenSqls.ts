import { z } from "zod";
import { resolveService } from "../../context";
import { PROJECT_ID_HINT } from "../shared";
import type { ToolRegister } from "../types";
import { handleToolError } from "../../error";

export const registerQueryGoldenSqlsTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_query_golden_sqls",
    description:
      `Query question/sql pairs from Peaka's golden sql vector store.
    If you find an existing query matching the user's question, just use it.
    Otherwise use the other tools to figure out the tables and write the query.
    This search uses the project's embedding model; to list or show all golden SQLs, use peaka_list_golden_sqls.

    ${PROJECT_ID_HINT}`,
    annotations: {
      title: "Query Golden Sqls",
      openWorldHint: false,
      readOnlyHint: true,
      destructiveHint: false,
    },
    parameters: z.object({
      projectId: z.string().describe("The Peaka project ID to run against."),
      query: z.string(),
    }),
    execute: async (args, { log, session }) => {
      try {
        const svc = resolveService(session);
        const result = await svc.queryForGoldenSqls(args.projectId, args.query);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_query_golden_sqls" });
      }
    },
  });
};
