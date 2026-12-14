import React, { memo } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';
import { AgentIcon } from '@kbn/custom-icons';
import type { ServiceMapNode } from '../../common';

const getHealthColor = (health: string) => {
  switch (health) {
    case 'critical':
      return '#BD271E';
    case 'warning':
      return '#F5A623';
    case 'healthy':
    default:
      return '#98A2B3';
  }
};

const handleStyle = { opacity: 0, width: 1, height: 1, minWidth: 1, minHeight: 1, border: 0 };

export const ServiceNode = memo(({ data, selected, sourcePosition, targetPosition }: NodeProps<any>) => {
  const nodeData = data as ServiceMapNode;
  const healthColor = getHealthColor(nodeData.health);

  const tooltip =
    `${nodeData.serviceName}\n` +
    `Avg latency: ${nodeData.metrics.avgLatency}ms\n` +
    `Fail: ${nodeData.metrics.errorRate}%`;

  return (
    <div
      style={{
        position: 'relative',
        width: 48,
        height: 48,
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        cursor: 'pointer',
      }}
      title={tooltip}
    >
      <Handle type="target" position={targetPosition ?? Position.Left} style={handleStyle} />

      <div
        style={{
          width: 48,
          height: 48,
          borderRadius: 8,
          backgroundColor: '#FFFFFF',
          border: selected ? '2px solid #006BB4' : `2px solid ${healthColor}`,
          boxShadow: selected ? '0 0 0 3px rgba(0, 107, 180, 0.2)' : 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxSizing: 'border-box',
          transition: 'all 0.15s ease-in-out',
        }}
      >
        <AgentIcon agentName={nodeData.agent || nodeData.language} size="l" />
      </div>

      <div
        style={{
          position: 'absolute',
          top: 54,
          left: '50%',
          transform: 'translateX(-50%)',
          maxWidth: 140,
          textAlign: 'center',
          fontSize: 11,
          color: '#343741',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {nodeData.serviceName}
      </div>

      <Handle type="source" position={sourcePosition ?? Position.Right} style={handleStyle} />
    </div>
  );
});

ServiceNode.displayName = 'ServiceNode';
