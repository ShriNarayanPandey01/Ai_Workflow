import { Handle, Position, type Node, type NodeProps } from "@xyflow/react"
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Box,
  Clipboard,
  Edit3,
  FileText,
  GitBranch,
  Globe,
  Image as ImageIcon,
  Inbox,
  LineChart,
  List,
  LogIn,
  LogOut,
  Merge,
  MessageSquare,
  PauseCircle,
  Repeat,
  Search,
  StickyNote,
  Trash2,
  UserCheck,
  type LucideIcon,
} from "lucide-react"
import type { GateState, NodeManifest, PortDefinition } from "@/api/types"
import { categoryColor } from "@/components/StatusBadge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useConnectionDrag } from "../canvas/ConnectionDragContext"
import { portsCompatible } from "../graph"

const ICONS: Record<string, LucideIcon> = {
  "message-square": MessageSquare,
  "git-branch": GitBranch,
  repeat: Repeat,
  "user-check": UserCheck,
  "edit-3": Edit3,
  globe: Globe,
  "trash-2": Trash2,
  list: List,
  clipboard: Clipboard,
  "log-in": LogIn,
  "log-out": LogOut,
  merge: Merge,
  activity: Activity,
  inbox: Inbox,
  "line-chart": LineChart,
  search: Search,
  "book-open": BookOpen,
  "file-text": FileText,
  bot: Bot,
  image: ImageIcon,
}

export type ManifestNodeData = {
  label: string
  defaultLabel?: string
  note?: string
  type: string
  status?: string
  invalid?: boolean
  multiSourceWarning?: string
  gateState?: GateState
  activeVersion?: number
  provenance?: string | null
  stickyPauseAfter?: boolean
  canToggleHold?: boolean
  onToggleHold?: (hold: boolean) => void
  onOpenGate?: () => void
  metricBadge?: string
  manifest?: NodeManifest
}

const statusBadgeClass = (status: string) => {
  switch (status.toUpperCase()) {
    case "RUNNING":
      return "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30 animate-pulse"
    case "SUCCEEDED":
    case "COMPLETED":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
    case "FAILED":
      return "bg-destructive/15 text-destructive border-destructive/30"
    case "WAITING":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30"
    default:
      return "bg-muted text-muted-foreground border-border"
  }
}

export const ManifestNode = ({ id, data, selected }: NodeProps<Node<ManifestNodeData>>) => {
  const Icon = ICONS[data.manifest?.ui.icon ?? ""] ?? Box
  const color = categoryColor(data.manifest?.ui.color_token)
  const inputs = data.manifest?.inputs ?? []
  const outputs = data.manifest?.outputs ?? []
  const activeDrag = useConnectionDrag()

  const statusUpper = data.status?.toUpperCase()
  const isCustomLabel = Boolean(data.defaultLabel && data.label !== data.defaultLabel)

  const handleDragClass = (port: PortDefinition, direction: "source" | "target") => {
    if (!activeDrag) {
      return undefined
    }
    if (activeDrag.nodeId === id) {
      return "opacity-40 transition-all duration-150"
    }
    if (activeDrag.handleType === direction) {
      return "opacity-25 transition-all duration-150"
    }
    const isMatch =
      direction === "target"
        ? portsCompatible(activeDrag.port, port)
        : portsCompatible(port, activeDrag.port)
    return isMatch
      ? "!bg-emerald-500 !border-emerald-200 scale-125 ring-4 ring-emerald-500/35 animate-pulse transition-all duration-150"
      : "opacity-20 transition-all duration-150"
  }

  return (
    <div
      className={cn(
        "node-3d group relative w-[216px] overflow-visible rounded-xl border bg-card/95 backdrop-blur-sm",
        selected && "ring-2 ring-primary shadow-lg",
        statusUpper === "RUNNING" && "ring-2 ring-blue-500/50 animate-aiw-glow",
        statusUpper === "SUCCEEDED" && "border-emerald-500/45",
        statusUpper === "WAITING" && "border-amber-500/50 ring-2 ring-amber-500/25",
        data.invalid && "border-destructive ring-2 ring-destructive/50",
      )}
      style={{
        borderLeftWidth: 6,
        borderLeftColor: color,
        backgroundImage: `linear-gradient(135deg, color-mix(in oklch, ${color} 8%, transparent) 0%, transparent 55%)`,
      }}
    >
      {inputs.map((port, index) => {
        const top = 30 + index * 18
        return (
          <div key={port.name}>
            <Handle
              id={port.name}
              type="target"
              position={Position.Left}
              style={{ top }}
              className={handleDragClass(port, "target")}
              aria-label={`Input ${port.name}`}
              title={`In: ${port.name} · ${String(port.schema.type ?? "object")} · ${port.required ? "required" : "optional"}${port.description ? ` — ${port.description}` : ""}`}
            />
            <span
              style={{ top: top - 7 }}
              className={cn(
                "pointer-events-none absolute right-[calc(100%+8px)] whitespace-nowrap rounded border bg-popover/95 px-1 py-0 font-mono text-[9px] text-popover-foreground shadow-xs transition-opacity duration-150",
                activeDrag || selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
            >
              {port.name}
            </span>
          </div>
        )
      })}
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <span
          className="grid size-7 shrink-0 place-items-center rounded-lg border shadow-xs transition-transform duration-200 group-hover:scale-105"
          style={{
            backgroundColor: `color-mix(in oklch, ${color} 14%, transparent)`,
            borderColor: `color-mix(in oklch, ${color} 32%, transparent)`,
            color,
          }}
        >
          <Icon className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold tracking-tight">{data.label}</p>
          <p className="truncate font-mono text-[10px] text-muted-foreground">
            {isCustomLabel ? data.defaultLabel : data.type}
          </p>
        </div>
        {data.note ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="shrink-0 text-muted-foreground" aria-label="Node note">
                <StickyNote className="size-3" />
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-60 text-[11px]">{data.note}</TooltipContent>
          </Tooltip>
        ) : null}
        {data.multiSourceWarning ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className="shrink-0 text-amber-500"
                aria-label="Multiple inputs need combining"
              >
                <AlertTriangle className="size-3.5" />
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-60 text-[11px]">
              {data.multiSourceWarning}
            </TooltipContent>
          </Tooltip>
        ) : null}
        {data.invalid && (
          <span className="size-2 shrink-0 rounded-full bg-destructive animate-pulse" title="Validation issue" />
        )}
      </div>
      {data.status || data.gateState === "AWAITING_GATE" || data.gateState === "HOLD_REQUESTED" || data.canToggleHold || data.stickyPauseAfter ? (
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 pb-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {data.gateState === "AWAITING_GATE" ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  data.onOpenGate?.()
                }}
                className="inline-flex items-center gap-1 rounded-md border border-amber-500/60 bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-700 hover:bg-amber-500/30 dark:text-amber-300"
              >
                <PauseCircle className="size-2.5" />
                Gate v{data.activeVersion ?? 1}
              </button>
            ) : data.status ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider",
                  statusBadgeClass(data.status),
                )}
              >
                {data.status === "RUNNING" && <span className="size-1.5 rounded-full bg-blue-500 animate-ping" />}
                {data.status}
              </span>
            ) : null}
            {data.provenance === "human_edited" ? (
              <span className="rounded border border-sky-500/40 bg-sky-500/15 px-1 py-0.5 text-[8px] font-medium text-sky-700 dark:text-sky-300">
                Edited
              </span>
            ) : null}
            {data.stickyPauseAfter && !data.gateState ? (
              <span
                title="Always pauses after this AI step"
                className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 px-1 py-0.5 text-[8px] font-medium text-amber-700 dark:text-amber-300"
              >
                <PauseCircle className="size-2.5" />
                Hold
              </span>
            ) : null}
          </div>
          {data.canToggleHold && data.gateState !== "AWAITING_GATE" && data.gateState !== "RELEASED" ? (
            <button
              type="button"
              aria-label={data.gateState === "HOLD_REQUESTED" ? "Release hold" : "Hold after finish"}
              onClick={(e) => {
                e.stopPropagation()
                data.onToggleHold?.(data.gateState !== "HOLD_REQUESTED")
              }}
              className={cn(
                "inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[9px] font-medium transition-colors",
                data.gateState === "HOLD_REQUESTED"
                  ? "border-amber-500 bg-amber-500 text-white"
                  : "border-border bg-background/80 text-muted-foreground hover:border-amber-500/60 hover:text-amber-600",
              )}
            >
              <PauseCircle className="size-2.5" />
              {data.gateState === "HOLD_REQUESTED" ? "Held" : "Hold"}
            </button>
          ) : null}
        </div>
      ) : null}
      {data.metricBadge ? (
        <div className="border-t border-border/50 px-3 py-1 font-mono text-[9px] text-muted-foreground">
          {data.metricBadge}
        </div>
      ) : null}
      {outputs.map((port, index) => {
        const top = 30 + index * 18
        return (
          <div key={port.name}>
            <Handle
              id={port.name}
              type="source"
              position={Position.Right}
              style={{ top }}
              className={handleDragClass(port, "source")}
              aria-label={`Output ${port.name}`}
              title={`Out: ${port.name} · ${String(port.schema.type ?? "object")}${port.description ? ` — ${port.description}` : ""}`}
            />
            <span
              style={{ top: top - 7 }}
              className={cn(
                "pointer-events-none absolute left-[calc(100%+8px)] whitespace-nowrap rounded border bg-popover/95 px-1 py-0 font-mono text-[9px] text-popover-foreground shadow-xs transition-opacity duration-150",
                activeDrag || selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
            >
              {port.name}
            </span>
          </div>
        )
      })}
    </div>
  )
}
