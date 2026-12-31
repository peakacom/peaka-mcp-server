export interface PeakaSession {
  accessToken: string;
  /**
   * True when the connection opted into read-only mode via `?readonly=true`
   * on the MCP endpoint. Write tools are hidden (not listed, not callable)
   * for such connections. Self-asserted by the caller and strictly
   * subtractive — it can only remove tools, never grant them.
   */
  readonly?: boolean;
  /**
   * Per-connection request timeout in ms, from the `timeoutSeconds` query
   * parameter on the MCP endpoint (`?timeoutSeconds=<n>`, max 600). Defaults
   * to {@link DEFAULT_TIMEOUT_MS} when absent, invalid, or above the max.
   */
  timeoutMs?: number;
  /**
   * The largest tool answer this connection takes, in characters, from the `maxAnswerChars` query parameter on the MCP
   * endpoint (`?maxAnswerChars=<n>`, 10,000 to 1,000,000), CUS-79. For a program that reads the answers rather than a
   * model. Defaults to {@link DEFAULT_ANSWER_CHARS} when absent, invalid or out of range.
   */
  answerChars?: number;
  [key: string]: unknown;
}

export interface GoldenSqlResult {
  result: GoldenSql[];
}

export interface GoldenSql {
  question: string;
  sql: string;
}

/** A stored golden SQL as `GET metadata/{projectId}/golden-sqls` returns it: the question is `content`. */
export interface StoredGoldenSql {
  id: string;
  content: string;
  metadata?: { prompt?: string; sql?: string; [key: string]: unknown };
}

export interface StoredGoldenSqlResult {
  result: StoredGoldenSql[];
}


export interface QueryContainer {
  query: string;
}

export interface TableMetadataResult {
  result: TableMetadata[];
}

export interface RelevantTablesResponse {
  status: "ready" | "partial" | "empty" | "unavailable";
  reason: string | null;
  index: string;
  coverage: "partial" | "unknown";
  tables: {
    projectId: string;
    catalogId: string;
    schemaName: string;
    tableName: string;
    catalog: string;
    description: string;
    columns: { name: string; type: string; description: string; primaryKey: boolean }[];
    metadataReadiness: "source_verified";
  }[];
  nextAction: string;
}

export type ProjectTableList =
  | { status: "listed"; scope: { catalogId?: string; schemaName?: string }; tables: number; tokens: number; legend: string; list: string }
  | {
      status: "too_large";
      reason: "too_many_tables" | "over_token_budget";
      scope: { catalogId?: string; schemaName?: string };
      tables: number;
      tokens?: number;
      schemas: { catalog: string; catalogId: string; schema: string; tables: number }[];
      nextAction: string;
    };

export interface ProjectMetadataEntry {
  id: string;
  content: string;
  metadata: TableMetadata;
}

export const METADATA_FORMATS = ["compact", "ddl"] as const;
export type MetadataFormat = (typeof METADATA_FORMATS)[number];
/** The parts of a compact or ddl answer, always given in this order. */
export const METADATA_LEVELS = ["catalogs", "schemas", "tables"] as const;
export type MetadataLevel = (typeof METADATA_LEVELS)[number];

export interface ProjectMetadataResponse {
  metadata: ProjectMetadataEntry[];
}

export interface TableMetadata {
  projectId: string;
  catalogId: string;
  catalogType: string;
  catalogSubType: string;
  catalogQueryName: string;
  catalogDisplayName: string;
  schemaName: string;
  tableName: string;
  tableDescription?: string;
  isCacheable: boolean;
  isDynamicTable: boolean;
  useWithAI: boolean;
  columns?: ColumnMetadata[];
  relations?: RelationsMetadata[];
  fullTableNameToBeUsedInSQLQueries: string;
}

export interface ColumnMetadata {
  columnName: string;
  columnDescription: string;
  dataType: string;
  order: number;
  isNotNull?: boolean;
  isSystem?: boolean;
  isUnique?: boolean;
  isPrimary?: boolean;
  isCategorical?: boolean;
  lineage?: LineageResult[];
  categoricalValues?: string[];
  sampleValues?: unknown[];
}

export interface LineageResult {
  tables: string[];
  column: string;
  columnDescription?: string;
  expression: string;
}

export interface RelationsMetadata {
  id: string;
  projectId: string;
  sourceCatalogId: string;
  sourceCatalogName: string;
  sourceSchemaName: string;
  sourceTableName: string;
  sourceColumnName: string;
  targetCatalogId: string;
  targetCatalogName: string;
  targetSchemaName: string;
  targetTableName: string;
  targetColumnName: string;
  type: RelationshipType;
}

export interface Catalog {
  id: string;
  name: string;
  displayName: string;
  catalogType: string;
  connectionId: string | null;
  /** What the catalog holds, written in Peaka; absent when none is written. */
  description?: string;
}

export interface Schema {
  catalogId: string;
  catalogName: string;
  schemaName: string;
  /** What the schema holds, written in Peaka; absent when none is written. */
  description?: string;
}

/** GET metadata/:projectId/descriptions: catalog and schema descriptions, a shared catalog's from its owner. */
export interface ScopeDescriptions {
  available: boolean;
  catalogs: {
    catalogId: string;
    description: string;
    schemas: { schemaName: string; description: string }[];
  }[];
}

export interface Table {
  catalogId: string;
  catalogName: string;
  schemaName: string;
  tableName: string;
  isCacheable: boolean;
  isDynamicTable: boolean;
  isCached: boolean;
}

export interface ColumnDetail {
  name: string;
  dataType: string;
  displayName: string;
  defaultValue: string | null;
  isNotNull: boolean;
  isUnique: boolean;
  desc?: string;
  /** The column's classification (DEV-4274): its tags, how each got there, and for an inherited one where from. */
  tags?: { label: string | null; origin: "MANUAL" | "EXTERNAL" | "SUGGESTED" | "INHERITED"; reason?: string | null }[];
}

export interface Cache {
  id: string;
  catalogId: string;
  schemaName: string;
  tableName: string;
  projectId: string;
  incrementalCacheSchedule: { expression: string; type: string } | null;
  fullRefreshCacheSchedule: { expression: string; type: string } | null;
}

export interface CacheExecutionProgress {
  numberOfCachedRecords: number;
  numberOfInsertedRecords: number;
  numberOfUpdatedRecords: number;
  numberOfDeletedRecords: number;
  lastOffset: string;
  lastCacheTxId: string;
}

export interface CacheExecutionInfo {
  id: string;
  status: string;
  error: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string;
  progress: CacheExecutionProgress | null;
}

export interface CacheActionLog {
  timestamp: string;
  action: string;
  message: string;
  cacheType: string;
  isScheduled: boolean;
}

export interface CacheStatus {
  id: string;
  status: string;
  catalogId: string;
  schemaName: string;
  tableName: string;
  projectId: string;
  lastIncrementalCacheExecution: CacheExecutionInfo | null;
  lastFullRefreshCacheExecution: CacheExecutionInfo | null;
  cacheActionLogs: CacheActionLog[];
}

export interface RefreshCacheFullResponse {
  status: string;
  message: string;
}

export interface RefreshCacheIncrementalResponse {
  status: string;
  message: string;
}

export type CacheScheduleInput =
  | { type: "BASIC"; expression: string }
  | { type: "NONE" };

export interface CreateCacheRequest {
  catalogId: string;
  schemaName: string;
  tableName: string;
  incrementalCacheSchedule?: CacheScheduleInput;
  fullRefreshCacheSchedule?: CacheScheduleInput;
}

export type CreateCacheBatchRequest = CreateCacheRequest[];

export interface UpdateCacheRequest {
  incrementalCacheSchedule: CacheScheduleInput;
  fullRefreshCacheSchedule: CacheScheduleInput;
}

export interface DeleteCacheResponse {
  ok: boolean;
}

export interface CreateSemanticCatalogRequest {
  name: string;
}

export interface SemanticCatalog {
  id: string;
  name: string;
  displayName: string;
  type: string;
  connectionId?: string | null;
}

export interface CreateSemanticTableRequest {
  schemaName: string;
  tableName: string;
  queryId: string;
}

export interface SemanticTable {
  tableId: string;
  catalogName?: string;
  catalogId?: string;
  schemaName: string;
  tableName: string;
}

export interface DeleteSemanticTableResponse {
  ok: boolean;
}

export interface QuerySchedule {
  type: string;
  // Deprecated single-duration form; newer responses use the fields below.
  expression?: string;
  repeatDuration?: string | null;
  cronExpression?: string | null;
  timezone?: string | null;
}

export interface SavedQuery {
  id: string;
  displayName: string;
  name: string;
  inputQuery: string;
  inputQueryRefId: string;
  queryType: string;
  schedule: QuerySchedule | null;
  path?: string | null;
  folderId?: string | null;
}

export type SavedQueryType = "PLAIN" | "MATERIALIZED";

export interface IntervalQueryScheduleInput {
  type: "interval";
  repeatDuration: string;
}

export interface CronQueryScheduleInput {
  type: "cron";
  cronExpression: string;
  timezone: string;
}

export interface NoneQueryScheduleInput {
  type: "none";
}

export type QueryScheduleInput =
  | IntervalQueryScheduleInput
  | CronQueryScheduleInput
  | NoneQueryScheduleInput;

export interface CreateQueryRequest {
  displayName: string;
  inputQuery: string;
  queryType: SavedQueryType;
  schedule?: QueryScheduleInput;
}

export interface UpdateQueryRequest {
  displayName?: string;
  inputQuery?: string;
  queryType?: SavedQueryType;
  schedule?: QueryScheduleInput;
}

export interface MaterializedQueryScheduleSettings {
  type: "interval" | "cron" | "none";
  repeatDuration: string | null;
  cronExpression: string | null;
  timezone: string | null;
}

export interface MaterializedQueryStatus {
  queryId: string;
  queryName: string;
  status: string;
  lastExecutionStartTime: string | null;
  nextExecutionStartTime: string | null;
  lastUpdateTime: string | null;
  scheduleSettings: MaterializedQueryScheduleSettings | null;
}

export interface DeleteQueryResponse {
  ok: boolean;
}

export interface RefreshMaterializedQueryResponse {
  status?: string;
  message?: string;
}

export type CatalogRelations = Record<string, Record<string, unknown>>;

export interface ColumnStatistics {
  columnName: string;
  distinctFraction: number;
}

export interface TableStatistics {
  catalogId: string;
  schemaName: string;
  tableName: string;
  columnStatistics: ColumnStatistics[];
}

export interface Connection {
  id: string;
  name: string;
  type: string;
  url?: string;
}

export type ConnectionDetail = { type: string } & Record<string, unknown>;

/** A SaaS table a statement read and how (DEV-4186); database tables are not listed. */
export interface QueryReadTable {
  table: string;
  cache: "live" | "preparing" | "ready" | "unknown" | string;
}

/**
 * A page of a run of the Partner API's Execute Query (async), in its COMPACT format (CUS-79): pages come from Trino's
 * own paging, so reading the next one never runs the query again.
 */
export interface QueryPage {
  queryId?: string;
  state?: string;
  columns?: { columnName: string; dataType?: string | null }[];
  data?: (string | null)[][];
  /** The SaaS tables read and how; on the first page only. */
  tables?: QueryReadTable[];
  /** The next page; absent on the last one. */
  nextUri?: string;
  /** What an access rule did to the answer for this caller; absent when nothing (DEV-4250). */
  governance?: QueryGovernance;
}

/** Tables whose rows an access rule limited and columns that read masked, by name only; never a rule or a value. */
export interface QueryGovernance {
  rowsLimited?: string[];
  masked?: { table: string; column: string; effect: string }[];
  unavailable?: boolean;
  note?: string;
}

/** How a page is asked for: rows at most, about this many bytes at most, seconds to wait for rows. */
export interface QueryPageOptions {
  pageSize: number;
  maxBytes: number;
  maxWait: number;
}

export enum RelationshipType {
  ManyToOne = "MANY_TO_ONE",
  OneToMany = "ONE_TO_MANY",
  OneToOne = "ONE_TO_ONE",
}

export interface Project {
  id: string;
  name: string;
  description: string | null;
  domain: string | null;
  webhookBaseUrl: string | null;
  createdAt: string;
  owner: string;
  // Null for projects not attached to a workspace (e.g. shared projects), as
  // returned by the flat GET /projects endpoint.
  workspaceId: string | null;
}

export interface MetadataRefreshResponse {
  [key: string]: unknown;
}

export type MetadataRefreshStatus =
  | "NOT_ACTIVE"
  | "COMPLETED"
  | "WAITING"
  | "ACTIVE"
  | "DELAYED"
  | "FAILED"
  | "PAUSED"
  | "STUCK";

export interface MetadataRefreshStatusResponse {
  status: MetadataRefreshStatus;
}

/** A question to one explore of a semantic model, as the Partner API takes it. */
export interface SemanticQueryRequest {
  catalogId?: string;
  catalog?: string;
  model: string;
  explore: string;
  metrics?: string[];
  dimensions?: (string | { field: string; grain?: string })[];
  filters?: Record<string, unknown>;
  segments?: string[];
  having?: Record<string, unknown>;
  parameters?: Record<string, unknown>;
  sort?: { field: string; direction?: "asc" | "desc" }[];
  limit?: number;
  totals?: "none" | "rollup" | "grand";
  pivot?: { field: string; values?: string[] };
}

/** The first page of a semantic question's run, with the statement it was asked as. */
export interface SemanticQueryPage extends QueryPage {
  statement?: string;
  reference?: string;
  /** Which rollup answered the question (used), or none, and why each candidate did or did not fit. */
  rollup?: SemanticRollupDecision;
}

export interface SemanticRollupDecision {
  model: string;
  explore: string;
  used?: string | null;
  candidates?: { rollup: string; reason: string; detail?: string | null }[];
}

/** A model document format: the stored JSON, the same tree in YAML, or an Apache Ossie export. */
export type SemanticModelFormat = "json" | "yaml" | "ossie";
