import { schema } from '@kbn/config-schema';
import type { IRouter, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import {
  SERVICE_MAP_API_PATH,
  SERVICES_API_PATH,
  SERVICE_DETAILS_API_PATH,
  ServiceMapResponse,
  ServiceMapNode,
  ServiceMapEdge,
  ServiceDetailResponse,
  FailedTransaction,
  ServiceHealth,
  ServiceMetrics,
} from '../../common';
import { resolveServiceCalls, buildTargetLookup, callKey } from './service_resolution';

// Defaults used when the Observability (APM) index settings of the current space don't define a value.
// The names match the fields on the APM settings page (app/apm/settings/apm-indices).
const DEFAULT_METRIC_INDICES =
  'metrics-apm.service_destination.*,metrics-apm.service_destination*-tracing,metrics-apm.service_summary.*,metrics-apm.service_transaction.*,metrics-apm.transaction.*,metrics-apm*';
const DEFAULT_ONBOARDING_INDICES =
  'logs-apm.app.*,logs-apm.app.go_otlp_demo-tracing,logs-apm.error-tracing,logs-apm*,logs-*';
const DEFAULT_ERROR_INDICES =
  'logs-apm.error-tracing,logs-apm*,logs-*';
const DEFAULT_TRANSACTION_INDICES =
  'traces-apm-tracing,traces-apm*,traces-*';

const APM_INDICES_SAVED_OBJECT_TYPE = 'apm-indices';
const APM_INDICES_SAVED_OBJECT_ID = 'apm-indices';

interface ConfiguredIndices {
  metric: string;
  onboarding: string;
  error: string;
  transaction: string;
}

// Reads the Observability > APM > Indices settings saved for the current space
// (the `apm-indices` saved object, fetched through the request-scoped client so it is space aware)
// and exposes them under the same names as the settings page:
//   metric      <- Metrics Indices      (destination + service summary metrics, service list)
//   onboarding  <- Onboarding Indices   (logs)
//   error       <- Error Indices        (logged errors)
//   transaction <- Transaction Indices  (failed transactions)
// Any value that isn't configured falls back to the built-in default.
export async function getConfiguredIndices(
  savedObjectsClient: SavedObjectsClientContract,
  logger: Logger
): Promise<ConfiguredIndices> {
  let apmIndices: Record<string, string | undefined> = {};
  try {
    const so = await savedObjectsClient.get<{ apmIndices?: Record<string, string | undefined> }>(
      APM_INDICES_SAVED_OBJECT_TYPE,
      APM_INDICES_SAVED_OBJECT_ID
    );
    apmIndices = so.attributes?.apmIndices ?? {};
  } catch (e: any) {
    if (e?.output?.statusCode !== 404) {
      logger.warn(`Unable to read APM index settings, using defaults: ${e?.message ?? e}`);
    }
  }
  const pick = (value: string | undefined, fallback: string) => value?.trim() || fallback;
  return {
    metric: pick(apmIndices.metric, DEFAULT_METRIC_INDICES),
    onboarding: pick(apmIndices.onboarding, DEFAULT_ONBOARDING_INDICES),
    error: pick(apmIndices.error, DEFAULT_ERROR_INDICES),
    transaction: pick(apmIndices.transaction, DEFAULT_TRANSACTION_INDICES),
  };
}

function determineHealth(errorRate: number): ServiceHealth {
  if (errorRate >= 10) return 'critical';
  if (errorRate >= 2) return 'warning';
  return 'healthy';
}

// Builds the aggregation that computes the "official" APM transaction group error rate,
// based on the `service_transaction` metricset (1m interval) `event.success_count` field:
// error rate = 1 - (sum(event.success_count) / value_count(event.success_count)).
function buildServiceTransactionErrorAgg() {
  return {
    filter: {
      bool: {
        filter: [
          { term: { 'metricset.name': 'service_transaction' } },
          { term: { 'metricset.interval': '1m' } },
        ],
      },
    },
    aggs: {
      successful_or_failed: { value_count: { field: 'event.success_count' } },
      successful: { sum: { field: 'event.success_count' } },
    },
  };
}

// Extracts { requestCount, errorRate } from the buildServiceTransactionErrorAgg() result.
// Returns null when there is no `service_transaction` metric data available, so callers can
// fall back to a legacy heuristic (e.g. raw transaction/span event.outcome counting).
function computeErrorRateFromServiceTransaction(
  agg: any
): { requestCount: number; errorRate: number } | null {
  const total = agg?.successful_or_failed?.value;
  const successful = agg?.successful?.value;
  if (typeof total === 'number' && total > 0) {
    const errorRate = +(((total - (successful || 0)) / total) * 100).toFixed(1);
    return { requestCount: total, errorRate };
  }
  return null;
}

// Resolves an Elasticsearch date-math expression (e.g. "now-24h") or ISO string to a Date.
export function resolveDateMath(expr: string | undefined, fallback: Date): Date {
  if (!expr) return fallback;
  if (expr === 'now') return new Date();
  const match = expr.match(/^now-(\d+)([smhdwMy])$/);
  if (match) {
    const value = parseInt(match[1], 10);
    const unit = match[2];
    const unitMs: Record<string, number> = {
      s: 1000,
      m: 60 * 1000,
      h: 60 * 60 * 1000,
      d: 24 * 60 * 60 * 1000,
      w: 7 * 24 * 60 * 60 * 1000,
      M: 30 * 24 * 60 * 60 * 1000,
      y: 365 * 24 * 60 * 60 * 1000,
    };
    return new Date(Date.now() - value * (unitMs[unit] || 0));
  }
  const parsed = new Date(expr);
  if (!isNaN(parsed.getTime())) return parsed;
  return fallback;
}

// Computes the duration of the selected time range in minutes, used to normalize throughput (TPM).
function computeRangeMinutes(start?: string, end?: string): number {
  const now = new Date();
  const defaultStart = new Date(now.getTime() - 15 * 60 * 1000);
  const endDate = resolveDateMath(end, now);
  const startDate = resolveDateMath(start, defaultStart);
  const minutes = (endDate.getTime() - startDate.getTime()) / (60 * 1000);
  return minutes > 0 ? minutes : 1;
}

// The `metrics-apm.service_destination.*` indices store pre-aggregated destination metrics at
// multiple rollup intervals (1m, 10m, 60m). Summing `span.destination.service.response_time.count`
// (and failures) across all of them triples the real counts and skews the error rate.
// This filter keeps raw trace/span docs (which don't carry `metricset.interval`) untouched, and for
// metric docs restricts them to the `service_destination` metricset while excluding the 10m/60m rollups,
// mirroring the reference Elasticsearch query used to compute dependency error rate.
function buildDestinationMetricsetFilter() {
  return {
    bool: {
      should: [
        { bool: { must_not: [{ exists: { field: 'metricset.interval' } }] } },
        {
          bool: {
            filter: [{ term: { 'metricset.name': 'service_destination' } }],
            must_not: [{ terms: { 'metricset.interval': ['10m', '60m'] } }],
          },
        },
      ],
      minimum_should_match: 1,
    },
  };
}

function resolveNodeType(spanType?: string, resourceName: string = ''): ServiceMapNode['type'] {
  const res = resourceName.toLowerCase();
  if (
    spanType === 'db' ||
    res.includes(':9200') ||
    res.includes('elastic') ||
    res.includes('redis') ||
    res.includes('sql') ||
    res.includes(':5432') ||
    res.includes('postgres') ||
    res.includes('mongodb') ||
    res.includes('mysql')
  ) {
    return 'database';
  }
  if (spanType === 'messaging' || res.includes('kafka') || res.includes('rabbitmq') || res.includes('sqs')) {
    return 'messaging';
  }
  if (spanType === 'http' || res.startsWith('http') || res.includes('api.')) {
    return 'http';
  }
  return 'external';
}

export function registerServiceMapRoutes(router: IRouter, logger: Logger) {
  // Service Map Topology Route
  router.get(
    {
      path: SERVICE_MAP_API_PATH,
      validate: {
        query: schema.object({
          serviceName: schema.maybe(schema.string()),
          environment: schema.maybe(schema.string()),
          start: schema.maybe(schema.string()),
          end: schema.maybe(schema.string()),
        }),
      },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the scoped ES client',
        },
      },
    },
    async (context, request, response) => {
      const { serviceName, environment, start, end } = request.query;

      try {
        const core = await context.core;
        const esClient = core.elasticsearch.client.asCurrentUser;
        const indices = await getConfiguredIndices(core.savedObjects.client, logger);

        // Build time filter
        const timeFilter: Record<string, any> = {};
        if (start || end) {
          timeFilter['@timestamp'] = {};
          if (start) timeFilter['@timestamp'].gte = start;
          if (end) timeFilter['@timestamp'].lte = end;
        } else {
          timeFilter['@timestamp'] = { gte: 'now-15m' };
        }

        const filters: any[] = [{ range: timeFilter }];
        if (environment && environment !== 'ALL' && environment !== '*') {
          filters.push({ term: { 'service.environment': environment } });
        }
        if (serviceName && serviceName !== 'ALL' && serviceName !== '*') {
          filters.push({ term: { 'service.name': serviceName } });
        }

        // Duration of the selected time range, used to normalize throughput into requests-per-minute.
        const rangeMinutes = computeRangeMinutes(start, end);

        // Query destination metrics (outbound calls & edges)
        const destQuery: any = {
          index: indices.metric,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          query: {
            bool: {
              filter: [...filters, buildDestinationMetricsetFilter()],
            },
          },
          aggs: {
            services: {
              terms: { field: 'service.name', size: 100 },
              aggs: {
                destinations: {
                  terms: {
                    field: 'span.destination.service.resource',
                    size: 100,
                  },
                  aggs: {
                    req_count: {
                      sum: {
                        field: 'span.destination.service.response_time.count',
                      },
                    },
                    latency_sum: {
                      sum: {
                        field: 'span.destination.service.response_time.sum.us',
                      },
                    },
                    dest_fails: {
                      filter: {
                        bool: {
                          should: [
                            { term: { 'event.outcome': 'failure' } },
                            { term: { 'span.outcome': 'failure' } },
                            { match_phrase: { message: 'failed to connect' } },
                          ],
                        },
                      },
                      aggs: {
                        fail_count: {
                          sum: {
                            field: 'span.destination.service.response_time.count',
                          },
                        },
                      },
                    },
                    span_type: { terms: { field: 'span.type', size: 5 } },
                    span_subtype: {
                      terms: { field: 'span.subtype', size: 5 },
                    },
                  },
                },
                env: { terms: { field: 'service.environment', size: 5 } },
                lang: { terms: { field: 'service.language.name', size: 5 } },
                agent: { terms: { field: 'agent.name', size: 5 } },
              },
            },
          },
        };

        // Query service summary metrics
        const summaryQuery: any = {
          index: indices.metric,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          query: {
            bool: {
              filter: filters,
            },
          },
          aggs: {
            services: {
              terms: { field: 'service.name', size: 100 },
              aggs: {
                total_count: {
                  sum: {
                    field: 'transaction.duration.count',
                  },
                },
                avg_latency: {
                  avg: {
                    field: 'transaction.duration.us',
                  },
                },
                fail_events: {
                  filter: {
                    bool: {
                      should: [
                        { term: { 'event.outcome': 'failure' } },
                        { term: { 'processor.event': 'error' } },
                        { match_phrase: { message: 'failed to connect' } },
                        { match_phrase: { 'error.exception.message': 'failed to connect' } },
                      ],
                    },
                  },
                  aggs: {
                    fail_count: {
                      sum: {
                        field: 'transaction.duration.count',
                      },
                    },
                  },
                },
                service_transaction_errors: buildServiceTransactionErrorAgg(),
                env: { terms: { field: 'service.environment', size: 5 } },
                lang: { terms: { field: 'service.language.name', size: 5 } },
                agent: { terms: { field: 'agent.name', size: 5 } },
                version: { terms: { field: 'service.version', size: 5 } },
              },
            },
            environments: {
              terms: { field: 'service.environment', size: 50 },
            },
          },
        };

        // Resolve "service A -> localhost:PORT" into "service A -> service B" using trace parent/child links
        const timeOnlyFilters: any[] = [{ range: timeFilter }];
        const resolvedCallsPromise = resolveServiceCalls({
          esClient,
          index: indices.transaction,
          spanFilters: filters,
          transactionFilters: timeOnlyFilters,
          logger,
        });

        const [destResult, summaryResult, resolvedCalls] = await Promise.all([
          esClient.search(destQuery).catch((err: any) => {
            logger.warn(`Destination metrics search notice: ${err?.message}`);
            return null;
          }),
          esClient.search(summaryQuery).catch((err: any) => {
            logger.warn(`Summary metrics search notice: ${err?.message}`);
            return null;
          }),
          resolvedCallsPromise,
        ]);
        const targetLookup = buildTargetLookup(resolvedCalls);

        const destAggs: any = (destResult as any)?.aggregations || (destResult as any)?.body?.aggregations;
        const summaryAggs: any = (summaryResult as any)?.aggregations || (summaryResult as any)?.body?.aggregations;

        const serviceBuckets = destAggs?.services?.buckets || [];
        const summaryBuckets = summaryAggs?.services?.buckets || [];
        const envBuckets = summaryAggs?.environments?.buckets || [];

        const nodesMap = new Map<string, ServiceMapNode>();
        const edges: ServiceMapEdge[] = [];
        const serviceNamesSet = new Set<string>();
        const environmentsSet = new Set<string>();

        // Process summary buckets
        summaryBuckets.forEach((bucket: any) => {
          const sName = bucket.key;
          if (!sName) return;
          serviceNamesSet.add(sName);
          const env = bucket.env?.buckets?.[0]?.key || '';
          if (env) environmentsSet.add(env);
          const lang = bucket.lang?.buckets?.[0]?.key || '';
          const agent = bucket.agent?.buckets?.[0]?.key || '';
          const version = bucket.version?.buckets?.[0]?.key || '';

          const stError = computeErrorRateFromServiceTransaction(bucket.service_transaction_errors);
          const requestCount = stError?.requestCount || bucket.total_count?.value || bucket.doc_count || 0;
          const avgLatencyUs = bucket.avg_latency?.value || 0;
          const avgLatencyMs = +(avgLatencyUs / 1000).toFixed(1);
          const throughput = +(requestCount / rangeMinutes).toFixed(1);
          const failCount = bucket.fail_events?.fail_count?.value || bucket.fail_events?.doc_count || 0;
          const fallbackErrorRate = requestCount > 0 ? +((failCount / requestCount) * 100).toFixed(1) : 0.0;
          const errorRate = stError ? stError.errorRate : fallbackErrorRate;
          const errorCount = stError
            ? Math.round((stError.errorRate / 100) * stError.requestCount)
            : failCount;

          nodesMap.set(sName, {
            id: sName,
            label: sName,
            type: 'service',
            serviceName: sName,
            environment: env,
            language: lang,
            agent,
            version,
            metrics: {
              throughput,
              avgLatency: avgLatencyMs,
              errorRate,
              requestCount,
              errorCount,
            },
            health: determineHealth(errorRate),
          });
        });

        // Process destination buckets
        serviceBuckets.forEach((sBucket: any) => {
          const srcService = sBucket.key;
          if (!srcService) return;
          serviceNamesSet.add(srcService);

          if (!nodesMap.has(srcService)) {
            const env = sBucket.env?.buckets?.[0]?.key || '';
            if (env) environmentsSet.add(env);
            const reqCount = sBucket.doc_count || 0;
            nodesMap.set(srcService, {
              id: srcService,
              label: srcService,
              type: 'service',
              serviceName: srcService,
              environment: env,
              language: sBucket.lang?.buckets?.[0]?.key || '',
              agent: sBucket.agent?.buckets?.[0]?.key || '',
              metrics: {
                throughput: +(reqCount / rangeMinutes).toFixed(1),
                avgLatency: 0,
                errorRate: 0,
                requestCount: reqCount,
                errorCount: 0,
              },
              health: 'healthy',
            });
          }

          const destBuckets = sBucket.destinations?.buckets || [];
          destBuckets.forEach((dBucket: any) => {
            const destResource = dBucket.key;
            if (!destResource) return;

            const spanType = dBucket.span_type?.buckets?.[0]?.key || '';
            const spanSubtype = dBucket.span_subtype?.buckets?.[0]?.key || '';
            const reqCount = dBucket.req_count?.value || dBucket.doc_count || 0;
            const latencySumUs = dBucket.latency_sum?.value || 0;
            const avgLatencyMs = reqCount > 0 ? +(latencySumUs / (reqCount * 1000)).toFixed(1) : 0;
            const destFailCount = dBucket.dest_fails?.fail_count?.value || dBucket.dest_fails?.doc_count || 0;
            const destErrorRate = reqCount > 0 ? +((destFailCount / reqCount) * 100).toFixed(1) : 0.0;
            const destNodeType = resolveNodeType(spanType, destResource);

            // If the traces tell us which service(s) answered this address, draw edges to those
            // services instead of an opaque `localhost:PORT` node.
            const resolvedTargets = targetLookup.get(callKey(srcService, destResource)) || [];
            if (resolvedTargets.length > 0) {
              resolvedTargets.forEach(({ target, share }) => {
                if (!nodesMap.has(target)) {
                  serviceNamesSet.add(target);
                  nodesMap.set(target, {
                    id: target,
                    label: target,
                    type: 'service',
                    serviceName: target,
                    metrics: {
                      throughput: 0,
                      avgLatency: 0,
                      errorRate: 0,
                      requestCount: 0,
                      errorCount: 0,
                    },
                    health: 'healthy',
                  });
                }
                const edgeId = `${srcService}->${target}`;
                const edgeReqCount = Math.round(reqCount * share);
                const edgeFailCount = Math.round(destFailCount * share);
                const existing = edges.find((e) => e.id === edgeId);
                if (existing) {
                  const totalReq = existing.requestCount + edgeReqCount;
                  existing.avgLatency =
                    totalReq > 0
                      ? +(
                          (existing.avgLatency * existing.requestCount + avgLatencyMs * edgeReqCount) /
                          totalReq
                        ).toFixed(1)
                      : 0;
                  existing.requestCount = totalReq;
                  existing.errorCount += edgeFailCount;
                  existing.errorRate =
                    totalReq > 0 ? +((existing.errorCount / totalReq) * 100).toFixed(1) : 0;
                } else {
                  edges.push({
                    id: edgeId,
                    source: srcService,
                    target,
                    requestCount: edgeReqCount,
                    avgLatency: avgLatencyMs,
                    errorRate: destErrorRate,
                    errorCount: edgeFailCount,
                    type: spanType,
                    subType: spanSubtype,
                  });
                }
              });
              return;
            }

            if (!nodesMap.has(destResource)) {
              nodesMap.set(destResource, {
                id: destResource,
                label: destResource,
                type: destNodeType,
                subType: spanSubtype || spanType,
                serviceName: destResource,
                metrics: {
                  throughput: +(reqCount / rangeMinutes).toFixed(1),
                  avgLatency: avgLatencyMs,
                  errorRate: destErrorRate,
                  requestCount: reqCount,
                  errorCount: destFailCount,
                },
                health: determineHealth(destErrorRate),
              });
            }

            edges.push({
              id: `${srcService}->${destResource}`,
              source: srcService,
              target: destResource,
              requestCount: reqCount,
              avgLatency: avgLatencyMs,
              errorRate: destErrorRate,
              errorCount: destFailCount,
              type: spanType,
              subType: spanSubtype,
            });
          });
        });

        envBuckets.forEach((b: any) => {
          if (b.key) environmentsSet.add(b.key);
        });

        const hitsTotal: any = (destResult as any)?.hits?.total || (destResult as any)?.body?.hits?.total;
        const summaryTotal: any = (summaryResult as any)?.hits?.total || (summaryResult as any)?.body?.hits?.total;
        const totalCount =
          (typeof hitsTotal === 'number' ? hitsTotal : hitsTotal?.value) ||
          (typeof summaryTotal === 'number' ? summaryTotal : summaryTotal?.value) ||
          0;

        const result: ServiceMapResponse = {
          nodes: Array.from(nodesMap.values()),
          edges,
          services: Array.from(serviceNamesSet),
          environments: Array.from(environmentsSet),
          totalTraces: totalCount,
          indices: [
            'traces-apm-tracing',
            'metrics-apm.service_destination.*',
            'metrics-apm.service_summary.*',
          ],
          isSampleData: false,
          timestamp: new Date().toISOString(),
        };

        return response.ok({
          body: result,
        });
      } catch (err: any) {
        logger.error(`Error querying service map: ${err?.message}`);
        return response.ok({
          body: {
            nodes: [],
            edges: [],
            services: [],
            environments: [],
            totalTraces: 0,
            indices: [
              'traces-apm-tracing',
              'metrics-apm.service_destination.*',
              'metrics-apm.service_summary.*',
            ],
            isSampleData: false,
            timestamp: new Date().toISOString(),
          },
        });
      }
    }
  );

  // List of Services Route
  router.get(
    {
      path: SERVICES_API_PATH,
      validate: {
        query: schema.object({
          serviceName: schema.maybe(schema.string()),
          start: schema.maybe(schema.string()),
        }),
      },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the scoped ES client',
        },
      },
    },
    async (context, request, response) => {
      try {
        const core = await context.core;
        const esClient = core.elasticsearch.client.asCurrentUser;
        const indices = await getConfiguredIndices(core.savedObjects.client, logger);
        const { serviceName, start } = request.query;
        const listFilters: any[] = [];
        if (serviceName && serviceName !== 'ALL' && serviceName !== '*') {
          listFilters.push({ term: { 'service.name': serviceName } });
        }
        if (start) {
          listFilters.push({ range: { '@timestamp': { gte: start } } });
        }
        const res: any = await esClient.search({
          index: indices.metric,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          query: { bool: { filter: listFilters } },
          aggs: {
            services: { terms: { field: 'service.name', size: 100 } },
            environments: { terms: { field: 'service.environment', size: 50 } },
          },
        } as any).catch(() => null);

        const aggs = res?.aggregations || res?.body?.aggregations;
        const services = aggs?.services?.buckets?.map((b: any) => b.key) || [];
        const environments = aggs?.environments?.buckets?.map((b: any) => b.key) || [];

        return response.ok({
          body: {
            services,
            environments,
          },
        });
      } catch (err: any) {
        return response.ok({
          body: {
            services: [],
            environments: [],
          },
        });
      }
    }
  );

  // Service Details Route
  router.get(
    {
      path: SERVICE_DETAILS_API_PATH,
      validate: {
        query: schema.object({
          serviceName: schema.string(),
          environment: schema.maybe(schema.string()),
          transactionType: schema.maybe(schema.string()),
          start: schema.maybe(schema.string()),
          end: schema.maybe(schema.string()),
        }),
      },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the scoped ES client',
        },
      },
    },
    async (context, request, response) => {
      const { serviceName, environment, transactionType, start, end } = request.query;

      try {
        const core = await context.core;
        const esClient = core.elasticsearch.client.asCurrentUser;
        const indices = await getConfiguredIndices(core.savedObjects.client, logger);

        // Build time filter
        const timeFilter: Record<string, any> = {};
        if (start || end) {
          timeFilter['@timestamp'] = {};
          if (start) timeFilter['@timestamp'].gte = start;
          if (end) timeFilter['@timestamp'].lte = end;
        } else {
          timeFilter['@timestamp'] = { gte: 'now-15m' };
        }

        const filters: any[] = [{ range: timeFilter }];
        if (environment && environment !== 'ALL' && environment !== '*') {
          filters.push({ term: { 'service.environment': environment } });
        }

        // Transaction type only applies to transaction-scoped data (summary, failed
        // transactions, errors); dependency (service_destination) metrics carry no such field.
        const transactionTypeFilters: any[] =
          transactionType && transactionType !== 'ALL' && transactionType !== '*'
            ? [{ term: { 'transaction.type': transactionType } }]
            : [];

        // Duration of the selected time range, used to normalize throughput into requests-per-minute.
        const rangeMinutes = computeRangeMinutes(start, end);

        // 1. Destination metrics query (outbound dependencies from this service)
        const destQuery: any = {
          index: indices.metric,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          query: {
            bool: {
              filter: [
                ...filters,
                { term: { 'service.name': serviceName } },
                buildDestinationMetricsetFilter(),
              ],
            },
          },
          aggs: {
            destinations: {
              terms: {
                field: 'span.destination.service.resource',
                size: 100,
              },
              aggs: {
                req_count: {
                  sum: { field: 'span.destination.service.response_time.count' },
                },
                latency_sum: {
                  sum: { field: 'span.destination.service.response_time.sum.us' },
                },
                dest_fails: {
                  filter: {
                    bool: {
                      should: [
                        { term: { 'event.outcome': 'failure' } },
                        { term: { 'span.outcome': 'failure' } },
                        { match_phrase: { message: 'failed to connect' } },
                      ],
                    },
                  },
                  aggs: {
                    fail_count: {
                      sum: { field: 'span.destination.service.response_time.count' },
                    },
                  },
                },
                span_type: { terms: { field: 'span.type', size: 5 } },
                span_subtype: { terms: { field: 'span.subtype', size: 5 } },
              },
            },
          },
        };

        // 2. Inbound metrics query (callers calling this service)
        const inboundQuery: any = {
          index: indices.metric,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          query: {
            bool: {
              filter: [
                ...filters,
                { term: { 'span.destination.service.resource': serviceName } },
                buildDestinationMetricsetFilter(),
              ],
            },
          },
          aggs: {
            callers: {
              terms: {
                field: 'service.name',
                size: 50,
              },
              aggs: {
                req_count: {
                  sum: { field: 'span.destination.service.response_time.count' },
                },
                latency_sum: {
                  sum: { field: 'span.destination.service.response_time.sum.us' },
                },
                caller_fails: {
                  filter: {
                    bool: {
                      should: [
                        { term: { 'event.outcome': 'failure' } },
                        { term: { 'span.outcome': 'failure' } },
                      ],
                    },
                  },
                  aggs: {
                    fail_count: {
                      sum: { field: 'span.destination.service.response_time.count' },
                    },
                  },
                },
              },
            },
          },
        };

        // 3. Service summary query
        const summaryQuery: any = {
          index: indices.metric,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          query: {
            bool: {
              filter: [
                ...filters,
                ...transactionTypeFilters,
                { term: { 'service.name': serviceName } },
              ],
            },
          },
          aggs: {
            total_count: {
              sum: { field: 'transaction.duration.count' },
            },
            avg_latency: {
              avg: { field: 'transaction.duration.us' },
            },
            fail_events: {
              filter: {
                bool: {
                  should: [
                    { term: { 'event.outcome': 'failure' } },
                    { term: { 'processor.event': 'error' } },
                    { match_phrase: { message: 'failed to connect' } },
                    { match_phrase: { 'error.exception.message': 'failed to connect' } },
                  ],
                },
              },
              aggs: {
                fail_count: {
                  sum: { field: 'transaction.duration.count' },
                },
              },
            },
            service_transaction_errors: buildServiceTransactionErrorAgg(),
            lang: { terms: { field: 'service.language.name', size: 5 } },
            agent: { terms: { field: 'agent.name', size: 5 } },
            version: { terms: { field: 'service.version', size: 5 } },
          },
        };

        // 4. Fetch logs
        const logQuery: any = {
          index: indices.onboarding,
          size: 200,
          allow_no_indices: true,
          ignore_unavailable: true,
          sort: [{ '@timestamp': { order: 'desc' } }],
          query: {
            bool: {
              filter: [
                ...filters,
                {
                  bool: {
                    should: [
                      { term: { 'service.name': serviceName } },
                      { match: { 'log.file.path': serviceName.replace(/-/g, '_') } },
                    ],
                  },
                },
              ],
            },
          },
        };

        // 5. Fetch errors (only logged errors from log indices)
        const errorQuery: any = {
          index: indices.error,
          size: 200,
          allow_no_indices: true,
          ignore_unavailable: true,
          sort: [{ '@timestamp': { order: 'desc' } }],
          query: {
            bool: {
              filter: [
                ...filters,
                ...transactionTypeFilters,
                {
                  bool: {
                    should: [
                      { term: { 'service.name': serviceName } },
                      { match: { 'log.file.path': serviceName.replace(/-/g, '_') } },
                    ],
                  },
                },
                {
                  bool: {
                    should: [
                      { term: { 'processor.event': 'error' } },
                      { term: { 'log.level': 'error' } },
                      { term: { 'log.level': 'ERROR' } },
                      { term: { 'log.level': 'fatal' } },
                      { term: { 'log.level': 'critical' } },
                      { exists: { field: 'error.id' } },
                      { exists: { field: 'error.exception' } },
                      { exists: { field: 'error.message' } },
                    ],
                  },
                },
              ],
            },
          },
        };

        // 6. Fetch failed transactions
        const failedTxQuery: any = {
          index: indices.transaction,
          size: 200,
          allow_no_indices: true,
          ignore_unavailable: true,
          sort: [{ '@timestamp': { order: 'desc' } }],
          query: {
            bool: {
              filter: [
                ...filters,
                ...transactionTypeFilters,
                { term: { 'service.name': serviceName } },
                {
                  bool: {
                    should: [
                      { term: { 'event.outcome': 'failure' } },
                      { range: { 'http.response.status_code': { gte: 400 } } },
                    ],
                    minimum_should_match: 1,
                  },
                },
              ],
              // Error documents are shown in their own tab; show every failed transaction here
              must_not: [{ term: { 'processor.event': 'error' } }],
            },
          },
        };

        // Calls made by this service (resolved to the services that answered them) and calls received by it
        const outboundCallsPromise = resolveServiceCalls({
          esClient,
          index: indices.transaction,
          spanFilters: [...filters, { term: { 'service.name': serviceName } }],
          transactionFilters: [{ range: timeFilter }],
          logger,
        });
        const allCallsPromise = resolveServiceCalls({
          esClient,
          index: indices.transaction,
          spanFilters: [{ range: timeFilter }],
          transactionFilters: [
            { range: timeFilter },
            { term: { 'service.name': serviceName } },
          ],
          logger,
        });

        const [
          destRes,
          inboundRes,
          summaryRes,
          logsRes,
          errorsRes,
          failedTxRes,
          outboundCalls,
          inboundCalls,
        ] = await Promise.all([
          esClient.search(destQuery).catch(() => null),
          esClient.search(inboundQuery).catch(() => null),
          esClient.search(summaryQuery).catch(() => null),
          esClient.search(logQuery).catch(() => null),
          esClient.search(errorQuery).catch(() => null),
          esClient.search(failedTxQuery).catch(() => null),
          outboundCallsPromise,
          allCallsPromise,
        ]);
        const outboundLookup = buildTargetLookup(outboundCalls);

        const destAggs: any = (destRes as any)?.aggregations || (destRes as any)?.body?.aggregations;
        const inboundAggs: any = (inboundRes as any)?.aggregations || (inboundRes as any)?.body?.aggregations;
        const summaryAggs: any = (summaryRes as any)?.aggregations || (summaryRes as any)?.body?.aggregations;

        const destBuckets = destAggs?.destinations?.buckets || [];
        const inboundBuckets = inboundAggs?.callers?.buckets || [];

        const logHits = (logsRes as any)?.hits?.hits || (logsRes as any)?.body?.hits?.hits || [];
        const errorHits = (errorsRes as any)?.hits?.hits || (errorsRes as any)?.body?.hits?.hits || [];
        const failedTxHits = (failedTxRes as any)?.hits?.hits || (failedTxRes as any)?.body?.hits?.hits || [];

        const recentLogs = logHits.map((hit: any) => ({
          timestamp: hit._source?.['@timestamp'] || new Date().toISOString(),
          level: hit._source?.log?.level || hit._source?.['log.level'] || 'info',
          message: hit._source?.message || hit._source?.['event.original'] || JSON.stringify(hit._source),
          traceId: hit._source?.trace?.id || hit._source?.['trace.id'],
          index: hit._index || indices.onboarding,
        }));

        const recentErrors = errorHits.map((hit: any) => ({
          timestamp: hit._source?.['@timestamp'] || new Date().toISOString(),
          level: hit._source?.log?.level || hit._source?.['log.level'] || 'error',
          message:
            hit._source?.message ||
            hit._source?.['error.exception.message'] ||
            hit._source?.error?.exception?.[0]?.message ||
            hit._source?.error?.log?.message ||
            hit._source?.['error.message'] ||
            hit._source?.['event.original'] ||
            'Error occurred',
          transactionId:
            hit._source?.transaction?.id ||
            hit._source?.['transaction.id'] ||
            hit._source?.transaction_id ||
            hit._source?.trace?.id ||
            hit._source?.['trace.id'] ||
            hit._source?.trace_id ||
            hit._id ||
            'N/A',
          traceId: hit._source?.trace?.id || hit._source?.['trace.id'] || hit._source?.trace_id,
          index: hit._index || indices.error,
        }));

        // Build lookup of error messages from errorHits (from the configured error indices)
        const errorMsgByTxId: Record<string, string> = {};
        const errorMsgByTraceId: Record<string, string> = {};

        errorHits.forEach((hit: any) => {
          const txId =
            hit._source?.transaction?.id || hit._source?.['transaction.id'] || hit._source?.transaction_id;
          const trId =
            hit._source?.trace?.id || hit._source?.['trace.id'] || hit._source?.trace_id;
          const msg =
            hit._source?.message ||
            hit._source?.['error.exception.message'] ||
            hit._source?.['error.message'] ||
            hit._source?.error?.exception?.[0]?.message ||
            hit._source?.error?.exception?.message ||
            hit._source?.['error.exception']?.[0]?.message ||
            hit._source?.error?.log?.message ||
            hit._source?.['error.log.message'] ||
            hit._source?.error?.message ||
            hit._source?.['event.original'];

          if (txId && msg && !errorMsgByTxId[txId]) {
            errorMsgByTxId[txId] = msg;
          }
          if (trId && msg && !errorMsgByTraceId[trId]) {
            errorMsgByTraceId[trId] = msg;
          }
        });

        const seenTxKeys = new Set<string>();
        const failedTransactions: FailedTransaction[] = [];

        failedTxHits.forEach((hit: any) => {
          const txId =
            hit._source?.transaction?.id ||
            hit._source?.['transaction.id'] ||
            hit._source?.transaction_id ||
            hit._source?.trace?.id ||
            hit._source?.['trace.id'] ||
            hit._id ||
            'N/A';
          const trId = hit._source?.trace?.id || hit._source?.['trace.id'] || hit._source?.trace_id;

          const matchedErrorMsg =
            (txId !== 'N/A' && errorMsgByTxId[txId]) ||
            (trId && errorMsgByTraceId[trId]) ||
            hit._source?.['error.exception.message'] ||
            hit._source?.['error.message'] ||
            hit._source?.error?.exception?.[0]?.message ||
            hit._source?.error?.exception?.message ||
            hit._source?.error?.log?.message ||
            hit._source?.['error.log.message'] ||
            hit._source?.error?.message ||
            hit._source?.message;

          const errorMsg = matchedErrorMsg || 'no error logged';

          // Collapse rows that look identical in the UI (same trace, message and second);
          // the same failure can be indexed as several documents (different _id)
          const tsSecond = String(hit._source?.['@timestamp'] || '').slice(0, 19);
          const dedupeKey = `${trId || txId || hit._id}|${errorMsg}|${tsSecond}`;
          if (!seenTxKeys.has(dedupeKey)) {
            seenTxKeys.add(dedupeKey);
            failedTransactions.push({
              timestamp: hit._source?.['@timestamp'] || new Date().toISOString(),
              level: hit._source?.log?.level || hit._source?.['log.level'] || 'error',
              errorMessage: errorMsg,
              transactionId: txId,
              traceId: trId,
              index: hit._index || indices.transaction,
            });
          }
        });

        // Process Outbound Connections
        const outboundConnections: ServiceDetailResponse['outboundConnections'] = [];
        destBuckets.forEach((dBucket: any) => {
          const destResource = dBucket.key;
          if (!destResource) return;
          const reqCount = dBucket.req_count?.value || dBucket.doc_count || 0;
          const latencySumUs = dBucket.latency_sum?.value || 0;
          const avgLatencyMs = reqCount > 0 ? +(latencySumUs / (reqCount * 1000)).toFixed(1) : 0;
          const destFailCount = dBucket.dest_fails?.fail_count?.value || dBucket.dest_fails?.doc_count || 0;
          const destErrorRate = reqCount > 0 ? +((destFailCount / reqCount) * 100).toFixed(1) : 0.0;
          const destType = resolveNodeType(dBucket.span_type?.buckets?.[0]?.key, destResource);

          const resolvedTargets = outboundLookup.get(callKey(serviceName, destResource)) || [];
          if (resolvedTargets.length > 0) {
            resolvedTargets.forEach(({ target, share }) => {
              const existing = outboundConnections.find((c) => c.target === target);
              const targetReq = Math.round(reqCount * share);
              if (existing) {
                const totalReq = existing.requestCount + targetReq;
                existing.avgLatency =
                  totalReq > 0
                    ? +(
                        (existing.avgLatency * existing.requestCount + avgLatencyMs * targetReq) /
                        totalReq
                      ).toFixed(1)
                    : 0;
                existing.errorRate =
                  totalReq > 0
                    ? +(
                        (((existing.errorRate / 100) * existing.requestCount +
                          (destErrorRate / 100) * targetReq) /
                          totalReq) *
                        100
                      ).toFixed(1)
                    : 0;
                existing.requestCount = totalReq;
              } else {
                outboundConnections.push({
                  target,
                  type: 'service',
                  requestCount: targetReq,
                  avgLatency: avgLatencyMs,
                  errorRate: destErrorRate,
                });
              }
            });
            return;
          }

          outboundConnections.push({
            target: destResource,
            type: destType,
            requestCount: reqCount,
            avgLatency: avgLatencyMs,
            errorRate: destErrorRate,
          });
        });

        // Process Inbound Connections
        const inboundConnections: ServiceDetailResponse['inboundConnections'] = [];
        inboundBuckets.forEach((iBucket: any) => {
          const caller = iBucket.key;
          if (!caller || caller === serviceName) return;
          const reqCount = iBucket.req_count?.value || iBucket.doc_count || 0;
          const latencySumUs = iBucket.latency_sum?.value || 0;
          const avgLatencyMs = reqCount > 0 ? +(latencySumUs / (reqCount * 1000)).toFixed(1) : 0;
          const callerFailCount = iBucket.caller_fails?.fail_count?.value || iBucket.caller_fails?.doc_count || 0;
          const callerErrRate = reqCount > 0 ? +((callerFailCount / reqCount) * 100).toFixed(1) : 0.0;
          inboundConnections.push({
            source: caller,
            requestCount: reqCount,
            avgLatency: avgLatencyMs,
            errorRate: callerErrRate,
          });
        });

        // Inbound callers resolved through trace parent/child links (callers address this service as
        // `localhost:PORT`, so the name-based query above usually finds nothing)
        inboundCalls.forEach((call) => {
          if (call.target !== serviceName) return;
          const existing = inboundConnections.find((c) => c.source === call.source);
          if (existing) {
            existing.requestCount += call.count;
          } else {
            inboundConnections.push({
              source: call.source,
              requestCount: call.count,
              avgLatency: 0,
              errorRate: 0,
            });
          }
        });

        // Process Summary Metrics
        const totalHits =
          typeof (summaryRes as any)?.hits?.total === 'number'
            ? (summaryRes as any).hits.total
            : (summaryRes as any)?.hits?.total?.value ??
              (summaryRes as any)?.body?.hits?.total?.value ??
              0;
        const stError = computeErrorRateFromServiceTransaction(summaryAggs?.service_transaction_errors);
        const totalCount = stError
          ? stError.requestCount
          : summaryAggs?.total_count?.value && summaryAggs.total_count.value > 0
          ? summaryAggs.total_count.value
          : totalHits;
        const avgLatencyUs = summaryAggs?.avg_latency?.value || 0;
        const failCount =
          summaryAggs?.fail_events?.fail_count?.value && summaryAggs.fail_events.fail_count.value > 0
            ? summaryAggs.fail_events.fail_count.value
            : summaryAggs?.fail_events?.doc_count || 0;
        const calculatedErrorRate = totalCount > 0 ? +((failCount / totalCount) * 100).toFixed(1) : 0.0;

        let finalRequestCount = totalCount;
        let finalAvgLatencyMs = +(avgLatencyUs / 1000).toFixed(1);
        let finalErrorRate = stError ? stError.errorRate : calculatedErrorRate;
        let finalFailCount = stError
          ? Math.round((stError.errorRate / 100) * stError.requestCount)
          : failCount;

        // If direct service summary had no documents (e.g. database or external destination resource)
        if (finalRequestCount === 0 && outboundConnections.length === 0 && inboundConnections.length > 0) {
          const inReq = inboundConnections.reduce((acc, c) => acc + (c.requestCount || 0), 0);
          const inLatencySum = inboundConnections.reduce(
            (acc, c) => acc + (c.avgLatency || 0) * (c.requestCount || 0),
            0
          );
          const inFailCount = inboundConnections.reduce(
            (acc, c) => acc + Math.round(((c.errorRate || 0) / 100) * (c.requestCount || 0)),
            0
          );
          if (inReq > 0) {
            finalRequestCount = inReq;
            finalAvgLatencyMs = +(inLatencySum / inReq).toFixed(1);
            finalFailCount = inFailCount;
            finalErrorRate = +((inFailCount / inReq) * 100).toFixed(1);
          }
        }

        const metrics: ServiceMetrics = {
          throughput: +(finalRequestCount / rangeMinutes).toFixed(1),
          avgLatency: finalAvgLatencyMs,
          errorRate: finalErrorRate,
          requestCount: finalRequestCount,
          errorCount: finalFailCount,
        };

        const health: ServiceHealth = determineHealth(metrics.errorRate);
        const language = summaryAggs?.lang?.buckets?.[0]?.key || '';
        const agent = summaryAggs?.agent?.buckets?.[0]?.key || '';
        const version = summaryAggs?.version?.buckets?.[0]?.key || '';

        const detailResponse: ServiceDetailResponse = {
          serviceName,
          environment: environment || '',
          language,
          agent,
          version,
          metrics,
          health,
          inboundConnections,
          outboundConnections,
          failedTransactions,
          recentLogs,
          recentErrors,
          queries: {
            logs: logQuery,
            errors: errorQuery,
            failedTransactions: failedTxQuery,
          },
        };

        return response.ok({
          body: detailResponse,
        });
      } catch (err: any) {
        logger.error(`Error in service_details: ${err?.message}`);
        return response.ok({
          body: {
            serviceName,
            environment: environment || '',
            language: '',
            agent: '',
            version: '',
            metrics: {
              throughput: 0,
              avgLatency: 0,
              errorRate: 0,
              requestCount: 0,
              errorCount: 0,
            },
            health: 'unknown' as ServiceHealth,
            inboundConnections: [],
            outboundConnections: [],
            failedTransactions: [],
            recentLogs: [],
            recentErrors: [],
          },
        });
      }
    }
  );
}
