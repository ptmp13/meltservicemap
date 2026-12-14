import type { ElasticsearchClient, Logger } from '@kbn/core/server';

// The destination metrics (`metrics-apm.service_destination.*`) only know the *address* of a call
// (`span.destination.service.resource`, e.g. `localhost:8085`), not which service answered it.
// To draw real service -> service edges we join the traces:
//
//   exit span   (service A, span.id = X, resource = "localhost:8085")
//        └──►  transaction (service B, parent.id = X)
//
// which tells us that "A -> localhost:8085" is really "A -> B".

const MAX_EXIT_SPANS = 10000;
const PARENT_ID_CHUNK_SIZE = 2000;
const KEY_SEPARATOR = '\u0000';

export interface ResolvedCall {
  source: string;
  resource: string;
  target: string;
  count: number;
}

export interface ResolvedTarget {
  target: string;
  /** Fraction (0-1) of the calls from `source` to `resource` that landed on `target`. */
  share: number;
}

export type ResolvedTargetLookup = Map<string, ResolvedTarget[]>;

export const callKey = (source: string, resource: string) =>
  `${source}${KEY_SEPARATOR}${resource}`;

const firstValue = (value: unknown): string | undefined => {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v.length > 0 ? v : undefined;
};

const chunk = <T>(list: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

interface ResolveServiceCallsParams {
  esClient: ElasticsearchClient;
  /** Transaction/trace indices (the APM "Transaction Indices" setting). */
  index: string;
  /** Filters applied to exit spans (time range, environment, optionally service). */
  spanFilters: any[];
  /** Filters applied to the receiving transactions (normally only the time range). */
  transactionFilters: any[];
  logger: Logger;
}

export async function resolveServiceCalls({
  esClient,
  index,
  spanFilters,
  transactionFilters,
  logger,
}: ResolveServiceCallsParams): Promise<ResolvedCall[]> {
  try {
    // 1. Exit spans: who called which address, identified by span.id
    const spanRes: any = await esClient.search({
      index,
      size: MAX_EXIT_SPANS,
      allow_no_indices: true,
      ignore_unavailable: true,
      track_total_hits: false,
      _source: false,
      fields: ['service.name', 'span.id', 'span.destination.service.resource'],
      sort: [{ '@timestamp': { order: 'desc' } }],
      query: {
        bool: {
          filter: [
            ...spanFilters,
            { term: { 'processor.event': 'span' } },
            { exists: { field: 'span.destination.service.resource' } },
          ],
        },
      },
    } as any);

    const hits: any[] = spanRes?.hits?.hits || spanRes?.body?.hits?.hits || [];
    const spansById = new Map<string, { source: string; resource: string }>();
    hits.forEach((hit) => {
      const fields = hit.fields || {};
      const spanId = firstValue(fields['span.id']);
      const source = firstValue(fields['service.name']);
      const resource = firstValue(fields['span.destination.service.resource']);
      if (spanId && source && resource) spansById.set(spanId, { source, resource });
    });

    if (spansById.size === 0) return [];
    if (hits.length >= MAX_EXIT_SPANS) {
      logger.debug(
        `Service call resolution reached the ${MAX_EXIT_SPANS} exit span limit; results are sampled`
      );
    }

    // 2. Transactions whose parent is one of those spans: which service answered
    const parentIds = Array.from(spansById.keys());
    const chunkResults = await Promise.all(
      chunk(parentIds, PARENT_ID_CHUNK_SIZE).map((ids) =>
        esClient.search({
          index,
          size: 0,
          allow_no_indices: true,
          ignore_unavailable: true,
          track_total_hits: false,
          query: {
            bool: {
              filter: [
                ...transactionFilters,
                { term: { 'processor.event': 'transaction' } },
                { terms: { 'parent.id': ids } },
              ],
            },
          },
          aggs: {
            parents: {
              terms: { field: 'parent.id', size: ids.length },
              aggs: { services: { terms: { field: 'service.name', size: 1 } } },
            },
          },
        } as any)
      )
    );

    const counts = new Map<string, ResolvedCall>();
    chunkResults.forEach((res: any) => {
      const buckets: any[] = (res?.aggregations || res?.body?.aggregations)?.parents?.buckets || [];
      buckets.forEach((bucket) => {
        const span = spansById.get(bucket.key);
        const target = bucket.services?.buckets?.[0]?.key;
        // Calls that stay inside the same service are not interesting as map edges
        if (!span || !target || target === span.source) return;

        const key = `${callKey(span.source, span.resource)}${KEY_SEPARATOR}${target}`;
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { source: span.source, resource: span.resource, target, count: 1 });
        }
      });
    });

    return Array.from(counts.values());
  } catch (err: any) {
    logger.warn(`Unable to resolve service calls from traces: ${err?.message ?? err}`);
    return [];
  }
}

/** Groups the resolved calls by (source, resource) and computes the share going to each target. */
export function buildTargetLookup(calls: ResolvedCall[]): ResolvedTargetLookup {
  const totals = new Map<string, number>();
  calls.forEach((c) => {
    const key = callKey(c.source, c.resource);
    totals.set(key, (totals.get(key) ?? 0) + c.count);
  });

  const lookup: ResolvedTargetLookup = new Map();
  calls.forEach((c) => {
    const key = callKey(c.source, c.resource);
    const total = totals.get(key) || 1;
    const list = lookup.get(key) ?? [];
    list.push({ target: c.target, share: c.count / total });
    lookup.set(key, list);
  });
  return lookup;
}

export function getTargetShare(
  lookup: ResolvedTargetLookup,
  source: string,
  resource: string,
  target: string
): number {
  return lookup.get(callKey(source, resource))?.find((t) => t.target === target)?.share ?? 0;
}
