import { schema } from '@kbn/config-schema';
import type { IRouter, Logger } from '@kbn/core/server';
import {
  SERVICE_OVERVIEW_API_PATH,
  ServiceOverviewResponse,
  ServiceOverviewTransactionGroup,
  TimeseriesPoint,
  LatencyAggregationType,
} from '../../common';
import { getConfiguredIndices, resolveDateMath } from './service_map';

const DURATION_FIELD = 'transaction.duration.histogram';
const MAX_BUCKETS = 60;

// Strips date-math rounding (e.g. "now-24h/h" -> "now-24h") which resolveDateMath doesn't understand.
function parseRangeExpr(expr: string | undefined, fallback: Date): Date {
  return resolveDateMath(expr ? expr.split('/')[0] : undefined, fallback);
}

function latencyAggs(type: LatencyAggregationType) {
  if (type === 'p95') {
    return { latency: { percentiles: { field: DURATION_FIELD, percents: [95] } } };
  }
  if (type === 'p99') {
    return { latency: { percentiles: { field: DURATION_FIELD, percents: [99] } } };
  }
  return { latency: { avg: { field: DURATION_FIELD } } };
}

function readLatencyMs(agg: any, type: LatencyAggregationType): number | null {
  if (!agg) return null;
  let us: number | null | undefined;
  if (type === 'avg') {
    us = agg.value;
  } else {
    const values = agg.values || {};
    us = values[type === 'p95' ? '95.0' : '99.0'];
  }
  return typeof us === 'number' && Number.isFinite(us) ? +(us / 1000).toFixed(2) : null;
}

// Builds the three aggregations (latency / throughput / failed rate) shared by the overall
// time series and by every transaction group.
function metricAggs(type: LatencyAggregationType) {
  return {
    ...latencyAggs(type),
    count: { value_count: { field: DURATION_FIELD } },
    success_total: { value_count: { field: 'event.success_count' } },
    success_sum: { sum: { field: 'event.success_count' } },
  };
}

function readErrorRate(bucket: any): number | null {
  const total = bucket?.success_total?.value;
  if (typeof total === 'number' && total > 0) {
    const success = bucket?.success_sum?.value || 0;
    return +Math.max(0, (total - success) / total).toFixed(4);
  }
  return null;
}

function readSeries(
  buckets: any[],
  bucketMinutes: number,
  type: LatencyAggregationType
): {
  latency: TimeseriesPoint[];
  throughput: TimeseriesPoint[];
  errorRate: TimeseriesPoint[];
} {
  const latency: TimeseriesPoint[] = [];
  const throughput: TimeseriesPoint[] = [];
  const errorRate: TimeseriesPoint[] = [];
  buckets.forEach((b: any) => {
    const x = b.key;
    const count = b.count?.value || 0;
    latency.push({ x, y: count > 0 ? readLatencyMs(b.latency, type) : null });
    throughput.push({ x, y: +(count / bucketMinutes).toFixed(2) });
    errorRate.push({ x, y: readErrorRate(b) });
  });
  return { latency, throughput, errorRate };
}

export function registerServiceOverviewRoute(router: IRouter, logger: Logger) {
  router.get(
    {
      path: SERVICE_OVERVIEW_API_PATH,
      validate: {
        query: schema.object({
          serviceName: schema.string(),
          environment: schema.maybe(schema.string()),
          transactionType: schema.maybe(schema.string()),
          latencyAggregationType: schema.maybe(
            schema.oneOf([schema.literal('avg'), schema.literal('p95'), schema.literal('p99')])
          ),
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
      const latencyType: LatencyAggregationType = request.query.latencyAggregationType || 'avg';

      const now = new Date();
      const endDate = parseRangeExpr(end, now);
      const startDate = parseRangeExpr(start, new Date(endDate.getTime() - 15 * 60 * 1000));
      const rangeMs = Math.max(endDate.getTime() - startDate.getTime(), 60 * 1000);
      const rangeMinutes = rangeMs / 60000;
      // Metrics are rolled up at 1m, so buckets are never smaller than a minute.
      const bucketSizeInSeconds = Math.max(60, Math.ceil(rangeMs / 1000 / MAX_BUCKETS / 60) * 60);
      const bucketMinutes = bucketSizeInSeconds / 60;

      const empty: ServiceOverviewResponse = {
        serviceName,
        start: startDate.getTime(),
        end: endDate.getTime(),
        bucketSizeInSeconds,
        transactionType,
        transactionTypes: [],
        environments: [],
        latency: [],
        throughput: [],
        errorRate: [],
        transactionGroups: [],
        index: '',
      };

      try {
        const core = await context.core;
        const esClient = core.elasticsearch.client.asCurrentUser;
        const indices = await getConfiguredIndices(core.savedObjects.client, logger);

        const rangeFilter = {
          range: {
            '@timestamp': {
              gte: startDate.getTime(),
              lte: endDate.getTime(),
              format: 'epoch_millis',
            },
          },
        };
        const baseFilters: any[] = [
          rangeFilter,
          { term: { 'service.name': serviceName } },
          { term: { 'metricset.name': 'transaction' } },
          { term: { 'metricset.interval': '1m' } },
        ];

        // 1. Available transaction types and environments (independent of the current selection).
        const optionsRes: any = await esClient
          .search({
            index: indices.metric,
            size: 0,
            allow_no_indices: true,
            ignore_unavailable: true,
            query: { bool: { filter: baseFilters } },
            aggs: {
              types: { terms: { field: 'transaction.type', size: 20 } },
              environments: { terms: { field: 'service.environment', size: 50 } },
            },
          } as any)
          .catch((err: any) => {
            logger.warn(`Service overview options search notice: ${err?.message}`);
            return null;
          });

        const optionAggs = optionsRes?.aggregations || optionsRes?.body?.aggregations;
        const typeBuckets: any[] = optionAggs?.types?.buckets || [];
        const transactionTypes: string[] = typeBuckets.map((b: any) => b.key);
        const environments: string[] = (optionAggs?.environments?.buckets || []).map(
          (b: any) => b.key
        );

        const selectedType =
          transactionType && transactionTypes.includes(transactionType)
            ? transactionType
            : transactionTypes.includes('request')
            ? 'request'
            : transactionTypes[0];

        if (!selectedType) {
          return response.ok({ body: { ...empty, transactionTypes, environments } });
        }

        const filters: any[] = [...baseFilters, { term: { 'transaction.type': selectedType } }];
        if (environment && environment !== 'ALL' && environment !== '*') {
          filters.push({ term: { 'service.environment': environment } });
        }

        const histogram = {
          date_histogram: {
            field: '@timestamp',
            fixed_interval: `${bucketSizeInSeconds}s`,
            min_doc_count: 0,
            extended_bounds: { min: startDate.getTime(), max: endDate.getTime() },
          },
        };

        const query: any = {
          index: indices.metric,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          query: { bool: { filter: filters } },
          aggs: {
            timeseries: { ...histogram, aggs: metricAggs(latencyType) },
            transactions: {
              terms: { field: 'transaction.name', size: 100 },
              aggs: {
                ...metricAggs(latencyType),
                timeseries: { ...histogram, aggs: metricAggs(latencyType) },
              },
            },
          },
        };

        const res: any = await esClient.search(query).catch((err: any) => {
          logger.warn(`Service overview search notice: ${err?.message}`);
          return null;
        });
        const aggs = res?.aggregations || res?.body?.aggregations;

        const series = readSeries(aggs?.timeseries?.buckets || [], bucketMinutes, latencyType);

        const groups: ServiceOverviewTransactionGroup[] = (
          aggs?.transactions?.buckets || []
        ).map((b: any) => {
          const count = b.count?.value || 0;
          const groupSeries = readSeries(b.timeseries?.buckets || [], bucketMinutes, latencyType);
          const latency = count > 0 ? readLatencyMs(b.latency, latencyType) : null;
          return {
            name: b.key,
            serviceName,
            transactionType: selectedType,
            latency,
            throughput: +(count / rangeMinutes).toFixed(2),
            errorRate: readErrorRate(b),
            impact: (latency || 0) * count,
            latencySeries: groupSeries.latency,
            throughputSeries: groupSeries.throughput,
            errorRateSeries: groupSeries.errorRate,
          };
        });

        // Normalize impact to 0-100 like the APM transactions table.
        const impacts = groups.map((g) => g.impact);
        const minImpact = Math.min(...impacts);
        const maxImpact = Math.max(...impacts);
        groups.forEach((g) => {
          g.impact =
            maxImpact === minImpact
              ? 0
              : +(((g.impact - minImpact) / (maxImpact - minImpact)) * 100).toFixed(1);
        });

        const body: ServiceOverviewResponse = {
          ...empty,
          transactionType: selectedType,
          transactionTypes,
          environments,
          latency: series.latency,
          throughput: series.throughput,
          errorRate: series.errorRate,
          transactionGroups: groups,
          index: indices.metric,
        };
        return response.ok({ body });
      } catch (err: any) {
        logger.error(`Error in service_overview: ${err?.message}`);
        return response.ok({ body: empty });
      }
    }
  );
}
