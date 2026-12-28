'use client';

import '@xyflow/react/dist/style.css';
import { useMemo, type CSSProperties } from 'react';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getSmoothStepPath,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import type { WorkflowEdge, WorkflowNode } from '@/lib/domain/automation/workflow-graph';
import type { WorkflowRendererProps } from './renderer';
import { WorkflowStepCard } from './step-card';

type StepData = {
  node: WorkflowNode;
  selected: boolean;
  onSelect: (nodeId: string) => void;
};

/**
 * One step on the canvas: the shared step card, so the canvas and the step list cannot disagree.
 * A real button, so the canvas is usable by keyboard and screen reader without React Flow's own
 * node focus; its handles exist only to anchor the computed edges and accept no connection.
 */
function StepNode({ data }: NodeProps<Node<StepData>>) {
  const { node, selected, onSelect } = data;
  return (
    <WorkflowStepCard node={node} selected={selected} onSelect={onSelect} className="w-72">
      <Handle type="target" id="top" position={Position.Top} isConnectable={false} className="!opacity-0" />
      <Handle type="source" id="bottom" position={Position.Bottom} isConnectable={false} className="!opacity-0" />
      {(['left', 'right'] as const).flatMap((side) => (['source', 'target'] as const).map((type) => (
        <Handle key={`${side}-${type}`} type={type} id={`${side}-${type}`} position={side === 'left' ? Position.Left : Position.Right} isConnectable={false} className="!opacity-0" />
      )))}
    </WorkflowStepCard>
  );
}

const nodeTypes = { step: StepNode };

/**
 * One path out of a step. Paths from one step share their first stretch, so each name stands over its own
 * arrow, just before the step it reaches, and above every line rather than under the next one drawn.
 */
function PathEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, label }: EdgeProps) {
  const [path, middleX, middleY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const [x, y] = targetPosition === Position.Top ? [targetX, targetY - 22] : [middleX, middleY];
  return (
    <>
      <BaseEdge path={path} markerEnd={markerEnd} />
      {label ? (
        <EdgeLabelRenderer>
          <span className="absolute bg-secondary px-1 text-xs text-subtle" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>{label}</span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

const edgeTypes = { path: PathEdge };

// React Flow's own variables, pointed at the theme's tokens so Appearance and dark mode apply.
const THEME = {
  '--xy-background-color': 'var(--secondary)',
  '--xy-background-pattern-color': 'var(--border)',
  '--xy-edge-stroke': 'var(--subtle)',
  '--xy-edge-label-background-color': 'var(--secondary)',
  '--xy-edge-label-color': 'var(--subtle)',
  '--xy-controls-button-background-color': 'var(--background)',
  '--xy-controls-button-background-color-hover': 'var(--secondary)',
  '--xy-controls-button-color': 'var(--foreground)',
  '--xy-controls-button-border-color': 'var(--border)',
  '--xy-attribution-background-color': 'transparent',
} as CSSProperties;

/**
 * Which sides an edge joins. The next row down is reached from the bottom; a loop or a skipped row goes
 * round the side, so it never runs behind the steps between.
 */
function sides(edge: WorkflowEdge, at: Map<string, WorkflowNode['layout']>, rows: number[]) {
  const from = at.get(edge.source)!, to = at.get(edge.target)!;
  if (rows.indexOf(to.y) - rows.indexOf(from.y) === 1) return { sourceHandle: 'bottom', targetHandle: 'top' };
  if (from.x === to.x) return { sourceHandle: 'left-source', targetHandle: 'left-target' };
  return from.x > to.x ? { sourceHandle: 'left-source', targetHandle: 'right-target' } : { sourceHandle: 'right-source', targetHandle: 'left-target' };
}

/**
 * The 2D canvas renderer. Pan and zoom, select a step; nothing is dragged or connected. A rule's
 * runtime has one fixed order and no branches, and a built-in workflow is GildOps' own code, so a
 * connection a person drew would be a graph nothing can run.
 */
export default function WorkflowCanvas({ graph, selectedId, onSelect }: WorkflowRendererProps) {
  const nodes = useMemo<Node<StepData>[]>(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        type: 'step',
        position: node.layout,
        data: { node, selected: node.id === selectedId, onSelect },
        draggable: false,
        connectable: false,
        selectable: false,
      })),
    [graph.nodes, selectedId, onSelect],
  );
  const edges = useMemo<Edge[]>(
    () => {
      const at = new Map(graph.nodes.map((node) => [node.id, node.layout]));
      const rows = [...new Set(graph.nodes.map((node) => node.layout.y))].sort((a, b) => a - b);
      return graph.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        ...sides(edge, at, rows),
        type: graph.semantics.branching ? 'path' : 'straight',
        label: edge.label || undefined,
        markerEnd: { type: MarkerType.ArrowClosed },
        focusable: false,
        selectable: false,
      }));
    },
    [graph],
  );

  return (
    <div className="h-144 w-full" style={THEME}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        minZoom={0.3}
        maxZoom={1.5}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        // A node that can be neither dragged nor selected ignores the pointer unless the canvas
        // listens for clicks on it; the step's own button then receives the click.
        onNodeClick={(_, clicked) => onSelect(clicked.id)}
        zoomOnScroll={false}
        preventScrolling={false}
      >
        <Background gap={20} />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
    </div>
  );
}
