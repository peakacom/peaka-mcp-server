import { z } from "zod";
import { resolveService } from "../../context";
import { PROJECT_ID_HINT } from "../shared";
import type { ToolRegister } from "../types";
import { handleToolError } from "../../error";
import { pageLimits, pageParameters, pageResult, untilRows } from "../query/queryResult";
import type { SemanticQueryRequest } from "../../types";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

const projectId = () => z.string().describe("The Peaka project ID to run against.");
const catalogId = () => z.string().describe("The semantic catalog's id, as peaka_list_semantic_models lists it.");
const model = () => z.string().describe("The model's name inside the catalog.");

/** The project's semantic models: what can be asked, before describing one explore. */
export const registerListSemanticModelsTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_list_semantic_models",
    description: `Lists the semantic models of a Peaka project: each semantic catalog, its models, and the explores each model offers (name, label, description, the SQL reference), with the model's parameters and how many saved questions it has. A catalog shared into the project is marked shared; its model is managed by the owner project. "problems" says why a model did not load.

    Start here for a business question (metrics such as revenue or counts, broken down by dimensions): pick an explore, then call peaka_describe_semantic_explore before asking it with peaka_semantic_query.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "List Semantic Models", readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    parameters: z.object({
      projectId: projectId(),
      catalogId: z.string().optional().describe("Only this semantic catalog."),
    }),
    execute: async (args, { log, session }) => {
      try {
        return text(await resolveService(session).listSemanticModels(args.projectId, args.catalogId));
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_list_semantic_models" });
      }
    },
  });
};

/** An explore's metrics, dimensions (with their grains) and parameters: what a question to it may use. */
export const registerDescribeSemanticExploreTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_describe_semantic_explore",
    description: `Describes one explore of a semantic model (or the whole model when explore is left out): its metrics, its dimensions with the time grains each one offers, its parameters, the joins it may follow, and their descriptions. Use the exact names it gives in peaka_semantic_query: metrics by name, dimensions as dataset.field, a time dimension with a grain as {"field": "dataset.field", "grain": "month"}.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "Describe Semantic Explore", readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    parameters: z.object({
      projectId: projectId(),
      catalogId: catalogId(),
      model: model(),
      explore: z.string().optional().describe("The explore to describe; without it the whole model is described."),
    }),
    execute: async (args, { log, session }) => {
      try {
        return text(await resolveService(session).describeSemantic(args.projectId, args.catalogId, args.model, args.explore));
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_describe_semantic_explore" });
      }
    },
  });
};

/** The models' saved questions, each as the statement that asks it. */
export const registerListSemanticQuestionsTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_list_semantic_questions",
    description: `Lists the saved questions of the project's semantic models: name, label, description, the explore asked, and the question itself as a SQL statement ("statement"), which peaka_execute_sql_query runs as it is. A question the user's wording matches is the best start: run it, or adapt it with peaka_semantic_query. "reference" is the published view; "persist.built" says whether its kept table is built.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "List Semantic Questions", readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    parameters: z.object({
      projectId: projectId(),
      catalogId: z.string().optional().describe("Only this semantic catalog."),
      model: z.string().optional().describe("Only this model."),
    }),
    execute: async (args, { log, session }) => {
      try {
        return text(
          await resolveService(session).listSemanticQuestions(args.projectId, { catalogId: args.catalogId, model: args.model })
        );
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_list_semantic_questions" });
      }
    },
  });
};

const dimension = () =>
  z.union([
    z.string(),
    z.object({
      field: z.string().describe("dataset.field"),
      grain: z.string().optional().describe("A time grain the dimension offers, e.g. day, week, month, quarter, year."),
    }),
  ]);

/** A structured question to one explore, run as the caller with the caller's governance. */
export const registerSemanticQueryTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_semantic_query",
    description: `Asks one explore of a semantic model a question by naming its parts, not by writing SQL: metrics, dimensions (with an optional time grain), filters, sort and a row limit. Peaka writes the statement from the model's own definitions and runs it as you, so masks and row rules apply; the answer carries that statement and the first page of rows.

    BEFORE RUNNING THIS TOOL: describe the explore with peaka_describe_semantic_explore and use only the names it lists.
      - filters: field to a value, a list (IN), {"op": ">=", "value": ...}, or {"or": [...]} / {"and": [...]} / {"not": {...}}. Date values may be relative: "@today-30d", "@sow", "@som".
      - having: the same shape keyed by metric, applied after the metrics are calculated.
      - sort: only by a dimension or metric the question asks for; a time dimension with a grain sorts as "dataset.field__grain".
      - limit: rows in all (default 1000, at most 100000); the order is applied first, so a sorted question with limit 10 is a top 10.
      - totals: "rollup" or "grand" adds total rows (marked _is_total). pivot spreads one dimension's values into columns.
    A question the model cannot answer is refused with a problem whose params.code says why (e.g. UNKNOWN_METRIC, UNREACHABLE_FIELD, GRAIN_UNSUPPORTED) and params.about.offered what it offers instead: correct the question from that, do not guess.
    The answer is { statement, reference, columns, rows, returnedRows }; when more rows follow it has a cursor for peaka_read_query_page (the question is not run again).

    ${PROJECT_ID_HINT}`,
    annotations: { title: "Semantic Query", readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    parameters: z.object({
      projectId: projectId(),
      catalogId: catalogId(),
      model: model(),
      explore: z.string().describe("The explore to ask."),
      metrics: z.array(z.string()).optional().describe("Metric names."),
      dimensions: z.array(dimension()).optional().describe('"dataset.field", or {"field": "dataset.field", "grain": "month"}.'),
      filters: z.record(z.string(), z.any()).optional().describe("Row filters, keyed by dataset.field."),
      having: z.record(z.string(), z.any()).optional().describe("Filters on calculated metrics, keyed by metric."),
      parameters: z.record(z.string(), z.any()).optional().describe("Values for the model's parameters."),
      sort: z
        .array(z.object({ field: z.string(), direction: z.enum(["asc", "desc"]).optional() }))
        .optional()
        .describe("Order of the rows."),
      limit: z.number().int().min(1).max(100_000).optional().describe("Rows in all (default 1000)."),
      totals: z.enum(["none", "rollup", "grand"]).optional(),
      pivot: z
        .object({ field: z.string(), values: z.array(z.string()).optional() })
        .optional()
        .describe("Spread one dimension's values into columns."),
      ...pageParameters,
    }),
    execute: async (args, { log, reportProgress, session }) => {
      try {
        const svc = resolveService(session);
        const limits = pageLimits(session, args);
        const started = Date.now();
        reportProgress({ progress: 0, total: 100 });
        const { projectId: project, pageSize: _pageSize, maxChars: _maxChars, ...question } = args;
        const first = await svc.semanticQuery(project, question as SemanticQueryRequest, limits.options);
        const page = await untilRows(svc, project, first, limits.options, limits.waitMs, started);
        reportProgress({ progress: 100, total: 100 });
        const asked = { statement: first.statement, reference: first.reference };
        return text({ ...asked, ...pageResult(page, limits, asked) });
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_semantic_query" });
      }
    },
  });
};

/** Every problem of a model document, without storing it. */
export const registerValidateSemanticModelTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_validate_semantic_model",
    description: `Checks a semantic model document (the JSON a semantic catalog's model is written in: one model object or an array of them) against a semantic catalog and returns { valid, models, problems } with every problem found. Nothing is stored; saving a model is done in Peaka Studio or through the Partner API.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "Validate Semantic Model", readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    parameters: z.object({
      projectId: projectId(),
      catalogId: catalogId(),
      document: z.union([z.record(z.string(), z.any()), z.array(z.record(z.string(), z.any()))]).describe("The model document."),
    }),
    execute: async (args, { log, session }) => {
      try {
        return text(await resolveService(session).validateSemanticModel(args.projectId, args.catalogId, args.document));
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_validate_semantic_model" });
      }
    },
  });
};
