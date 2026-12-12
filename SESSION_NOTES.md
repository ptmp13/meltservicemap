# SESSION NOTES: meltservicemap (Kibana Observability Service Map plugin)

Goal: build a custom service map for Observability using React Flow (`@xyflow/react`),
rendered inside a Kibana plugin.

Plugin location:
`/Users/tmp13/Projects/ELK/kibana-dev/kibana/plugins/meltservicemap`

Kibana repo: `/Users/tmp13/Projects/ELK/kibana-dev/kibana` (branch `9.3`, version 9.3.0)

---

## 1. Plugin Architecture & Configuration ✅ DONE

- `kibana.json`:
  - `id`: `meltservicemap`
  - `server`: `true`
  - `ui`: `true`
  - `requiredPlugins`: `["navigation"]`

- `common/index.ts`:
  - Constants: `PLUGIN_ID`, `PLUGIN_NAME`, API routes (`/api/meltservicemap/*`).
  - Common models for Service Map nodes, edges, metrics, and log details.

---

## 2. Server Implementation (`server/`) ✅ DONE

- `server/routes/service_map.ts`:
  - `GET /api/meltservicemap/service_map`: Queries destination metrics (`metrics-apm.service_destination.*`, `traces-apm-tracing`), service summaries (`metrics-apm.service_summary.*`), computes throughput, latency, and error rate, and returns graph topology with fallback for `go-otlp-demo`.
  - `GET /api/meltservicemap/services`: Lists available services and environments.
  - `GET /api/meltservicemap/service_details`: Fetches service stats, downstream dependencies, and recent logs from `logs-apm.app.go_otlp_demo-tracing` and errors from `logs-apm.error-tracing`.
- `server/plugin.ts` & `server/index.ts`: Registers routes with scoped Elasticsearch client and route security configuration.

---

## 3. UI Implementation with React Flow (`public/`) ✅ DONE

- `public/plugin.ts`: Registers application in Kibana navigation under `DEFAULT_APP_CATEGORIES.observability` with `euiIconType: 'apmApp'`.
- `public/components/app.tsx`: Main canvas with `ReactFlowProvider`, `Controls`, `MiniMap`, `Background`, toolbar, and flyout integration.
- `public/components/service_node.tsx`: Service node matching official Elastic APM Service Map look (health indicator ring, TPM, latency, error rate badges, environment chip).
- `public/components/database_node.tsx`: Database & external destination node (cylinder/globe icon, call rate, latency).
- `public/components/toolbar.tsx`: Filters for Service (`go-otlp-demo`), Environment (`tracing`), Time Range, node search, and auto-refresh.
- `public/components/service_details_flyout.tsx`: Flyout drawer showing metrics, dependencies, recent logs, recent errors, and quick actions to APM traces and Discover logs.
- `public/components/layout.ts`: Automatic graph positioning for services and dependencies.

---

## 4. Indices Queried

- `traces-apm-tracing`
- `metrics-apm.service_destination.*` (1m, 10m, 60m)
- `metrics-apm.service_summary.*` (1m, 10m, 60m)
- `metrics-apm.service_transaction.*`
- `metrics-apm.transaction.*`
- `logs-apm.app.go_otlp_demo-tracing`
- `logs-apm.error-tracing`
