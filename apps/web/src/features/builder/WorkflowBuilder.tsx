import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type ReactFlowInstance,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { BookmarkPlus, CheckCircle2, Download, ExternalLink, LayoutGrid, Play, Redo2, Rocket, Save, Sparkles, Trash2, Undo2 } from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useParams } from "react-router-dom"
import { toast } from "sonner"
import { isApiError } from "@/api/problem"
import { catalogApi, customNodeApi, executionApi, modelProviderApi, workflowApi } from "@/api/resources"
import { estimateCostUsd, extractUsageFromOutput, formatNodeMetricBadge } from "@/features/runs/costEstimate"
import type { CustomNode, ExecutionDetail, JsonValue, ModelProvider, NodeManifest, ProblemError, WorkflowDefinition, WorkflowEdge } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  deleteCustomBlock,
  downloadWorkflowPack,
  exportWorkflowPack,
  instantiateCustomBlock,
  listCustomBlocks,
  saveCustomBlock,
  type CustomBlock,
} from "@/features/workflows/workflowPack"
import { AiWorkflowChatPanel } from "./AiWorkflowChatPanel"
import { ConnectionDragContext, type ActiveDragSource } from "./canvas/ConnectionDragContext"
import { isExperimentalNodeType, NodePalette } from "./canvas/NodePalette"
import { detectMultiSourcePorts } from "./inspector/bindingOptions"
import { NodeInspector, type InspectorTab } from "./inspector/NodeInspector"
import { SchemaForm } from "./inspector/SchemaForm"
import { ManifestNode, type ManifestNodeData } from "./nodes/ManifestNode"
import { useUiMode } from "@/lib/uiMode"
import {
  applyEdgeBindings,
  buildAutoLayout,
  defaultBindingsForEdge,
  findManifest,
  newNode,
  portsCompatible,
} from "./graph"
import { getNodeDisplayLabel, getNodeNote } from "./nodeGuidance"
import { PATTERN_BLOCKS, type PatternId } from "./patterns"
import { localValidate } from "./validation/localValidate"
import { ValidationPanel } from "./validation/ValidationPanel"
import { removeEdges, removeNodes, useWorkflowEditorStore } from "./workflowEditorStore"
import { isGateableAiNodeType, NodeGateDrawer } from "@/features/runs/NodeGateDrawer"
import { RunPanel } from "@/features/runs/RunPanel"

const nodeTypes = { manifest: ManifestNode }
const EMPTY_CATALOG: NodeManifest[] = []
const EMPTY_PROVIDERS: ModelProvider[] = []
const EMPTY_CUSTOM_NODES: CustomNode[] = []

export const WorkflowBuilder = () => {
  const { projectId = "", workflowId = "" } = useParams()
  const { isSimple } = useUiMode()
  const queryClient = useQueryClient()
  const catalogQuery = useQuery({ queryKey: ["catalog"], queryFn: catalogApi.list })
  const providersQuery = useQuery({ queryKey: ["model-providers"], queryFn: () => modelProviderApi.list(), staleTime: 5 * 60 * 1000 })
  const customNodesQuery = useQuery({
    queryKey: ["custom-nodes", projectId],
    queryFn: () => customNodeApi.list(projectId),
    enabled: Boolean(projectId),
  })
  const catalog = catalogQuery.data?.items ?? EMPTY_CATALOG
  const providers = providersQuery.data?.items ?? EMPTY_PROVIDERS
  const customNodes = customNodesQuery.data ?? EMPTY_CUSTOM_NODES
  const [customBlocks, setCustomBlocks] = useState<CustomBlock[]>(() => listCustomBlocks())
  const draftQuery = useQuery({
    queryKey: ["draft", projectId, workflowId],
    queryFn: () => workflowApi.getDraft(projectId, workflowId),
    enabled: Boolean(projectId && workflowId),
  })
  const workflowQuery = useQuery({
    queryKey: ["workflow", projectId, workflowId],
    queryFn: () => workflowApi.get(projectId, workflowId),
    enabled: Boolean(projectId && workflowId),
  })
  const load = useWorkflowEditorStore((s) => s.load)
  const definition = useWorkflowEditorStore((s) => s.definition)
  const dirty = useWorkflowEditorStore((s) => s.dirty)
  const conflict = useWorkflowEditorStore((s) => s.conflict)
  const mutate = useWorkflowEditorStore((s) => s.mutate)
  const undo = useWorkflowEditorStore((s) => s.undo)
  const redo = useWorkflowEditorStore((s) => s.redo)
  const setSelection = useWorkflowEditorStore((s) => s.setSelection)
  const markSaved = useWorkflowEditorStore((s) => s.markSaved)
  const setConflict = useWorkflowEditorStore((s) => s.setConflict)
  const baseRevision = useWorkflowEditorStore((s) => s.baseRevision)
  const selectedNodeId = useWorkflowEditorStore((s) => s.selectedNodeId)
  const selectedEdgeId = useWorkflowEditorStore((s) => s.selectedEdgeId)
  const [runId, setRunId] = useState<string | null>(null)
  const [runOpen, setRunOpen] = useState(false)
  const [runInput, setRunInput] = useState("{}")
  const [runFormValues, setRunFormValues] = useState<Record<string, JsonValue>>({})
  const [runInputMode, setRunInputMode] = useState<"form" | "json">("form")
  const [runExpanded, setRunExpanded] = useState(false)
  const [gateNodeId, setGateNodeId] = useState<string | null>(null)
  const [activeDrag, setActiveDrag] = useState<ActiveDragSource>(null)
  const [quickConnect, setQuickConnect] = useState<{
    sourceDrag: NonNullable<ActiveDragSource>
    screenX: number
    screenY: number
    flowPos: { x: number; y: number }
    query: string
  } | null>(null)
  const rfInstanceRef = useRef<ReactFlowInstance<Node<ManifestNodeData>, Edge> | null>(null)
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null)
  const didConnectRef = useRef(false)
  const [requestedTab, setRequestedTab] = useState<{ tab: InspectorTab; nonce: number } | null>(null)
  const [aiChatOpen, setAiChatOpen] = useState(false)
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string | null>(null)
  const [blankPrompt, setBlankPrompt] = useState("")
  const [serverErrors, setServerErrors] = useState<ProblemError[]>([])

  useEffect(() => {
    if (!draftQuery.data || dirty) {
      return
    }
    const isDifferentWorkflow = definition?.workflow_id !== draftQuery.data.workflowId
    const isNewerRevision = draftQuery.data.revision > baseRevision
    if (!definition || isDifferentWorkflow || isNewerRevision) {
      load(draftQuery.data.revision, draftQuery.data.definition)
    }
  }, [baseRevision, definition, dirty, draftQuery.data, load])

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault()
        event.returnValue = ""
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload)
    return () => window.removeEventListener("beforeunload", handleBeforeUnload)
  }, [dirty])

  const localErrors = useMemo(() => (definition ? localValidate(definition) : []), [definition])
  const allErrors = useMemo(() => [...localErrors, ...serverErrors], [localErrors, serverErrors])

  const runQuery = useQuery({
    queryKey: ["run", projectId, runId],
    queryFn: () => executionApi.get(projectId, runId ?? ""),
    enabled: Boolean(runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status && ["SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"].includes(status) ? false : 1500
    },
  })

  const invalidNodeIds = useMemo(() => {
    const ids = new Set<string>()
    allErrors.forEach((err) => {
      if (err.nodeId) {
        ids.add(err.nodeId)
      }
    })
    return ids
  }, [allErrors])

  const runNodes = runQuery.data?.nodes
  const runNodeMap = useMemo(() => {
    const map = new Map<string, NonNullable<typeof runNodes>[number]>()
    runNodes?.forEach((n) => map.set(n.nodeId, n))
    return map
  }, [runNodes])
  const isRunActive = Boolean(
    runId && runQuery.data?.status && !["SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"].includes(runQuery.data.status),
  )

  useEffect(() => {
    const waitingGate = runNodes?.find((n) => n.gateState === "AWAITING_GATE")
    if (waitingGate && !gateNodeId) {
      setGateNodeId(waitingGate.nodeId)
    }
  }, [gateNodeId, runNodes])

  const refetchRun = runQuery.refetch
  const handleToggleHold = useCallback(
    async (nodeId: string, hold: boolean) => {
      if (!runId) return
      try {
        await executionApi.holdNodeGate(projectId, runId, nodeId, hold)
        toast.success(hold ? "Hold armed — this AI step will pause when done" : "Hold released")
        void refetchRun()
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to update hold")
      }
    },
    [projectId, runId, refetchRun],
  )

  const nodeStatusMap = useMemo(() => {
    const map = new Map<string, string>()
    if (runNodes) {
      runNodes.forEach((n) => {
        map.set(n.nodeId, n.status)
      })
    }
    return map
  }, [runNodes])

  const multiSourceByNode = useMemo(() => {
    const map = new Map<string, ReturnType<typeof detectMultiSourcePorts>>()
    if (!definition) {
      return map
    }
    definition.nodes.forEach((node) => {
      const warnings = detectMultiSourcePorts(definition, catalog, node.id)
      if (warnings.length > 0) {
        map.set(node.id, warnings)
      }
    })
    return map
  }, [definition, catalog])

  const rfNodes = useMemo<Node<ManifestNodeData>[]>(() => {
    if (!definition) {
      return []
    }
    return definition.nodes.map((node) => {
      const manifest = findManifest(catalog, node.type)
      const warnings = multiSourceByNode.get(node.id)
      const multiSourceWarning = warnings
        ? `${warnings.length === 1 ? `Input "${warnings[0].portName}"` : `${warnings.length} inputs`} has multiple upstream nodes — open Bindings to combine them.`
        : undefined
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
        data: {
          label: getNodeDisplayLabel(node.type, node.metadata, manifest),
          defaultLabel: manifest?.display_name ?? node.type,
          note: getNodeNote(node.metadata),
          type: node.type,
          manifest,
          invalid: invalidNodeIds.has(node.id),
          multiSourceWarning,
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
  }, [definition, catalog, handleToggleHold, invalidNodeIds, isRunActive, multiSourceByNode, providers, runNodeMap, selectedNodeId])

  const rfEdges = useMemo<Edge[]>(() => {
    if (!definition) {
      return []
    }
    const runActive =
      runQuery.data?.status === "RUNNING" ||
      runQuery.data?.status === "QUEUED" ||
      runQuery.data?.status === "WAITING"
    return definition.edges.map((edge) => {
      const sourceStatus = nodeStatusMap.get(edge.source_node_id)?.toUpperCase()
      const targetStatus = nodeStatusMap.get(edge.target_node_id)?.toUpperCase()
      const isFlowing =
        (runActive && (sourceStatus === "RUNNING" || sourceStatus === "SUCCEEDED")) ||
        targetStatus === "RUNNING"
      const stroke =
        targetStatus === "RUNNING"
          ? "var(--status-running)"
          : sourceStatus === "SUCCEEDED"
            ? "var(--status-succeeded)"
            : undefined
      const edgeLabel =
        edge.label ??
        edge.condition?.op ??
        (() => {
          const warnings = multiSourceByNode.get(edge.target_node_id)
          const match = warnings?.find((w) => w.portName === edge.target_port)
          if (match) {
            return `⚠ ${match.sources.length} → ${edge.target_port}`
          }
          return `${edge.source_port} → ${edge.target_port}`
        })()
      return {
        id: edge.id,
        source: edge.source_node_id,
        target: edge.target_node_id,
        sourceHandle: edge.source_port,
        targetHandle: edge.target_port,
        type: "smoothstep",
        selected: edge.id === selectedEdgeId,
        animated: isFlowing,
        style:
          edge.id === selectedEdgeId
            ? { stroke: "var(--destructive)", strokeWidth: 2.8 }
            : stroke
              ? { stroke, strokeWidth: 2.2 }
              : { strokeWidth: 1.75 },
        label: edgeLabel,
        labelStyle: { fontSize: 10, fill: "var(--muted-foreground)" },
        labelBgStyle: { fill: "var(--card)", fillOpacity: 0.9 },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 4,
      }
    })
  }, [definition, multiSourceByNode, nodeStatusMap, runQuery.data?.status, selectedEdgeId])

  const [nodes, setNodes, onNodesChange] = useNodesState(rfNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(rfEdges)

  useEffect(() => {
    setNodes(rfNodes)
  }, [rfNodes, setNodes])

  useEffect(() => {
    setEdges(rfEdges)
  }, [rfEdges, setEdges])

  const projectRunsQuery = useQuery({
    queryKey: ["workflow-last-run", projectId, workflowId],
    queryFn: () => executionApi.list(projectId),
    enabled: Boolean(projectId && workflowId && !runId),
  })
  const latestWorkflowRunId = useMemo(
    () => projectRunsQuery.data?.items.find((item) => item.workflowId === workflowId)?.runId ?? null,
    [projectRunsQuery.data, workflowId],
  )
  const lastRunQuery = useQuery({
    queryKey: ["run-sample-outputs", projectId, latestWorkflowRunId],
    queryFn: () => executionApi.get(projectId, latestWorkflowRunId ?? ""),
    enabled: Boolean(projectId && latestWorkflowRunId && !runId),
  })
  const upstreamOutputs = useMemo<Record<string, JsonValue>>(() => {
    const source = runQuery.data ?? lastRunQuery.data
    const map: Record<string, JsonValue> = {}
    source?.nodes.forEach((n) => {
      if (n.output !== undefined && n.output !== null) {
        map[n.nodeId] = n.output
      }
    })
    return map
  }, [lastRunQuery.data, runQuery.data])

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!definition || !connection.source || !connection.target) {
        return
      }
      const sourceNode = definition.nodes.find((n) => n.id === connection.source)
      const targetNode = definition.nodes.find((n) => n.id === connection.target)
      const sourceManifest = sourceNode ? findManifest(catalog, sourceNode.type) : undefined
      const targetManifest = targetNode ? findManifest(catalog, targetNode.type) : undefined
      const sourcePort = sourceManifest?.outputs.find((p) => p.name === connection.sourceHandle)
      const targetPort = targetManifest?.inputs.find((p) => p.name === connection.targetHandle)
      if (!portsCompatible(sourcePort, targetPort)) {
        toast.error("Incompatible ports")
        return
      }
      const edge: WorkflowEdge = {
        id: crypto.randomUUID(),
        source_node_id: connection.source,
        source_port: connection.sourceHandle ?? sourceManifest?.outputs[0]?.name ?? "value",
        target_node_id: connection.target,
        target_port: connection.targetHandle ?? targetManifest?.inputs[0]?.name ?? "value",
      }
      didConnectRef.current = true
      const existingSamePortCount = definition.edges.filter(
        (e) => e.target_node_id === edge.target_node_id && e.target_port === edge.target_port,
      ).length
      const createdBindings =
        sourceNode && targetNode
          ? defaultBindingsForEdge(catalog, sourceNode, targetNode, edge.source_port, edge.target_port)
          : []
      mutate((def) => {
        const withEdge = { ...def, edges: [...def.edges, edge] }
        return applyEdgeBindings(withEdge, catalog, edge)
      })
      setEdges((eds) => addEdge(connection, eds))
      const isNonAccumulatingMulti =
        existingSamePortCount >= 1 && targetPort?.cardinality !== "multiple"
      if (isNonAccumulatingMulti && targetNode) {
        toast.warning(`Connected ${existingSamePortCount + 1} nodes to "${edge.target_port}"`, {
          description: "Currently only the last node to finish is used. Combine them in Bindings.",
          action: {
            label: "Combine",
            onClick: () => {
              setSelection(targetNode.id, null)
              setRequestedTab({ tab: "bindings", nonce: Date.now() })
            },
          },
          cancel: {
            label: "Undo",
            onClick: () => {
              useWorkflowEditorStore.getState().undo()
            },
          },
        })
      } else if (createdBindings.length > 0 && targetNode) {
        const first = createdBindings[0]
        const fromText = `${first.source_port}${first.source_path === "/" ? "" : first.source_path}`
        const toText = `${first.target_port}${first.target_path === "/" ? "" : first.target_path}`
        toast.success(`Mapped ${fromText} → ${toText}`, {
          action: {
            label: "Edit",
            onClick: () => {
              setSelection(targetNode.id, null)
              setRequestedTab({ tab: "bindings", nonce: Date.now() })
            },
          },
          cancel: {
            label: "Undo",
            onClick: () => {
              useWorkflowEditorStore.getState().undo()
            },
          },
        })
      }
    },
    [catalog, definition, mutate, setEdges, setSelection],
  )

  const handleAddPattern = useCallback(
    (patternId: PatternId) => {
      const pattern = PATTERN_BLOCKS.find((p) => p.id === patternId)
      if (!pattern || !definition) {
        return
      }
      const maxX =
        definition.nodes.length > 0
          ? Math.max(...definition.nodes.map((n) => n.position.x)) + 280
          : 80
      const created = pattern.instantiate({ x: maxX, y: 120 })
      mutate((def) => ({
        ...def,
        nodes: [...def.nodes, ...created.nodes],
        edges: [...def.edges, ...created.edges],
      }))
      requestAnimationFrame(() => {
        setSelection(created.entryNodeId, null)
      })
      toast.success(`Added "${pattern.name}" pattern`, {
        description: pattern.connectHint,
      })
    },
    [definition, mutate, setSelection],
  )

  const handleAddNode = (type: string, position?: { x: number; y: number }) => {
    mutate((def) => ({
      ...def,
      nodes: [
        ...def.nodes,
        newNode(
          type,
          position ?? { x: (def.nodes.length % 5) * 250, y: 40 + Math.floor(def.nodes.length / 5) * 160 },
          findManifest(catalog, type),
        ),
      ],
    }))
  }

  const handleAddCustomNode = useCallback(
    (customNode: CustomNode, position?: { x: number; y: number }) => {
      const httpManifest = findManifest(catalog, "action.http-request@1")
      const spec = customNode.connectorSpec
      mutate((def) => {
        const targetPos = position ?? {
          x: (def.nodes.length % 5) * 250,
          y: 40 + Math.floor(def.nodes.length / 5) * 160,
        }
        const node = newNode("action.http-request@1", targetPos, httpManifest)
        node.metadata = {
          ...(node.metadata ?? {}),
          label: customNode.displayName,
          note: customNode.description || `Custom connector (${customNode.nodeType})`,
          custom_node_type: customNode.nodeType,
        }
        node.config = {
          method: spec.method ?? "POST",
          url_template: spec.url_template,
          timeout_seconds: spec.timeout_seconds ?? 30,
          max_response_bytes: spec.max_response_bytes ?? 1_048_576,
          max_redirects: spec.max_redirects ?? 2,
          ...(spec.header_allowlist && spec.header_allowlist.length > 0
            ? { header_allowlist: spec.header_allowlist }
            : {}),
        }
        return { ...def, nodes: [...def.nodes, node] }
      })
      toast.success(`Added connector "${customNode.displayName}"`, {
        description: "Configure headers or attach credentials before running.",
      })
    },
    [catalog, mutate],
  )

  const handleAddCustomBlock = useCallback(
    (block: CustomBlock, position?: { x: number; y: number }) => {
      if (!definition) return
      const fallbackX =
        definition.nodes.length > 0
          ? Math.max(...definition.nodes.map((n) => n.position.x)) + 280
          : 80
      const created = instantiateCustomBlock(block, position ?? { x: fallbackX, y: 120 })
      mutate((def) => ({
        ...def,
        nodes: [...def.nodes, ...created.nodes],
        edges: [...def.edges, ...created.edges],
      }))
      if (created.entryNodeId) {
        requestAnimationFrame(() => setSelection(created.entryNodeId, null))
      }
      toast.success(`Added block "${block.name}"`)
    },
    [definition, mutate, setSelection],
  )

  const handleDeleteCustomBlock = useCallback((blockId: string) => {
    setCustomBlocks(deleteCustomBlock(blockId))
    toast.success("Removed saved block")
  }, [])

  const handleExportCurrentPack = useCallback(() => {
    if (!definition) return
    const pack = exportWorkflowPack(
      workflowQuery.data?.name ?? definition.name,
      workflowQuery.data?.description ?? "",
      definition,
    )
    downloadWorkflowPack(pack)
    toast.success("Exported workflow pack", {
      description: "Credentials and tenant IDs were stripped automatically.",
    })
  }, [definition, workflowQuery.data?.description, workflowQuery.data?.name])

  const handleSaveAsBlock = useCallback(() => {
    if (!definition || definition.nodes.length === 0) {
      toast.error("Add at least one node before saving as a reusable block.")
      return
    }
    const block = saveCustomBlock(
      workflowQuery.data?.name ?? definition.name,
      workflowQuery.data?.description ?? "",
      definition,
    )
    setCustomBlocks((prev) => [block, ...prev])
    toast.success(`Saved "${block.name}" to palette blocks`)
  }, [definition, workflowQuery.data?.description, workflowQuery.data?.name])

  const handleAutoLayout = () => {
    if (!definition || definition.nodes.length === 0) {
      return
    }
    mutate((def) => buildAutoLayout(def))
    requestAnimationFrame(() => {
      void rfInstanceRef.current?.fitView({ padding: 0.2, duration: 250 })
    })
    toast.success("Tidied canvas layout", {
      action: {
        label: "Undo",
        onClick: () => useWorkflowEditorStore.getState().undo(),
      },
    })
  }

  const compatibleQuickNodes = useMemo(() => {
    if (!quickConnect) {
      return []
    }
    const q = quickConnect.query.trim().toLowerCase()
    const { sourceDrag } = quickConnect
    return catalog
      .filter((item) => !isExperimentalNodeType(item.type))
      .map((item) => {
        const matchedPort =
          sourceDrag.handleType === "source"
            ? item.inputs.find((p) => portsCompatible(sourceDrag.port, p))
            : item.outputs.find((p) => portsCompatible(p, sourceDrag.port))
        return matchedPort ? { manifest: item, matchedPort } : null
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .filter(
        ({ manifest }) =>
          !q ||
          manifest.display_name.toLowerCase().includes(q) ||
          manifest.description.toLowerCase().includes(q) ||
          manifest.category.toLowerCase().includes(q),
      )
      .slice(0, 10)
  }, [catalog, quickConnect])

  const handleQuickConnectPick = (nodeType: string, matchedPortName: string) => {
    if (!quickConnect || !definition) {
      return
    }
    const manifest = findManifest(catalog, nodeType)
    const created = newNode(nodeType, quickConnect.flowPos, manifest)
    const { sourceDrag } = quickConnect
    const edge: WorkflowEdge =
      sourceDrag.handleType === "source"
        ? {
            id: crypto.randomUUID(),
            source_node_id: sourceDrag.nodeId,
            source_port: sourceDrag.handleId,
            target_node_id: created.id,
            target_port: matchedPortName,
          }
        : {
            id: crypto.randomUUID(),
            source_node_id: created.id,
            source_port: matchedPortName,
            target_node_id: sourceDrag.nodeId,
            target_port: sourceDrag.handleId,
          }
    mutate((def) => {
      const nextDef = { ...def, nodes: [...def.nodes, created], edges: [...def.edges, edge] }
      return applyEdgeBindings(nextDef, catalog, edge)
    })
    setSelection(created.id, null)
    setQuickConnect(null)
    toast.success(`Added & connected ${manifest?.display_name ?? nodeType}`, {
      action: { label: "Undo", onClick: () => useWorkflowEditorStore.getState().undo() },
    })
  }

  const handleApplyGeneratedGraph = useCallback(
    (nextDef: WorkflowDefinition) => {
      mutate(() => nextDef)
      setServerErrors([])
      setSelection(null, null)
      setAiChatOpen(false)
      toast.success("Applied AI workflow to canvas", {
        description: `${nextDef.nodes.length} nodes ready. Click Save to persist.`,
        action: {
          label: "Undo",
          onClick: () => useWorkflowEditorStore.getState().undo(),
        },
      })
    },
    [mutate, setSelection],
  )

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!definition) {
        throw new Error("No definition")
      }
      return workflowApi.putDraft(projectId, workflowId, baseRevision, definition)
    },
    onSuccess: (draft) => {
      queryClient.setQueryData(["draft", projectId, workflowId], draft)
      markSaved(draft.revision, draft.definition)
      toast.success("Draft saved")
    },
    onError: (error) => {
      if (isApiError(error) && error.problem.status === 409) {
        setConflict(true)
        return
      }
      toast.error(error instanceof Error ? error.message : "Save failed")
    },
  })

  const validateMutation = useMutation({
    mutationFn: async () => {
      if (dirty && definition) {
        const saved = await workflowApi.putDraft(projectId, workflowId, baseRevision, definition)
        queryClient.setQueryData(["draft", projectId, workflowId], saved)
        markSaved(saved.revision, saved.definition)
      }
      return workflowApi.validate(projectId, workflowId)
    },
    onSuccess: (result) => {
      setServerErrors(result.errors ?? [])
      if (result.valid) {
        toast.success("Workflow is valid")
      } else {
        const count = result.errors?.length ?? 1
        toast.error(`Workflow has ${count} validation issue${count > 1 ? "s" : ""}`)
        setRunExpanded(true)
      }
    },
    onError: (error) => {
      if (isApiError(error)) {
        setServerErrors(error.problem.errors ?? [])
        setRunExpanded(true)
        toast.error(error.problem.detail || error.problem.title || "Validation failed")
      } else {
        toast.error(error instanceof Error ? error.message : "Validation failed")
      }
    },
  })

  const publishMutation = useMutation({
    mutationFn: () => workflowApi.publish(projectId, workflowId),
    onSuccess: (version) => {
      toast.success(`Published v${version.versionNumber}`)
    },
    onError: (error) => {
      if (isApiError(error)) {
        setServerErrors(error.problem.errors ?? [])
        setRunExpanded(true)
        toast.error(error.problem.detail || error.problem.title || "Publish failed")
      } else {
        toast.error("Publish failed")
      }
    },
  })

  const hasInputFormFields = useMemo(() => {
    const props = definition?.input_schema?.properties
    return Boolean(props && typeof props === "object" && !Array.isArray(props) && Object.keys(props).length > 0)
  }, [definition?.input_schema])

  const startRun = useMutation({
    mutationFn: async () => {
      let input: unknown
      if (hasInputFormFields && runInputMode === "form") {
        input = runFormValues
      } else {
        try {
          input = JSON.parse(runInput)
        } catch (err) {
          throw new Error(`Invalid JSON input: ${err instanceof Error ? err.message : "Malformed JSON"}`)
        }
      }
      if (dirty && definition) {
        const saved = await workflowApi.putDraft(projectId, workflowId, baseRevision, definition)
        queryClient.setQueryData(["draft", projectId, workflowId], saved)
        markSaved(saved.revision, saved.definition)
      }
      return executionApi.start(projectId, workflowId, {
        mode: "draft",
        input,
        idempotencyKey: crypto.randomUUID(),
      })
    },
    onSuccess: (result) => {
      setRunId(result.runId)
      setRunOpen(false)
      setRunExpanded(true)
      toast.success("Run accepted")
    },
    onError: (error) => {
      if (isApiError(error)) {
        if (error.problem.errors) {
          setServerErrors(error.problem.errors)
          setRunExpanded(true)
        }
        toast.error(error.problem.detail || error.problem.title || "Failed to start run")
      } else {
        toast.error(error instanceof Error ? error.message : "Failed to start run")
      }
    },
  })

  if (draftQuery.isLoading || !definition) {
    return <p className="p-6 text-sm text-muted-foreground">Loading draft…</p>
  }

  return (
    <div className="-m-6 flex h-[calc(100vh-3rem)] flex-col">
      <div className="glass-panel flex items-center justify-between border-b px-4 py-2">
        <div className="flex items-center gap-2.5">
          <span className="grid size-7 place-items-center rounded-lg bg-primary/10 text-primary">
            <Sparkles className="size-3.5" />
          </span>
          <span className="text-sm font-semibold tracking-tight">{workflowQuery.data?.name ?? "Workflow"}</span>
          <Badge variant={dirty ? "secondary" : conflict ? "destructive" : "outline"}>
            {conflict ? "Conflict" : dirty ? "Dirty" : "Saved"}
          </Badge>
        </div>
        <div className="flex items-center gap-1.5">
          {selectedNodeId ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                mutate((def) => removeNodes(def, [selectedNodeId]))
                setSelection(null, null)
              }}
              aria-label="Delete selected node"
            >
              <Trash2 className="mr-1 size-3.5" />
              Delete node
            </Button>
          ) : null}
          {selectedEdgeId ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                mutate((def) => removeEdges(def, [selectedEdgeId]))
                setSelection(null, null)
              }}
              aria-label="Remove selected edge"
            >
              <Trash2 className="mr-1 size-3.5" />
              Remove edge
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={aiChatOpen ? "default" : "outline"}
            onClick={() => setAiChatOpen((v) => !v)}
            aria-label="Build with AI"
          >
            <Sparkles className="mr-1 size-3.5" />
            Build with AI
          </Button>
          <Button size="sm" variant="ghost" onClick={handleAutoLayout} aria-label="Tidy layout" title="Auto-arrange nodes left to right">
            <LayoutGrid className="mr-1 size-3.5" />
            Tidy
          </Button>
          <Button size="sm" variant="ghost" onClick={undo} aria-label="Undo">
            <Undo2 className="mr-1 size-3.5" />
            Undo
          </Button>
          <Button size="sm" variant="ghost" onClick={redo} aria-label="Redo">
            <Redo2 className="mr-1 size-3.5" />
            Redo
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" aria-label="Workflow pack actions">
                <Download className="mr-1 size-3.5" />
                Pack
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={handleExportCurrentPack}>
                <Download className="mr-2 size-3.5" />
                Export Pack (.json)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleSaveAsBlock}>
                <BookmarkPlus className="mr-2 size-3.5" />
                Save as Palette Block
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {!isSimple ? (
            <>
              <Button size="sm" disabled={!dirty} onClick={() => saveMutation.mutate()}>
                <Save className="mr-1 size-3.5" />
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => validateMutation.mutate()}>
                <CheckCircle2 className="mr-1 size-3.5" />
                Validate
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={dirty || allErrors.length > 0}
                onClick={() => publishMutation.mutate()}
              >
                <Rocket className="mr-1 size-3.5" />
                Publish
              </Button>
            </>
          ) : null}
          <Button
            size="sm"
            variant="default"
            onClick={() => {
              setRunInputMode(hasInputFormFields && isSimple ? "form" : hasInputFormFields ? runInputMode : "json")
              setRunOpen(true)
            }}
          >
            <Play className="mr-1 size-3.5" />
            Run
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <NodePalette
          catalog={catalog}
          customNodes={customNodes}
          customBlocks={customBlocks}
          onAdd={handleAddNode}
          onAddPattern={handleAddPattern}
          onAddCustomNode={(node) => handleAddCustomNode(node)}
          onAddCustomBlock={(block) => handleAddCustomBlock(block)}
          onDeleteCustomBlock={handleDeleteCustomBlock}
        />
        <div className="graph-stage-3d relative min-w-0 flex-1">
          <div className="lg:hidden p-6 text-sm">Open the builder on a desktop viewport to edit the canvas.</div>
          <div ref={canvasWrapperRef} className="relative hidden h-full lg:block">
            {activeDrag ? (
              <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-700 shadow-sm backdrop-blur-sm dark:text-emerald-300">
                Drop on a green port to connect — or drop on empty space to add a node
              </div>
            ) : null}
            {quickConnect ? (
              <div
                style={{ left: quickConnect.screenX, top: quickConnect.screenY }}
                className="absolute z-30 flex w-64 flex-col gap-1.5 rounded-xl border bg-popover/95 p-2 shadow-xl backdrop-blur-md"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold">Add compatible node</p>
                  <button
                    type="button"
                    onClick={() => setQuickConnect(null)}
                    className="text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    Esc
                  </button>
                </div>
                <Input
                  autoFocus
                  placeholder="Search nodes..."
                  value={quickConnect.query}
                  onChange={(e) =>
                    setQuickConnect((prev) => (prev ? { ...prev, query: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuickConnect(null)
                    }
                  }}
                  className="h-7 text-xs"
                />
                <div className="flex max-h-52 flex-col gap-1 overflow-y-auto">
                  {compatibleQuickNodes.length === 0 ? (
                    <p className="p-2 text-[10px] text-muted-foreground">No compatible nodes match.</p>
                  ) : (
                    compatibleQuickNodes.map(({ manifest, matchedPort }) => (
                      <button
                        key={manifest.type}
                        type="button"
                        onClick={() => handleQuickConnectPick(manifest.type, matchedPort.name)}
                        className="flex flex-col items-start rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                      >
                        <span className="font-medium">{manifest.display_name}</span>
                        <span className="font-mono text-[9px] text-muted-foreground">
                          {quickConnect.sourceDrag.handleType === "source" ? "in:" : "out:"}{" "}
                          {matchedPort.name}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            ) : null}
            {definition.nodes.length === 0 && !aiChatOpen ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  const trimmed = blankPrompt.trim()
                  if (trimmed) {
                    setAiInitialPrompt(trimmed)
                    setBlankPrompt("")
                  }
                  setAiChatOpen(true)
                }}
                className="glass-panel absolute top-6 left-1/2 z-20 flex w-[540px] max-w-[calc(100%-3rem)] -translate-x-1/2 items-center gap-2 rounded-2xl border border-primary/30 bg-card/95 p-2 shadow-xl backdrop-blur-md"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
                  <Sparkles className="size-4" />
                </span>
                <input
                  type="text"
                  aria-label="Describe workflow for AI builder"
                  placeholder="Describe your workflow (e.g. YouTube idea generator with approval loop)..."
                  value={blankPrompt}
                  onChange={(event) => setBlankPrompt(event.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                />
                <Button type="submit" size="sm">
                  Build with AI
                </Button>
              </form>
            ) : null}
            <AiWorkflowChatPanel
              projectId={projectId}
              workflowId={workflowId}
              catalog={catalog}
              currentCanvasDefinition={definition}
              hasExistingNodes={definition.nodes.length > 0}
              open={aiChatOpen}
              initialPrompt={aiInitialPrompt}
              onInitialPromptConsumed={() => setAiInitialPrompt(null)}
              onClose={() => setAiChatOpen(false)}
              onApply={handleApplyGeneratedGraph}
            />
            <ConnectionDragContext.Provider value={activeDrag}>
            <ReactFlow
              onInit={(instance) => {
                rfInstanceRef.current = instance
              }}
              onPaneClick={() => setQuickConnect(null)}
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              defaultEdgeOptions={{ type: "smoothstep", style: { strokeWidth: 1.75 } }}
              onNodesChange={onNodesChange}
              onNodeDragStop={(_event, node) => {
                mutate((def) => ({
                  ...def,
                  nodes: def.nodes.map((n) => (n.id === node.id ? { ...n, position: node.position } : n)),
                }))
              }}
              onDragOver={(event) => {
                event.preventDefault()
                event.dataTransfer.dropEffect = "move"
              }}
              onDrop={(event) => {
                event.preventDefault()
                const dropPos = rfInstanceRef.current?.screenToFlowPosition({
                  x: event.clientX,
                  y: event.clientY,
                })
                const patternId = event.dataTransfer.getData("application/aiw-pattern")
                if (patternId) {
                  handleAddPattern(patternId as PatternId)
                  return
                }
                const customNodeId = event.dataTransfer.getData("application/aiw-custom-node")
                if (customNodeId) {
                  const found = customNodes.find((item) => item.id === customNodeId)
                  if (found) handleAddCustomNode(found, dropPos)
                  return
                }
                const customBlockId = event.dataTransfer.getData("application/aiw-custom-block")
                if (customBlockId) {
                  const found = customBlocks.find((item) => item.id === customBlockId)
                  if (found) handleAddCustomBlock(found, dropPos)
                  return
                }
                const type = event.dataTransfer.getData("application/aiw-node")
                if (!type) {
                  return
                }
                handleAddNode(type, dropPos)
              }}
              onEdgesChange={onEdgesChange}
              onNodesDelete={(deleted) => {
                mutate((def) => removeNodes(def, deleted.map((n) => n.id)))
                setSelection(null, null)
              }}
              onEdgesDelete={(deleted) => {
                mutate((def) => removeEdges(def, deleted.map((e) => e.id)))
                setSelection(null, null)
              }}
              deleteKeyCode={["Backspace", "Delete"]}
              onConnect={handleConnect}
              onConnectStart={(_event, params) => {
                didConnectRef.current = false
                setQuickConnect(null)
                if (!definition || !params.nodeId || !params.handleId || !params.handleType) {
                  setActiveDrag(null)
                  return
                }
                const node = definition.nodes.find((n) => n.id === params.nodeId)
                const manifest = node ? findManifest(catalog, node.type) : undefined
                const port =
                  params.handleType === "source"
                    ? manifest?.outputs.find((p) => p.name === params.handleId)
                    : manifest?.inputs.find((p) => p.name === params.handleId)
                setActiveDrag({
                  nodeId: params.nodeId,
                  handleId: params.handleId,
                  handleType: params.handleType,
                  port,
                })
              }}
              onConnectEnd={(event) => {
                const dragged = activeDrag
                setActiveDrag(null)
                if (didConnectRef.current || !dragged) {
                  return
                }
                const target = event.target as HTMLElement | null
                if (!target?.classList.contains("react-flow__pane")) {
                  return
                }
                const pt =
                  "changedTouches" in event && event.changedTouches[0]
                    ? { x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY }
                    : { x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY }
                const bounds = canvasWrapperRef.current?.getBoundingClientRect()
                const flowPos =
                  rfInstanceRef.current?.screenToFlowPosition(pt) ?? { x: 240, y: 160 }
                const screenX = Math.max(
                  12,
                  Math.min((bounds?.width ?? 600) - 270, pt.x - (bounds?.left ?? 0)),
                )
                const screenY = Math.max(
                  12,
                  Math.min((bounds?.height ?? 500) - 280, pt.y - (bounds?.top ?? 0)),
                )
                setQuickConnect({ sourceDrag: dragged, screenX, screenY, flowPos, query: "" })
              }}
              onSelectionChange={({ nodes: selectedNodes, edges: selectedEdges }) =>
                setSelection(selectedNodes[0]?.id ?? null, selectedEdges[0]?.id ?? null)
              }
              fitView
              proOptions={{ hideAttribution: true }}
              onPaneContextMenu={(e) => e.preventDefault()}
              aria-label="Workflow canvas"
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
              <MiniMap
                pannable
                zoomable
                nodeColor={(node) => {
                  const status = (node.data as ManifestNodeData | undefined)?.status?.toUpperCase()
                  if (status === "SUCCEEDED") return "var(--status-succeeded)"
                  if (status === "RUNNING") return "var(--status-running)"
                  if (status === "WAITING") return "var(--status-waiting)"
                  if (status === "FAILED") return "var(--status-failed)"
                  return "var(--primary)"
                }}
              />
              <Controls />
            </ReactFlow>
            </ConnectionDragContext.Provider>
          </div>
        </div>
        {gateNodeId && runId ? (
          <NodeGateDrawer
            projectId={projectId}
            runId={runId}
            nodeId={gateNodeId}
            nodeLabel={
              (() => {
                const n = definition.nodes.find((item) => item.id === gateNodeId)
                return n
                  ? getNodeDisplayLabel(n.type, n.metadata, findManifest(catalog, n.type))
                  : gateNodeId.slice(0, 8)
              })()
            }
            nodeType={definition.nodes.find((item) => item.id === gateNodeId)?.type ?? "ai.node"}
            modelId={
              (() => {
                const m = definition.nodes.find((item) => item.id === gateNodeId)?.config.model
                return typeof m === "string" ? m : undefined
              })()
            }
            runNode={runNodeMap.get(gateNodeId)}
            onClose={() => setGateNodeId(null)}
            onApproved={() => setGateNodeId(null)}
          />
        ) : (
          <NodeInspector
            projectId={projectId}
            catalog={catalog}
            nodeIo={nodeIoFor(runQuery.data ?? lastRunQuery.data, selectedNodeId)}
            upstreamOutputs={upstreamOutputs}
            requestedTab={requestedTab}
          />
        )}
      </div>
      <div
        className="glass-panel border-t transition-all duration-300 ease-out"
        style={{ height: runExpanded ? 340 : 38 }}
      >
        <div className="flex h-9 w-full items-center justify-between px-3 text-xs font-medium">
          <button
            type="button"
            className="flex flex-1 items-center gap-2 text-left"
            onClick={() => setRunExpanded((v) => !v)}
          >
            <span>Run inspector {runId ? `· ${runId.slice(0, 8)}` : ""}</span>
            {runQuery.data?.status === "WAITING" && runQuery.data?.waitingReason === "HUMAN" ? (
              <Badge className="bg-amber-500 text-white animate-pulse">Human approval required</Badge>
            ) : null}
          </button>
          <div className="flex items-center gap-3">
            {runId ? (
              <Link
                to={`/projects/${projectId}/runs/${runId}`}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
              >
                Full view
                <ExternalLink className="size-3" />
              </Link>
            ) : null}
            <button type="button" onClick={() => setRunExpanded((v) => !v)}>
              {runExpanded ? "Collapse" : "Expand"}
            </button>
          </div>
        </div>
        {runExpanded ? (
          <div className="grid h-[300px] grid-cols-2 gap-2 overflow-hidden">
            <RunPanel
              projectId={projectId}
              runId={runId}
              nodeLabels={Object.fromEntries(
                definition.nodes.map((n) => [
                  n.id,
                  getNodeDisplayLabel(n.type, n.metadata, findManifest(catalog, n.type)),
                ]),
              )}
            />
            <ValidationPanel errors={allErrors} onFocus={(nodeId) => setSelection(nodeId ?? null)} />
          </div>
        ) : null}
      </div>
      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isSimple ? "Run workflow" : "Start draft run"}</DialogTitle>
            <DialogDescription>
              {isSimple
                ? "Fill in the inputs below — your draft saves automatically when you click Run."
                : "Provide input matching the workflow input schema."}
            </DialogDescription>
          </DialogHeader>
          {hasInputFormFields ? (
            <div className="flex flex-col gap-3">
              {!isSimple ? (
                <div className="flex w-fit items-center rounded-md border bg-muted/40 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setRunInputMode("form")}
                    className={`rounded px-2 py-1 font-medium ${runInputMode === "form" ? "bg-background shadow-xs" : "text-muted-foreground"}`}
                  >
                    Form
                  </button>
                  <button
                    type="button"
                    onClick={() => setRunInputMode("json")}
                    className={`rounded px-2 py-1 font-medium ${runInputMode === "json" ? "bg-background shadow-xs" : "text-muted-foreground"}`}
                  >
                    JSON
                  </button>
                </div>
              ) : null}
              {runInputMode === "form" ? (
                <SchemaForm
                  schema={definition.input_schema}
                  value={runFormValues}
                  onChange={(next) => {
                    setRunFormValues(next)
                    setRunInput(JSON.stringify(next, null, 2))
                  }}
                />
              ) : (
                <Textarea value={runInput} onChange={(event) => setRunInput(event.target.value)} className="font-mono text-xs" />
              )}
            </div>
          ) : (
            <Textarea value={runInput} onChange={(event) => setRunInput(event.target.value)} className="font-mono text-xs" />
          )}
          <DialogFooter>
            <Button disabled={startRun.isPending} onClick={() => startRun.mutate()}>
              {startRun.isPending ? "Starting…" : isSimple ? "Run" : "Start"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={conflict} onOpenChange={setConflict}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Draft conflict</DialogTitle>
            <DialogDescription>The server revision changed. Keep local edits or reload.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConflict(false)}>
              Keep local
            </Button>
            <Button
              onClick={() => {
                if (draftQuery.data) {
                  load(draftQuery.data.revision, draftQuery.data.definition)
                }
                void draftQuery.refetch()
              }}
            >
              Reload server
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const nodeIoFor = (detail: ExecutionDetail | undefined, nodeId: string | null) => {
  const node = detail?.nodes.find((item) => item.nodeId === nodeId)
  return node ? { input: node.input, output: node.output } : undefined
}
