import { MarkerType, Position } from '@xyflow/react';
import type { ServiceMapNode, ServiceMapEdge } from '../../common';
import type { ReactFlowAppNode, ReactFlowAppEdge } from './types';

export type LayoutDirection = 'horizontal' | 'vertical';

// Compact 48px nodes with the name rendered below them.
// `layer` = distance between call levels, `cross` = distance between siblings of the same level.
// Vertical siblings sit side by side, so they need more room for the (up to 140px wide) labels.
const SPACING: Record<LayoutDirection, { layer: number; cross: number }> = {
  horizontal: { layer: 320, cross: 110 },
  vertical: { layer: 170, cross: 170 },
};
const ORIGIN_X = 100;
const ORIGIN_Y = 100;
const SWEEPS = 6;

const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

/**
 * Layered (left -> right) layout, like a call tree:
 *  - every node (service, database, queue, external) sits one column to the right of the
 *    deepest node that calls it, so `checkout -> cart -> redis` reads left to right
 *  - cycles are broken first, so a service calling back its caller does not stretch the map
 *  - the initial order follows a depth-first walk from the entry points, so a caller's
 *    callees stay together, then columns are refined by neighbour averages (fewer crossings)
 *  - the final pass centres every caller vertically on its callees.
 */
function computePositions(
  nodes: ServiceMapNode[],
  edges: ServiceMapEdge[],
  direction: LayoutDirection
): Map<string, { x: number; y: number }> {
  const { layer: LAYER_SPACING, cross: ROW_SPACING } = SPACING[direction];
  const ids = new Set(nodes.map((n) => n.id));
  const validEdges = edges.filter(
    (e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target
  );

  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  // Busiest callees first, so the main flow ends up on top
  [...validEdges]
    .sort((a, b) => (b.requestCount || 0) - (a.requestCount || 0))
    .forEach((e) => {
      if (!outgoing.get(e.source)?.includes(e.target)) {
        outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e.target]);
        incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source]);
      }
    });

  // 1. Depth-first walk from the entry points (nodes nobody calls). It gives us
  //    the visiting order and tells us which edges close a cycle (back edges).
  const roots = nodes
    .map((n) => n.id)
    .sort((a, b) => {
      const rank = (id: string) =>
        (incoming.get(id)?.length ?? 0) > 0 ? 2 : (outgoing.get(id)?.length ?? 0) > 0 ? 0 : 1;
      return rank(a) - rank(b);
    });
  const order = new Map<string, number>();
  const state = new Map<string, 'visiting' | 'done'>();
  const backEdges = new Set<string>();
  const visit = (id: string) => {
    state.set(id, 'visiting');
    order.set(id, order.size);
    (outgoing.get(id) ?? []).forEach((next) => {
      const s = state.get(next);
      if (s === 'visiting') backEdges.add(`${id}\u0000${next}`);
      else if (!s) visit(next);
    });
    state.set(id, 'done');
  };
  roots.forEach((id) => {
    if (!state.has(id)) visit(id);
  });

  // 2. Layer assignment: longest path over the acyclic edges
  const layer = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const dagEdges = validEdges.filter((e) => !backEdges.has(`${e.source}\u0000${e.target}`));
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const e of dagEdges) {
      const next = (layer.get(e.source) ?? 0) + 1;
      if (next > (layer.get(e.target) ?? 0)) {
        layer.set(e.target, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const layerCount = Math.max(...Array.from(layer.values()), 0) + 1;
  const columns: string[][] = Array.from({ length: layerCount }, () => []);
  [...nodes]
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .forEach((n) => columns[layer.get(n.id) ?? 0].push(n.id));

  // 3. Initial vertical positions (follow the depth-first order)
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
  // Last pass right -> left: every caller ends up centred on its callees
  for (let c = layerCount - 2; c >= 0; c--) placeColumn(c, outgoing, (l) => l > c);

  const minY = Math.min(...Array.from(y.values()), 0);
  const positions = new Map<string, { x: number; y: number }>();
  nodes.forEach((n) => {
    const along = ORIGIN_X + (layer.get(n.id) ?? 0) * LAYER_SPACING;
    const across = ORIGIN_Y + (y.get(n.id) as number) - minY;
    // Horizontal: layers are columns (left -> right). Vertical: layers are rows (top -> bottom).
    positions.set(n.id, direction === 'horizontal' ? { x: along, y: across } : { x: across, y: along });
  });
  return positions;
}

export function calculateLayout(
  nodes: ServiceMapNode[],
  edges: ServiceMapEdge[],
  direction: LayoutDirection = 'horizontal'
): { nodes: ReactFlowAppNode[]; edges: ReactFlowAppEdge[] } {
  const positions = computePositions(nodes, edges, direction);
  const isHorizontal = direction === 'horizontal';

  const rfNodes: ReactFlowAppNode[] = nodes.map((node) => ({
    id: node.id,
    type: node.type === 'service' ? 'serviceNode' : 'databaseNode',
    position: positions.get(node.id) as { x: number; y: number },
    // Edges leave on the far side of the node and enter on the near side
    sourcePosition: isHorizontal ? Position.Right : Position.Bottom,
    targetPosition: isHorizontal ? Position.Left : Position.Top,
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
        strokeDasharray: '5 4',
      },
    };
  });

  return { nodes: rfNodes, edges: rfEdges };
}
