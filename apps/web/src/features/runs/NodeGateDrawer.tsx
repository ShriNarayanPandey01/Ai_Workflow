import { useEffect, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckCircle2, Edit3, GitCompareArrows, Loader2, RefreshCw, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import { executionApi, modelProviderApi } from "@/api/resources"
import type { JsonValue, NodeExecutionVersionView, NodeExecutionView } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { estimateCostUsd, extractUsageFromOutput, formatCostUsd } from "./costEstimate"
import { LoopDiffViewer, type IterationSnapshot } from "./LoopDiffViewer"
import { RichOutputViewer } from "./RichOutputViewer"

export const GATEABLE_AI_NODE_TYPES = new Set([
  "ai.chat-model@1",
  "ai.agent@1",
  "ai.image-generate@1",
])

export const isGateableAiNodeType = (type: string) => GATEABLE_AI_NODE_TYPES.has(type)

type NodeGateDrawerProps = {
  projectId: string
  runId: string
  nodeId: string
  nodeLabel: string
  nodeType: string
  modelId?: string
  runNode?: NodeExecutionView
  onClose: () => void
  onApproved?: () => void
}

const extractEditableText = (output: JsonValue | undefined): string | null => {
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return null
  }
  const resp = output.response
  if (resp && typeof resp === "object" && !Array.isArray(resp) && typeof resp.text === "string") {
    return resp.text
  }
  return null
}

const provenanceBadge = (provenance?: string | null) => {
  switch (provenance) {
    case "human_edited":
      return { label: "Human edited", cls: "border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300" }
    case "ai_regenerated":
      return { label: "AI regenerated", cls: "border-violet-500/40 bg-violet-500/15 text-violet-700 dark:text-violet-300" }
    default:
      return { label: "AI generated", cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" }
  }
}

export const NodeGateDrawer = ({
  projectId,
  runId,
  nodeId,
  nodeLabel,
  nodeType,
  modelId,
  runNode,
  onClose,
  onApproved,
}: NodeGateDrawerProps) => {
  const queryClient = useQueryClient()
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null)
  const [feedback, setFeedback] = useState("")
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState("")
  const [editIsText, setEditIsText] = useState(true)
  const [activeTab, setActiveTab] = useState<"preview" | "diff">("preview")

  const versionsQuery = useQuery({
    queryKey: ["node-versions", projectId, runId, nodeId],
    queryFn: () => executionApi.listNodeVersions(projectId, runId, nodeId),
    enabled: Boolean(projectId && runId && nodeId),
    refetchInterval: runNode?.gateState === "AWAITING_GATE" ? 2000 : false,
  })
  const providersQuery = useQuery({
    queryKey: ["model-providers"],
    queryFn: () => modelProviderApi.list(),
    staleTime: 5 * 60 * 1000,
  })

  const versions: NodeExecutionVersionView[] = versionsQuery.data ?? []
  const latestVersion = versions[versions.length - 1]
  const currentVersion = useMemo(() => {
    if (selectedVersion !== null) {
      return versions.find((v) => v.version === selectedVersion) ?? latestVersion
    }
    return latestVersion
  }, [latestVersion, selectedVersion, versions])

  const displayedOutput: JsonValue | undefined = currentVersion?.output ?? runNode?.output
  const activeVersionNumber = currentVersion?.version ?? runNode?.activeVersion ?? 1
  const estimatedCost = useMemo(() => {
    const usage =
      currentVersion?.totalTokens != null
        ? {
            promptTokens: currentVersion.promptTokens ?? 0,
            completionTokens: currentVersion.completionTokens ?? 0,
            totalTokens: currentVersion.totalTokens,
          }
        : extractUsageFromOutput(displayedOutput)
    return formatCostUsd(
      estimateCostUsd(providersQuery.data?.items ?? [], modelId, usage, nodeType),
    )
  }, [currentVersion, displayedOutput, modelId, nodeType, providersQuery.data?.items])

  useEffect(() => {
    if (editing) {
      return
    }
    const text = extractEditableText(displayedOutput)
    if (text !== null) {
      setEditDraft(text)
      setEditIsText(true)
    } else {
      setEditDraft(JSON.stringify(displayedOutput ?? {}, null, 2))
      setEditIsText(false)
    }
  }, [displayedOutput, editing])

  const diffSnapshots = useMemo<IterationSnapshot[]>(
    () =>
      versions.map((v) => ({
        round: v.version,
        label: `v${v.version} (${provenanceBadge(v.provenance).label})`,
        text: extractEditableText(v.output) ?? JSON.stringify(v.output, null, 2),
      })),
    [versions],
  )

  const regenerate = useMutation({
    mutationFn: () => executionApi.regenerateNodeGate(projectId, runId, nodeId, feedback.trim()),
    onSuccess: () => {
      setFeedback("")
      setSelectedVersion(null)
      toast.success("Regenerating node with your feedback…")
      void queryClient.invalidateQueries({ queryKey: ["run", projectId, runId] })
      void queryClient.invalidateQueries({ queryKey: ["node-versions", projectId, runId, nodeId] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to regenerate node")
    },
  })

  const approve = useMutation({
    mutationFn: () => {
      if (editing) {
        let editedOutput: JsonValue
        if (editIsText) {
          const base =
            displayedOutput && typeof displayedOutput === "object" && !Array.isArray(displayedOutput)
              ? { ...displayedOutput }
              : {}
          const baseResp =
            base.response && typeof base.response === "object" && !Array.isArray(base.response)
              ? { ...base.response }
              : {}
          editedOutput = { ...base, response: { ...baseResp, text: editDraft } }
        } else {
          editedOutput = JSON.parse(editDraft) as JsonValue
        }
        return executionApi.approveNodeGate(projectId, runId, nodeId, { editedOutput })
      }
      return executionApi.approveNodeGate(projectId, runId, nodeId, {
        selectedVersion: activeVersionNumber,
      })
    },
    onSuccess: () => {
      setEditing(false)
      toast.success(editing ? "Saved your edit & released downstream" : "Approved & continuing flow")
      void queryClient.invalidateQueries({ queryKey: ["run", projectId, runId] })
      void queryClient.invalidateQueries({ queryKey: ["node-versions", projectId, runId, nodeId] })
      onApproved?.()
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to approve gate")
    },
  })

  const isAwaiting = runNode?.gateState === "AWAITING_GATE"
  const badge = provenanceBadge(currentVersion?.provenance ?? runNode?.provenance)

  return (
    <aside
      aria-label="Live AI Gate drawer"
      className="flex h-full w-96 shrink-0 flex-col border-l bg-card shadow-xl"
    >
      <div className="flex items-start justify-between gap-2 border-b bg-amber-500/10 p-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Badge className="bg-amber-500 text-white text-[10px]">
              {isAwaiting ? "Awaiting Gate" : runNode?.gateState === "HOLD_REQUESTED" ? "Hold Armed" : "Live Gate"}
            </Badge>
            <Badge variant="outline" className={cn("text-[10px]", badge.cls)}>
              {badge.label}
            </Badge>
          </div>
          <p className="mt-1 truncate text-sm font-semibold">{nodeLabel}</p>
          <p className="truncate font-mono text-[10px] text-muted-foreground">
            {nodeType} · v{activeVersionNumber}
            {estimatedCost ? ` · ${estimatedCost}` : ""}
            {currentVersion?.durationMs != null ? ` · ${(currentVersion.durationMs / 1000).toFixed(1)}s` : ""}
            {currentVersion?.totalTokens != null ? ` · ${currentVersion.totalTokens} tok` : ""}
          </p>
        </div>
        <Button type="button" size="icon" variant="ghost" className="size-7" onClick={onClose} aria-label="Close gate drawer">
          <X className="size-4" />
        </Button>
      </div>

      {versions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 border-b px-3 py-2">
          <span className="mr-1 text-[10px] font-medium text-muted-foreground">Versions:</span>
          {versions.map((v) => {
            const active = v.version === activeVersionNumber
            return (
              <button
                key={v.version}
                type="button"
                onClick={() => {
                  setSelectedVersion(v.version)
                  setEditing(false)
                }}
                className={cn(
                  "rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background hover:border-primary/50",
                )}
              >
                v{v.version}
              </button>
            )
          })}
        </div>
      ) : null}

      <ScrollArea className="flex-1 p-3">
        {currentVersion?.feedback ? (
          <div className="mb-3 rounded-md border border-violet-500/30 bg-violet-500/5 px-2.5 py-1.5 text-[11px]">
            <span className="font-semibold text-violet-700 dark:text-violet-300">Feedback used: </span>
            {currentVersion.feedback}
          </div>
        ) : null}

        {editing ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold">
                {editIsText ? "Edit output text" : "Edit output JSON"}
              </p>
              <Button type="button" size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEditing(false)}>
                Cancel edit
              </Button>
            </div>
            <Textarea
              aria-label="Edit gated output"
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              className={cn("min-h-56 text-xs", !editIsText && "font-mono text-[11px]")}
            />
          </div>
        ) : (
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "preview" | "diff")}>
            <TabsList className="mb-2 h-7">
              <TabsTrigger value="preview" className="h-6 px-2.5 text-[11px]">
                Preview
              </TabsTrigger>
              {versions.length >= 2 ? (
                <TabsTrigger value="diff" className="h-6 gap-1 px-2.5 text-[11px]">
                  <GitCompareArrows className="size-3" />
                  Compare
                </TabsTrigger>
              ) : null}
            </TabsList>
            <TabsContent value="preview" className="mt-0">
              <RichOutputViewer value={displayedOutput} compact emptyText="Waiting for AI output…" />
            </TabsContent>
            {versions.length >= 2 ? (
              <TabsContent value="diff" className="mt-0">
                <LoopDiffViewer iterations={diffSnapshots} />
              </TabsContent>
            ) : null}
          </Tabs>
        )}
      </ScrollArea>

      {isAwaiting ? (
        <div className="flex flex-col gap-2 border-t bg-muted/20 p-3">
          {!editing ? (
            <div className="flex flex-col gap-1.5">
              <Textarea
                aria-label="Feedback for regeneration"
                placeholder="Tell the AI what to change (e.g. Make the hook punchier and shorter)..."
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                className="min-h-16 text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!feedback.trim() || regenerate.isPending}
                onClick={() => regenerate.mutate()}
                className="gap-1.5"
              >
                {regenerate.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                Regenerate with Feedback
              </Button>
            </div>
          ) : null}

          <div className="flex items-center gap-1.5">
            {!editing ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="flex-1 gap-1"
                onClick={() => setEditing(true)}
              >
                <Edit3 className="size-3.5" />
                Edit Output
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={approve.isPending}
              onClick={() => approve.mutate()}
              className="flex-1 gap-1"
            >
              {approve.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : editing ? (
                <Sparkles className="size-3.5" />
              ) : (
                <CheckCircle2 className="size-3.5" />
              )}
              {editing ? "Save & Continue" : `Approve v${activeVersionNumber}`}
            </Button>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
