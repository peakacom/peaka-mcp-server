import { z } from "zod";
import { resolveService } from "../../context";
import { PROJECT_ID_HINT } from "../shared";
import type { ToolRegister } from "../types";
import { handleToolError } from "../../error";
import type { StoredGoldenSql } from "../../types";

/** The stored row as the model needs it: its id, the question and the SQL. */
export const compactGoldenSql = (row: StoredGoldenSql) => ({
  id: row.id,
  question: row.metadata?.prompt ?? row.content,
  sql: row.metadata?.sql ?? "",
});

export const registerListGoldenSqlsTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_list_golden_sqls",
    description:
      `List every golden SQL (question/SQL pair) saved in the project, with its id.
    Use this when the user asks to see or list the golden SQLs. It reads the stored pairs as they are and
    does not need the project's embedding model, so it works when peaka_query_golden_sqls fails.
    To find the pairs closest to a question, use peaka_query_golden_sqls instead.

    ${PROJECT_ID_HINT}`,
    annotations: {
      title: "List Golden Sqls",
      openWorldHint: false,
      readOnlyHint: true,
      destructiveHint: false,
    },
    parameters: z.object({
      projectId: z.string().describe("The Peaka project ID to run against."),
    }),
    execute: async (args, { log, session }) => {
      try {
        const svc = resolveService(session);
        const { result } = await svc.listGoldenSqls(args.projectId);
        const goldenSqls = (result ?? []).map(compactGoldenSql);
        return {
          content: [{ type: "text", text: JSON.stringify({ count: goldenSqls.length, goldenSqls }) }],
        };
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_list_golden_sqls" });
      }
    },
  });
};
