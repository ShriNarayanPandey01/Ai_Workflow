import { useMemo, useState } from "react"
import { Layers, Plug, Trash2 } from "lucide-react"
import type { CustomNode, NodeManifest } from "@/api/types"
import type { CustomBlock } from "@/features/workflows/workflowPack"
import { categoryColor } from "@/components/StatusBadge"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { getNodeGuidance } from "../nodeGuidance"
import { PATTERN_BLOCKS, type PatternId } from "../patterns"

/** Nodes whose executors are still stubs or not yet wired into daily UX. */
export const EXPERIMENTAL_NODE_TYPES = new Set<string>([
  "action.cleanup-plan@1",
  "action.cleanup-execute@1",
  "market.momentum-screen@1",
  "market.price-history@1",
])

export const isExperimentalNodeType = (type: string) => EXPERIMENTAL_NODE_TYPES.has(type)

type NodePaletteProps = {
  catalog: NodeManifest[]
  customNodes?: CustomNode[]
  customBlocks?: CustomBlock[]
  onAdd: (type: string) => void
  onAddPattern?: (patternId: PatternId) => void
  onAddCustomNode?: (customNode: CustomNode) => void
  onAddCustomBlock?: (block: CustomBlock) => void
  onDeleteCustomBlock?: (blockId: string) => void
}

export const NodePalette = ({
  catalog,
  customNodes = [],
  customBlocks = [],
  onAdd,
  onAddPattern,
  onAddCustomNode,
  onAddCustomBlock,
  onDeleteCustomBlock,
}: NodePaletteProps) => {
  const [query, setQuery] = useState("")
  const [showExperimental, setShowExperimental] = useState(false)
  const [expandedCategories, setExpandedCategories] = useState<string[] | null>(null)
  const q = query.trim().toLowerCase()
  const experimentalCount = useMemo(
    () => catalog.filter((item) => isExperimentalNodeType(item.type)).length,
    [catalog],
  )
  const filteredPatterns = useMemo(
    () =>
      PATTERN_BLOCKS.filter(
        (pattern) =>
          !q ||
          pattern.name.toLowerCase().includes(q) ||
          pattern.description.toLowerCase().includes(q),
      ),
    [q],
  )
  const filteredCustomNodes = useMemo(
    () =>
      customNodes.filter(
        (item) =>
          !q ||
          item.displayName.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.nodeType.toLowerCase().includes(q),
      ),
    [customNodes, q],
  )
  const filteredCustomBlocks = useMemo(
    () =>
      customBlocks.filter(
        (block) =>
          !q ||
          block.name.toLowerCase().includes(q) ||
          block.description.toLowerCase().includes(q),
      ),
    [customBlocks, q],
  )
  const grouped = useMemo(() => {
    const filtered = catalog.filter((item) => {
      if (!showExperimental && isExperimentalNodeType(item.type)) {
        return false
      }
      if (!q) {
        return true
      }
      const guidance = getNodeGuidance(item.type, item)
      return (
        item.display_name.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        guidance.summary.toLowerCase().includes(q) ||
        guidance.whenToUse.toLowerCase().includes(q)
      )
    })
    const map = new Map<string, NodeManifest[]>()
    filtered.forEach((item) => {
      const list = map.get(item.category) ?? []
      list.push(item)
      map.set(item.category, list)
    })
    return [...map.entries()]
  }, [catalog, q, showExperimental])

  return (
    <div className="glass-panel flex h-full w-64 flex-col border-r">
      <div className="border-b p-2.5">
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Node palette
        </p>
        <Input
          placeholder="Search nodes (e.g. loop, image)"
          aria-label="Search nodes"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <ScrollArea className="flex-1">
        {onAddCustomNode && filteredCustomNodes.length > 0 ? (
          <div className="border-b px-2 py-2">
            <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-primary">
              <Plug className="size-3" />
              Custom Connectors
            </p>
            <div className="flex flex-col gap-1.5">
              {filteredCustomNodes.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("application/aiw-custom-node", node.id)
                  }}
                  onClick={() => onAddCustomNode(node)}
                  className="group flex flex-col gap-0.5 rounded-lg border border-primary/25 bg-primary/5 px-2.5 py-2 text-left text-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/60 hover:bg-primary/10 hover:shadow-sm"
                >
                  <span className="flex w-full items-center justify-between gap-1">
                    <span className="truncate font-semibold">{node.displayName}</span>
                    <Badge variant="outline" className="shrink-0 px-1 py-0 font-mono text-[9px]">
                      {node.connectorSpec.method}
                    </Badge>
                  </span>
                  <span className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">
                    {node.description || node.connectorSpec.url_template}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {onAddCustomBlock && filteredCustomBlocks.length > 0 ? (
          <div className="border-b px-2 py-2">
            <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-primary">
              <Layers className="size-3" />
              Saved Blocks
            </p>
            <div className="flex flex-col gap-1.5">
              {filteredCustomBlocks.map((block) => (
                <div
                  key={block.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("application/aiw-custom-block", block.id)
                  }}
                  className="group flex items-start gap-1 rounded-lg border border-border bg-background/70 px-2 py-1.5 text-left text-xs transition-all duration-150 hover:border-primary/50 hover:bg-accent/60"
                >
                  <button
                    type="button"
                    onClick={() => onAddCustomBlock(block)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="flex w-full items-center justify-between gap-1">
                      <span className="truncate font-semibold">{block.name}</span>
                      <Badge variant="outline" className="shrink-0 px-1 py-0 text-[9px]">
                        {block.nodes.length} nodes
                      </Badge>
                    </span>
                    <span className="line-clamp-1 text-[10px] text-muted-foreground">
                      {block.description}
                    </span>
                  </button>
                  {onDeleteCustomBlock ? (
                    <button
                      type="button"
                      aria-label={`Delete block ${block.name}`}
                      onClick={() => onDeleteCustomBlock(block.id)}
                      className="rounded p-1 text-muted-foreground opacity-60 hover:bg-destructive/10 hover:text-destructive hover:opacity-100"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {onAddPattern && filteredPatterns.length > 0 ? (
          <div className="border-b px-2 py-2">
            <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-primary">
              <Layers className="size-3" />
              Patterns (Quick Blocks)
            </p>
            <div className="flex flex-col gap-1.5">
              {filteredPatterns.map((pattern) => (
                <button
                  key={pattern.id}
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("application/aiw-pattern", pattern.id)
                  }}
                  onClick={() => onAddPattern(pattern.id)}
                  className="group flex flex-col gap-0.5 rounded-lg border border-primary/25 bg-primary/5 px-2.5 py-2 text-left text-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/60 hover:bg-primary/10 hover:shadow-sm"
                >
                  <span className="flex w-full items-center justify-between gap-1">
                    <span className="truncate font-semibold">{pattern.name}</span>
                    <Badge variant="outline" className="shrink-0 px-1 py-0 text-[9px]">
                      {pattern.nodeCount} nodes
                    </Badge>
                  </span>
                  <span className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">
                    {pattern.description}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <Accordion
          type="multiple"
          value={expandedCategories ?? grouped.map(([cat]) => cat)}
          onValueChange={setExpandedCategories}
          className="px-2"
        >
          {grouped.map(([category, items]) => (
            <AccordionItem key={category} value={category}>
              <AccordionTrigger className="capitalize">
                <span className="flex items-center gap-2">
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: categoryColor(category) }}
                    aria-hidden="true"
                  />
                  {category}
                </span>
              </AccordionTrigger>
              <AccordionContent>
                <div className="flex flex-col gap-1.5">
                  {items.map((item) => {
                    const color = categoryColor(item.ui.color_token)
                    const guidance = getNodeGuidance(item.type, item)
                    return (
                      <Tooltip key={item.type}>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className="group flex items-start gap-2 rounded-lg border border-transparent bg-background/70 px-2.5 py-2 text-left text-xs shadow-2xs transition-all duration-150 hover:-translate-y-0.5 hover:border-border hover:bg-accent/70 hover:shadow-sm"
                            style={{ borderLeftWidth: 3, borderLeftColor: color }}
                            draggable
                            onDragStart={(event) => {
                              event.dataTransfer.setData("application/aiw-node", item.type)
                            }}
                            onClick={() => onAdd(item.type)}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{item.display_name}</span>
                              <span className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">
                                {guidance.summary}
                              </span>
                            </span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="max-w-64 space-y-1 p-2.5 text-[11px]">
                          <p className="font-semibold">{item.display_name}</p>
                          <p className="text-muted-foreground">{guidance.whenToUse}</p>
                          {guidance.connectionTip ? (
                            <p className="rounded bg-muted/60 p-1.5 text-[10px] leading-snug">
                              <strong>Tip:</strong> {guidance.connectionTip}
                            </p>
                          ) : null}
                          <p className="font-mono text-[9px] text-muted-foreground">
                            In: {item.inputs.map((p) => p.name).join(", ") || "none"} · Out:{" "}
                            {item.outputs.map((p) => p.name).join(", ") || "none"}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    )
                  })}
                </div>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
        {experimentalCount > 0 ? (
          <div className="border-t p-2">
            <button
              type="button"
              onClick={() => {
                setShowExperimental((prev) => !prev)
                setExpandedCategories(null)
              }}
              className="flex w-full items-center justify-between rounded-md border border-dashed px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            >
              <span>{showExperimental ? "Hide experimental nodes" : "Show experimental"}</span>
              <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
                {experimentalCount}
              </Badge>
            </button>
          </div>
        ) : null}
      </ScrollArea>
    </div>
  )
}
