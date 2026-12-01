import type { APIService } from "../../api.service";
import type { QueryPage, QueryPageOptions, QueryReadTable } from "../../types";
import { RESPONSE_BUDGET_CHARS } from "../budget";

/** Rows on one page at most; past this, the SQL should aggregate. */
export const MAX_RESULT_ROWS = 500;
/** One cell's characters at most (a JSON or text column can be long); the rest is counted. */
export const MAX_CELL_CHARS = 2_000;
/** Room an answer keeps for its columns, notes and cursor besides the rows. */
const ANSWER_OVERHEAD_CHARS = 8_000;
/** How long one tool call follows a run that has no rows yet before it answers with a cursor. */
export const MAX_RUN_WAIT_MS = 4 * 60_000;

/**
 * Pages as the model reads them (CUS-79): at most MAX_RESULT_ROWS rows, and rows that fit the answer budget, cut by
 * the Partner API itself at a row it can go on from. Trino's own paging serves them: the next page never runs the
 * query again.
 */
export const PAGE_OPTIONS: QueryPageOptions = {
  pageSize: MAX_RESULT_ROWS,
  maxBytes: RESPONSE_BUDGET_CHARS - ANSWER_OVERHEAD_CHARS,
  maxWait: 30,
};

export interface PagedQueryResult {
  columns: { name: string; type: string | null }[];
  rows: (string | null)[][];
  /** The SaaS tables read and how; on the first page, when the answer has them. */
  tables?: QueryReadTable[];
  /** Rows on this page. */
  returnedRows: number;
  /** Where the next page is, for peaka_read_query_page; absent on the last page. */
  cursor?: string;
  /** The run has not produced rows yet; read the cursor again. */
  running?: true;
  truncatedCells?: number;
  note?: string;
}

/** The cursor of a nextUri: its run and page, all the Partner API needs to answer the next page. */
export const cursorOf = (nextUri: string): string | undefined => {
  try {
    const url = new URL(nextUri);
    const page = url.searchParams.get("page");
    const queryId = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    if (!page || !queryId) return undefined;
    return Buffer.from(JSON.stringify({ q: queryId, p: page })).toString("base64url");
  } catch {
    return undefined;
  }
};

/** The run and page a cursor names; null for anything else. */
export const parseCursor = (cursor: string): { queryId: string; page: string } | null => {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    return typeof value?.q === "string" && typeof value?.p === "string" ? { queryId: value.q, page: value.p } : null;
  } catch {
    return null;
  }
};

/**
 * Follows a run until it has rows or ends, up to MAX_RUN_WAIT_MS: the Partner API answers a run still working with
 * no rows and a nextUri, which is read again here rather than handed to the model.
 */
export const untilRows = async (svc: APIService, projectId: string, first: QueryPage): Promise<QueryPage> => {
  const started = Date.now();
  let page = first;
  while (!(page.data?.length) && page.nextUri && Date.now() - started < MAX_RUN_WAIT_MS) {
    const at = parseCursor(cursorOf(page.nextUri) ?? "");
    if (!at) break;
    page = await svc.readQueryPage(projectId, at.queryId, at.page, PAGE_OPTIONS);
  }
  return page;
};

const cut = (value: string | null): { value: string | null; cut: boolean } =>
  value !== null && value.length > MAX_CELL_CHARS
    ? { value: `${value.slice(0, MAX_CELL_CHARS)}… (+${value.length - MAX_CELL_CHARS} characters)`, cut: true }
    : { value, cut: false };

/**
 * A page for the model: each column's name and type once, rows as value arrays, long values cut. When more rows
 * follow, a cursor and a note saying how to read them, and not to generalise from this page alone.
 */
export const pageResult = (page: QueryPage): PagedQueryResult => {
  let truncatedCells = 0;
  const rows = (page.data ?? []).map((row) =>
    row.map((value) => {
      const shown = cut(value);
      if (shown.cut) truncatedCells += 1;
      return shown.value;
    })
  );
  const columns = (page.columns ?? []).map((column) => ({ name: column.columnName, type: column.dataType ?? null }));
  const cursor = page.nextUri ? cursorOf(page.nextUri) : undefined;
  const running = rows.length === 0 && cursor !== undefined;
  const live = (page.tables ?? []).filter((table) => table.cache === "live").map((table) => table.table);
  const preparing = (page.tables ?? []).filter((table) => table.cache === "preparing").map((table) => table.table);
  const notes = [
    live.length
      ? `${live.join(", ")} ${live.length > 1 ? "were" : "was"} read live from a SaaS source, and a live read may return only the first page of records: do not present the result as complete.`
      : "",
    preparing.length
      ? `The cache of ${preparing.join(", ")} has not finished its first sync, so it may be empty or partial.`
      : "",
    running
      ? "The query is still running and has no rows yet: call peaka_read_query_page with the cursor."
      : cursor
        ? `More rows follow. These ${rows.length} rows are not the whole result: aggregate in SQL (COUNT, SUM, GROUP BY) for totals, or call peaka_read_query_page with the cursor for the next page. Pages are read in order and within 5 minutes of each other; the query is not run again.`
        : "",
    truncatedCells ? `${truncatedCells} long values are cut to ${MAX_CELL_CHARS} characters.` : "",
  ].filter(Boolean);
  return {
    columns,
    rows,
    ...(page.tables?.length ? { tables: page.tables } : {}),
    returnedRows: rows.length,
    ...(cursor ? { cursor } : {}),
    ...(running ? { running: true as const } : {}),
    ...(truncatedCells ? { truncatedCells } : {}),
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
};
