import { z } from "zod";
import { resolveService } from "../../context";
import { PROJECT_ID_HINT, requireWrite } from "../shared";
import { SEMANTIC_MODEL_GUIDE } from "./modelGuide";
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
      - filters: field to a value, a list (IN), {"op": "gte", "value": ...} (op is one of eq, ne, gt, gte, lt, lte, in, not_in, between, not_between, contains, starts_with, ends_with, is_null, is_not_null), or {"or": [...]} / {"and": [...]} / {"not": {...}}. Date values may be relative: "@today-30d", "@sow", "@som".
      - having: the same shape keyed by metric, applied after the metrics are calculated.
      - sort: only by a dimension or metric the question asks for; a time dimension with a grain sorts as "dataset.field__grain".
      - limit: rows in all (default 1000, at most 100000); the order is applied first, so a sorted question with limit 10 is a top 10.
      - totals: "rollup" or "grand" adds total rows (marked _is_total). pivot spreads one dimension's values into columns.
    A question the model cannot answer is refused with a problem whose params.code says why (e.g. UNKNOWN_METRIC, UNREACHABLE_FIELD, GRAIN_UNSUPPORTED) and params.about.offered what it offers instead: correct the question from that, do not guess.
    The answer is { statement, reference, columns, rows, returnedRows, complete }; while complete is false it has a cursor for peaka_read_query_page (the question is not run again) - no rows with complete false means the query is still running, not that the answer is empty.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "Semantic Query", readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    parameters: z.object({
      projectId: projectId(),
      catalogId: catalogId(),
      model: model(),
      explore: z.string().describe("The explore to ask."),
      metrics: z.array(z.string()).optional().describe("Metric names."),
      dimensions: z.array(dimension()).optional().describe('A dimension as peaka_describe_semantic_explore lists it ("dimension": "dataset.field" or the explore\'s shorter alias for it), or {"field": ..., "grain": "month"}. Synonyms are for finding a field, not names to ask by.'),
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
    description: `Checks a semantic model document (the JSON a semantic catalog's model is written in: one model object or an array of them) against a semantic catalog and returns { valid, models, problems } with every problem found. Nothing is stored. Validate every draft before peaka_save_semantic_model; the problems name the key and what is wrong, so fix all of them and validate again. A valid model can still compute wrong numbers: peaka_get_semantic_model_guide says what to check.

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

const documentSchema = () =>
  z
    .union([z.record(z.string(), z.any()), z.array(z.record(z.string(), z.any()))])
    .describe("The model document: one model object, or an array of them.");

/** How to write a model: the workflow, the format, and the choices that are valid but give wrong numbers. */
export const registerSemanticModelGuideTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_get_semantic_model_guide",
    description: `Returns the guide to writing a Peaka semantic model (metrics, dimensions, explores over a project's tables): the workflow from reading the sources to saving, every key of the format, and how to check that the metrics give the right numbers. Read it before creating or changing a semantic model.`,
    annotations: { title: "Semantic Model Guide", readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    parameters: z.object({}),
    execute: async () => ({ content: [{ type: "text" as const, text: SEMANTIC_MODEL_GUIDE }] }),
  });
};

/** A starter document that shows every part of the format the service accepts today. */
export const registerSemanticModelTemplateTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_get_semantic_model_template",
    description: `Returns a complete example semantic model document (datasets, fields with time grains, relationships, explores, metrics, parameters, saved questions), from the model library Peaka validates with. Keys starting with "_" are comments explaining each part. Use it as the starting point for a new model; replace its sources and names with the project's own.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "Get Semantic Model Template", readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    parameters: z.object({ projectId: projectId() }),
    execute: async (args, { log, session }) => {
      try {
        return text(await resolveService(session).getSemanticModelTemplate(args.projectId));
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_get_semantic_model_template" });
      }
    },
  });
};

/** The stored document, the one to edit: describe gives the compiled definition, not this. */
export const registerGetSemanticModelTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_get_semantic_model",
    description: `Returns the model document stored on a semantic catalog exactly as it was written (one model object or an array of them), or null when the catalog has no model yet. This is the document to change when editing a model: saving replaces it whole, so start from it rather than from peaka_describe_semantic_explore, which shows what the model publishes, not its source.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "Get Semantic Model", readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    parameters: z.object({ projectId: projectId(), catalogId: catalogId() }),
    execute: async (args, { log, session }) => {
      try {
        return text(await resolveService(session).getSemanticModelDocument(args.projectId, args.catalogId));
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_get_semantic_model" });
      }
    },
  });
};

/** Replaces the model document: separately permissioned, and only after the user has seen it. */
export const registerSaveSemanticModelTool: ToolRegister = (server) => {
  server.addTool({
    name: "peaka_save_semantic_model",
    description: `Saves a semantic model document to a semantic catalog, replacing the document it had (every model in it). It is validated first and refused with every problem found; a saved model takes effect at once for everyone who queries the catalog. Answers with the model names it defines. Needs the permission to manage catalogs.

    BEFORE RUNNING THIS TOOL:
      - Validate the document with peaka_validate_semantic_model until it is valid.
      - Check the metrics' numbers against plain SQL as peaka_get_semantic_model_guide describes.
      - Show the user what will be saved (explores, metrics and what they mean, what changed from the stored document) and save only when the user agrees.
    After saving, ask a few questions with peaka_semantic_query and compare them with the SQL results.

    ${PROJECT_ID_HINT}`,
    annotations: { title: "Save Semantic Model", readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    canAccess: requireWrite,
    parameters: z.object({ projectId: projectId(), catalogId: catalogId(), document: documentSchema() }),
    execute: async (args, { log, session }) => {
      try {
        return text(await resolveService(session).saveSemanticModel(args.projectId, args.catalogId, args.document));
      } catch (error) {
        handleToolError(error, log, { tool: "peaka_save_semantic_model" });
      }
    },
  });
};
