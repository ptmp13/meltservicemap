export const PLUGIN_ID = 'meltservicemap';
export const PLUGIN_NAME = 'Service Map (Last Smile)';

export const SERVICE_MAP_API_PATH = '/api/meltservicemap/service_map';
export const SERVICES_API_PATH = '/api/meltservicemap/services';
export const SERVICE_DETAILS_API_PATH = '/api/meltservicemap/service_details';
export const SERVICE_OVERVIEW_API_PATH = '/api/meltservicemap/service_overview';

export type LatencyAggregationType = 'avg' | 'p95' | 'p99';

export interface TimeseriesPoint {
  x: number; // epoch ms
  y: number | null;
}

export interface ServiceOverviewTransactionGroup {
  name: string;
  serviceName: string;
  transactionType: string;
  latency: number | null; // ms (selected aggregation)
  throughput: number; // tpm
  errorRate: number | null; // 0-1
  impact: number; // 0-100
  latencySeries: TimeseriesPoint[];
  throughputSeries: TimeseriesPoint[];
  errorRateSeries: TimeseriesPoint[];
}

export interface ServiceOverviewResponse {
  serviceName: string;
  start: number;
  end: number;
  bucketSizeInSeconds: number;
  transactionType?: string;
  transactionTypes: string[];
  environments: string[];
  latency: TimeseriesPoint[]; // ms
  throughput: TimeseriesPoint[]; // tpm
  errorRate: TimeseriesPoint[]; // 0-1
  transactionGroups: ServiceOverviewTransactionGroup[];
  index: string;
}

export type ServiceNodeType = 'service' | 'external' | 'database' | 'messaging' | 'http';
export type ServiceHealth = 'healthy' | 'warning' | 'critical' | 'unknown';

export interface ServiceMetrics {
  throughput: number; // req/min
  avgLatency: number; // ms
  errorRate: number; // % (0-100)
  requestCount: number;
  errorCount: number;
}

export interface ServiceMapNode extends Record<string, unknown> {
  id: string;
  label: string;
  type: ServiceNodeType;
  subType?: string;
  serviceName: string;
  environment?: string;
  language?: string;
  agent?: string;
  version?: string;
  metrics: ServiceMetrics;
  health: ServiceHealth;
  extra?: Record<string, any>;
}

export interface ServiceMapEdge extends Record<string, unknown> {
  id: string;
  source: string;
  target: string;
  requestCount: number;
  avgLatency: number; // ms
  errorRate: number; // %
  errorCount: number;
  type?: string;
  subType?: string;
}

export interface ServiceMapResponse {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
  services: string[];
  environments: string[];
  totalTraces: number;
  indices: string[];
  isSampleData?: boolean;
  timestamp: string;
}

export interface ServiceDetailLog {
  timestamp: string;
  level: string;
  message: string;
  transactionId?: string;
  traceId?: string;
  index?: string;
}

export interface FailedTransaction {
  timestamp: string;
  level: string;
  errorMessage?: string;
  transactionId: string;
  traceId?: string;
  index?: string;
}

export interface ServiceDetailResponse {
  serviceName: string;
  environment?: string;
  language?: string;
  agent?: string;
  version?: string;
  metrics: ServiceMetrics;
  health: ServiceHealth;
  inboundConnections: Array<{
    source: string;
    requestCount: number;
    avgLatency: number;
    errorRate: number;
  }>;
  outboundConnections: Array<{
    target: string;
    type: string;
    requestCount: number;
    avgLatency: number;
    errorRate: number;
  }>;
  failedTransactions?: FailedTransaction[];
  recentLogs: ServiceDetailLog[];
  recentErrors: ServiceDetailLog[];
  queries?: {
    logs?: Record<string, any>;
    errors?: Record<string, any>;
    failedTransactions?: Record<string, any>;
  };
}
