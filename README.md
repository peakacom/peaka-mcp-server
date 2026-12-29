# peaka-mcp-server

Model Context Protocol (MCP) is a [new, standardized protocol](https://modelcontextprotocol.io/introduction) for managing context between large language models (LLMs) and external systems.

Peaka Model Context Protocol server that provides access to Peaka's text2SQL capabilities.

This server enables LLMs to inspect schemas and execute sql queries on provided Peaka projects.

## Components

### Resources

- `peaka_sql_query_rule_set`
  - Peaka SQL Query Rule Set is guidelines for writing sql queries for Peaka.
- `peaka_artifact_template`
  - Style guide and HTML template for generating visual reports, dashboards, and artifacts from Peaka query results.

### Tools

Every project-scoped tool takes a `projectId` argument. If the MCP client does not already know the projectId, it should call `peaka_list_projects` first and pass the chosen id to subsequent calls. The server itself is stateless with respect to project selection — each call carries its own projectId.

- `peaka_list_projects`
  - List all projects accessible with the current API key. For Partner API keys, enumerates projects across all organizations and workspaces. For Project API keys, returns the single project bound to the key.
- `peaka_query_golden_sqls`
  - Query question/sql pairs from Peaka's golden sql vector store. If an existing query matches the user's question, it can be reused directly. Uses the project's embedding model.
- `peaka_list_golden_sqls`
  - List every golden SQL (question/SQL pair) saved in the project, with its id. Reads the stored pairs as they are, without the embedding model.
- `peaka_execute_sql_query`
  - Runs the given sql query on Peaka and returns its first page: up to 500 rows that fit one answer, and a cursor for `peaka_read_query_page` when more rows follow.
- `peaka_list_project_tables`
  - List every table of the project, or of one catalog or schema, one line each: name, cache state, description, column names and joins. The start for a data question.
- `peaka_search_relevant_tables`
  - Find up to 10 candidate tables for a question, with current accessible columns, descriptions and index coverage. Start here for data questions, then fetch metadata for the relevant scope. When the index is unavailable or results are unhelpful, use catalog/schema/table discovery. Requires the gateway's `/metadata/{projectId}/relevant-tables` endpoint; it does not execute SQL or rebuild the index.
- `peaka_get_project_metadata`
  - Get metadata for all catalogs, schemas, and tables in the Peaka project in a single call. Optionally filter by `catalogId` and/or `schemaName`.
- `peaka_list_catalogs`
  - List all available catalogs in the Peaka project. Returns catalog names, types, and connection info.
- `peaka_list_schemas`
  - List all available schemas for a given catalog in the Peaka project.
- `peaka_list_tables`
  - List all available tables for a given catalog and schema in the Peaka project.
- `peaka_list_columns`
  - List all columns for a given table in the Peaka project. Returns column names, data types, and constraints.
- `peaka_get_relations`
  - Get table relationships (foreign keys) for a catalog. Useful for constructing accurate JOINs.
- `peaka_get_table_statistics`
  - Get column-level statistics for a table, including distinct-value fractions per column.
- `peaka_create_cache`
  - Create a cache for a table in the Peaka project. Caching a table improves query performance by storing the data locally.
- `peaka_create_cache_batch`
  - Create caches for multiple tables in a single call. Preferred over repeated `peaka_create_cache` calls.
- `peaka_get_cache_statuses`
  - Get all cache statuses for tables in the Peaka project, including current caching state, execution history, and progress.
- `peaka_refresh_cache_full`
  - Trigger a full refresh on an existing cache.
- `peaka_refresh_cache_incremental`
  - Trigger an incremental update on an existing cache, fetching only new or changed rows.
- `peaka_update_cache`
  - Update cache settings (schedules) on an existing cache. Replaces both schedules entirely each call.
- `peaka_delete_cache`
  - Delete an existing cache; the underlying table is not affected.
- `peaka_list_queries`
  - List all saved queries in the Peaka project. Returns query names, SQL content, and whether they are plain or materialized.
- `peaka_get_query`
  - Read a single saved query by its ID. Returns the full query object including SQL, type, and the materialized-query refresh schedule.
- `peaka_execute_query`
  - Execute a saved query by its ID in the Peaka project.
- `peaka_read_query_page`
  - Read the next page of a query result with the cursor of the last answer of `peaka_execute_sql_query`, `peaka_execute_query` or this tool. Pages come from the query engine's own paging, so the query is not run again.
- `peaka_create_query`
  - Create a named, saved query in the project's semantic layer. Returns the created query including its ID. For materialized queries, accepts an optional `schedule` to set the auto-refresh cadence — `{type: "interval", repeatDuration: "PT6H"}`, `{type: "cron", cronExpression: "0 0 * * *", timezone: "UTC"}`, or `{type: "none"}` to disable.
- `peaka_update_query`
  - Update an existing saved query's display name, SQL body, and/or auto-refresh `schedule` (interval, cron, or `{type: "none"}` to disable; materialized queries only).
- `peaka_delete_query`
  - Delete a saved query from the Peaka project.
- `peaka_refresh_materialized_query`
  - Trigger a refresh on a materialized saved query. Use `peaka_list_queries` to find query IDs whose `queryType` is `MATERIALIZED`.
- `peaka_get_materialized_query_statuses`
  - Inspect the auto-refresh state of materialized queries: last refresh status, last/next scheduled execution, and schedule settings. Pass a `queryId` for a single query or omit it to list all.
- `peaka_list_connections`
  - List all data source connections in the Peaka project, including each connection's id, name, and type.
- `peaka_get_connection_detail`
  - Get connection-specific configuration detail for a data source connection.
- `peaka_create_semantic_catalog`
  - Create a semantic catalog in the Peaka project. A semantic catalog groups semantic tables (saved queries surfaced as queryable tables) under a single namespace.
- `peaka_create_semantic_table`
  - Create a semantic table inside a semantic catalog, backed by a saved query. Requires `catalogId`, `schemaName`, `tableName`, and `queryId`.
- `peaka_delete_semantic_table`
  - Delete a semantic table from a semantic catalog. The underlying saved query is not affected.
- `peaka_list_semantic_models`
  - List the project's semantic models: catalogs, models and the explores each offers.
- `peaka_describe_semantic_explore`
  - Describe an explore (or a whole model): metrics, dimensions with their time grains, parameters, descriptions.
- `peaka_list_semantic_questions`
  - List the models' saved questions, each as the SQL statement that asks it.
- `peaka_semantic_query`
  - Ask an explore a structured question (metrics, dimensions, filters, sort, limit); Peaka writes and runs the statement as the caller and returns it with the first page of rows. Refusals keep their semantic codes.
- `peaka_compile_semantic_query`
  - The SQL statement a structured question becomes and which rollup would answer it, without running it.
- `peaka_list_semantic_rollups`
  - List a semantic catalog's rollups (pre-aggregated tables) and whether questions they fit are answered from them now.
- `peaka_import_semantic_ossie`
  - Read an Apache Ossie document into a draft model document; nothing is stored.
- `peaka_validate_semantic_model`
  - Check a semantic model document against a semantic catalog without storing it.
- `peaka_get_semantic_model_guide`
  - How to write a semantic model: the workflow, every key of the format, and how to check that the metrics give the right numbers.
- `peaka_get_semantic_model_template`
  - A complete example model document from the model library Peaka validates with.
- `peaka_get_semantic_model`
  - The model document stored on a semantic catalog, as written: the document to edit, with its revision.
- `peaka_save_semantic_model`
  - Save a model document to a semantic catalog, replacing the stored one. Validated first; with the `revision` the document was read at, refused when someone saved the model since; needs the permission to manage catalogs. Not available in read-only mode.
- `peaka_refresh_project_metadata`
  - Refresh project metadata for a specific catalog. Long-running; triggers the refresh and polls for completion.
- `peaka_get_metadata_refresh_status`
  - Check the current status of a metadata refresh job for a specific catalog.

## Usage with Claude Desktop

- Edit the configuration file `config.json`:
  - on macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
  - on Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Add the following configuration to the `mcpServers` object:

```json
{
  "mcpServers": {
    "peaka": {
      "command": "npx",
      "args": ["-y", "@peaka/mcp-server-peaka@latest"],
      "env": {
        "PEAKA_API_KEY": "<YOUR_API_KEY>"
      }
    }
  }
}
```

Change the `{PEAKA_API_KEY}` with your project API Key. Check out Peaka Documentation for creating your API Key and follow detailed instructions by clicking [here](https://docs.peaka.com/how-to-guides/how-to-generate-api-keys).

- Restart Claude Desktop

## Packaging as a Claude Desktop extension

This repo ships with a `pack` script that builds the server and then runs `mcpb pack` (from [`@anthropic-ai/mcpb`](https://www.npmjs.com/package/@anthropic-ai/mcpb)) to produce a `.mcpb` bundle — a zip-like archive containing the built server and `manifest.json` that Claude Desktop can load as a custom MCP extension.

```bash
npm run pack
```

This produces `peaka-mcp-server.mcpb` at the repo root. To install it, open Claude Desktop → Settings → Extensions -> Advanced Settings -> Install Extension -> Select the `.mcpb` file -> Enter your API key when prompted and enable the extension.

## Environment variables

You can use following environment variable for configuration:

| Name                 | Description                                             | Default Value                       |
| -------------------- | ------------------------------------------------------- | ----------------------------------- |
| PEAKA_API_KEY        | Project API key for authenticating with Peaka services (stdio mode). | -                                   |
| PARTNER_API_BASE_URL | Base URL for Peaka partner API                          | https://partner.peaka.studio/api/v1 |
| OAUTH_ISSUER         | Authorization server issuer, used to validate the `iss` claim of incoming access tokens (httpStream mode, **required**). | -                    |
| OAUTH_JWKS_URI       | Authorization server JWKS endpoint used to verify access-token signatures (httpStream mode, **required**). | -                    |
| OAUTH_REQUIRED_SCOPE | Scope an access token must carry to be accepted (httpStream mode). | `user_access`             |
| OAUTH_RESOURCE       | Expected token audience (this MCP server's resource URL). When set, tokens whose `aud` does not match are rejected. Leave unset until the authorization server binds `aud` to the resource. | -                    |

## Request timeout (httpStream)

The Partner API request timeout defaults to **60 seconds**. Override it per
connection with the `timeoutSeconds` query parameter on the MCP endpoint URL —
for example `https://mcp.peaka.studio/mcp?timeoutSeconds=120`. This lets a slow
or on-prem deployment be tuned from the URL without a rebuild.

The maximum is **600 seconds** (10 minutes). A value above the maximum, or an
absent/invalid one (non-numeric, zero, negative), falls back to the 60s default
rather than being clamped — so a unit mistake like `timeoutSeconds=60000` (meant
as milliseconds) can't hold a request open for hours.

## Answer size and query pages

Every tool answer is kept within **40,000 characters** (about 10,000 tokens), what a model's context takes without the
client cutting or refusing it. An answer over it is replaced by `{ tooLarge, characters, budget, note }` saying how to
narrow the request.

A program that reads the answers itself, rather than a model, can raise the limit for its connection with the
`maxAnswerChars` query parameter on the MCP endpoint URL, from 10,000 to 1,000,000 characters — for example
`https://mcp.peaka.studio/p/<projectId>/mcp?maxAnswerChars=500000`. In stdio mode the same setting is the
`PEAKA_MCP_MAX_ANSWER_CHARS` environment variable. An absent or out-of-range value is the default.

`peaka_execute_sql_query`, `peaka_execute_query` and `peaka_read_query_page` answer a page at a time:

| Parameter | Meaning | Default |
|---|---|---|
| `pageSize` | Rows on one answer, 1 to 10,000; fewer come when they would pass the answer size | 500 |
| `maxChars` | The largest answer in characters, held to the connection's `maxAnswerChars` | the connection's |

An answer is `{ columns, rows, returnedRows }`, with `tables` (SaaS tables read live or from a cache) on the first page,
and `cursor` plus a `note` when more rows follow: pass the cursor to `peaka_read_query_page` for the next page. Pages
come from the query engine's own paging, so reading them never runs the query again; read them in order and within
5 minutes of each other. On a connection of the default size a value longer than 2,000 characters is cut
(`truncatedCells`, `cellsCutTo`); on a larger one values are kept whole. A single row larger than the answer has its
values cut shorter until it fits, and keeps the cursor.

For bulk data, the Partner API's Execute Query (async) and exports return every row without these limits.

## Contact

For feature requests and bugs, please create an issue in this repo. For further support, see the following resources:

- [Peaka Community Discord](https://discord.com/invite/peaka)

### Paged metadata management (DEV-4102)

`peaka_list_table_metadata` reads one page of authorized collected table summaries, including AI-excluded tables. It requires metadata management permission. Use `catalogId`, `schemaName` and `limit` (1–50, default20); continue with `nextCursor` and the same arguments. An empty page may still have `hasMore:true`. Cursors expire after15minutes; results are not a source inventory or consistent snapshot. Columns/samples/relations are not returned. Use ordinary discovery tools to inspect source structure.

`peaka_get_metadata_operation` reads the exact refresh `runId` returned by admission. Only `done` means success; partial/cancelled/paused/failed results do not. Legacy metadata/status tools remain available. New tools require a gateway with these endpoints and fail explicitly on older servers; they never silently fetch the whole project or poll a different operation.
