import { z } from "zod";
import { resolveService } from "../../context";
import { PROJECT_ID_HINT } from "../shared";
import type { ToolRegister } from "../types";
import { handleToolError } from "../../error";
import { pageLimits, pageParameters, pageResult, parseCursor, untilRows } from "./queryResult";

/**
 * The next page of a query run (CUS-79): the cursor an answer of peaka_execute_sql_query, peaka_execute_query or this
 * tool gave. Pages come from Trino's own paging through the Partner API, so the query is not run again.
 */
export const registerReadQueryPageTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_read_query_page",
    description:
      `Reads the next page of a query result: pass the cursor of the last answer of peaka_execute_sql_query, peaka_execute_query or this tool. The answer has the same shape and takes the same pageSize and maxChars; the last page has no cursor. Pages are read in order and within 5 minutes of each other; an older cursor, or one read after that, is gone (run the query again). The query is not run again for a page. Prefer aggregating in SQL to reading many pages.

    ${PROJECT_ID_HINT}`,
    annotations: {
      title: "Read Query Page",
      readOnlyHint: true,
      openWorldHint: true,
      destructiveHint: false,
    },
    parameters: z.object({
      projectId: z.string().describe("The Peaka project ID the query ran in."),
      cursor: z.string().describe("The cursor of the last answer."),
      ...pageParameters,
    }),
    execute: async (args, { log, session }) => {
      try {
        const at = parseCursor(args.cursor);
        if (!at) {
          return {
            content: [{ type: "text", text: JSON.stringify({ error: "INVALID_CURSOR", detail: "Pass the cursor of the last answer as it is." }) }],
            isError: true,
          };
        }
        const svc = resolveService(session);
        const limits = pageLimits(session, args);
        const started = Date.now();
        const first = await svc.readQueryPage(args.projectId, at.queryId, at.page, limits.options);
        const page = await untilRows(svc, args.projectId, first, limits.options, limits.waitMs, started);
        return { content: [{ type: "text", text: JSON.stringify(pageResult(page, limits)) }] };
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_read_query_page" });
      }
    },
  });
};
