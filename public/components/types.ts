import type { Node, Edge } from '@xyflow/react';
import type { ServiceMapNode, ServiceMapEdge } from '../../common';

export type ReactFlowServiceNode = Node<ServiceMapNode, 'serviceNode'>;
export type ReactFlowDatabaseNode = Node<ServiceMapNode, 'databaseNode'>;
export type ReactFlowAppNode = Node<ServiceMapNode>;

export type ReactFlowAppEdge = Edge<ServiceMapEdge>;
