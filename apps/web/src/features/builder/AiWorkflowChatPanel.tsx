import { useEffect, useRef, useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { modelProviderApi, workflowApi } from "@/api/resources"
import { isApiError } from "@/api/problem"
import type {
  AiChatMessage,
  ModelProvider,
  NodeManifest,
  ProblemError,
  WorkflowDefinition,
} from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { FlowPreviewDiagram } from "./FlowPreviewDiagram"

const SERVER_DEFAULT = "__server_default__"

const STARTER_PROMPTS = [
  "Create a YouTube video idea generator with topic input, demand score check, LLM brainstorming, human review, and final output.",
  "Build a bounded approval loop that drafts a YouTube script, pauses for human feedback, and loops up to 3 times until approved.",
  "Build a parallel batch workflow that takes a list of topics, creates a hook prompt for each item, and collects all results.",
]

type AssistantTurn = {
  id: string
  role: "assistant"
  content: string
  summary?: string
  stages?: string[]
  definition?: WorkflowDefinition | null
  hasGraph?: boolean
  valid?: boolean
  errors?: ProblemError[]
  attempts?: number
  provider?: string
  model?: string
  promptUsed?: string
}

type UserTurn = {
  id: string
  role: "user"
  content: string
}

type ChatTurn = UserTurn | AssistantTurn

type AiWorkflowChatPanelProps = {
  projectId: string
  workflowId: string
  catalog: NodeManifest[]
  currentCanvasDefinition: WorkflowDefinition | null
  hasExistingNodes: boolean
  open: boolean
  initialPrompt?: string | null
  onInitialPromptConsumed?: () => void
  onClose: () => void
  onApply: (definition: WorkflowDefinition) => void
}

export const AiWorkflowChatPanel = ({
  projectId,
  workflowId,
  catalog,
  currentCanvasDefinition,
  hasExistingNodes,
  open,
  initialPrompt,
  onInitialPromptConsumed,
  onClose,
  onApply,
}: AiWorkflowChatPanelProps) => {
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [input, setInput] = useState("")
  const [providerSelection, setProviderSelection] = useState<string>(SERVER_DEFAULT)
  const [modelSelection, setModelSelection] = useState<string>("")
  const endRef = useRef<HTMLDivElement | null>(null)

  const providersQuery = useQuery({
    queryKey: ["model-providers", "chat"],
    queryFn: () => modelProviderApi.list("chat"),
    enabled: open,
  })
  const providers: ModelProvider[] = providersQuery.data?.items ?? []
  const activeProvider =
    providerSelection !== SERVER_DEFAULT ? providers.find((p) => p.id === providerSelection) : undefined
  const chatModels = activeProvider ? activeProvider.models.chat ?? [] : []

  const latestPreviewDefinition =
    [...turns]
      .reverse()
      .find((t): t is AssistantTurn => t.role === "assistant" && Boolean(t.definition))?.definition ?? null

  const sendMutation = useMutation({
    mutationFn: async ({
      message,
      baseDefinition,
    }: {
      message: string
      baseDefinition: WorkflowDefinition | null
    }) => {
      const history: AiChatMessage[] = turns.slice(-10).map((t) => ({
        role: t.role,
        content: t.content,
      }))
      return workflowApi.generate(projectId, workflowId, {
        message,
        history,
        provider: providerSelection === SERVER_DEFAULT ? undefined : providerSelection,
        model: modelSelection || undefined,
        currentDefinition: baseDefinition ?? undefined,
      })
    },
    onSuccess: (res, vars) => {
      const assistantTurn: AssistantTurn = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: res.reply,
        summary: res.summary,
        stages: res.stages,
        definition: res.definition,
        hasGraph: res.hasGraph,
        valid: res.valid,
        errors: res.errors ?? [],
        attempts: res.attempts,
        provider: res.provider,
        model: res.model,
        promptUsed: vars.message,
      }
      setTurns((prev) => [...prev, assistantTurn])
    },
    onError: (err) => {
      const message = isApiError(err)
        ? err.problem.detail || err.problem.title || "Failed to generate workflow"
        : err instanceof Error
          ? err.message
          : "Failed to generate workflow"
      setTurns((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: message,
          hasGraph: false,
          valid: false,
          errors: [{ code: "REQUEST_FAILED", message }],
        },
      ])
    },
  })

  const sendMessage = (text: string, overrideBase?: WorkflowDefinition | null) => {
    const trimmed = text.trim()
    if (!trimmed || sendMutation.isPending) {
      return
    }
    const base =
      overrideBase !== undefined
        ? overrideBase
        : latestPreviewDefinition ?? (hasExistingNodes ? currentCanvasDefinition : null)

    setTurns((prev) => [...prev, { id: crypto.randomUUID(), role: "user", content: trimmed }])
    setInput("")
    sendMutation.mutate({ message: trimmed, baseDefinition: base })
  }

  useEffect(() => {
    if (open && initialPrompt && initialPrompt.trim()) {
      setInput(initialPrompt)
      onInitialPromptConsumed?.()
    }
  }, [initialPrompt, onInitialPromptConsumed, open])

  useEffect(() => {
    if (typeof endRef.current?.scrollIntoView === "function") {
      endRef.current.scrollIntoView({ behavior: "smooth" })
    }
  }, [turns, sendMutation.isPending])

  if (!open) {
    return null
  }

  return (
    <div
      role="dialog"
      aria-label="AI Workflow Assistant"
      className="glass-panel absolute inset-y-3 right-3 z-30 flex w-[460px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b bg-card/90 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <span className="grid size-6 place-items-center rounded-lg bg-primary/15 text-primary">
              <Sparkles className="size-3.5" />
            </span>
            AI Workflow Assistant
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Preview & refine your flow before applying to the canvas.
          </p>
        </div>
        <div className="flex items-center gap-1">
          {turns.length > 0 ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Clear chat"
              title="Clear chat"
              onClick={() => setTurns([])}
            >
              <Trash2 className="size-3.5" />
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Close AI assistant"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      {/* Provider / Model selector */}
      <div className="flex items-center gap-2 border-b bg-muted/20 px-3 py-1.5">
        <Select
          value={providerSelection}
          onValueChange={(value) => {
            setProviderSelection(value)
            const chosen = providers.find((p) => p.id === value)
            setModelSelection(chosen?.models.chat?.[0]?.id ?? "")
          }}
        >
          <SelectTrigger aria-label="AI generator provider" className="h-7 text-[11px]">
            <SelectValue placeholder="Server default (.env)" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={SERVER_DEFAULT}>Server default (.env)</SelectItem>
              {providers.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.display_name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {chatModels.length > 0 ? (
          <Select value={modelSelection} onValueChange={setModelSelection}>
            <SelectTrigger aria-label="AI generator model" className="h-7 text-[11px]">
              <SelectValue placeholder="Default model" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {chatModels.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.display_name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}
      </div>

      {/* Message list */}
      <ScrollArea className="min-h-0 flex-1 px-3 py-3">
        <div className="flex w-full min-w-0 max-w-[434px] flex-col gap-3">
          {turns.length === 0 ? (
            <div className="space-y-3 py-2">
              <div className="rounded-xl border border-dashed bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground">
                <p className="font-medium text-foreground">Describe the workflow you want to build.</p>
                <p className="mt-1">
                  I will design the graph, explain each stage, show you a visual flow preview, and validate it
                  automatically — nothing touches your canvas until you click <strong>Apply to canvas</strong>.
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Try an example
                </p>
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendMessage(prompt)}
                    className="rounded-lg border bg-background px-2.5 py-2 text-left text-[11px] leading-snug transition-all hover:border-primary/60 hover:bg-primary/5"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {turns.map((turn) => {
            if (turn.role === "user") {
              return (
                <div key={turn.id} className="ml-8 self-end rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-xs text-primary-foreground shadow-sm">
                  {turn.content}
                </div>
              )
            }

            const hasValidGraph = Boolean(turn.hasGraph && turn.definition && turn.valid)
            const hasInvalidGraph = Boolean(turn.hasGraph && turn.definition && !turn.valid)

            return (
              <div
                key={turn.id}
                className="mr-1 flex min-w-0 max-w-full flex-col gap-2 overflow-hidden rounded-2xl rounded-bl-sm border bg-card/95 p-3 text-xs shadow-sm"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                    <Bot className="size-3" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1.5 break-words">
                    <p className="leading-relaxed">{turn.content}</p>
                    {turn.summary ? (
                      <p className="text-[11px] font-medium text-muted-foreground">{turn.summary}</p>
                    ) : null}
                    {turn.stages && turn.stages.length > 0 ? (
                      <ul className="space-y-0.5 pl-4 text-[11px] text-muted-foreground list-disc">
                        {turn.stages.map((stage, i) => (
                          <li key={i}>{stage}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </div>

                {turn.definition ? (
                  <FlowPreviewDiagram definition={turn.definition} catalog={catalog} />
                ) : null}

                {turn.hasGraph ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {hasValidGraph ? (
                        <Badge className="gap-1 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">
                          <CheckCircle2 className="size-3" />
                          Valid · Ready to apply
                        </Badge>
                      ) : (
                        <Badge variant="destructive" className="gap-1">
                          <AlertTriangle className="size-3" />
                          {turn.errors?.length ?? 1} validation issue{(turn.errors?.length ?? 1) === 1 ? "" : "s"}
                        </Badge>
                      )}
                      {turn.attempts && turn.attempts > 1 ? (
                        <Badge variant="outline" className="text-[10px]">
                          {hasValidGraph
                            ? `Auto-repaired (${turn.attempts} attempts)`
                            : `${turn.attempts} attempts`}
                        </Badge>
                      ) : null}
                      {turn.model ? (
                        <span className="font-mono text-[9px] text-muted-foreground">{turn.model}</span>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {hasInvalidGraph && turn.errors && turn.errors.length > 0 ? (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[10px] leading-relaxed text-destructive">
                    <p className="font-semibold">Cannot apply until valid:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {turn.errors.slice(0, 5).map((err, i) => (
                        <li key={i}>
                          <span className="font-mono font-semibold">{err.code}</span>: {err.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {turn.hasGraph && turn.definition ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!hasValidGraph}
                      onClick={() => turn.definition && onApply(turn.definition)}
                      className={cn(!hasValidGraph && "cursor-not-allowed")}
                    >
                      <CheckCircle2 className="mr-1 size-3.5" />
                      Apply to canvas
                    </Button>
                    {hasInvalidGraph ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={sendMutation.isPending}
                        onClick={() =>
                          sendMessage(
                            turn.promptUsed
                              ? `Please fix all validation errors and produce a strictly valid graph for: ${turn.promptUsed}`
                              : "Please fix all validation errors so this graph passes validation.",
                            turn.definition,
                          )
                        }
                      >
                        <RefreshCw className="mr-1 size-3.5" />
                        Retry repair
                      </Button>
                    ) : null}
                    {hasValidGraph && hasExistingNodes ? (
                      <span className="text-[10px] text-muted-foreground">
                        Replaces canvas (Undo available)
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
          })}

          {sendMutation.isPending ? (
            <div className="mr-12 flex items-center gap-2 rounded-2xl border bg-card/90 px-3 py-2.5 text-xs text-muted-foreground shadow-sm">
              <Loader2 className="size-3.5 animate-spin text-primary" />
              <span>Designing & validating graph (auto-repairing if needed)…</span>
            </div>
          ) : null}

          <div ref={endRef} />
        </div>
      </ScrollArea>

      {/* Composer */}
      <form
        className="border-t bg-card/90 p-2.5"
        onSubmit={(event) => {
          event.preventDefault()
          sendMessage(input)
        }}
      >
        <div className="flex items-end gap-2">
          <Textarea
            aria-label="Describe workflow to AI"
            placeholder={
              latestPreviewDefinition
                ? "Refine the preview (e.g. 'add a human approval loop with max 3 rounds')…"
                : "Describe the workflow you want to build…"
            }
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                sendMessage(input)
              }
            }}
            className="min-h-14 max-h-28 resize-none text-xs"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!input.trim() || sendMutation.isPending}
            aria-label="Send prompt"
            className="size-9 shrink-0"
          >
            {sendMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          </Button>
        </div>
      </form>
    </div>
  )
}
