import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiSuperSelect,
  EuiFieldSearch,
  EuiButtonIcon,
  EuiButtonGroup,
  EuiBadge,
  EuiToolTip,
} from '@elastic/eui';
import type { LayoutDirection } from './layout';

const toSuperOptions = (options: Array<{ value: string; text: string }>) =>
  options.map(({ value, text }) => ({ value, inputDisplay: text }));

interface ToolbarProps {
  services: string[];
  selectedService: string;
  onSelectService: (service: string) => void;
  environments: string[];
  selectedEnvironment: string;
  onSelectEnvironment: (env: string) => void;
  timeRange: string;
  onChangeTimeRange: (tr: string) => void;
  searchTerm: string;
  onSearchChange: (term: string) => void;
  onRefresh: () => void;
  refreshInterval: number;
  onSelectRefreshInterval: (interval: number) => void;
  isSampleData?: boolean;
  layoutDirection: LayoutDirection;
  onChangeLayoutDirection: (direction: LayoutDirection) => void;
}

const layoutOptions = [
  { id: 'horizontal', label: 'Horizontal layout', iconType: 'sortRight' },
  { id: 'vertical', label: 'Vertical layout', iconType: 'sortDown' },
];

export const Toolbar = ({
  services,
  selectedService,
  onSelectService,
  environments,
  selectedEnvironment,
  onSelectEnvironment,
  timeRange,
  onChangeTimeRange,
  searchTerm,
  onSearchChange,
  onRefresh,
  refreshInterval,
  onSelectRefreshInterval,
  isSampleData,
  layoutDirection,
  onChangeLayoutDirection,
}: ToolbarProps) => {
  const serviceOptions = [
    { value: 'ALL', text: 'All Services' },
    ...services.map((s) => ({ value: s, text: s })),
  ];

  const envOptions = [
    { value: 'ALL', text: 'All Environments' },
    ...environments.map((e) => ({ value: e, text: e })),
  ];

  const timeOptions = [
    { value: 'now-15m', text: 'Last 15 minutes' },
    { value: 'now-1h', text: 'Last 1 hour' },
    { value: 'now-24h', text: 'Last 24 hours' },
    { value: 'now-7d', text: 'Last 7 days' },
  ];

  const refreshOptions = [
    { value: '0', text: 'Auto-refresh: Off' },
    { value: '10000', text: 'Auto-refresh: 10s' },
    { value: '30000', text: 'Auto-refresh: 30s' },
    { value: '60000', text: 'Auto-refresh: 1m' },
  ];

  return (
    <div
      style={{
        padding: '10px 16px',
        backgroundColor: '#FFFFFF',
        borderBottom: '1px solid #D3DAE6',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
      }}
    >
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        {/* Service selector */}
        <EuiFlexItem grow={false} style={{ width: 170 }}>
          <EuiSuperSelect
            compressed
            options={toSuperOptions(serviceOptions)}
            valueOfSelected={selectedService}
            onChange={(value) => onSelectService(value)}
            aria-label="Select Service"
          />
        </EuiFlexItem>

        {/* Environment selector */}
        <EuiFlexItem grow={false} style={{ width: 160 }}>
          <EuiSuperSelect
            compressed
            options={toSuperOptions(envOptions)}
            valueOfSelected={selectedEnvironment}
            onChange={(value) => onSelectEnvironment(value)}
            aria-label="Select Environment"
          />
        </EuiFlexItem>

        {/* Time range selector */}
        <EuiFlexItem grow={false} style={{ width: 150 }}>
          <EuiSuperSelect
            compressed
            options={toSuperOptions(timeOptions)}
            valueOfSelected={timeRange}
            onChange={(value) => onChangeTimeRange(value)}
            aria-label="Select Time Range"
          />
        </EuiFlexItem>

        {/* Search in map */}
        <EuiFlexItem grow={false} style={{ width: 180 }}>
          <EuiFieldSearch
            compressed
            placeholder="Filter map nodes..."
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            isClearable
            aria-label="Search map nodes"
          />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        {/* Sample / Live Data indicator */}
        <EuiFlexItem grow={false}>
          <EuiToolTip
            content={
              isSampleData
                ? 'Displaying go-otlp-demo APM telemetry topology. (Connected ES: 192.168.97.10:9200)'
                : 'Displaying live telemetry aggregated from traces-apm-tracing and metrics-apm.*'
            }
          >
            <EuiBadge color={isSampleData ? 'warning' : 'success'}>
              {isSampleData ? 'Sample Telemetry' : 'Live Data (APM)'}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>

        {/* Horizontal / vertical map layout */}
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend="Map layout direction"
            buttonSize="compressed"
            isIconOnly
            options={layoutOptions}
            idSelected={layoutDirection}
            onChange={(id) => onChangeLayoutDirection(id as LayoutDirection)}
            data-test-subj="meltservicemapLayoutDirection"
          />
        </EuiFlexItem>

        {/* Auto refresh selector */}
        <EuiFlexItem grow={false} style={{ width: 150 }}>
          <EuiSuperSelect
            compressed
            options={toSuperOptions(refreshOptions)}
            valueOfSelected={String(refreshInterval)}
            onChange={(value) => onSelectRefreshInterval(Number(value))}
            aria-label="Auto Refresh Interval"
          />
        </EuiFlexItem>

        {/* Refresh button */}
        <EuiFlexItem grow={false}>
          <EuiToolTip content="Refresh Service Map">
            <EuiButtonIcon
              iconType="refresh"
              onClick={onRefresh}
              aria-label="Refresh Service Map"
              display="base"
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};
