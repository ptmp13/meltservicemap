# meltservicemap (Kibana Observability Service Map with React Flow)

Custom Observability Service Map plugin for Kibana built using **React Flow** (`@xyflow/react`).

Designed specifically for Elastic APM and OpenTelemetry traces (such as the `go-otlp-demo` application).

---

## Features

- **Interactive Topology Map**: Built with React Flow v12 (`@xyflow/react`), with pan, zoom, minimap, background grid, and fit-view controls.
- **Service & Dependency Nodes**:
  - Service nodes (`go-otlp-demo`, etc.) with health indicators, throughput (TPM), latency, error rate badges, and environment tags.
  - External / Database resource nodes (`elasticsearch`, `redis`, `http`, etc.) with database/cloud icons and call stats.
- **Connection Edges**:
  - Animated bezier curves color-coded by health status.
  - Call volume and average latency labels.
- **Filtering & Search**:
  - Filter by Service (`All` or focus on `go-otlp-demo`).
  - Filter by Environment (`tracing`, `production`, etc.).
  - Time range selector (Last 15m, 1h, 24h, 7d).
  - Search bar to highlight matching nodes.
  - Auto-refresh options (10s, 30s, 1m).
- **Service Details Flyout**:
  - Metric statistics (Throughput, Avg Latency, Error Rate).
  - Service metadata (Language, Agent, Target Index).
  - Inbound & Downstream dependencies table.
  - Recent application logs queried from `logs-apm.app.go_otlp_demo-tracing`.
  - Recent errors from `logs-apm.error-tracing`.
  - Quick action links to APM Traces and Discover Logs.
- **Observability Integration**:
  - Registered under the **Observability** navigation menu category in Kibana.
  - Accessible via URL query parameters (e.g. `/app/meltservicemap?serviceName=go-otlp-demo`).

---

## Elasticsearch Indices Used

The plugin aggregates telemetry from:
- **Traces**: `traces-apm-tracing`, `traces-apm*`, `traces-*`
- **Destination Metrics**: `metrics-apm.service_destination.*`, `metrics-apm.service_destination*-tracing`, `metrics-apm*`
- **Summary Metrics**: `metrics-apm.service_summary.*`, `metrics-apm.service_transaction.*`, `metrics-apm.transaction.*`
- **Logs & Errors**: `logs-apm.app.go_otlp_demo-tracing`, `logs-apm.error-tracing`, `logs-apm*`

---

## Running in Development

From the Kibana repository root:

```bash
cd /Users/tmp13/Projects/ELK/kibana-dev/kibana
yarn start
```

Or watch the plugin bundle in development:

```bash
cd /Users/tmp13/Projects/ELK/kibana-dev/kibana/plugins/meltservicemap
yarn plugin-helpers dev --watch
```
