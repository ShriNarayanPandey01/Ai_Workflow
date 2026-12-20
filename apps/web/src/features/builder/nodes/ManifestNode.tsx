import { Handle, Position, type Node, type NodeProps } from "@xyflow/react"
import {
  Activity,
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
  Repeat,
  Search,
  StickyNote,
  Trash2,
  UserCheck,
  type LucideIcon,
} from "lucide-react"
import type { NodeManifest, PortDefinition } from "@/api/types"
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
      {inputs.map((port, index) => (
        <Tooltip key={port.name}>
          <TooltipTrigger asChild>
            <Handle
              id={port.name}
              type="target"
              position={Position.Left}
              style={{ top: 30 + index * 16 }}
              className={handleDragClass(port, "target")}
              aria-label={`Input ${port.name}`}
            />
          </TooltipTrigger>
          <TooltipContent side="left" className="max-w-56 text-[11px]">
            <p className="font-semibold">
              In: {port.name}{" "}
              <span className="font-normal text-muted-foreground">
                · {String(port.schema.type ?? "object")} · {port.required ? "required" : "optional"}
              </span>
            </p>
            {port.description ? <p className="mt-0.5 text-muted-foreground">{port.description}</p> : null}
          </TooltipContent>
        </Tooltip>
      ))}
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
        {data.invalid && (
          <span className="size-2 shrink-0 rounded-full bg-destructive animate-pulse" title="Validation issue" />
        )}
      </div>
      {data.status ? (
        <div className="px-3 pb-2.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider",
              statusBadgeClass(data.status),
            )}
          >
            {data.status === "RUNNING" && <span className="size-1.5 rounded-full bg-blue-500 animate-ping" />}
            {data.status}
          </span>
        </div>
      ) : null}
      {outputs.map((port, index) => (
        <Tooltip key={port.name}>
          <TooltipTrigger asChild>
            <Handle
              id={port.name}
              type="source"
              position={Position.Right}
              style={{ top: 30 + index * 16 }}
              className={handleDragClass(port, "source")}
              aria-label={`Output ${port.name}`}
            />
          </TooltipTrigger>
          <TooltipContent side="right" className="max-w-56 text-[11px]">
            <p className="font-semibold">
              Out: {port.name}{" "}
              <span className="font-normal text-muted-foreground">
                · {String(port.schema.type ?? "object")}
              </span>
            </p>
            {port.description ? <p className="mt-0.5 text-muted-foreground">{port.description}</p> : null}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  )
}
