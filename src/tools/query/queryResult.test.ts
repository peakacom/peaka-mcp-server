import { describe, expect, it, vi } from "vitest";
import { MAX_CELL_CHARS, PAGE_OPTIONS, cursorOf, pageResult, parseCursor, untilRows } from "./queryResult";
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
    expect(read).toHaveBeenCalledWith("P1", "20261201_093012_00042_x7k2p", "eyJwIjoiZXhlYyJ9", PAGE_OPTIONS);
  });
});
