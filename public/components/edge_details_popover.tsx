import React from 'react';
import {
  EuiPopover,
  EuiPopoverTitle,
  EuiFlexGroup,
  EuiFlexItem,
  EuiStat,
  EuiBadge,
  EuiIcon,
  EuiText,
  EuiSpacer,
} from '@elastic/eui';
import type { ServiceMapEdge } from '../../common';

interface EdgeDetailsPopoverProps {
  edge: ServiceMapEdge;
  /** Position of the click, relative to the map container (px) */
  position: { x: number; y: number };
  timeRange?: string;
  onClose: () => void;
}

const formatLatency = (ms: number): string => {
  if (!ms || ms <= 0) return '0 ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${ms.toFixed(1)} ms`;
};

const formatTimeRange = (timeRange?: string): string => {
  if (!timeRange) return 'selected time range';
  const match = /^now-(\d+)([smhdwMy])$/.exec(timeRange);
  if (!match) return timeRange;
  const units: Record<string, string> = {
    s: 'second',
    m: 'minute',
    h: 'hour',
    d: 'day',
    w: 'week',
    M: 'month',
    y: 'year',
  };
  const n = Number(match[1]);
  return `last ${n} ${units[match[2]]}${n === 1 ? '' : 's'}`;
};

export const EdgeDetailsPopover = ({
  edge,
  position,
  timeRange,
  onClose,
}: EdgeDetailsPopoverProps) => {
  const errorColor = edge.errorRate > 0 ? 'danger' : 'success';

  // Tiny invisible anchor. The popover wrapper itself is moved to the click point,
  // so the popup is measured and positioned relative to the clicked spot on the arrow.
  const anchor = <div style={{ width: 1, height: 1, pointerEvents: 'none' }} />;

  return (
    <EuiPopover
      button={anchor}
      isOpen
      closePopover={onClose}
      anchorPosition="upCenter"
      panelPaddingSize="m"
      ownFocus={false}
      style={{ position: 'absolute', left: position.x, top: position.y, zIndex: 5 }}
      aria-label="Connection details"
    >
      <div style={{ width: 320 }} data-test-subj="edgeDetailsPopover">
        <EuiPopoverTitle>
          {edge.source} <EuiIcon type="sortRight" size="s" /> {edge.target}
        </EuiPopoverTitle>
        <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" wrap>
          {edge.type ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">
                {edge.subType ? `${edge.type} / ${edge.subType}` : edge.type}
              </EuiBadge>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {formatTimeRange(timeRange)}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <EuiStat
          data-test-subj="edgeStatLatency"
          title={formatLatency(edge.avgLatency)}
          description="Transaction duration (avg)"
          titleSize="s"
        />
        <EuiSpacer size="m" />
        <EuiStat
          data-test-subj="edgeStatTotal"
          title={Number(edge.requestCount || 0).toLocaleString()}
          description={`Total transactions (${formatTimeRange(timeRange)})`}
          titleSize="s"
        />
        <EuiSpacer size="m" />
        <EuiStat
          data-test-subj="edgeStatErrorRate"
          title={`${Number(edge.errorRate || 0).toFixed(1)}%`}
          titleColor={errorColor}
          description="Transaction error rate (avg)"
          titleSize="s"
        />
      </div>
    </EuiPopover>
  );
};
