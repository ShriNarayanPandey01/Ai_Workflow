import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { approvalApi, executionApi, taskApi } from "@/api/resources"
import { getAccessToken } from "@/api/client"
import { StatusBadge } from "@/components/StatusBadge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Textarea } from "@/components/ui/textarea"
import { useUiMode } from "@/lib/uiMode"
import { RichOutputViewer } from "./RichOutputViewer"
import { applyEvent, initialProjection, parseSseBlock, type RunEvent, type SseProjection } from "./sseClient"

type RunPanelProps = {
  projectId: string
  runId: string | null
  nodeLabels?: Record<string, string>
  onEventsChange?: (events: RunEvent[]) => void
}

const friendlyEventLabel = (event: RunEvent, nodeLabels?: Record<string, string>) => {
  const payload =
    event.data && typeof event.data === "object" && !Array.isArray(event.data)
      ? (event.data as Record<string, unknown>)
      : null
  const nodeId = typeof payload?.node_id === "string" ? payload.node_id : undefined
  const label = nodeId ? nodeLabels?.[nodeId] ?? nodeId.slice(0, 8) : undefined
  const typeText = event.type.replaceAll(".", " ")
  return label ? `${label} · ${typeText}` : typeText
}

export const RunPanel = ({ projectId, runId, nodeLabels, onEventsChange }: RunPanelProps) => {
  const { isSimple } = useUiMode()
  const queryClient = useQueryClient()
  const detail = useQuery({
    queryKey: ["run", projectId, runId],
    queryFn: () => executionApi.get(projectId, runId ?? ""),
    enabled: Boolean(runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status && ["SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"].includes(status) ? false : 1500
    },
  })
  const [sse, setSse] = useState<SseProjection>(initialProjection())
  const lastIdRef = useRef<string | null>(null)
  const [payload, setPayload] = useState("{}")

  useEffect(() => {
    onEventsChange?.(sse.events)
  }, [onEventsChange, sse.events])
  const approvals = useQuery({
    queryKey: ["approvals", projectId],
    queryFn: () => approvalApi.list(projectId),
    enabled: detail.data?.status === "WAITING" && detail.data?.waitingReason === "HUMAN",
    refetchInterval: detail.data?.status === "WAITING" && detail.data?.waitingReason === "HUMAN" ? 1500 : false,
  })
  const tasks = useQuery({
    queryKey: ["run-tasks", projectId, runId],
    queryFn: () => taskApi.listForRun(projectId, runId ?? ""),
    enabled: Boolean(runId),
  })

  useEffect(() => {
    if (!runId) {
      return
    }
    let cancelled = false
    const connect = async () => {
      setSse((s) => ({ ...s, connection: "reconnecting" }))
      try {
        const response = await fetch(`/api/v1/projects/${projectId}/executions/${runId}/events`, {
          headers: {
            Authorization: `Bearer ${getAccessToken() ?? ""}`,
            ...(lastIdRef.current ? { "Last-Event-ID": lastIdRef.current } : {}),
          },
          credentials: "include",
        })
        if (!response.ok || !response.body || cancelled) {
          if (!cancelled) setSse((s) => ({ ...s, connection: "offline" }))
          return
        }
        setSse((s) => ({ ...s, connection: "connected" }))
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        while (!cancelled) {
          const { done, value } = await reader.read()
          if (done) {
            break
          }
          buffer += decoder.decode(value, { stream: true })
          const parts = buffer.split("\n\n")
          buffer = parts.pop() ?? ""
          parts.forEach((block) => {
            const event = parseSseBlock(block)
            if (event) {
              setSse((state) => {
                const next = applyEvent(state, event)
                lastIdRef.current = next.lastId
                if (
                  next.connection === "ended" ||
                  event.type === "execution.paused" ||
                  event.type === "execution.unpaused" ||
                  event.type === "execution.waiting" ||
                  event.type === "node.gate-updated"
                ) {
                  void detail.refetch()
                  void approvals.refetch()
                }
                return next
              })
            }
          })
        }
      } catch {
        if (!cancelled) {
          setSse((s) => ({ ...s, connection: "offline" }))
        }
      }
    }
    void connect()
    return () => {
      cancelled = true
    }
  }, [projectId, runId])

  const cancel = useMutation({
    mutationFn: () => executionApi.cancel(projectId, runId ?? ""),
    onSuccess: () => toast.success("Cancel requested"),
  })

  const pause = useMutation({
    mutationFn: () => executionApi.pause(projectId, runId ?? ""),
    onSuccess: () => {
      toast.success("Pause requested")
      void detail.refetch()
    },
  })

  const unpause = useMutation({
    mutationFn: () => executionApi.unpause(projectId, runId ?? ""),
    onSuccess: () => {
      toast.success("Unpause requested")
      void detail.refetch()
    },
  })

  const pendingApproval = approvals.data?.find(
    (item) => item.runId === runId && item.status === "PENDING",
  )

  const decide = useMutation({
    mutationFn: (decision: string) => {
      if (!pendingApproval) {
        throw new Error("No pending approval")
      }
      return approvalApi.decide(projectId, runId ?? "", pendingApproval.approvalId, decision, JSON.parse(payload))
    },
    onSuccess: () => {
      toast.success("Decision submitted")
      void queryClient.invalidateQueries({ queryKey: ["approvals"] })
      void detail.refetch()
    },
  })

  if (!runId) {
    return <p className="p-3 text-xs text-muted-foreground">Start a run to inspect live events.</p>
  }

  const isTerminal = Boolean(
    detail.data?.status && ["SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"].includes(detail.data.status),
  )
  const pauseState = detail.data?.pauseState ?? "ACTIVE"

  return (
    <div className="flex h-full flex-col overflow-y-auto p-2.5">
      <div className="mb-2 flex items-center gap-2">
        {detail.data ? (
          <StatusBadge
            status={detail.data.status}
            waitingReason={detail.data.waitingReason}
            pauseState={detail.data.pauseState}
          />
        ) : null}
        <BadgeChip label={sse.connection} />
        {!isTerminal && (pauseState === "PAUSED" || pauseState === "PAUSING") ? (
          <Button size="sm" variant="outline" disabled={unpause.isPending} onClick={() => unpause.mutate()}>
            Unpause
          </Button>
        ) : null}
        {!isTerminal && pauseState === "ACTIVE" ? (
          <Button size="sm" variant="outline" disabled={pause.isPending} onClick={() => pause.mutate()}>
            Pause
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => cancel.mutate()}>
          Cancel
        </Button>
      </div>
      {detail.data?.status === "WAITING" && detail.data?.waitingReason === "HUMAN" && pendingApproval ? (
        <div className="mb-2 flex flex-col gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-2.5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
              Human approval required
            </p>
            <span className="font-mono text-[10px] text-muted-foreground">
              {pendingApproval.approvalId.slice(0, 8)}
            </span>
          </div>
          {pendingApproval.request ? (
            <div className="max-h-32 overflow-auto rounded border bg-background/80 p-1.5">
              <RichOutputViewer
                value={pendingApproval.request}
                showJsonTab={!isSimple}
                compact
              />
            </div>
          ) : null}
          <Textarea
            aria-label="Approval decision payload"
            value={payload}
            onChange={(e) => setPayload(e.target.value)}
            className="min-h-12 font-mono text-[11px]"
          />
          <div className="flex gap-1.5">
            <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate("APPROVE")}>
              Approve
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={decide.isPending}
              onClick={() => decide.mutate("EDIT")}
            >
              Submit Review
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={decide.isPending}
              onClick={() => decide.mutate("REJECT")}
            >
              Reject
            </Button>
          </div>
        </div>
      ) : null}
      {detail.data?.waitingReason === "TASK" && tasks.data?.[0] ? (
        <Link className="mb-2 text-xs underline" to={`/projects/${projectId}/tasks/${tasks.data[0].taskId}`}>
          Open task progress
        </Link>
      ) : null}
      <ScrollArea className="flex-1">
        <ol className="flex flex-col gap-1 text-xs">
          {sse.events.map((event) => (
            <li
              key={event.id}
              className={
                isSimple
                  ? "rounded px-1.5 py-0.5 text-[11px] capitalize text-foreground/90 odd:bg-muted/25"
                  : "font-mono"
              }
            >
              {isSimple
                ? friendlyEventLabel(event, nodeLabels)
                : `${event.sequence} ${event.type}`}
            </li>
          ))}
        </ol>
      </ScrollArea>
    </div>
  )
}

const BadgeChip = ({ label }: { label: string }) => {
  return <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] uppercase">{label}</span>
}
