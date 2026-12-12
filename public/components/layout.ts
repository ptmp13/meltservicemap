import { MarkerType } from '@xyflow/react';
import type { ServiceMapNode, ServiceMapEdge } from '../../common';
import type { ReactFlowAppNode, ReactFlowAppEdge } from './types';

// Compact 48px nodes with the name rendered below them.
const COL_SPACING = 320;
const ROW_SPACING = 110;
const ORIGIN_X = 100;
const ORIGIN_Y = 100;
const SWEEPS = 6;

const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

/**
 * Layered (left -> right) layout:
 *  - services are on the left, callees (if any) follow to the right
 *  - external / database destinations are always in the right-most column
 *  - nodes in each column are ordered/aligned by the average position of their
 *    neighbours, which keeps edges short and minimises crossings.
 */
function computePositions(
  nodes: ServiceMapNode[],
  edges: ServiceMapEdge[]
): Map<string, { x: number; y: number }> {
  const ids = new Set(nodes.map((n) => n.id));
  const isService = new Map(nodes.map((n) => [n.id, n.type === 'service']));
  const validEdges = edges.filter(
    (e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target
  );

  // 1. Layer assignment: longest path over service -> service edges (cycle safe)
  const layer = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const serviceEdges = validEdges.filter((e) => isService.get(e.source) && isService.get(e.target));
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const e of serviceEdges) {
      const next = (layer.get(e.source) ?? 0) + 1;
      if (next > (layer.get(e.target) ?? 0) && next < nodes.length) {
        layer.set(e.target, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const serviceLayers = nodes.filter((n) => isService.get(n.id)).map((n) => layer.get(n.id) ?? 0);
  const externalLayer = serviceLayers.length ? Math.max(...serviceLayers) + 1 : 0;
  nodes.forEach((n) => {
    if (!isService.get(n.id)) layer.set(n.id, externalLayer);
  });

  const layerCount = Math.max(...Array.from(layer.values()), 0) + 1;
  const columns: string[][] = Array.from({ length: layerCount }, () => []);
  nodes.forEach((n) => columns[layer.get(n.id) ?? 0].push(n.id));

  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  validEdges.forEach((e) => {
    outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e.target]);
    incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source]);
  });

  // 2. Initial vertical positions
  const y = new Map<string, number>();
  columns.forEach((col) => col.forEach((id, i) => y.set(id, i * ROW_SPACING)));

  const placeColumn = (
    colIdx: number,
    neighbours: Map<string, string[]>,
    useLayer: (l: number) => boolean
  ) => {
    const col = columns[colIdx];
    const desired = new Map<string, number>();
    col.forEach((id) => {
      const ys = (neighbours.get(id) ?? [])
        .filter((nid) => useLayer(layer.get(nid) ?? 0))
        .map((nid) => y.get(nid) as number);
      desired.set(id, ys.length ? average(ys) : (y.get(id) as number));
    });
    const sorted = [...col].sort(
      (a, b) =>
        (desired.get(a) as number) - (desired.get(b) as number) || col.indexOf(a) - col.indexOf(b)
    );
    columns[colIdx] = sorted;

    // Resolve overlaps while keeping the group centred on its desired position
    const placed: number[] = [];
    sorted.forEach((id, i) => {
      const d = desired.get(id) as number;
      placed.push(i === 0 ? d : Math.max(d, placed[i - 1] + ROW_SPACING));
    });
    const shift = average(sorted.map((id) => desired.get(id) as number)) - average(placed);
    sorted.forEach((id, i) => y.set(id, placed[i] + shift));
  };

  for (let s = 0; s < SWEEPS; s++) {
    for (let c = 1; c < layerCount; c++) placeColumn(c, incoming, (l) => l < c);
    for (let c = layerCount - 2; c >= 0; c--) placeColumn(c, outgoing, (l) => l > c);
  }
  for (let c = 1; c < layerCount; c++) placeColumn(c, incoming, (l) => l < c);

  const minY = Math.min(...Array.from(y.values()), 0);
  const positions = new Map<string, { x: number; y: number }>();
  nodes.forEach((n) => {
    positions.set(n.id, {
      x: ORIGIN_X + (layer.get(n.id) ?? 0) * COL_SPACING,
      y: ORIGIN_Y + (y.get(n.id) as number) - minY,
    });
  });
  return positions;
}

export function calculateLayout(
  nodes: ServiceMapNode[],
  edges: ServiceMapEdge[]
): { nodes: ReactFlowAppNode[]; edges: ReactFlowAppEdge[] } {
  const positions = computePositions(nodes, edges);

  const rfNodes: ReactFlowAppNode[] = nodes.map((node) => ({
    id: node.id,
    type: node.type === 'service' ? 'serviceNode' : 'databaseNode',
    position: positions.get(node.id) as { x: number; y: number },
    data: node,
  }));

  const rfEdges: ReactFlowAppEdge[] = edges.map((edge) => {
    const isError = edge.errorRate > 0;
    const color = isError ? '#BD271E' : '#98A2B3';

    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      data: edge,
      interactionWidth: 30,
      className: 'meltservicemap-edge-clickable',
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color,
        width: 10,
        height: 10,
      },
      style: {
        stroke: isError ? color : '#98A2B3',
        strokeWidth: 1,
      },
    };
  });

  return { nodes: rfNodes, edges: rfEdges };
}
