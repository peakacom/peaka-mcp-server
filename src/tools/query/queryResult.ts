import { z } from "zod";
import type { APIService } from "../../api.service";
import type { PeakaSession, QueryGovernance, QueryPage, QueryPageOptions, QueryReadTable } from "../../types";
import { DEFAULT_ANSWER_CHARS, DEFAULT_TIMEOUT_MS, MAX_ANSWER_CHARS } from "../../constants";
import { answerCharsOf } from "../../answerBudget";

/** Rows on one page unless the call asks for another size; past this, the SQL should aggregate. */
export const MAX_RESULT_ROWS = 500;
/** The most rows a call may ask for on one page (the Partner API's own limit). */
export const MAX_PAGE_SIZE = 10_000;
/** One cell's characters at most on a connection of the default size (a JSON or text column can be long). */
export const MAX_CELL_CHARS = 2_000;
/** The shortest a cell is cut to so that a single row still fits its answer. */
const MIN_CELL_CHARS = 50;
/** Room an answer keeps for its columns, notes and cursor besides the rows. */
const ANSWER_OVERHEAD_CHARS = 8_000;
/**
 * Room left between the last wait for rows and the connection's timeout (timeoutSeconds, 60 s by default, which is also
 * the MCP SDK's own request timeout): a run still without rows is answered with its cursor before the client gives up on
 * the call, which would lose the cursor.
 */
const WAIT_MARGIN_MS = 10_000;
/** The longest one Partner API call waits for rows (its maxWait). */
const MAX_CALL_WAIT_SECONDS = 30;

/** The page size parameters the query tools take (CUS-79). */
export const pageParameters = {
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .optional()
    .describe(`Rows on one answer, 1 to ${MAX_PAGE_SIZE.toLocaleString("en-US")} (default ${MAX_RESULT_ROWS}). Fewer come when they would pass maxChars.`),
  maxChars: z
    .number()
    .int()
    .min(ANSWER_OVERHEAD_CHARS + 2_000)
    .max(MAX_ANSWER_CHARS)
    .optional()
    .describe(
      `The largest answer in characters, up to this connection's limit (${DEFAULT_ANSWER_CHARS.toLocaleString("en-US")} unless the MCP URL sets maxAnswerChars); a larger value is held to the limit.`
    ),
};

/** How large one answer of a query tool may be, and what it asks the Partner API for. */
export interface PageLimits {
  /** Characters the whole answer may have. */
  answerChars: number;
  /** Characters a value may have before it is cut; null when values are not cut. */
  cellChars: number | null;
  /** How long one tool call waits for a run's first rows before answering with its cursor. */
  waitMs: number;
  options: QueryPageOptions;
}

/**
 * A call's page limits (CUS-79): the connection's answer size (maxAnswerChars on the MCP URL, 40,000 by default), or
 * less when the call asks with maxChars; pageSize rows (500 by default). The Partner API cuts the page at a row it can go
 * on from, at about the answer's size less room for its columns and notes. A value is cut at 2,000 characters on a
 * connection of the default size; on a larger one only when a single row would not fit otherwise.
 */
export const pageLimits = (session: PeakaSession | undefined, args: { pageSize?: number; maxChars?: number } = {}): PageLimits => {
  const connection = answerCharsOf(session);
  const answerChars = Math.min(args.maxChars ?? connection, connection);
  const waitMs = Math.max(5_000, (session?.timeoutMs ?? DEFAULT_TIMEOUT_MS) - WAIT_MARGIN_MS);
  return {
    answerChars,
    cellChars: answerChars <= DEFAULT_ANSWER_CHARS ? MAX_CELL_CHARS : null,
    waitMs,
    options: {
      pageSize: args.pageSize ?? MAX_RESULT_ROWS,
      maxBytes: Math.max(1_024, answerChars - ANSWER_OVERHEAD_CHARS),
      maxWait: Math.min(MAX_CALL_WAIT_SECONDS, Math.floor(waitMs / 1000)),
    },
  };
};

/** The limits of a connection of the default size with no page parameters. */
export const PAGE_OPTIONS: QueryPageOptions = pageLimits(undefined).options;

export interface PagedQueryResult {
  columns: { name: string; type: string | null }[];
  rows: (string | null)[][];
  /** The SaaS tables read and how; on the first page, when the answer has them. */
  tables?: QueryReadTable[];
  /** Rows on this page. */
  returnedRows: number;
  /** Whether this answer is the whole result: false while a cursor leads to more rows or the run is still going. */
  complete: boolean;
  /** Where the next page is, for peaka_read_query_page; absent on the last page. */
  cursor?: string;
  /** The run has not produced rows yet; read the cursor again. */
  running?: true;
  /** Values cut on this page, and the characters they were cut to. */
  truncatedCells?: number;
  cellsCutTo?: number;
  /** A row of this page did not fit the answer even with its values cut, so the page's rows are not shown. */
  tooLarge?: true;
  /** What an access rule did to this answer for the caller: rows limited, columns masked (DEV-4250). */
  governance?: QueryGovernance;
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
 * Follows a run until it has rows or ends, up to [waitMs] from when the call started (the connection's timeout less a
 * margin, CUS-79): the Partner API answers a run still working with no rows and a nextUri, which is read again here
 * rather than handed to the model. A query that needs longer is answered with running and its cursor, and the model
 * reads on with peaka_read_query_page; the old blocking execute failed with a timeout instead. Only the run's first
 * page names the tables it reads and how, so they are kept for the page answered with: without them a slow live read
 * would be taken for the whole table.
 */
export const untilRows = async (
  svc: APIService,
  projectId: string,
  first: QueryPage,
  options: QueryPageOptions = PAGE_OPTIONS,
  waitMs: number = DEFAULT_TIMEOUT_MS - WAIT_MARGIN_MS,
  started: number = Date.now()
): Promise<QueryPage> => {
  let page = first;
  for (;;) {
    const left = waitMs - (Date.now() - started);
    if (page.data?.length || !page.nextUri || left < 1_000) return page;
    const at = parseCursor(cursorOf(page.nextUri) ?? "");
    if (!at) return page;
    const next = await svc.readQueryPage(projectId, at.queryId, at.page, {
      ...options,
      maxWait: Math.min(options.maxWait, Math.floor(left / 1000)),
    });
    page = next.tables?.length ? next : { ...next, tables: page.tables };
  }
};

/**
 * What the model must say about an answer an access rule shaped (DEV-4250): the rows it reads are only those this
 * caller may see, so a total or a breakdown is not the whole data's, and an absent group may exist; a masked value is
 * hidden from the caller, not empty. Names tables and columns only, as the Partner API does.
 */
export const governanceNote = (governance: QueryGovernance | undefined): string => {
  if (!governance) return "";
  if (governance.unavailable) {
    return "Whether an access rule limited this result could not be read: say the answer may cover only the rows you are allowed to see.";
  }
  const parts: string[] = [];
  if (governance.rowsLimited?.length) {
    parts.push(
      `An access rule applies to the rows you read from ${governance.rowsLimited.join(", ")}: this result covers only the rows you may see, which may not be all of the data. ` +
        "Report counts and totals as covering only the data you are allowed to see; do not present them as the whole data, " +
        "and do not conclude that a value, group or segment missing here does not exist."
    );
  }
  if (governance.masked?.length) {
    const columns = [...new Set(governance.masked.map((m) => `${m.table}.${m.column}`))].join(", ");
    parts.push(
      `These columns are masked for you: ${columns}. A NULL or masked value there is hidden from you, not empty or missing; ` +
        "say it is not shown to you, and treat anything computed from it as computed from masked values."
    );
  }
  return parts.join(" ");
};

const cutTo = (value: string | null, limit: number | null): { value: string | null; cut: boolean } =>
  value !== null && limit !== null && value.length > limit
    ? { value: `${value.slice(0, limit)}… (+${value.length - limit} characters)`, cut: true }
    : { value, cut: false };

/**
 * A page for the model: each column's name and type once, rows as value arrays, long values cut. When more rows
 * follow, a cursor and a note saying how to read them, and not to generalise from this page alone.
 *
 * The answer stays within [limits].answerChars whatever its rows (CUS-79). The Partner API keeps a page within it but
 * always gives at least one row, so a single row larger than the answer has its values cut shorter until it fits, and
 * the cursor stays: the next page can still be read. Only a row that does not fit with every value cut to 50
 * characters is left out, said so with tooLarge.
 */
export const pageResult = (page: QueryPage, limits: PageLimits = pageLimits(undefined), extra: object = {}): PagedQueryResult => {
  const shape = (cellChars: number | null) => {
    let truncatedCells = 0;
    const rows = (page.data ?? []).map((row) =>
      row.map((value) => {
        const shown = cutTo(value, cellChars);
        if (shown.cut) truncatedCells += 1;
        return shown.value;
      })
    );
    return { rows, truncatedCells };
  };
  const columns = (page.columns ?? []).map((column) => ({ name: column.columnName, type: column.dataType ?? null }));
  const cursor = page.nextUri ? cursorOf(page.nextUri) : undefined;
  const live = (page.tables ?? []).filter((table) => table.cache === "live").map((table) => table.table);
  const preparing = (page.tables ?? []).filter((table) => table.cache === "preparing").map((table) => table.table);

  const build = (shaped: { rows: (string | null)[][]; truncatedCells: number }, cellChars: number | null, tooLarge = false): PagedQueryResult => {
    const rows = tooLarge ? [] : shaped.rows;
    const running = !tooLarge && rows.length === 0 && cursor !== undefined;
    const notes = [
      governanceNote(page.governance),
      live.length
        ? `${live.join(", ")} ${live.length > 1 ? "were" : "was"} read live from a SaaS source, and a live read may return only the first page of records: do not present the result as complete.`
        : "",
      preparing.length
        ? `The cache of ${preparing.join(", ")} has not finished its first sync, so it may be empty or partial.`
        : "",
      tooLarge
        ? `A row of this page is over the ${limits.answerChars.toLocaleString("en-US")} characters an answer may have even with every value cut to ${MIN_CELL_CHARS} characters, so this page's ${shaped.rows.length} row(s) are not shown: select fewer columns.${cursor ? " The cursor goes on after them." : ""}`
        : running
          ? "The query is still running and has no rows yet; this is not an empty result. Call peaka_read_query_page with the cursor and report no answer until it returns rows or complete is true."
          : cursor
            ? `More rows follow. These ${rows.length} rows are not the whole result: aggregate in SQL (COUNT, SUM, GROUP BY) for totals, or call peaka_read_query_page with the cursor for the next page. Pages are read in order and within 5 minutes of each other; the query is not run again.`
            : "",
      !tooLarge && shaped.truncatedCells
        ? `${shaped.truncatedCells} long values are cut to ${cellChars} characters${cellChars !== null && cellChars < MAX_CELL_CHARS ? " so that the row fits the answer; select fewer columns to see more of them" : ""}.`
        : "",
    ].filter(Boolean);
    return {
      columns,
      rows,
      ...(page.tables?.length ? { tables: page.tables } : {}),
      ...(page.governance ? { governance: { ...page.governance, note: undefined } } : {}),
      returnedRows: rows.length,
      complete: cursor === undefined,
      ...(cursor ? { cursor } : {}),
      ...(running ? { running: true as const } : {}),
      ...(!tooLarge && shaped.truncatedCells ? { truncatedCells: shaped.truncatedCells, cellsCutTo: cellChars ?? undefined } : {}),
      ...(tooLarge ? { tooLarge: true as const } : {}),
      ...(notes.length ? { note: notes.join(" ") } : {}),
    };
  };
  const fits = (result: PagedQueryResult) => JSON.stringify({ ...result, ...extra }).length <= limits.answerChars;

  let cellChars = limits.cellChars;
  let result = build(shape(cellChars), cellChars);
  if (fits(result)) return result;
  // A single row over the answer (the Partner API gives at least one): cut its values shorter until it fits.
  const longest = Math.max(0, ...(page.data ?? []).flat().map((value) => value?.length ?? 0));
  cellChars = Math.min(cellChars ?? longest, longest);
  while (cellChars > MIN_CELL_CHARS) {
    cellChars = Math.max(MIN_CELL_CHARS, Math.floor(cellChars / 2));
    result = build(shape(cellChars), cellChars);
    if (fits(result)) return result;
  }
  return build(shape(cellChars), cellChars, true);
};
