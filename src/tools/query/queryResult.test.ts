import { describe, expect, it, vi } from "vitest";
import { MAX_CELL_CHARS, PAGE_OPTIONS, cursorOf, pageLimits, pageResult, parseCursor, untilRows } from "./queryResult";
import { RESPONSE_BUDGET_CHARS } from "../budget";
import type { QueryPage } from "../../types";

const NEXT = "https://partner.peaka.studio/api/v1/data/projects/P1/queries/executeAsync/20261201_093012_00042_x7k2p?page=eyJwIjoiZXhlYyJ9&format=COMPACT&pageSize=500";

const page = (overrides: Partial<QueryPage> = {}): QueryPage => ({
  queryId: "20261201_093012_00042_x7k2p",
  state: "RUNNING",
  columns: [{ columnName: "status", dataType: "varchar(12)" }, { columnName: "n", dataType: "bigint" }],
  data: [["Completed", "42"], [null, "7"]],
  ...overrides,
});

describe("query pages (CUS-79)", () => {
  it("asks for pages the answer budget can hold", () => {
    expect(PAGE_OPTIONS.pageSize).toBe(500);
    expect(PAGE_OPTIONS.maxBytes).toBeLessThan(RESPONSE_BUDGET_CHARS);
  });

  it("lists each column's name and type once and the rows as value arrays", () => {
    expect(pageResult(page())).toEqual({
      columns: [{ name: "status", type: "varchar(12)" }, { name: "n", type: "bigint" }],
      rows: [["Completed", "42"], [null, "7"]],
      returnedRows: 2,
      complete: true,
    });
  });

  it("gives a cursor for the next page and says the rows are not the whole result", () => {
    const result = pageResult(page({ nextUri: NEXT }));
    expect(parseCursor(result.cursor!)).toEqual({ queryId: "20261201_093012_00042_x7k2p", page: "eyJwIjoiZXhlYyJ9" });
    expect(result.note).toContain("not the whole result");
    expect(result.note).toContain("peaka_read_query_page");
    expect(result).not.toHaveProperty("running");
  });

  it("says a run with no rows yet is still running", () => {
    const result = pageResult(page({ data: [], nextUri: NEXT }));
    expect(result.running).toBe(true);
    expect(result.complete).toBe(false);
    expect(result.note).toContain("not an empty result");
    expect(result.note).toContain("still running");
  });

  it("cuts a long value and counts it", () => {
    const result = pageResult(page({ data: [["x".repeat(MAX_CELL_CHARS + 5), "1"]] }));
    expect(result.rows[0][0]).toBe(`${"x".repeat(MAX_CELL_CHARS)}… (+5 characters)`);
    expect(result.truncatedCells).toBe(1);
  });

  it("says when a SaaS table was read live or from a cache still filling", () => {
    const result = pageResult(page({
      tables: [
        { table: "hubspot.crm.deals", cache: "live" },
        { table: "stripe.payment.charges", cache: "preparing" },
        { table: "stripe.payment.customers", cache: "ready" },
      ],
    }));
    expect(result.tables).toHaveLength(3);
    expect(result.note).toContain("hubspot.crm.deals was read live");
    expect(result.note).toContain("stripe.payment.charges has not finished its first sync");
  });

  it("refuses a cursor it did not make", () => {
    expect(parseCursor("not-a-cursor")).toBeNull();
    expect(cursorOf("not a url")).toBeUndefined();
  });

  it("follows a run that has no rows yet until it has some, without the model", async () => {
    const read = vi.fn().mockResolvedValueOnce(page({ data: [], nextUri: NEXT })).mockResolvedValueOnce(page());
    const svc = { readQueryPage: read } as any;
    const result = await untilRows(svc, "P1", page({ data: [], nextUri: NEXT }));
    expect(result.data).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledWith("P1", "20261201_093012_00042_x7k2p", "eyJwIjoiZXhlYyJ9", expect.objectContaining({ pageSize: 500 }));
  });

  it("takes its limits from the connection and the call, never above the connection (CUS-79)", () => {
    expect(pageLimits(undefined)).toEqual({ answerChars: 40_000, cellChars: MAX_CELL_CHARS, waitMs: 50_000, options: PAGE_OPTIONS });
    expect(pageLimits({ accessToken: "t", timeoutMs: 300_000 })).toMatchObject({ waitMs: 290_000, options: { maxWait: 30 } });
    expect(pageLimits({ accessToken: "t", timeoutMs: 12_000 })).toMatchObject({ waitMs: 5_000, options: { maxWait: 5 } });
    const raised = { accessToken: "t", answerChars: 500_000 };
    expect(pageLimits(raised)).toMatchObject({ answerChars: 500_000, cellChars: null, options: { pageSize: 500, maxBytes: 492_000 } });
    expect(pageLimits(raised, { pageSize: 5_000, maxChars: 100_000 })).toMatchObject({ answerChars: 100_000, options: { pageSize: 5_000, maxBytes: 92_000 } });
    expect(pageLimits({ accessToken: "t" }, { maxChars: 900_000 })).toMatchObject({ answerChars: 40_000 });
  });

  it("keeps values whole on a raised connection", () => {
    const value = "v".repeat(5_000);
    const result = pageResult(page({ data: [[value, "1"]] }), pageLimits({ accessToken: "t", answerChars: 100_000 }));
    expect(result.rows[0][0]).toBe(value);
    expect(result).not.toHaveProperty("truncatedCells");
  });

  it("cuts a single row larger than the answer until it fits, and keeps the cursor", () => {
    const wide = Array.from({ length: 30 }, () => "w".repeat(1_990));
    const result = pageResult(page({ columns: wide.map((_, i) => ({ columnName: `c${i}`, dataType: "varchar" })), data: [wide], nextUri: NEXT }));
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(40_000);
    expect(result.returnedRows).toBe(1);
    expect(result.cursor).toBeDefined();
    expect(result.cellsCutTo).toBeLessThan(MAX_CELL_CHARS);
    expect(result.note).toContain("select fewer columns");
  });

  it("leaves out a row that does not fit even cut short, says so and keeps the cursor", () => {
    const many = Array.from({ length: 2_000 }, () => "w".repeat(500));
    const result = pageResult(page({ columns: many.map((_, i) => ({ columnName: `c${i}`, dataType: "varchar" })), data: [many], nextUri: NEXT }));
    expect(result).toMatchObject({ tooLarge: true, returnedRows: 0, rows: [] });
    expect(result.cursor).toBeDefined();
    expect(result.note).toContain("select fewer columns");
  });

  it("still says a slow run read a table live when its rows came on a later page", async () => {
    const tables = [{ table: "stripe.payment.charges", cache: "live" }];
    const read = vi.fn().mockResolvedValueOnce(page({ data: [], nextUri: NEXT })).mockResolvedValueOnce(page());
    const result = pageResult(await untilRows({ readQueryPage: read } as any, "P1", page({ data: [], nextUri: NEXT, tables })));
    expect(result.returnedRows).toBe(2);
    expect(result.tables).toEqual(tables);
    expect(result.note).toContain("stripe.payment.charges was read live");
  });

  it("answers a run still without rows with its cursor before the connection's timeout", async () => {
    const read = vi.fn().mockResolvedValue(page({ data: [], nextUri: NEXT }));
    const result = await untilRows({ readQueryPage: read } as any, "P1", page({ data: [], nextUri: NEXT }), PAGE_OPTIONS, 5_000, Date.now() - 4_500);
    expect(result.nextUri).toBe(NEXT);
    expect(read).not.toHaveBeenCalled();
    expect(pageResult(result).running).toBe(true);
  });
});

describe("pageResult with governance (DEV-4250)", () => {
  const governed = {
    queryId: "q1",
    columns: [{ columnName: "segment", dataType: "varchar" }],
    data: [["Consumer"]],
    governance: {
      rowsLimited: ["oracle.telco.kpi"],
      masked: [{ table: "oracle.telco.kpi", column: "msisdn", effect: "NULL" }],
      note: "from the API",
    },
  };

  it("tells the model the rows are limited and masked values are hidden, and keeps the names", () => {
    const result = pageResult(governed);
    expect(result.complete).toBe(true);
    expect(result.governance).toEqual({
      rowsLimited: ["oracle.telco.kpi"],
      masked: [{ table: "oracle.telco.kpi", column: "msisdn", effect: "NULL" }],
      note: undefined,
    });
    expect(result.note).toContain("covers only the rows you may see");
    expect(result.note).toContain("do not conclude that a value, group or segment missing here does not exist");
    expect(result.note).toContain("oracle.telco.kpi.msisdn");
    expect(result.note).toContain("not empty or missing");
  });

  it("says an unreadable governance may limit the answer", () => {
    const result = pageResult({ ...governed, governance: { unavailable: true } });
    expect(result.note).toContain("could not be read");
  });

  it("says nothing without governance", () => {
    const result = pageResult({ ...governed, governance: undefined });
    expect(result.governance).toBeUndefined();
    expect(result.note).toBeUndefined();
  });
});
