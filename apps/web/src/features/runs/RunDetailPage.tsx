import { useMemo, useState } from "react"
import { Link, useParams } from "react-router-dom"
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, GitCompareArrows } from "lucide-react"
import { toast } from "sonner"
import { catalogApi, executionApi, modelProviderApi, workflowApi } from "@/api/resources"
import { estimateCostUsd, extractUsageFromOutput, formatNodeMetricBadge } from "./costEstimate"
import type { JsonValue, ModelProvider, NodeManifest } from "@/api/types"
import { PageHeader } from "@/components/PageHeader"
import { StatusBadge } from "@/components/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { findManifest } from "@/features/builder/graph"
import { getNodeDisplayLabel, getNodeNote } from "@/features/builder/nodeGuidance"
import { ManifestNode, type ManifestNodeData } from "@/features/builder/nodes/ManifestNode"
import { useUiMode } from "@/lib/uiMode"
import { LoopDiffViewer, type IterationSnapshot } from "./LoopDiffViewer"
import { isGateableAiNodeType, NodeGateDrawer } from "./NodeGateDrawer"
import { RichOutputViewer } from "./RichOutputViewer"
import { RunPanel } from "./RunPanel"
import type { RunEvent } from "./sseClient"

const nodeTypes = { manifest: ManifestNode }
const EMPTY_CATALOG: NodeManifest[] = []
const EMPTY_PROVIDERS: ModelProvider[] = []

const snapshotText = (value: JsonValue | undefined): string => {
  if (value === undefined || value === null) return ""
  if (typeof value === "string") return value
  if (typeof value === "object" && !Array.isArray(value)) {
    if (typeof value.text === "string") return value.text
    const resp = value.response
    if (resp && typeof resp === "object" && !Array.isArray(resp) && typeof resp.text === "string") {
      return resp.text
    }
    const inner = value.value
    if (inner && typeof inner === "object" && !Array.isArray(inner) && typeof inner.text === "string") {
      return inner.text
    }
  }
  return JSON.stringify(value, null, 2)
}

export const RunDetailPage = () => {
  const { projectId = "", runId = "" } = useParams()
  const queryClient = useQueryClient()
  const { isSimple } = useUiMode()
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [gateNodeId, setGateNodeId] = useState<string | null>(null)
  const [liveEvents, setLiveEvents] = useState<RunEvent[]>([])

  const query = useQuery({
    queryKey: ["run", projectId, runId],
    queryFn: () => executionApi.get(projectId, runId),
    enabled: Boolean(projectId && runId),
    refetchInterval: (q) => {
      const status = q.state.data?.status
      return status && ["SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"].includes(status) ? false : 1500
    },
  })

  const workflowId = query.data?.workflowId ?? ""
  const catalogQuery = useQuery({
    queryKey: ["catalog"],
    queryFn: catalogApi.list,
    enabled: Boolean(workflowId),
  })
  const providersQuery = useQuery({
    queryKey: ["model-providers"],
    queryFn: () => modelProviderApi.list(),
    staleTime: 5 * 60 * 1000,
  })
  const draftQuery = useQuery({
    queryKey: ["draft", projectId, workflowId],
    queryFn: () => workflowApi.getDraft(projectId, workflowId),
    enabled: Boolean(projectId && workflowId),
  })

  const catalog = catalogQuery.data?.items ?? EMPTY_CATALOG
  const providers = providersQuery.data?.items ?? EMPTY_PROVIDERS
  const definition = draftQuery.data?.definition

  const nodeLabels = useMemo(() => {
    const map: Record<string, string> = {}
    definition?.nodes.forEach((n) => {
      const manifest = findManifest(catalog, n.type)
      map[n.id] = getNodeDisplayLabel(n.type, n.metadata, manifest)
    })
    return map
  }, [catalog, definition])

  const nodeStatusMap = useMemo(() => {
    const map = new Map<string, string>()
    query.data?.nodes.forEach((n) => {
      map.set(n.nodeId, n.status)
    })
    return map
  }, [query.data?.nodes])

  const runNodeMap = useMemo(() => {
    const map = new Map<string, NonNullable<typeof query.data>["nodes"][number]>()
    query.data?.nodes.forEach((n) => {
      map.set(n.nodeId, n)
    })
    return map
  }, [query.data?.nodes])

  const isRunActive = Boolean(
    query.data?.status && !["SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"].includes(query.data.status),
  )

  const handleToggleHold = async (nodeId: string, hold: boolean) => {
    try {
      await executionApi.holdNodeGate(projectId, runId, nodeId, hold)
      toast.success(hold ? "Hold armed — this AI step will pause when done" : "Hold released")
      void queryClient.invalidateQueries({ queryKey: ["run", projectId, runId] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update hold")
    }
  }

  const rfNodes = useMemo<Node<ManifestNodeData>[]>(() => {
    if (!definition) {
      return []
    }
    return definition.nodes.map((node) => {
      const manifest = findManifest(catalog, node.type)
      const rn = runNodeMap.get(node.id)
      const usage = extractUsageFromOutput(rn?.output)
      const modelId = typeof node.config.model === "string" ? node.config.model : undefined
      const metricBadge = rn
        ? formatNodeMetricBadge({
            costUsd: estimateCostUsd(providers, modelId, usage, node.type),
            durationMs: rn.durationMs,
            totalTokens: usage?.totalTokens,
          }) ?? undefined
        : undefined
      return {
        id: node.id,
        type: "manifest",
        position: node.position,
        selected: node.id === selectedNodeId,
        draggable: false,
        connectable: false,
        data: {
          label: getNodeDisplayLabel(node.type, node.metadata, manifest),
          defaultLabel: manifest?.display_name ?? node.type,
          note: getNodeNote(node.metadata),
          type: node.type,
          manifest,
          status: rn?.status,
          gateState: rn?.gateState,
          activeVersion: rn?.activeVersion,
          provenance: rn?.provenance,
          stickyPauseAfter: Boolean(node.metadata?.pause_after),
          canToggleHold: isRunActive && isGateableAiNodeType(node.type),
          onToggleHold: (hold) => void handleToggleHold(node.id, hold),
          onOpenGate: () => setGateNodeId(node.id),
          metricBadge,
        },
      }
    })
  }, [catalog, definition, isRunActive, providers, runNodeMap, selectedNodeId])

  const rfEdges = useMemo<Edge[]>(() => {
    if (!definition) {
      return []
    }
    return definition.edges.map((edge) => {
      const targetStatus = nodeStatusMap.get(edge.target_node_id)?.toUpperCase()
      const sourceStatus = nodeStatusMap.get(edge.source_node_id)?.toUpperCase()
      return {
        id: edge.id,
        source: edge.source_node_id,
        target: edge.target_node_id,
        sourceHandle: edge.source_port,
        targetHandle: edge.target_port,
        type: "smoothstep",
        animated: targetStatus === "RUNNING",
        style:
          targetStatus === "RUNNING"
            ? { stroke: "var(--status-running)", strokeWidth: 2.2 }
            : sourceStatus === "SUCCEEDED"
              ? { stroke: "var(--status-succeeded)", strokeWidth: 2 }
              : { strokeWidth: 1.5 },
      }
    })
  }, [definition, nodeStatusMap])

  const selectedRunNode = useMemo(
    () => query.data?.nodes.find((n) => n.nodeId === selectedNodeId),
    [query.data?.nodes, selectedNodeId],
  )

  const iterationsByNode = useMemo(() => {
    const map = new Map<string, IterationSnapshot[]>()
    liveEvents.forEach((event) => {
      if (event.type !== "node.completed") {
        return
      }
      const data =
        event.data && typeof event.data === "object" && !Array.isArray(event.data)
          ? (event.data as Record<string, unknown>)
          : null
      const nodeId = typeof data?.node_id === "string" ? data.node_id : undefined
      if (!nodeId || !data || !("outputs" in data)) {
        return
      }
      const existing = map.get(nodeId) ?? []
      const round = existing.length + 1
      existing.push({
        round,
        label: `Round ${round}`,
        text: snapshotText(data.outputs as JsonValue),
      })
      map.set(nodeId, existing)
    })
    return map
  }, [liveEvents])

  const selectedIterations = selectedNodeId ? iterationsByNode.get(selectedNodeId) ?? [] : []

  return (
    <div className="animate-aiw-fade-up flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeader
          title={definition?.name ? `Run: ${definition.name}` : "Run inspector"}
          description={isSimple ? "Click any step on the graph to inspect its result." : runId}
        />
        <div className="flex items-center gap-2">
          {query.data ? (
            <StatusBadge
              status={query.data.status}
              waitingReason={query.data.waitingReason}
              pauseState={query.data.pauseState}
            />
          ) : null}
          {workflowId ? (
            <Button asChild size="sm" variant="outline">
              <Link to={`/projects/${projectId}/workflows/${workflowId}`}>
                <ArrowLeft className="mr-1 size-3.5" />
                Back to builder
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Live interactive workflow graph */}
      {definition && rfNodes.length > 0 ? (
        <div className="card-3d relative flex h-[380px] overflow-hidden rounded-xl border bg-card">
          <div className="min-w-0 flex-1">
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={nodeTypes}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable
              onNodeClick={(_event, node) => {
                setSelectedNodeId(node.id)
                const rn = runNodeMap.get(node.id)
                if (rn?.gateState === "AWAITING_GATE") {
                  setGateNodeId(node.id)
                }
              }}
              onPaneClick={() => setSelectedNodeId(null)}
              fitView
              proOptions={{ hideAttribution: true }}
              aria-label="Live run graph"
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1.25} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
          {gateNodeId ? (
            <NodeGateDrawer
              projectId={projectId}
              runId={runId}
              nodeId={gateNodeId}
              nodeLabel={nodeLabels[gateNodeId] ?? gateNodeId.slice(0, 8)}
              nodeType={definition.nodes.find((n) => n.id === gateNodeId)?.type ?? "ai.node"}
              modelId={
                (() => {
                  const m = definition.nodes.find((n) => n.id === gateNodeId)?.config.model
                  return typeof m === "string" ? m : undefined
                })()
              }
              runNode={runNodeMap.get(gateNodeId)}
              onClose={() => setGateNodeId(null)}
              onApproved={() => setGateNodeId(null)}
            />
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Live controls + event timeline */}
        <div className="card-3d flex min-h-80 flex-col rounded-xl border bg-card p-4">
          <p className="mb-2 text-sm font-semibold">Live timeline &amp; controls</p>
          <div className="min-h-0 flex-1">
            <RunPanel
              projectId={projectId}
              runId={runId}
              nodeLabels={nodeLabels}
              onEventsChange={setLiveEvents}
            />
          </div>
        </div>

        {/* Rich output inspector */}
        <div className="card-3d flex min-h-80 flex-col rounded-xl border bg-card p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {selectedNodeId
                  ? nodeLabels[selectedNodeId] ?? selectedNodeId.slice(0, 8)
                  : "Final output"}
              </p>
              {selectedRunNode ? (
                <p className="text-[11px] text-muted-foreground">
                  Status: {selectedRunNode.status} · Attempt {selectedRunNode.attempt}
                </p>
              ) : null}
            </div>
            {selectedNodeId ? (
              <Button size="sm" variant="ghost" onClick={() => setSelectedNodeId(null)}>
                Show final output
              </Button>
            ) : null}
          </div>

          {selectedNodeId && selectedRunNode ? (
            <Tabs defaultValue="output" className="flex flex-col gap-2">
              <TabsList className="w-fit">
                <TabsTrigger value="output">Output</TabsTrigger>
                <TabsTrigger value="input">Input</TabsTrigger>
                {selectedIterations.length >= 2 ? (
                  <TabsTrigger value="diff" className="gap-1">
                    <GitCompareArrows className="size-3" />
                    Diff
                    <Badge variant="secondary" className="px-1 py-0 text-[9px]">
                      {selectedIterations.length}
                    </Badge>
                  </TabsTrigger>
                ) : null}
              </TabsList>
              <TabsContent value="output" className="mt-0">
                <RichOutputViewer
                  value={selectedRunNode.output ?? selectedRunNode.error}
                  emptyText="This step has not finished yet."
                />
              </TabsContent>
              <TabsContent value="input" className="mt-0">
                <RichOutputViewer
                  value={selectedRunNode.input}
                  emptyText="No input snapshot recorded for this step."
                />
              </TabsContent>
              {selectedIterations.length >= 2 ? (
                <TabsContent value="diff" className="mt-0">
                  <LoopDiffViewer iterations={selectedIterations} />
                </TabsContent>
              ) : null}
            </Tabs>
          ) : (
            <RichOutputViewer
              value={query.data?.output}
              emptyText="Output will appear here once the workflow completes."
            />
          )}
        </div>
      </div>
    </div>
  )
}
