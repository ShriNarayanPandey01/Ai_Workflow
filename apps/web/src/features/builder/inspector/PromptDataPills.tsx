import { AlertTriangle, Check, Plus } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { PromptDataPill } from "./bindingOptions"

type PromptDataPillsProps = {
  pills: PromptDataPill[]
  template: string
  onInsert: (pill: PromptDataPill) => void
}

export const PromptDataPills = ({ pills, template, onInsert }: PromptDataPillsProps) => {
  if (pills.length === 0) {
    return (
      <p className="rounded-md border border-dashed bg-muted/20 px-2 py-1.5 text-[10px] text-muted-foreground">
        Connect an upstream node (or run once for dynamic outputs) to see clickable variables here.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[10px] font-medium text-muted-foreground">
        Click a variable to insert <code className="font-mono">{"{{name}}"}</code> into the template:
      </p>
      <div className="flex flex-wrap gap-1.5">
        {pills.map((pill) => {
          const used = new RegExp(`\\{\\{\\s*${pill.name}\\s*\\}\\}`).test(template)
          return (
            <Tooltip key={pill.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onInsert(pill)}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-all hover:-translate-y-0.5 hover:shadow-xs",
                    !pill.scalar
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : used
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-border bg-background text-foreground hover:border-primary/50 hover:bg-primary/5",
                  )}
                >
                  {!pill.scalar ? (
                    <AlertTriangle className="size-2.5 shrink-0" />
                  ) : used ? (
                    <Check className="size-2.5 shrink-0" />
                  ) : (
                    <Plus className="size-2.5 shrink-0 opacity-60" />
                  )}
                  <span className="truncate font-mono">{pill.name}</span>
                  <span className="truncate text-[9px] text-muted-foreground">· {pill.sourceNodeLabel}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-64 space-y-1 p-2 text-[11px]">
                <p className="font-mono font-semibold">
                  {pill.sourceNodeLabel}.{pill.sourcePort}
                  {pill.sourcePath}
                </p>
                <p className="text-muted-foreground">
                  Type: <span className="font-mono text-foreground">{pill.type}</span>
                  {pill.inferred ? " · From last run" : ""}
                </p>
                {pill.samplePreview ? (
                  <p className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10px]">
                    Sample: {pill.samplePreview}
                  </p>
                ) : null}
                {!pill.scalar ? (
                  <p className="text-[10px] text-amber-600 dark:text-amber-400">
                    Prompt templates require scalar values (string, number, or boolean).
                  </p>
                ) : null}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </div>
  )
}
