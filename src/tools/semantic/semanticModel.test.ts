import { describe, expect, it, vi } from "vitest";
import { AxiosError, AxiosHeaders } from "axios";
import {
  registerDescribeSemanticExploreTool,
  registerListSemanticModelsTool,
  registerSemanticQueryTool,
  registerValidateSemanticModelTool,
  registerGetSemanticModelTool,
  registerSaveSemanticModelTool,
  registerSemanticModelGuideTool,
  registerSemanticModelTemplateTool,
  registerCompileSemanticQueryTool,
  registerListSemanticRollupsTool,
  registerImportSemanticOssieTool,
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

  it("reads the stored document and the template, and saves only for a writable session", async () => {
    const getSemanticModelDocument = vi.fn().mockResolvedValue({ document: null });
    const getSemanticModelTemplate = vi.fn().mockResolvedValue({ name: "my_model" });
    const saveSemanticModel = vi.fn().mockResolvedValue({ models: ["m"] });
    const document = [{ name: "m", datasets: [] }];

    expect(await call(registerGetSemanticModelTool, { projectId: "p", catalogId: "13" }, { getSemanticModelDocument })).toBeNull();
    expect(getSemanticModelDocument).toHaveBeenCalledWith("p", "13", undefined, undefined);
    expect(await call(registerSemanticModelTemplateTool, { projectId: "p" }, { getSemanticModelTemplate })).toEqual({ name: "my_model" });
    expect(await call(registerSaveSemanticModelTool, { projectId: "p", catalogId: "13", document }, { saveSemanticModel })).toEqual(["m"]);
    expect(saveSemanticModel).toHaveBeenCalledWith("p", "13", document, undefined);

    const save = tool(registerSaveSemanticModelTool);
    expect(save.annotations.destructiveHint).toBe(true);
    expect(save.canAccess({ readonly: true })).toBe(false);
    expect(save.canAccess({ readonly: false })).toBe(true);
  });

  it("gives the stored document's revision apart from the document, and saves against it", async () => {
    const context = { log: { error() {} }, session: {}, reportProgress() {} };
    const texts = (answer: any) => answer.content.map((part: { text: string }) => part.text);

    mocks.resolve.mockReturnValue({ getSemanticModelDocument: vi.fn().mockResolvedValue({ document: { name: "m" }, revision: '"r1"' }) });
    expect(texts(await tool(registerGetSemanticModelTool).execute({ projectId: "p", catalogId: "13" }, context)))
      .toEqual(['{"name":"m"}', 'revision: "r1"']);

    const saveSemanticModel = vi.fn().mockResolvedValue({ models: ["m"], revision: '"r2"' });
    mocks.resolve.mockReturnValue({ saveSemanticModel });
    const save = tool(registerSaveSemanticModelTool);
    expect(texts(await save.execute({ projectId: "p", catalogId: "13", document: { name: "m" }, revision: '"r1"' }, context)))
      .toEqual(['["m"]', 'revision: "r2"']);
    expect(saveSemanticModel).toHaveBeenCalledWith("p", "13", { name: "m" }, '"r1"');
    expect(save.description).toContain("always pass revision");
  });

  it("hands out the guide without calling Peaka", async () => {
    const answer = await tool(registerSemanticModelGuideTool).execute({}, { log: { error() {} }, session: {} });
    const guide = answer.content[0].text as string;
    expect(guide).toContain("peaka_validate_semantic_model");
    expect(guide).toContain("primary_key");
    expect(guide).toContain("count(DISTINCT key)");
  });
});

describe("semantic rollups, segments and formats", () => {
  it("passes segments and answers with the rollup that answered", async () => {
    const semanticQuery = vi.fn().mockResolvedValue({
      queryId: "q1",
      state: "FINISHED",
      statement: "SELECT ...",
      reference: "t.abone.kpi",
      rollup: { model: "abone", explore: "kpi", used: "genel", candidates: [{ rollup: "genel", reason: "USED" }] },
      columns: [{ columnName: "subscribers", dataType: "bigint" }],
      data: [[42]],
    });
    const body = await call(
      registerSemanticQueryTool,
      { projectId: "p", catalogId: "13", model: "abone", explore: "kpi", metrics: ["subscribers"], segments: ["kpi.fiber"] },
      { semanticQuery }
    );
    expect(semanticQuery.mock.calls[0][1].segments).toEqual(["kpi.fiber"]);
    expect(body.rollup.used).toBe("genel");
    expect(body.rows).toEqual([[42]]);
  });

  it("compiles without the project in the question and lists rollups", async () => {
    const compileSemanticQuery = vi.fn().mockResolvedValue({ statement: "SELECT 1", rollup: { used: null } });
    const listSemanticRollups = vi.fn().mockResolvedValue({ catalog: "abone", rollups: [] });

    expect(await call(registerCompileSemanticQueryTool, { projectId: "p", catalogId: "13", model: "m", explore: "e", metrics: ["x"] },
      { compileSemanticQuery })).toEqual({ statement: "SELECT 1", rollup: { used: null } });
    expect(compileSemanticQuery).toHaveBeenCalledWith("p", { catalogId: "13", model: "m", explore: "e", metrics: ["x"] });
    expect(await call(registerListSemanticRollupsTool, { projectId: "p", catalogId: "13" }, { listSemanticRollups }))
      .toEqual({ catalog: "abone", rollups: [] });
    expect(listSemanticRollups).toHaveBeenCalledWith("p", "13");
  });

  it("answers a YAML document as text and reads an Ossie document in", async () => {
    const getSemanticModelDocument = vi.fn().mockResolvedValue({ document: "name: m\ndatasets: []\n" });
    mocks.resolve.mockReturnValue({ getSemanticModelDocument });
    const answer = await tool(registerGetSemanticModelTool).execute({ projectId: "p", catalogId: "13", format: "yaml" },
      { log: { error() {} }, session: {}, reportProgress() {} });
    expect(answer.content[0].text).toBe("name: m\ndatasets: []\n");
    expect(getSemanticModelDocument).toHaveBeenCalledWith("p", "13", "yaml", undefined);

    const importSemanticOssie = vi.fn().mockResolvedValue({ model: {}, untranslated: [], problems: [] });
    await call(registerImportSemanticOssieTool, { projectId: "p", document: "version: 0.3.0\n", catalog: "oracle" }, { importSemanticOssie });
    expect(importSemanticOssie).toHaveBeenCalledWith("p", "version: 0.3.0\n", { catalog: "oracle" });
  });
});
