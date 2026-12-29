/**
 * How to write a Peaka semantic model, for an agent that has never seen one. Kept short on purpose: the
 * template (peaka_get_semantic_model_template) shows every key, the validator names every mistake, and this
 * says what neither of them can - which choices give wrong numbers while still being valid.
 */
export const SEMANTIC_MODEL_GUIDE = `# Writing a Peaka semantic model

A semantic catalog stores one document: a model object, or an array of them. It is JSON; peaka_get_semantic_model and peaka_save_semantic_model also read and write it as YAML, and as Apache Ossie for other tools (peaka_import_semantic_ossie reads one in). Each model is published as a schema and each of its explores as a table, <catalog>.<model>.<explore>, answering with metrics (already aggregated) and dimensions.

## Workflow

1. Learn the sources. Use peaka_list_project_tables / peaka_get_project_metadata (or peaka_list_columns, peaka_get_relations) and check facts with peaka_execute_sql_query: row counts, whether a key is unique, how two tables join, what values a status column holds. A source is written the way project SQL names it: catalog.schema.table, or peaka.query.<name> for a saved query.
2. Pick the catalog. peaka_list_semantic_models lists the semantic catalogs; peaka_create_semantic_catalog makes a new one. If the catalog already has a model, read it with peaka_get_semantic_model and change that document: saving replaces the whole document, every model in it.
3. Start from peaka_get_semantic_model_template when writing from scratch. Keys starting with "_" are comments; drop them or keep them, they are ignored.
4. Validate with peaka_validate_semantic_model and fix every problem it lists. Repeat until valid.
5. Check the numbers by hand before saving (see "Getting the numbers right"): for each metric, write the plain SQL that computes it and note the result for a breakdown or two.
6. Show the user what the model offers (explores, metrics with their meaning, dimensions) and what you checked, and save with peaka_save_semantic_model only after the user agrees. When changing a stored model, pass the revision peaka_get_semantic_model gave: the save is refused if someone saved the model since. Saving takes effect at once for everyone using the catalog. For a model that is already in use, prefer saving the draft to a new semantic catalog first.
7. After saving, ask the same breakdowns with peaka_semantic_query and compare with step 5. A difference is a modelling error; fix it rather than explaining it away.

## Shape

Keys are snake_case; an unknown key is an error (so a typo cannot silently switch something off).

model: name, label, description, datasets[], relationships[], explores[], metrics[], parameters[], queries[], required_filters[]

dataset: name, source, primary_key[] (column names), fields[], segments[], label, description, always_filters[], hidden, from
  - primary_key is required for every dataset that owns a metric, and it must really be unique: totals across a join are de-duplicated by it.
  - always_filters: predicates over the dataset's own fields that hold wherever it is read (e.g. "\${deleted} = false").
  - from: another dataset this one is a second role of: the same table, fields and keys under its own name, so one table can be joined twice on different keys (billing and shipping country, current and previous segment). Give it only name, from and its own relationship; it takes no source or fields.
  - segments: named filters over the dataset, { "name": "fiber", "expression": "\${technology} = 'FIBER'", "label", "description", "synonyms", "folder" }. Published as Boolean fields (dataset.fiber) and asked by name in a question's segments. Define one for each condition people say in words ("fiber subscribers", "active customers"), so callers do not rebuild it from fields.

field: name, expression, datatype, label, description, hidden, allowed_values[], synonyms[], folder, time{}
  - expression is Trino SQL relative to the dataset: a column name, or an expression over columns. \${other_field} refers to a field of the same dataset, \${dataset.field} to any field of the model.
  - datatype: String, Integer, Long, Decimal, Double, Boolean, Date, DateTime, DateTimeTz.
  - hidden: true keeps a field usable inside the model (keys, raw amounts) but not offered as a dimension.
  - synonyms: other words people use for it ("area" for region); they help callers find the field, they are not names to ask by. folder: where a picker shows it, "Customer" or "Customer/Address" (metrics and segments take both too).
  - time: { "kind": "truncation", "grains": ["day","week","month","quarter","year"], "default_grain": "month" } makes a time dimension, published as dataset.field__month etc. kind "extraction" returns parts (month of year, day_of_week) as numbers. Optional: week_start_day (MONDAY...), fiscal_year_start_month (1-12), timezone ("Europe/Istanbul").

relationship: name, from, to, from_columns[], to_columns[] (or sql_on with \${dataset.field} references), relationship, join_type
  - relationship is the cardinality read from -> to: one_to_one, many_to_one, one_to_many, many_to_many. It decides whether a join can multiply rows, so it must match the data.
  - join_type defaults to left_outer.

metric: name, owner_dataset, aggregation, expression, label, description, datatype, filters[], percentile, synonyms[], folder
  - aggregation: sum, count, count_distinct, avg, min, max, median, percentile (with "percentile": 0-100), list, custom (expression is the whole aggregate), derived (arithmetic over other metrics).
  - owner_dataset is the dataset whose rows are counted; a derived metric has none and must declare datatype.
  - filters narrow the metric's own rows: "deceased_patient_count" = count_distinct id with filters ["\${is_deceased}"].
  - derived: { "name": "avg_cost", "aggregation": "derived", "expression": "\${total_cost} * 1.0 / \${encounter_count}", "datatype": "Double" }

explore: name, base, joins[], label, description, fields[], required_filters[], default_filters{}, default_filters_unless{}, always_filters[], always_having[], aliases{}, synonyms[]
  - base is the dataset a question starts from; joins lists relationship names (or a relationship written in place) the explore may follow. Leaving a join out is how a breakdown is not offered.
  - fields: absent offers everything reached; "-x" removes; any entry without "-" makes it an allow-list; "dataset.*" names a dataset's fields, a bare name a metric.
  - required_filters: the caller must filter on these. default_filters: applied unless the caller filters that field. always_filters: applied always, the caller cannot see or change them (tenant scope). always_having: over metrics, "\${order_count} >= 2".
  - default_filters_unless: more fields that set a default aside when the caller filters them, keyed by the default's field: { "kpi.is_latest_month": ["kpi.month"] } drops "latest month only" when the caller asks for a month, instead of answering nothing.
  - aliases: shorter names the explore publishes fields under, keyed by reference: { "customer_segment.segment_name": "segment" }. Callers may ask by either. A plain identifier: no dot, no "__".
  - With no explores, one is made per connected group of datasets; declaring them is better, with a description saying what a row is.

parameter: name, type (string, number, boolean, date, timestamp, field), default_value, allowed_values[], label. Referred to as \${param.name}.

queries (saved questions): name, explore, dimensions ["dataset.field", "dataset.field:month"], metrics[], filters{}, having{}, row_limit, totals, label, description, persist { cron, grace_period_seconds, refresh_key }.

rollups: name, explore, dimensions ["dataset.field", "dataset.field:month"], metrics[], description, persist { cron, grace_period_seconds, refresh_key }
  - A table Peaka keeps pre-aggregated for one explore. A question to that explore that asks for a subset of its dimensions (a time dimension at its grain or coarser), filters only on them, and asks for its metrics is answered from the table, with the same answer the sources give; any other question is computed from the sources. The smallest fitting rollup wins.
  - Sums, counts, min, max and averages roll up to fewer dimensions; a count_distinct is read only at exactly the kept dimensions. A derived metric is answered when the metrics it is made of are kept.
  - Keep a rollup to what the frequent questions need: one per dashboard or common breakdown. Every dimension multiplies its rows.
  - peaka_compile_semantic_query shows which rollup a question would use and why the others do not fit; peaka_list_semantic_rollups whether each is built.
  - refresh_key (rollups and persisted questions): a cheap SQL query whose answer changes when the data does, e.g. "SELECT max(updated_at) FROM oracle.sales.orders". The cron then says how often to check, and the table is rebuilt only when the answer changed. Without it every scheduled run rebuilds.

extensions (model level): { "peaka.metric_filters": "auto" | "case" | "where" } chooses how filtered metrics are computed: case keeps one scan with CASE inside the aggregates, where computes each filtered metric with its filter as a WHERE (lets a database source aggregate it), auto (default) uses where for sources that aggregate themselves. The numbers are the same; only the work differs.

## Getting the numbers right

The validator checks references and shape, not meaning. A valid model can still give wrong numbers. Check each of these with SQL:
- primary_key: SELECT count(*), count(DISTINCT key) on the source must be equal. A wrong key makes totals across joins wrong.
- Cardinality: for from -> to many_to_one, each from row has at most one match (group by the to_columns on the to table, max count must be 1). A one_to_many declared as many_to_one inflates sums.
- Counting things: the number of customers is count_distinct of the customer key on the customers dataset, not count(*) on orders.
- Averages and rates: use avg, or a derived metric dividing two totals. Never a sum of a ratio column, never an average of averages.
- A metric belongs to the dataset whose grain it is measured at: order amount on orders, line amount on order_items. Do not sum an order-level column from the line level.
- Conditional metrics: use the metric's filters, not a CASE inside sum, so the meaning is visible.
- Units and money: say the currency and unit in the description; keep money as Decimal.
- Time: give date and timestamp fields a time spec; check the source's time zone and set timezone when it is not UTC.

## Making it usable

- Every explore, metric and visible field gets a label and a one-sentence description; say what one row of an explore is. Agents and BI users read these to choose.
- Name things in the business's words (snake_case): revenue, active_customer_count, not sum_amt.
- Hide technical columns (ids, raw flags, internal amounts used by metrics).
- allowed_values on a field with a small closed set (status, segment) helps callers filter correctly.
- Add saved questions for the questions people ask most.

## Asking

peaka_semantic_query takes metrics, dimensions (with a grain), filters, segments, having, sort, limit, totals and pivot. Use segments for the conditions the model names; the answer's rollup says whether a rollup answered it.

Refusals at query time carry a code (UNKNOWN_METRIC, NOT_OFFERED, UNREACHABLE_FIELD, GRAIN_UNSUPPORTED, ...) and what is offered instead; read them, they usually name the fix.`;
