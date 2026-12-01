import { describe, expect, it, vi } from "vitest";
import { registerListGoldenSqlsTool } from "./listGoldenSqls";

const mocks = vi.hoisted(() => ({ list: vi.fn(), resolve: vi.fn() }));
vi.mock("../../context", () => ({ resolveService: mocks.resolve }));

const run = async () => {
  let defined: any;
  registerListGoldenSqlsTool({ addTool: (value: unknown) => { defined = value; } } as any);
  mocks.resolve.mockReturnValue({ listGoldenSqls: mocks.list });
  const answer = await defined.execute({ projectId: "p" }, { log: { error() {} }, session: {} });
  return JSON.parse(answer.content[0].text);
};

describe("peaka_list_golden_sqls", () => {
  it("lists every stored pair with its id, question and SQL, without the stored metadata", async () => {
    mocks.list.mockReset().mockResolvedValue({
      result: [
        { id: "a", content: "How many dealers?", metadata: { projectId: "p", prompt: "How many dealers?", sql: "SELECT 1", embeddingModel: "m" } },
        { id: "b", content: "Copied without metadata" },
      ],
    });
    const body = await run();
    expect(mocks.list).toHaveBeenCalledWith("p");
    expect(body).toEqual({
      count: 2,
      goldenSqls: [
        { id: "a", question: "How many dealers?", sql: "SELECT 1" },
        { id: "b", question: "Copied without metadata", sql: "" },
      ],
    });
  });

  it("answers an empty list for a project with none", async () => {
    mocks.list.mockReset().mockResolvedValue({ result: [] });
    expect(await run()).toEqual({ count: 0, goldenSqls: [] });
  });

  it("reports a failed call as an error", async () => {
    mocks.list.mockReset().mockRejectedValue(new Error("boom"));
    await expect(run()).rejects.toThrow();
  });
});
