import { describe, expect, it, vi } from "vitest";
import { AxiosError, AxiosHeaders } from "axios";
import {
  registerDescribeSemanticExploreTool,
  registerListSemanticModelsTool,
  registerSemanticQueryTool,
  registerValidateSemanticModelTool,
} from "./semanticModel";

const mocks = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("../../context", () => ({ resolveService: mocks.resolve }));

const tool = (register: (server: any) => void) => {
  let defined: any;
  register({ addTool: (value: unknown) => { defined = value; } });
  return defined;
};

const call = async (register: (server: any) => void, args: object, svc: object) => {
  mocks.resolve.mockReturnValue(svc);
  const answer = await tool(register).execute(args, { log: { error() {} }, session: {}, reportProgress() {} });
  return JSON.parse(answer.content[0].text);
};

describe("semantic model tools", () => {
  it("lists and describes through the service, passing the explore only when given", async () => {
    const listSemanticModels = vi.fn().mockResolvedValue([{ catalogId: "13", models: [] }]);
    const describeSemantic = vi.fn().mockResolvedValue({ metrics: [] });

    expect(await call(registerListSemanticModelsTool, { projectId: "p" }, { listSemanticModels })).toEqual([{ catalogId: "13", models: [] }]);
    expect(listSemanticModels).toHaveBeenCalledWith("p", undefined);

    await call(registerDescribeSemanticExploreTool, { projectId: "p", catalogId: "13", model: "healthcare", explore: "encounters" }, { describeSemantic });
    await call(registerDescribeSemanticExploreTool, { projectId: "p", catalogId: "13", model: "healthcare" }, { describeSemantic });
    expect(describeSemantic.mock.calls).toEqual([
      ["p", "13", "healthcare", "encounters"],
      ["p", "13", "healthcare", undefined],
    ]);
  });

  it("asks the question without the page parameters and answers with its statement and rows", async () => {
    const semanticQuery = vi.fn().mockResolvedValue({
      queryId: "q1",
      state: "FINISHED",
      statement: "SELECT ...",
      reference: "test.healthcare.encounters",
      columns: [{ columnName: "patients.gender", dataType: "varchar" }, { columnName: "encounter_count", dataType: "bigint" }],
      data: [["female", 39012], ["male", 37666]],
    });
    const body = await call(
      registerSemanticQueryTool,
      {
        projectId: "p",
        catalogId: "13",
        model: "healthcare",
        explore: "encounters",
        metrics: ["encounter_count"],
        dimensions: ["patients.gender", { field: "encounters.start", grain: "month" }],
        sort: [{ field: "encounter_count", direction: "desc" }],
        limit: 10,
        pageSize: 50,
      },
      { semanticQuery }
    );

    const [project, question, options] = semanticQuery.mock.calls[0];
    expect(project).toBe("p");
    expect(question).toEqual({
      catalogId: "13",
      model: "healthcare",
      explore: "encounters",
      metrics: ["encounter_count"],
      dimensions: ["patients.gender", { field: "encounters.start", grain: "month" }],
      sort: [{ field: "encounter_count", direction: "desc" }],
      limit: 10,
    });
    expect(options.pageSize).toBe(50);
    expect(body.statement).toBe("SELECT ...");
    expect(body.reference).toBe("test.healthcare.encounters");
    expect(body.rows).toEqual([["female", 39012], ["male", 37666]]);
  });

  it("passes a refusal's code and what the model offers instead", async () => {
    const problem = {
      code: "SEMANTIC_REFUSAL",
      detail: "Unknown metric 'margin' in model 'healthcare'",
      params: { code: "UNKNOWN_METRIC", fix: "elsewhere", about: { offered: ["encounter_count"] } },
    };
    const refusal = new AxiosError("422", "ERR_BAD_REQUEST", undefined, undefined, {
      status: 422,
      statusText: "Unprocessable",
      data: problem,
      headers: {},
      config: { headers: new AxiosHeaders() },
    });
    mocks.resolve.mockReturnValue({ semanticQuery: vi.fn().mockRejectedValue(refusal) });
    const failed = tool(registerSemanticQueryTool).execute(
      { projectId: "p", catalogId: "13", model: "healthcare", explore: "encounters", metrics: ["margin"] },
      { log: { error() {} }, session: {}, reportProgress() {} }
    );
    await expect(failed).rejects.toThrow(/UNKNOWN_METRIC/);
    await expect(failed).rejects.toThrow(/encounter_count/);
  });

  it("validates a document as given", async () => {
    const validateSemanticModel = vi.fn().mockResolvedValue({ valid: false, models: [], problems: ["x"] });
    const document = { name: "m", explores: [] };
    expect(await call(registerValidateSemanticModelTool, { projectId: "p", catalogId: "13", document }, { validateSemanticModel })).toEqual({
      valid: false,
      models: [],
      problems: ["x"],
    });
    expect(validateSemanticModel).toHaveBeenCalledWith("p", "13", document);
  });
});
