import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiBasicTable,
  EuiBasicTableColumn,
  EuiButton,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSuperSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  CriteriaWithPagination,
} from '@elastic/eui';
import {
  AreaSeries,
  Axis,
  Chart,
  CurveType,
  LIGHT_THEME,
  LineSeries,
  Position,
  ScaleType,
  Settings,
  Tooltip,
  niceTimeFormatter,
} from '@elastic/charts';
import type { CoreStart } from '@kbn/core/public';
import {
  SERVICE_OVERVIEW_API_PATH,
  LatencyAggregationType,
  ServiceOverviewResponse,
  ServiceOverviewTransactionGroup,
  TimeseriesPoint,
} from '../../common';

const LATENCY_COLOR = '#6092C0';
const THROUGHPUT_COLOR = '#54B399';
const ERROR_COLOR = '#DA8B45';

const toSuperOptions = (options: Array<{ value: string; text: string }>) =>
  options.map(({ value, text }) => ({ value, inputDisplay: text }));

const LATENCY_OPTIONS = [
  { value: 'avg', text: 'Average' },
  { value: 'p95', text: '95th percentile' },
  { value: 'p99', text: '99th percentile' },
];

const formatMs = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined) return 'N/A';
  if (ms >= 1000) return `${+(ms / 1000).toFixed(2)} s`;
  return `${+ms.toFixed(ms < 10 ? 2 : 1)} ms`;
};
const formatTpm = (tpm: number | null | undefined) =>
  tpm === null || tpm === undefined ? 'N/A' : `${+tpm.toFixed(1)} tpm`;
const formatPercent = (ratio: number | null | undefined) =>
  ratio === null || ratio === undefined ? 'N/A' : `${+(ratio * 100).toFixed(1)}%`;

const SPARKLINE_THEME = {
  chartMargins: { left: 0, right: 0, top: 2, bottom: 2 },
  chartPaddings: { left: 0, right: 0, top: 0, bottom: 0 },
};
const SPARKLINE_SERIES_STYLE = { point: { visible: 'never' as const }, line: { strokeWidth: 1.5 } };

const formatTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

interface TimeseriesChartProps {
  title: string;
  data: TimeseriesPoint[];
  color: string;
  start: number;
  end: number;
  yTickFormat: (value: number) => string;
  yDomainMax?: number;
  type?: 'line' | 'area';
  toolbar?: React.ReactNode;
}

const TimeseriesChart = ({
  title,
  data,
  color,
  start,
  end,
  yTickFormat,
  yDomainMax,
  type = 'line',
  toolbar,
}: TimeseriesChartProps) => {
  const Series = type === 'area' ? AreaSeries : LineSeries;
  const xTickFormat = useMemo(() => niceTimeFormatter([start, end]), [start, end]);
  const yDomain = useMemo(() => ({ min: 0, max: yDomainMax ?? NaN }), [yDomainMax]);
  const xDomain = useMemo(() => ({ min: start, max: end }), [start, end]);
  return (
    <EuiPanel hasBorder paddingSize="s">
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h4>{title}</h4>
          </EuiTitle>
        </EuiFlexItem>
        {toolbar && <EuiFlexItem grow={false}>{toolbar}</EuiFlexItem>}
      </EuiFlexGroup>
      <div style={{ height: 180 }}>
        <Chart>
          <Settings
            baseTheme={LIGHT_THEME}
            locale="en"
            showLegend={false}
            xDomain={xDomain}
          />
          <Tooltip />
          <Axis
            id="x"
            position={Position.Bottom}
            tickFormat={xTickFormat}
            gridLine={{ visible: true }}
          />
          <Axis
            id="y"
            position={Position.Left}
            tickFormat={yTickFormat}
            domain={yDomain}
            gridLine={{ visible: true }}
          />
          <Series
            id={title}
            name={title}
            xScaleType={ScaleType.Time}
            yScaleType={ScaleType.Linear}
            xAccessor="x"
            yAccessors={['y']}
            data={data}
            color={color}
            curve={CurveType.CURVE_MONOTONE_X}
            tickFormat={yTickFormat}
          />
        </Chart>
      </div>
    </EuiPanel>
  );
};

const Sparkline = ({
  data,
  color,
  start,
  end,
  yMax,
}: {
  data: TimeseriesPoint[];
  color: string;
  start: number;
  end: number;
  yMax?: number;
}) => (
  <div style={{ width: 90, minWidth: 90, height: 28, flexShrink: 0 }}>
    <Chart>
      <Settings
        baseTheme={LIGHT_THEME}
        locale="en"
        showLegend={false}
        theme={SPARKLINE_THEME}
        xDomain={{ min: start, max: end }}
      />
      <Tooltip type="none" />
      <Axis id="x" position={Position.Bottom} hide />
      <Axis id="y" position={Position.Left} hide domain={{ min: 0, max: yMax ?? NaN }} />
      <LineSeries
        id="spark"
        xScaleType={ScaleType.Time}
        yScaleType={ScaleType.Linear}
        xAccessor="x"
        yAccessors={['y']}
        data={data}
        color={color}
        curve={CurveType.CURVE_MONOTONE_X}
        lineSeriesStyle={SPARKLINE_SERIES_STYLE}
      />
    </Chart>
  </div>
);

const withSparkline = (
  value: string,
  series: TimeseriesPoint[],
  color: string,
  start: number,
  end: number,
  yMax?: number
) => (
  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
    <EuiFlexItem grow={false} style={{ minWidth: 90, flexShrink: 0 }}>
      <Sparkline data={series} color={color} start={start} end={end} yMax={yMax} />
    </EuiFlexItem>
    <EuiFlexItem grow={false} style={{ flexShrink: 0 }}>
      <span style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{value}</span>
    </EuiFlexItem>
  </EuiFlexGroup>
);

interface ServiceOverviewProps {
  http: CoreStart['http'];
  serviceName: string;
  timeRange?: string;
  initialEnvironment?: string;
  onFiltersChange?: (filters: { environment?: string; transactionType?: string }) => void;
}

export const ServiceOverview = ({
  http,
  serviceName,
  timeRange,
  initialEnvironment,
  onFiltersChange,
}: ServiceOverviewProps) => {
  const [data, setData] = useState<ServiceOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [failed, setFailed] = useState<boolean>(false);
  const [environment, setEnvironment] = useState<string>(initialEnvironment || 'ALL');
  const [transactionType, setTransactionType] = useState<string | undefined>(undefined);
  const [latencyType, setLatencyType] = useState<LatencyAggregationType>('avg');
  const [refreshKey, setRefreshKey] = useState<number>(0);
  const [search, setSearch] = useState<string>('');
  const [sortField, setSortField] = useState<
    'name' | 'serviceName' | 'latency' | 'throughput' | 'errorRate'
  >('latency');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [pageSize, setPageSize] = useState<number>(10);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setFailed(false);

    http
      .get(SERVICE_OVERVIEW_API_PATH, {
        query: {
          serviceName,
          environment: environment !== 'ALL' ? environment : undefined,
          transactionType,
          latencyAggregationType: latencyType,
          start: timeRange,
          end: 'now',
        },
      })
      .then((rawRes: unknown) => {
        if (!isMounted) return;
        setData(rawRes as ServiceOverviewResponse);
        setLoading(false);
      })
      .catch(() => {
        if (!isMounted) return;
        setFailed(true);
        setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [http, serviceName, environment, transactionType, latencyType, timeRange, refreshKey]);

  // Report the user's selected filters so the parent can apply them to its own data
  useEffect(() => {
    onFiltersChange?.({
      environment: environment !== 'ALL' ? environment : undefined,
      transactionType,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environment, transactionType]);

  useEffect(() => {
    setPageIndex(0);
  }, [search, serviceName]);

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = (data?.transactionGroups || []).filter(
      (g) => !term || g.name.toLowerCase().includes(term)
    );
    const dir = sortDirection === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortField === 'name') return a.name.localeCompare(b.name) * dir;
      if (sortField === 'serviceName') return a.serviceName.localeCompare(b.serviceName) * dir;
      const av = (a[sortField] as number | null) ?? -1;
      const bv = (b[sortField] as number | null) ?? -1;
      return (av - bv) * dir;
    });
  }, [data, search, sortField, sortDirection]);

  const pagedGroups = groups.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);

  const start = data?.start ?? 0;
  const end = data?.end ?? 0;

  const maxLatency = useMemo(
    () =>
      Math.max(
        0,
        ...(data?.transactionGroups || []).flatMap((g) => g.latencySeries.map((p) => p.y || 0))
      ) || undefined,
    [data]
  );
  const maxThroughput = useMemo(
    () =>
      Math.max(
        0,
        ...(data?.transactionGroups || []).flatMap((g) => g.throughputSeries.map((p) => p.y || 0))
      ) || undefined,
    [data]
  );

  const apmBase = `/app/apm/services/${encodeURIComponent(serviceName)}`;
  const apmQuery = `rangeFrom=${encodeURIComponent(timeRange || 'now-15m')}&rangeTo=now&environment=${encodeURIComponent(
    environment === 'ALL' ? 'ENVIRONMENT_ALL' : environment
  )}`;
  const transactionsUrl = http.basePath.prepend(
    `${apmBase}/transactions?${apmQuery}${
      data?.transactionType ? `&transactionType=${encodeURIComponent(data.transactionType)}` : ''
    }`
  );

  const columns: Array<EuiBasicTableColumn<ServiceOverviewTransactionGroup>> = [
    {
      field: 'name',
      name: 'Name',
      sortable: true,
      truncateText: true,
      width: '28%',
      render: (name: string, item) => (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          {!!item.errorRate && item.errorRate > 0 && (
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={`Has failed transactions (${formatPercent(item.errorRate)} failed transaction rate)`}
              >
                <EuiIcon
                  type="alert"
                  color="danger"
                  aria-label="Transaction has errors"
                  data-test-subj="transactionHasErrorMark"
                />
              </EuiToolTip>
            </EuiFlexItem>
          )}
          <EuiFlexItem style={{ minWidth: 0 }}>
            <EuiLink
              href={http.basePath.prepend(
                `${apmBase}/transactions/view?${apmQuery}&transactionName=${encodeURIComponent(
                  name
                )}&transactionType=${encodeURIComponent(item.transactionType)}`
              )}
              target="_blank"
              title={name}
              style={{
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {name}
            </EuiLink>
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    },
    {
      field: 'serviceName',
      name: 'Service',
      sortable: true,
      truncateText: true,
      width: '14%',
      render: (service: string) => (
        <EuiLink
          href={http.basePath.prepend(`/app/apm/services/${encodeURIComponent(service)}/overview?${apmQuery}`)}
          target="_blank"
          title={service}
        >
          {service}
        </EuiLink>
      ),
    },
    {
      field: 'latency',
      name: `Latency (${latencyType === 'avg' ? 'avg.' : latencyType})`,
      sortable: true,
      render: (latency: number | null, item) =>
        withSparkline(formatMs(latency), item.latencySeries, LATENCY_COLOR, start, end, maxLatency),
    },
    {
      field: 'throughput',
      name: 'Throughput',
      sortable: true,
      render: (tpm: number, item) =>
        withSparkline(
          formatTpm(tpm),
          item.throughputSeries,
          THROUGHPUT_COLOR,
          start,
          end,
          maxThroughput
        ),
    },
    {
      field: 'errorRate',
      name: 'Failed transaction rate',
      sortable: true,
      render: (rate: number | null, item) =>
        withSparkline(formatPercent(rate), item.errorRateSeries, ERROR_COLOR, start, end, 1),
    },
  ];

  const onTableChange = ({ page, sort }: CriteriaWithPagination<ServiceOverviewTransactionGroup>) => {
    if (page) {
      setPageIndex(page.index);
      setPageSize(page.size);
    }
    if (sort) {
      setSortField(sort.field as typeof sortField);
      setSortDirection(sort.direction);
    }
  };

  const typeOptions = (data?.transactionTypes?.length
    ? data.transactionTypes
    : transactionType
    ? [transactionType]
    : []
  ).map((t) => ({ value: t, text: t }));
  const environmentOptions = [
    { value: 'ALL', text: 'All' },
    ...Array.from(new Set([...(data?.environments || []), ...(environment !== 'ALL' ? [environment] : [])])).map(
      (e) => ({ value: e, text: e })
    ),
  ];

  return (
    <>
      {/* Filters */}
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiPanel hasBorder paddingSize="s" style={{ minHeight: 40 }}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type="calendar" />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="xs">
                  {data && start
                    ? `${formatTime(start)} → ${formatTime(end)}`
                    : `Last ${timeRange || 'now-15m'}`}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            iconType="refresh"
            fill
            isLoading={loading}
            onClick={() => setRefreshKey((k) => k + 1)}
          >
            Refresh
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="s" />

      <EuiFlexGroup gutterSize="s" responsive={false}>
        <EuiFlexItem>
          <EuiSuperSelect
            compressed
            prepend="Transaction type"
            options={toSuperOptions(typeOptions)}
            valueOfSelected={data?.transactionType || transactionType}
            onChange={(value) => setTransactionType(value)}
            disabled={typeOptions.length === 0}
            aria-label="Transaction type"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiSuperSelect
            compressed
            prepend="Environment"
            options={toSuperOptions(environmentOptions)}
            valueOfSelected={environment}
            onChange={(value) => setEnvironment(value)}
            aria-label="Environment"
          />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="m" />

      {/* Key metrics */}
      <EuiTitle size="xs">
        <h3>Key metrics</h3>
      </EuiTitle>
      <EuiSpacer size="s" />

      {failed ? (
        <EuiText size="s" color="danger">
          Failed to load the service overview.
        </EuiText>
      ) : (
        <div style={{ position: 'relative' }}>
          {loading && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(255,255,255,0.6)',
              }}
            >
              <EuiLoadingSpinner size="l" />
            </div>
          )}
          <EuiFlexGroup gutterSize="s" responsive={false}>
            <EuiFlexItem>
              <TimeseriesChart
                title="Latency"
                data={data?.latency || []}
                color={LATENCY_COLOR}
                start={start}
                end={end}
                yTickFormat={(v) => formatMs(v)}
                toolbar={
                  <EuiSuperSelect
                    compressed
                    prepend="Metric"
                    options={toSuperOptions(LATENCY_OPTIONS)}
                    valueOfSelected={latencyType}
                    onChange={(value) => setLatencyType(value as LatencyAggregationType)}
                    aria-label="Latency metric"
                  />
                }
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <TimeseriesChart
                title="Throughput"
                data={data?.throughput || []}
                color={THROUGHPUT_COLOR}
                start={start}
                end={end}
                yTickFormat={(v) => `${+v.toFixed(1)} tpm`}
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <TimeseriesChart
                title="Failed transaction rate"
                data={data?.errorRate || []}
                color={ERROR_COLOR}
                start={start}
                end={end}
                yTickFormat={(v) => formatPercent(v)}
                yDomainMax={1}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
      )}

      <EuiSpacer size="l" />

      {/* Transactions */}
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>Transactions</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiLink href={transactionsUrl} target="_blank">
            Open in APM
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFieldSearch
        fullWidth
        placeholder="Search..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        isClearable
        aria-label="Search transactions"
      />
      <EuiSpacer size="s" />
      <div style={{ overflowX: 'auto', width: '100%' }}>
        <EuiBasicTable<ServiceOverviewTransactionGroup>
          items={pagedGroups}
          columns={columns}
          responsiveBreakpoint={false}
          tableLayout="auto"
          loading={loading}
          noItemsMessage="No transactions found"
          sorting={{ sort: { field: sortField, direction: sortDirection } }}
          pagination={{
            pageIndex,
            pageSize,
            totalItemCount: groups.length,
            pageSizeOptions: [10, 25, 50],
          }}
          onChange={onTableChange}
        />
      </div>
    </>
  );
};
