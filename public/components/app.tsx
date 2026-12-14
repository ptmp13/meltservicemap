import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { BrowserRouter as Router } from '@kbn/shared-ux-router';
import {
  EuiText,
  EuiLoadingSpinner,
  EuiButton,
  EuiSpacer,
  EuiCallOut,
} from '@elastic/eui';
import {
  ReactFlow,
  Controls,
  Background,
  BackgroundVariant,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ReactFlowProvider,
  Node,
  Edge,
  NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import type { CoreStart } from '@kbn/core/public';
import type { NavigationPublicPluginStart } from '@kbn/navigation-plugin/public';

import {
  PLUGIN_ID,
  SERVICE_MAP_API_PATH,
  SERVICES_API_PATH,
  ServiceMapResponse,
  ServiceMapNode,
  ServiceMapEdge,
} from '../../common';
import { ServiceNode } from './service_node';
import { DatabaseNode } from './database_node';
import { ServiceDetailsFlyout } from './service_details_flyout';
import { EdgeDetailsPopover } from './edge_details_popover';
import { Toolbar } from './toolbar';
import { ErrorBoundary } from './error_boundary';
import { calculateLayout, LayoutDirection } from './layout';

const LAYOUT_DIRECTION_STORAGE_KEY = 'meltservicemap.layoutDirection';

const readStoredLayoutDirection = (): LayoutDirection => {
  try {
    return window.localStorage.getItem(LAYOUT_DIRECTION_STORAGE_KEY) === 'horizontal'
      ? 'horizontal'
      : 'vertical';
  } catch (e) {
    return 'vertical';
  }
};

interface MeltservicemapAppDeps {
  basename: string;
  notifications: CoreStart['notifications'];
  http: CoreStart['http'];
  navigation: NavigationPublicPluginStart;
}

const nodeTypes: NodeTypes = {
  serviceNode: ServiceNode as any,
  databaseNode: DatabaseNode as any,
};

const ServiceMapCanvas = ({
  http,
  notifications,
}: {
  http: CoreStart['http'];
  notifications: CoreStart['notifications'];
}) => {
  const { fitView, setCenter } = useReactFlow();

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ServiceMapResponse | null>(null);
  // Option lists for the toolbar. The API response is filtered by the current selection,
  // so we keep the known values here to allow switching directly to another service/env.
  const [serviceOptions, setServiceOptions] = useState<string[]>([]);
  const [environmentOptions, setEnvironmentOptions] = useState<string[]>([]);

  const [selectedService, setSelectedService] = useState<string>('ALL');
  const [selectedEnvironment, setSelectedEnvironment] = useState<string>('ALL');
  const [timeRange, setTimeRange] = useState<string>('now-15m');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [refreshInterval, setRefreshInterval] = useState<number>(0);
  const [layoutDirection, setLayoutDirection] = useState<LayoutDirection>(readStoredLayoutDirection);

  const onChangeLayoutDirection = useCallback((direction: LayoutDirection) => {
    setLayoutDirection(direction);
    try {
      window.localStorage.setItem(LAYOUT_DIRECTION_STORAGE_KEY, direction);
    } catch (e) {
      // ignore (storage unavailable)
    }
  }, []);

  const [selectedNodeData, setSelectedNodeData] = useState<ServiceMapNode | null>(null);
  const [selectedEdgeData, setSelectedEdgeData] = useState<ServiceMapEdge | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [edgePopoverPosition, setEdgePopoverPosition] = useState<{ x: number; y: number } | null>(
    null
  );
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);

  // Check URL query params on mount (e.g. ?serviceName=go-otlp-demo)
  useEffect(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const serviceParam = urlParams.get('serviceName') || urlParams.get('service');
      const envParam = urlParams.get('environment');
      if (serviceParam) {
        setSelectedService(serviceParam);
      }
      if (envParam) {
        setSelectedEnvironment(envParam);
      }
    } catch (e) {
      // ignore
    }
  }, []);

  const fetchData = useCallback(
    (isAutoRefresh = false) => {
      if (!isAutoRefresh) setLoading(true);
      setError(null);

      http
        .get(SERVICE_MAP_API_PATH, {
          query: {
            serviceName: selectedService !== 'ALL' ? selectedService : undefined,
            environment: selectedEnvironment !== 'ALL' ? selectedEnvironment : undefined,
            start: timeRange,
          },
        })
        .then((rawRes: unknown) => {
          const res = rawRes as ServiceMapResponse;
          setData(res);

          // Service options are kept across selections so the user can switch directly to
          // another service. Environment options are loaded per selected service (see below).
          const unfiltered = selectedService === 'ALL' && selectedEnvironment === 'ALL';
          setServiceOptions((prev) => {
            const base = unfiltered ? [] : prev;
            const merged = new Set<string>([...base, ...(res.services || [])]);
            if (selectedService !== 'ALL') merged.add(selectedService);
            return Array.from(merged).sort();
          });

          // Nodes and edges are laid out by the effect below (it also reacts to the direction)
          setLoading(false);

          if (!isAutoRefresh) {
            notifications.toasts.addSuccess({
              title: 'Service Map updated',
              text: `Loaded ${res.nodes.length} nodes and ${res.edges.length} connections.`,
            });
          }
        })
        .catch((err) => {
          setError(err?.message || 'Failed to load service map');
          setLoading(false);
          notifications.toasts.addDanger({
            title: 'Error loading service map',
            text: err?.message || 'Check Elasticsearch connection',
          });
        });
    },
    [http, notifications, selectedService, selectedEnvironment, timeRange]
  );

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Lay out the map whenever new data arrives or the user switches horizontal <-> vertical
  useEffect(() => {
    if (!data) return;
    const { nodes: layoutNodes, edges: layoutEdges } = calculateLayout(
      data.nodes,
      data.edges,
      layoutDirection
    );
    setNodes(layoutNodes as Node[]);
    setEdges(layoutEdges as Edge[]);

    const timer = setTimeout(() => {
      fitView({ padding: 0.2, duration: 600 });
    }, 100);
    return () => clearTimeout(timer);
  }, [data, layoutDirection, setNodes, setEdges, fitView]);

  // Environment dropdown follows the selected service: load the environments of that service
  useEffect(() => {
    let cancelled = false;
    http
      .get(SERVICES_API_PATH, {
        query: {
          serviceName: selectedService !== 'ALL' ? selectedService : undefined,
          start: timeRange,
        },
      })
      .then((rawRes: unknown) => {
        if (cancelled) return;
        const res = rawRes as { environments?: string[] };
        const envs = Array.from(new Set<string>(res.environments || [])).sort();
        setEnvironmentOptions(envs);
        // Reset the environment filter if it doesn't exist for the newly selected service
        setSelectedEnvironment((current) =>
          current !== 'ALL' && envs.length > 0 && !envs.includes(current) ? 'ALL' : current
        );
      })
      .catch(() => {
        // keep the previous options on failure
      });
    return () => {
      cancelled = true;
    };
  }, [http, selectedService, timeRange]);

  // Auto refresh timer
  useEffect(() => {
    if (refreshInterval <= 0) return;
    const timer = setInterval(() => {
      fetchData(true);
    }, refreshInterval);
    return () => clearInterval(timer);
  }, [refreshInterval, fetchData]);

  // Handle node click
  const onNodeClick = useCallback((_: any, node: any) => {
    setSelectedEdgeData(null);
    setEdgePopoverPosition(null);
    setSelectedNodeData(node.data as ServiceMapNode);
  }, []);

  // Handle edge (arrow between services) click
  const onEdgeClick = useCallback((event: React.MouseEvent, edge: any) => {
    if (!edge?.data) return;
    const rect = canvasContainerRef.current?.getBoundingClientRect();
    setSelectedNodeData(null);
    setEdgePopoverPosition({
      x: event.clientX - (rect?.left ?? 0),
      y: event.clientY - (rect?.top ?? 0),
    });
    setSelectedEdgeData(edge.data as ServiceMapEdge);
  }, []);

  const closeEdgePopover = useCallback(() => {
    setSelectedEdgeData(null);
    setEdgePopoverPosition(null);
  }, []);

  // Arrows are animated by default; on mouse over they stop animating and become bold
  const displayEdges = useMemo(
    () =>
      edges.map((edge) => {
        if (edge.id !== hoveredEdgeId) return { ...edge, animated: true };
        const marker =
          edge.markerEnd && typeof edge.markerEnd === 'object'
            ? { ...edge.markerEnd, width: 12, height: 12 }
            : edge.markerEnd;
        return {
          ...edge,
          animated: false,
          markerEnd: marker,
          style: { ...edge.style, strokeWidth: 1 },
        };
      }),
    [edges, hoveredEdgeId]
  );

  const onEdgeMouseEnter = useCallback((_: any, edge: any) => {
    setHoveredEdgeId(edge.id);
  }, []);

  const onEdgeMouseLeave = useCallback(() => {
    setHoveredEdgeId(null);
  }, []);

  // Filter nodes by search term
  const filteredNodes = useMemo(() => {
    if (!searchTerm.trim()) return nodes;
    const term = searchTerm.toLowerCase();
    return nodes.map((node) => {
      const nodeData = node.data as ServiceMapNode;
      const match =
        nodeData.label.toLowerCase().includes(term) ||
        nodeData.serviceName.toLowerCase().includes(term);
      return {
        ...node,
        style: {
          ...node.style,
          opacity: match ? 1 : 0.25,
          filter: match ? 'drop-shadow(0 0 8px rgba(0,107,180,0.5))' : 'none',
        },
      };
    });
  }, [nodes, searchTerm]);

  const onFocusNode = useCallback(
    (nodeId: string) => {
      const targetNode = nodes.find((n) => n.id === nodeId);
      if (targetNode) {
        setCenter(targetNode.position.x + 120, targetNode.position.y + 70, {
          zoom: 1.2,
          duration: 800,
        });
      }
    },
    [nodes, setCenter]
  );

  return (
    <div style={{ height: 'calc(100vh - 120px)', display: 'flex', flexDirection: 'column' }}>
      <Toolbar
        services={serviceOptions.length ? serviceOptions : data?.services || ['go-otlp-demo']}
        selectedService={selectedService}
        onSelectService={setSelectedService}
        environments={
          environmentOptions.length
            ? environmentOptions
            : selectedEnvironment !== 'ALL'
            ? [selectedEnvironment]
            : data?.environments || []
        }
        selectedEnvironment={selectedEnvironment}
        onSelectEnvironment={setSelectedEnvironment}
        timeRange={timeRange}
        onChangeTimeRange={setTimeRange}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        onRefresh={() => fetchData(false)}
        refreshInterval={refreshInterval}
        onSelectRefreshInterval={setRefreshInterval}
        isSampleData={data?.isSampleData}
        layoutDirection={layoutDirection}
        onChangeLayoutDirection={onChangeLayoutDirection}
      />

      <div
        ref={canvasContainerRef}
        style={{ flex: 1, position: 'relative', backgroundColor: '#F8F9FB' }}
      >
        {loading && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(255,255,255,0.7)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10,
            }}
          >
            <EuiLoadingSpinner size="xl" />
            <EuiSpacer size="m" />
            <EuiText color="subdued">Querying APM service topology from Elasticsearch...</EuiText>
          </div>
        )}

        {error && (
          <div style={{ padding: 24 }}>
            <EuiCallOut title="Elasticsearch Service Map Error" color="danger" iconType="alert">
              <p>{error}</p>
              <EuiButton size="s" color="danger" onClick={() => fetchData(false)}>
                Retry
              </EuiButton>
            </EuiCallOut>
          </div>
        )}

        <ReactFlow
          nodes={filteredNodes}
          edges={displayEdges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          onEdgeClick={onEdgeClick}
          onEdgeMouseEnter={onEdgeMouseEnter}
          onEdgeMouseLeave={onEdgeMouseLeave}
          onMoveStart={closeEdgePopover}
          onPaneClick={closeEdgePopover}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.2}
          maxZoom={2.5}
          attributionPosition="bottom-left"
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#D3DAE6" />
          <Controls position="bottom-right" />
        </ReactFlow>

        {selectedEdgeData && edgePopoverPosition && (
          <EdgeDetailsPopover
            key={`${selectedEdgeData.id}-${edgePopoverPosition.x}-${edgePopoverPosition.y}`}
            edge={selectedEdgeData}
            position={edgePopoverPosition}
            timeRange={timeRange}
            onClose={closeEdgePopover}
          />
        )}

        {selectedNodeData && (
          <ErrorBoundary key={selectedNodeData.id} title="Failed to render the service details">
            <ServiceDetailsFlyout
              node={selectedNodeData}
              onClose={() => setSelectedNodeData(null)}
              onFocusNode={onFocusNode}
              http={http}
              timeRange={timeRange}
            />
          </ErrorBoundary>
        )}
      </div>
    </div>
  );
};

export const MeltservicemapApp = ({
  basename,
  notifications,
  http,
  navigation,
}: MeltservicemapAppDeps) => {
  return (
    <Router basename={basename}>
      <I18nProvider>
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
          <navigation.ui.TopNavMenu
            appName={PLUGIN_ID}
            showSearchBar={false}
            useDefaultBehaviors={true}
          />
          <ReactFlowProvider>
            <ServiceMapCanvas http={http} notifications={notifications} />
          </ReactFlowProvider>
        </div>
      </I18nProvider>
    </Router>
  );
};
