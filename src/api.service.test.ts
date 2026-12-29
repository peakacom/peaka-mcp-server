import { describe, it, expect } from "vitest";
import { APIService } from "./api.service";
import { DEFAULT_TIMEOUT_MS, PEAKA_MCP_USER_AGENT } from "./constants";

const timeoutOf = (svc: APIService): number | undefined =>
  (
    svc as unknown as {
      axiosInstance: { defaults: { timeout?: number } };
    }
  ).axiosInstance.defaults.timeout;

describe("APIService request timeout", () => {
  it("applies the provided timeoutMs to the axios instance", () => {
    const svc = new APIService({ accessToken: "t", timeoutMs: 120000 });
    expect(timeoutOf(svc)).toBe(120000);
  });

  it("falls back to the default when timeoutMs is omitted", () => {
    const svc = new APIService({ accessToken: "t" });
    expect(timeoutOf(svc)).toBe(DEFAULT_TIMEOUT_MS);
  });
});

describe("APIService user agent", () => {
  it("names the Peaka MCP server and its version", () => {
    const svc = new APIService({ accessToken: "t" });
    const headers = (
      svc as unknown as { axiosInstance: { defaults: { headers: Record<string, unknown> } } }
    ).axiosInstance.defaults.headers;
    expect(headers["User-Agent"]).toBe(PEAKA_MCP_USER_AGENT);
    expect(PEAKA_MCP_USER_AGENT).toMatch(/^peaka-mcp-server\/\d+\.\d+\.\d+$/);
  });
});

describe("APIService catalog and schema listings", () => {
  const withGets = (routes: Record<string, unknown>) => {
    const svc = new APIService({ accessToken: "t" });
    const calls: { url: string; params?: unknown }[] = [];
    (svc as unknown as { axiosInstance: { get: unknown } }).axiosInstance.get = async (
      url: string,
      config?: { params?: unknown }
    ) => {
      calls.push({ url, params: config?.params });
      const key = Object.keys(routes).find((k) => url.includes(k));
      const body = key ? routes[key] : undefined;
      if (body instanceof Error) throw body;
      return { data: body };
    };
    return { svc, calls };
  };
  const catalogs = [
    { id: "10", name: "stripe", displayName: "stripe", catalogType: "stripe", connectionId: null },
    { id: "20", name: "crm", displayName: "crm", catalogType: "postgresql", connectionId: "c" },
  ];
  const described = {
    available: true,
    catalogs: [
      { catalogId: "10", description: "Stripe account.", schemas: [{ schemaName: "payment", description: "Charges." }] },
      { catalogId: "20", description: "", schemas: [] },
    ],
  };

  it("gives each catalog its description, and none to a catalog without one", async () => {
    const { svc } = withGets({ "/descriptions": described, catalogs });
    expect(await svc.listCatalogs("P")).toEqual([{ ...catalogs[0], description: "Stripe account." }, catalogs[1]]);
  });

  it("gives each schema of the catalog its description", async () => {
    const schemas = [
      { catalogId: "10", catalogName: "stripe", schemaName: "payment" },
      { catalogId: "10", catalogName: "stripe", schemaName: "billing" },
    ];
    const { svc, calls } = withGets({ "/descriptions": described, schemas });
    expect(await svc.listSchemas("P", "10")).toEqual([{ ...schemas[0], description: "Charges." }, schemas[1]]);
    expect(calls.find((c) => c.url.includes("/descriptions"))?.params).toEqual({ catalogId: "10" });
  });

  it("matches schema descriptions by the catalog each schema came back with, when the catalog was named (Codex review)", async () => {
    const schemas = [
      { catalogId: "1", catalogName: "peaka", schemaName: "table" },
      { catalogId: "2", catalogName: "peaka", schemaName: "query" },
    ];
    const peaka = {
      available: true,
      catalogs: [
        { catalogId: "1", description: "", schemas: [{ schemaName: "table", description: "Peaka tables." }] },
        { catalogId: "2", description: "", schemas: [{ schemaName: "query", description: "Saved queries." }] },
      ],
    };
    const { svc } = withGets({ "/descriptions": peaka, schemas });
    expect(await svc.listSchemas("P", "peaka")).toEqual([
      { ...schemas[0], description: "Peaka tables." },
      { ...schemas[1], description: "Saved queries." },
    ]);
  });

  it("lists catalogs as before when descriptions cannot be read", async () => {
    const { svc } = withGets({ "/descriptions": new Error("404"), catalogs });
    expect(await svc.listCatalogs("P")).toEqual(catalogs);
  });
});

describe("APIService semantic model revisions", () => {
  const service = (headers: Record<string, string>, data: unknown) => {
    const svc = new APIService({ accessToken: "t" });
    const sent: Record<string, string>[] = [];
    Object.assign((svc as unknown as { axiosInstance: object }).axiosInstance, {
      get: async () => ({ data, headers }),
      put: async (_url: string, _body: unknown, config: { headers: Record<string, string> }) => {
        sent.push(config.headers);
        return { data: ["m"], headers };
      },
    });
    return { svc, sent };
  };

  it("reads the revision with the document, in JSON and YAML", async () => {
    const { svc } = service({ etag: '"r1"' }, { name: "m" });
    expect(await svc.getSemanticModelDocument("p", "13")).toEqual({ document: { name: "m" }, revision: '"r1"' });
    expect((await svc.getSemanticModelDocument("p", "13", "yaml")).revision).toBe('"r1"');
    expect((await svc.getSemanticModelDocument("p", "13", "ossie")).revision).toBeUndefined();
    expect(await service({}, null).svc.getSemanticModelDocument("p", "13")).toEqual({ document: null, revision: undefined });
  });

  it("saves against the revision given, quoted, and unconditionally without one", async () => {
    const { svc, sent } = service({ etag: '"r2"' }, null);
    expect(await svc.saveSemanticModel("p", "13", "name: m", '"r1"')).toEqual({ models: ["m"], revision: '"r2"' });
    await svc.saveSemanticModel("p", "13", { name: "m" }, "r1");
    await svc.saveSemanticModel("p", "13", { name: "m" });
    expect(sent).toEqual([{ "Content-Type": "application/yaml", "If-Match": '"r1"' }, { "If-Match": '"r1"' }, {}]);
  });
});
