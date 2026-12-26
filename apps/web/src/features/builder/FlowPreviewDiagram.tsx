import { useMemo } from "react"
import type { NodeManifest, WorkflowDefinition, WorkflowEdge, WorkflowNode } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { categoryColor } from "@/components/StatusBadge"
import { findManifest } from "./graph"
import { getNodeDisplayLabel } from "./nodeGuidance"

type FlowPreviewDiagramProps = {
  definition: WorkflowDefinition
  catalog: NodeManifest[]
}

type PositionedNode = {
  node: WorkflowNode
  col: number
  row: number
  x: number
  y: number
  label: string
  color: string
  shortType: string
}

const NODE_W = 152
const NODE_H = 48
const COL_GAP = 46
const ROW_GAP = 28
const PAD_X = 18
const PAD_Y = 20

/**
 * Computes a cycle-safe layered left-to-right layout for previewing proposed graphs
 * inside the AI Workflow Builder chatbot before applying them to the canvas.
 */
function layoutPreviewGraph(definition: WorkflowDefinition, catalog: NodeManifest[]) {
  const nodes = definition.nodes ?? []
  const edges = definition.edges ?? []
  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const outgoing = new Map<string, WorkflowEdge[]>()
  const inDegree = new Map<string, number>()

  nodes.forEach((n) => {
    outgoing.set(n.id, [])
    inDegree.set(n.id, 0)
  })
  edges.forEach((e) => {
    if (!nodeById.has(e.source_node_id) || !nodeById.has(e.target_node_id)) {
      return
    }
    outgoing.get(e.source_node_id)?.push(e)
    inDegree.set(e.target_node_id, (inDegree.get(e.target_node_id) ?? 0) + 1)
  })

  // Ignore back-edges targeting a control.loop@1 node when computing forward topological columns.
  const isLoopBackEdge = (edge: WorkflowEdge) => {
    const tgt = nodeById.get(edge.target_node_id)
    if (!tgt || tgt.type !== "control.loop@1") {
      return false
    }
    return edge.label === "continue" || edge.source_node_id !== nodes.find((n) => n.type === "data.input@1")?.id
  }

  const colById = new Map<string, number>()
  const roots = nodes.filter((n) => n.type === "data.input@1" || (inDegree.get(n.id) ?? 0) === 0)
  const queue: Array<{ id: string; col: number }> = (roots.length > 0 ? roots : nodes.slice(0, 1)).map((n) => ({
    id: n.id,
    col: 0,
  }))
  const visitCount = new Map<string, number>()

  while (queue.length > 0) {
    const { id, col } = queue.shift()!
    const seen = visitCount.get(id) ?? 0
    if (seen > nodes.length) {
      continue
    }
    const prev = colById.get(id)
    if (prev !== undefined && col <= prev) {
      continue
    }
    colById.set(id, Math.min(col, nodes.length))
    visitCount.set(id, seen + 1)

    for (const edge of outgoing.get(id) ?? []) {
      if (isLoopBackEdge(edge) && colById.has(edge.target_node_id)) {
        continue
      }
      queue.push({ id: edge.target_node_id, col: col + 1 })
    }
  }

  // Ensure any unreachable nodes still render neatly.
  nodes.forEach((n, idx) => {
    if (!colById.has(n.id)) {
      colById.set(n.id, idx)
    }
  })

  const cols = new Map<number, WorkflowNode[]>()
  nodes.forEach((n) => {
    const c = colById.get(n.id) ?? 0
    const list = cols.get(c) ?? []
    list.push(n)
    cols.set(c, list)
  })

  const positioned: PositionedNode[] = []
  const posById = new Map<string, PositionedNode>()
  let maxCol = 0
  let maxRow = 0

  const sortedCols = [...cols.keys()].sort((a, b) => a - b)
  sortedCols.forEach((c, colIdx) => {
    const list = cols.get(c) ?? []
    maxCol = Math.max(maxCol, colIdx)
    list.forEach((node, row) => {
      maxRow = Math.max(maxRow, row)
      const manifest = findManifest(catalog, node.type)
      const p: PositionedNode = {
        node,
        col: colIdx,
        row,
        x: PAD_X + colIdx * (NODE_W + COL_GAP),
        y: PAD_Y + row * (NODE_H + ROW_GAP),
        label: getNodeDisplayLabel(node.type, node.metadata, manifest),
        color: categoryColor(manifest?.ui.color_token ?? node.type.split(".")[0]),
        shortType: node.type.replace(/@\d+$/, ""),
      }
      positioned.push(p)
      posById.set(node.id, p)
    })
  })

  const hasBackEdge = edges.some((e) => {
    const s = posById.get(e.source_node_id)
    const t = posById.get(e.target_node_id)
    return Boolean(s && t && t.col <= s.col)
  })

  const width = PAD_X * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP
  const height = PAD_Y * 2 + (maxRow + 1) * NODE_H + maxRow * ROW_GAP + (hasBackEdge ? 34 : 0)

  return { positioned, posById, edges, width, height }
}

export const FlowPreviewDiagram = ({ definition, catalog }: FlowPreviewDiagramProps) => {
  const layout = useMemo(() => layoutPreviewGraph(definition, catalog), [definition, catalog])
  const nodeCount = definition.nodes?.length ?? 0
  const edgeCount = definition.edges?.length ?? 0

  if (nodeCount === 0) {
    return null
  }

  return (
    <div className="w-full min-w-0 max-w-full overflow-hidden rounded-lg border bg-background/90 p-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Proposed flow preview
        </span>
        <div className="flex items-center gap-1">
          <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
            {nodeCount} {nodeCount === 1 ? "node" : "nodes"}
          </Badge>
          <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
            {edgeCount} {edgeCount === 1 ? "edge" : "edges"}
          </Badge>
        </div>
      </div>
      <div className="w-full overflow-x-auto pb-1">
        <svg
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={`Flow preview with ${nodeCount} nodes and ${edgeCount} edges`}
          className="block"
        >
          <defs>
            <marker
              id="aiw-preview-arrow"
              markerWidth="7"
              markerHeight="7"
              refX="6"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 7 3.5, 0 7" fill="var(--muted-foreground)" opacity="0.7" />
            </marker>
            <marker
              id="aiw-preview-arrow-loop"
              markerWidth="7"
              markerHeight="7"
              refX="6"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 7 3.5, 0 7" fill="#d97706" />
            </marker>
          </defs>

          {layout.edges.map((edge) => {
            const src = layout.posById.get(edge.source_node_id)
            const dst = layout.posById.get(edge.target_node_id)
            if (!src || !dst) {
              return null
            }
            const isBack = dst.col <= src.col
            const label =
              edge.label ||
              (edge.source_port === "true" ||
              edge.source_port === "false" ||
              edge.source_port === "done" ||
              edge.source_port === "item"
                ? edge.source_port
                : "")

            if (isBack) {
              const x1 = src.x + NODE_W / 2
              const y1 = src.y + NODE_H
              const x2 = dst.x + NODE_W / 2
              const y2 = dst.y + NODE_H
              const arcY = layout.height - 14
              const d = `M ${x1} ${y1} C ${x1} ${arcY}, ${x2} ${arcY}, ${x2} ${y2 + 2}`
              const lx = (x1 + x2) / 2
              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke="#d97706"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                    markerEnd="url(#aiw-preview-arrow-loop)"
                  />
                  <text
                    x={lx}
                    y={arcY - 2}
                    textAnchor="middle"
                    fontSize="8.5"
                    fontWeight="600"
                    fill="#b45309"
                  >
                    {label || "continue"}
                  </text>
                </g>
              )
            }

            const x1 = src.x + NODE_W
            const y1 = src.y + NODE_H / 2
            const x2 = dst.x - 2
            const y2 = dst.y + NODE_H / 2
            const midX = (x1 + x2) / 2
            const d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
            return (
              <g key={edge.id}>
                <path
                  d={d}
                  fill="none"
                  stroke="var(--muted-foreground)"
                  strokeOpacity="0.6"
                  strokeWidth="1.5"
                  markerEnd="url(#aiw-preview-arrow)"
                />
                {label ? (
                  <g>
                    <rect
                      x={midX - 18}
                      y={(y1 + y2) / 2 - 8}
                      width="36"
                      height="13"
                      rx="6"
                      fill="var(--card)"
                      stroke="var(--border)"
                      strokeWidth="0.75"
                    />
                    <text
                      x={midX}
                      y={(y1 + y2) / 2 + 1.5}
                      textAnchor="middle"
                      fontSize="8"
                      fontWeight="500"
                      fill="var(--muted-foreground)"
                    >
                      {label}
                    </text>
                  </g>
                ) : null}
              </g>
            )
          })}

          {layout.positioned.map((item) => (
            <g key={item.node.id} transform={`translate(${item.x}, ${item.y})`}>
              <rect
                width={NODE_W}
                height={NODE_H}
                rx="8"
                fill="var(--card)"
                stroke="var(--border)"
                strokeWidth="1"
              />
              <rect width="5" height={NODE_H} rx="2.5" fill={item.color} />
              <text
                x="13"
                y="20"
                fontSize="10.5"
                fontWeight="600"
                fill="var(--foreground)"
              >
                {item.label.length > 20 ? `${item.label.slice(0, 19)}…` : item.label}
              </text>
              <text
                x="13"
                y="35"
                fontSize="8.5"
                fontFamily="monospace"
                fill="var(--muted-foreground)"
              >
                {item.shortType.length > 23 ? `${item.shortType.slice(0, 22)}…` : item.shortType}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}
