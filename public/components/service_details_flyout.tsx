import React, { useCallback, useEffect, useState } from 'react';
import {
  EuiFlyout,
  EuiFlyoutHeader,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiTitle,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiLoadingSpinner,
  EuiBasicTable,
  EuiTableFieldDataColumnType,
  EuiTabs,
  EuiTab,
  EuiModal,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiModalBody,
  EuiModalFooter,
  EuiCodeBlock,
  EuiLink,
} from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { AgentIcon } from '@kbn/custom-icons';
import { ServiceOverview } from './service_overview';
import { ErrorBoundary } from './error_boundary';
import {
  SERVICE_DETAILS_API_PATH,
  ServiceMapNode,
  ServiceDetailResponse,
  ServiceDetailLog,
  FailedTransaction,
} from '../../common';

interface ServiceDetailsFlyoutProps {
  node: ServiceMapNode | null;
  onClose: () => void;
  onFocusNode: (nodeId: string) => void;
  http: CoreStart['http'];
  timeRange?: string;
}

const COLLAPSED_MESSAGE_LENGTH = 140;

const ExpandableMessage = ({ message, children }: { message: string; children?: React.ReactNode }) => {
  const [expanded, setExpanded] = useState<boolean>(false);
  const isLong = message.length > COLLAPSED_MESSAGE_LENGTH || message.includes('\n');

  return (
    <div>
      <div
        style={{
          fontFamily: 'monospace',
          fontSize: 11,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          overflowWrap: 'anywhere',
          ...(isLong && !expanded
            ? {
                display: '-webkit-box',
                WebkitLineClamp: 3,
                WebkitBoxOrient: 'vertical' as const,
                overflow: 'hidden',
              }
            : {}),
        }}
      >
        {children ?? message}
      </div>
      {isLong && (
        <EuiLink onClick={() => setExpanded((prev) => !prev)} style={{ fontSize: 11 }}>
          {expanded ? 'Show less' : 'Show more'}
        </EuiLink>
      )}
    </div>
  );
};

export const ServiceDetailsFlyout = ({
  node,
  onClose,
  onFocusNode,
  http,
  timeRange,
}: ServiceDetailsFlyoutProps) => {
  const [details, setDetails] = useState<ServiceDetailResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [selectedTabId, setSelectedTabId] = useState<'failedTransactions' | 'errors' | 'logs'>('failedTransactions');
  const [isQueryModalOpen, setIsQueryModalOpen] = useState<boolean>(false);
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [pageSize, setPageSize] = useState<number>(50);
  // Filters chosen in the service overview; tagged with the service they belong to so that stale
  // selections from a previously opened service are never applied.
  const [overviewFilters, setOverviewFilters] = useState<{
    key: string;
    environment?: string;
    transactionType?: string;
  } | null>(null);

  const nodeKey = node ? node.serviceName || node.id : '';
  const activeFilters =
    overviewFilters && overviewFilters.key === nodeKey
      ? overviewFilters
      : { key: nodeKey, environment: node?.environment || undefined, transactionType: undefined };
  const activeEnvironment = activeFilters.environment;
  const activeTransactionType = activeFilters.transactionType;

  const handleFiltersChange = useCallback(
    (filters: { environment?: string; transactionType?: string }) => {
      setOverviewFilters({ key: nodeKey, ...filters });
    },
    [nodeKey]
  );

  useEffect(() => {
    setPageIndex(0);
  }, [node, selectedTabId, activeEnvironment, activeTransactionType]);

  useEffect(() => {
    if (!node) {
      setDetails(null);
      return;
    }

    let isMounted = true;
    setLoading(true);

    http
      .get(SERVICE_DETAILS_API_PATH, {
        query: {
          serviceName: node.serviceName || node.id,
          environment: activeEnvironment,
          transactionType: activeTransactionType,
          start: timeRange,
        },
      })
      .then((rawRes: unknown) => {
        const res = rawRes as ServiceDetailResponse;
        if (isMounted) {
          setDetails(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (isMounted) {
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [node, http, timeRange, activeEnvironment, activeTransactionType]);

  if (!node) return null;

  const getApmTraceUrl = (traceId?: string) => {
    if (!traceId) return undefined;
    const serviceName = node.serviceName || node.id;
    const transactionType = activeTransactionType || 'request';
    return http.basePath.prepend(
      `/app/apm/services/${encodeURIComponent(
        serviceName
      )}/transactions?comparisonEnabled=true&rangeFrom=now-24h&rangeTo=now&offset=1d&transactionType=${encodeURIComponent(
        transactionType
      )}&kuery=trace.id:${encodeURIComponent(
        traceId
      )}`
    );
  };

  const logColumns: Array<EuiTableFieldDataColumnType<ServiceDetailLog>> = [
    {
      field: 'timestamp',
      name: 'Time',
      width: '85px',
      render: (time: string) => (
        <span style={{ fontSize: 11, color: '#718096' }}>
          {new Date(time).toLocaleTimeString()}
        </span>
      ),
    },
    {
      field: 'level',
      name: 'Level',
      width: '65px',
      render: (level: string) => (
        <EuiBadge color={level === 'error' ? 'danger' : 'subdued'} style={{ fontSize: 10 }}>
          {level}
        </EuiBadge>
      ),
    },
    {
      field: 'message',
      name: 'Message',
      render: (msg: string) => <ExpandableMessage message={msg || ''} />,
    },
  ];

  const errorColumns: Array<EuiTableFieldDataColumnType<ServiceDetailLog>> = [
    {
      field: 'timestamp',
      name: 'Time',
      width: '85px',
      render: (time: string) => (
        <span style={{ fontSize: 11, color: '#718096' }}>
          {new Date(time).toLocaleTimeString()}
        </span>
      ),
    },
    {
      field: 'level',
      name: 'Level',
      width: '65px',
      render: (level: string) => (
        <EuiBadge color={level === 'error' ? 'danger' : 'subdued'} style={{ fontSize: 10 }}>
          {level}
        </EuiBadge>
      ),
    },
    {
      field: 'message',
      name: 'Message',
      render: (msg: string) => <ExpandableMessage message={msg || ''} />,
    },
    {
      field: 'transactionId',
      name: 'TransactionID',
      width: '160px',
      render: (txId?: string, item?: ServiceDetailLog) => {
        const href = getApmTraceUrl(item?.traceId);
        return href ? (
          <EuiLink
            href={href}
            target="_blank"
            style={{
              fontFamily: 'monospace',
              fontSize: 10,
              wordBreak: 'break-all',
            }}
            title={txId}
          >
            {txId || 'N/A'}
          </EuiLink>
        ) : (
          <span
            style={{
              fontFamily: 'monospace',
              fontSize: 10,
              color: '#4a5568',
              wordBreak: 'break-all',
            }}
            title={txId}
          >
            {txId || 'N/A'}
          </span>
        );
      },
    },
  ];

  const failedTxColumns: Array<EuiTableFieldDataColumnType<FailedTransaction>> = [
    {
      field: 'timestamp',
      name: 'Time',
      width: '85px',
      render: (time: string) => (
        <span style={{ fontSize: 11, color: '#718096' }}>
          {new Date(time).toLocaleTimeString()}
        </span>
      ),
    },
    {
      field: 'level',
      name: 'Level',
      width: '65px',
      render: (level: string) => (
        <EuiBadge color={level === 'error' || level === 'failure' ? 'danger' : 'subdued'} style={{ fontSize: 10 }}>
          {level}
        </EuiBadge>
      ),
    },
    {
      field: 'errorMessage',
      name: 'ErrorMsg',
      render: (msg?: string) => {
        const displayMsg = msg || 'no error logged';
        const isNotLogged = displayMsg.toLowerCase() === 'no error logged';
        return (
          <ExpandableMessage message={displayMsg}>
            {isNotLogged ? (
              <span style={{ color: '#a0aec0', fontStyle: 'italic' }}>{displayMsg}</span>
            ) : (
              displayMsg
            )}
          </ExpandableMessage>
        );
      },
    },
    {
      field: 'traceId',
      name: 'TraceID',
      width: '160px',
      render: (traceId?: string) => {
        const href = getApmTraceUrl(traceId);
        return href ? (
          <EuiLink
            href={href}
            target="_blank"
            style={{
              fontFamily: 'monospace',
              fontSize: 10,
              wordBreak: 'break-all',
            }}
            title={traceId}
          >
            {traceId || 'N/A'}
          </EuiLink>
        ) : (
          <span
            style={{
              fontFamily: 'monospace',
              fontSize: 10,
              color: '#4a5568',
              wordBreak: 'break-all',
            }}
            title={traceId}
          >
            {traceId || 'N/A'}
          </span>
        );
      },
    },
  ];

  const inboundColumns = [
    {
      field: 'source',
      name: 'Source Service',
      render: (source: string) => <strong>{source}</strong>,
    },
    {
      field: 'requestCount',
      name: 'Calls',
    },
    {
      field: 'avgLatency',
      name: 'Avg Latency',
      render: (lat: number) => `${lat} ms`,
    },
    {
      field: 'errorRate',
      name: 'Error Rate',
      render: (err: number) => (
        <EuiBadge color={err > 0 ? 'danger' : 'subdued'}>{err}%</EuiBadge>
      ),
    },
  ];

  const outboundColumns = [
    {
      field: 'target',
      name: 'Destination',
      render: (target: string) => <strong>{target}</strong>,
    },
    {
      field: 'type',
      name: 'Type',
      render: (type: string) => <EuiBadge color="default">{type}</EuiBadge>,
    },
    {
      field: 'requestCount',
      name: 'Calls',
    },
    {
      field: 'avgLatency',
      name: 'Avg Latency',
      render: (lat: number) => `${lat} ms`,
    },
    {
      field: 'errorRate',
      name: 'Error Rate',
      render: (err: number) => (
        <EuiBadge color={err > 0 ? 'danger' : 'subdued'}>{err}%</EuiBadge>
      ),
    },
  ];

  const onTableChange = ({ page }: { page?: { index: number; size: number } }) => {
    if (page) {
      setPageIndex(page.index);
      setPageSize(page.size);
    }
  };

  const failedTransactions = details?.failedTransactions || [];
  const paginatedFailedTransactions = failedTransactions.slice(
    pageIndex * pageSize,
    (pageIndex + 1) * pageSize
  );

  const recentErrors = details?.recentErrors || [];
  const paginatedRecentErrors = recentErrors.slice(
    pageIndex * pageSize,
    (pageIndex + 1) * pageSize
  );

  const recentLogs = details?.recentLogs || [];
  const paginatedRecentLogs = recentLogs.slice(
    pageIndex * pageSize,
    (pageIndex + 1) * pageSize
  );

  const healthStatus =
    details?.health && details.health !== 'unknown' ? details.health : node.health;

  return (
    <EuiFlyout ownFocus onClose={onClose} size="m" aria-labelledby="flyoutTitle">
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup alignItems="center" justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiFlexGroup alignItems="center" gutterSize="s">
              <EuiFlexItem grow={false}>
                <AgentIcon agentName={details?.agent || node.agent || details?.language || node.language} size="l" />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiTitle size="m">
                  <h2 id="flyoutTitle">{node.label}</h2>
                </EuiTitle>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="xs">
              <EuiFlexItem>
                <EuiBadge color={healthStatus === 'critical' ? 'danger' : healthStatus === 'warning' ? 'warning' : 'success'}>
                  {healthStatus.toUpperCase()}
                </EuiBadge>
              </EuiFlexItem>
              {(details?.environment || node.environment) && (
                <EuiFlexItem>
                  <EuiBadge color="subdued">{details?.environment || node.environment}</EuiBadge>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        {/* Service overview: filters, key metrics charts and transactions (mirrors the APM overview page) */}
        <ErrorBoundary title="Failed to render the service overview">
          <ServiceOverview
            key={node.serviceName || node.id}
            http={http}
            serviceName={node.serviceName || node.id}
            timeRange={timeRange}
            initialEnvironment={node.environment || undefined}
            onFiltersChange={handleFiltersChange}
          />
        </ErrorBoundary>

        <EuiSpacer size="l" />

        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <EuiLoadingSpinner size="xl" />
            <EuiSpacer size="m" />
            <EuiText color="subdued">Loading service telemetry & logs...</EuiText>
          </div>
        ) : (
          <>

            {/* Service Metadata */}
            <EuiPanel paddingSize="m">
              <EuiTitle size="xs">
                <h3>Service Metadata</h3>
              </EuiTitle>
              <EuiSpacer size="s" />
              <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '8px 12px', fontSize: 12 }}>
                <span style={{ color: '#718096', fontWeight: 600 }}>Service Name:</span>
                <span>{details?.serviceName || node.serviceName || node.id}</span>
                <span style={{ color: '#718096', fontWeight: 600 }}>Language / Runtime:</span>
                <span>{details?.language || node.language || 'N/A'}</span>
                <span style={{ color: '#718096', fontWeight: 600 }}>Agent:</span>
                <span>{details?.agent || node.agent || 'N/A'}</span>
                <span style={{ color: '#718096', fontWeight: 600 }}>Version:</span>
                <span>{details?.version || node.version || 'N/A'}</span>
                <span style={{ color: '#718096', fontWeight: 600 }}>Target Index:</span>
                <span><code>traces-apm-tracing</code></span>
              </div>
            </EuiPanel>

            <EuiSpacer size="m" />

            {/* Inbound Dependencies */}
            {details && details.inboundConnections && details.inboundConnections.length > 0 && (
              <>
                <EuiTitle size="xs">
                  <h3>Inbound Calls ({details.inboundConnections.length})</h3>
                </EuiTitle>
                <EuiSpacer size="s" />
                <EuiBasicTable
                  items={details.inboundConnections}
                  columns={inboundColumns}
                  tableLayout="auto"
                />
                <EuiSpacer size="m" />
              </>
            )}

            {/* Outbound Dependencies */}
            {details && details.outboundConnections && details.outboundConnections.length > 0 && (
              <>
                <EuiTitle size="xs">
                  <h3>Downstream Dependencies ({details.outboundConnections.length})</h3>
                </EuiTitle>
                <EuiSpacer size="s" />
                <EuiBasicTable
                  items={details.outboundConnections}
                  columns={outboundColumns}
                  tableLayout="auto"
                />
                <EuiSpacer size="m" />
              </>
            )}

            {/* Failed Transactions, Recent Errors & Logs Tabbed View */}
            <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiTabs size="s">
                  <EuiTab
                    onClick={() => setSelectedTabId('failedTransactions')}
                    isSelected={selectedTabId === 'failedTransactions'}
                  >
                    <span>
                      Failed transaction{' '}
                      <EuiBadge
                        color={(details?.failedTransactions?.length || 0) > 0 ? 'danger' : 'subdued'}
                        style={{ marginLeft: 6, fontSize: 10 }}
                      >
                        {details?.failedTransactions?.length || 0}
                      </EuiBadge>
                    </span>
                  </EuiTab>
                  <EuiTab
                    onClick={() => setSelectedTabId('errors')}
                    isSelected={selectedTabId === 'errors'}
                  >
                    <span>
                      Recent Errors{' '}
                      <EuiBadge
                        color={(details?.recentErrors?.length || 0) > 0 ? 'danger' : 'subdued'}
                        style={{ marginLeft: 6, fontSize: 10 }}
                      >
                        {details?.recentErrors?.length || 0}
                      </EuiBadge>
                    </span>
                  </EuiTab>
                  <EuiTab
                    onClick={() => setSelectedTabId('logs')}
                    isSelected={selectedTabId === 'logs'}
                  >
                    <span>
                      Recent Application Logs{' '}
                      <EuiBadge color="subdued" style={{ marginLeft: 6, fontSize: 10 }}>
                        {details?.recentLogs?.length || 0}
                      </EuiBadge>
                    </span>
                  </EuiTab>
                </EuiTabs>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="inspect"
                  onClick={() => setIsQueryModalOpen(true)}
                >
                  Show Query
                </EuiButtonEmpty>
              </EuiFlexItem>
            </EuiFlexGroup>

            <EuiSpacer size="s" />

            {selectedTabId === 'failedTransactions' ? (
              <EuiBasicTable
                items={paginatedFailedTransactions}
                columns={failedTxColumns}
                tableLayout="fixed"
                noItemsMessage="No failed transactions recorded for this service"
                pagination={{
                  pageIndex,
                  pageSize,
                  totalItemCount: failedTransactions.length,
                  pageSizeOptions: [25, 50, 100],
                }}
                onChange={onTableChange}
              />
            ) : selectedTabId === 'errors' ? (
              <EuiBasicTable
                items={paginatedRecentErrors}
                columns={errorColumns}
                tableLayout="fixed"
                noItemsMessage="No recent errors recorded for this service"
                pagination={{
                  pageIndex,
                  pageSize,
                  totalItemCount: recentErrors.length,
                  pageSizeOptions: [25, 50, 100],
                }}
                onChange={onTableChange}
              />
            ) : (
              <EuiBasicTable
                items={paginatedRecentLogs}
                columns={logColumns}
                tableLayout="fixed"
                noItemsMessage={`No recent logs found for ${node.serviceName || node.id}`}
                pagination={{
                  pageIndex,
                  pageSize,
                  totalItemCount: recentLogs.length,
                  pageSizeOptions: [25, 50, 100],
                }}
                onChange={onTableChange}
              />
            )}
          </>
        )}
      </EuiFlyoutBody>

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButton
              iconType="crosshairs"
              size="s"
              onClick={() => onFocusNode(node.id)}
            >
              Focus on Map
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s">
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  iconType="apmApp"
                  href={http.basePath.prepend(`/app/apm/services/${node.serviceName}/overview`)}
                  target="_blank"
                >
                  APM Traces
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  iconType="discoverApp"
                  href={http.basePath.prepend(
                    `/app/discover#/?_a=(query:(language:kuery,query:'service.name: "${node.serviceName}"'))`
                  )}
                  target="_blank"
                >
                  Discover Logs
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>

      {isQueryModalOpen && (
        <EuiModal onClose={() => setIsQueryModalOpen(false)} style={{ width: 750 }}>
          <EuiModalHeader>
            <EuiModalHeaderTitle>
              {selectedTabId === 'failedTransactions'
                ? 'Elasticsearch Failed Transactions Query'
                : selectedTabId === 'errors'
                ? 'Elasticsearch Errors Query'
                : 'Elasticsearch Logs Query'}
            </EuiModalHeaderTitle>
          </EuiModalHeader>
          <EuiModalBody>
            <EuiText size="s">
              <p>
                <strong>Target Index Pattern: </strong>
                <code>
                  {selectedTabId === 'failedTransactions'
                    ? details?.queries?.failedTransactions?.index ||
                      'traces-apm-tracing,traces-apm*,traces-*'
                    : selectedTabId === 'errors'
                    ? details?.queries?.errors?.index ||
                      'logs-apm.error-tracing,logs-apm*,logs-*'
                    : details?.queries?.logs?.index ||
                      'logs-apm.app.*,logs-apm.app.go_otlp_demo-tracing,logs-apm.error-tracing,logs-apm*,logs-*'}
                </code>
              </p>
            </EuiText>
            <EuiSpacer size="s" />
            <EuiCodeBlock language="json" isCopyable fontSize="s" paddingSize="s">
              {JSON.stringify(
                selectedTabId === 'failedTransactions'
                  ? details?.queries?.failedTransactions
                  : selectedTabId === 'errors'
                  ? details?.queries?.errors
                  : details?.queries?.logs,
                null,
                2
              ) || '{}'}
            </EuiCodeBlock>
          </EuiModalBody>
          <EuiModalFooter>
            <EuiButton fill onClick={() => setIsQueryModalOpen(false)}>
              Close
            </EuiButton>
          </EuiModalFooter>
        </EuiModal>
      )}
    </EuiFlyout>
  );
};
