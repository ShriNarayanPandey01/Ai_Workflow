import { useMemo, useState } from "react"
import type { NodeManifest } from "@/api/types"
import { categoryColor } from "@/components/StatusBadge"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { getNodeGuidance } from "../nodeGuidance"

type NodePaletteProps = {
  catalog: NodeManifest[]
  onAdd: (type: string) => void
}

export const NodePalette = ({ catalog, onAdd }: NodePaletteProps) => {
  const [query, setQuery] = useState("")
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = catalog.filter((item) => {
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
  }, [catalog, query])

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
        <Accordion type="multiple" defaultValue={grouped.map(([cat]) => cat)} className="px-2">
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
      </ScrollArea>
    </div>
  )
}
