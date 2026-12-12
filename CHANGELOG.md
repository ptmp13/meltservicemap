# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Service details flyout now shows an APM-style overview: transaction type / environment / latency metric selectors, "Key metrics" charts (Latency, Throughput, Failed transaction rate) and a searchable "Transactions" table with per-transaction sparklines and an "Open in APM" link (`public/components/service_overview.tsx`).
- `GET /api/meltservicemap/service_overview` route (`server/routes/service_overview.ts`) computing those series from the 1m `transaction` metrics in the configured APM metric indices.

### Changed
- Graph layout in `public/components/layout.ts` now uses [`@dagrejs/dagre`](https://github.com/dagrejs/dagre) (left-to-right ranking) instead of hard-coded column/row positions.

## [1.0.0] - 2026-11-12

### Added
- Initial release of the `meltservicemap` Kibana Observability Service Map plugin (`3612e38`).
- React Flow (`@xyflow/react`) based interactive service map canvas with zoom, pan, minimap, controls, and automatic layout positioning.
- Service nodes featuring health status indicators, throughput (TPM), latency, error rate badges, and environment tags.
- Database and external destination nodes displaying call rate, latency, and resource type identification.
- Service details flyout drawer showing service metrics, downstream dependencies, recent logs, and error traces.
- Interactive toolbar with service and environment filters, search capabilities, time range controls, and auto-refresh.
- Server APIs for topology data, available services list, and service details querying Elasticsearch APM metrics and trace indices.
