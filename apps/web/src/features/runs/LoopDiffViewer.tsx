import { useMemo, useState } from "react"
import { cn } from "@/lib/utils"

export type IterationSnapshot = {
  round: number
  label: string
  text: string
}

type DiffLine = {
  kind: "same" | "added" | "removed"
  text: string
}

/** Simple LCS-based line diff (bounded to keep UI instant on large scripts). */
export const computeLineDiff = (beforeText: string, afterText: string): DiffLine[] => {
  const a = beforeText.split(/\r?\n/)
  const b = afterText.split(/\r?\n/)
  const maxLines = 200
  const left = a.slice(0, maxLines)
  const right = b.slice(0, maxLines)
  const m = left.length
  const n = right.length

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (left[i] === right[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
  }

  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (left[i] === right[j]) {
      out.push({ kind: "same", text: left[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "removed", text: left[i] })
      i += 1
    } else {
      out.push({ kind: "added", text: right[j] })
      j += 1
    }
  }
  while (i < m) {
    out.push({ kind: "removed", text: left[i] })
    i += 1
  }
  while (j < n) {
    out.push({ kind: "added", text: right[j] })
    j += 1
  }
  return out
}

type LoopDiffViewerProps = {
  iterations: IterationSnapshot[]
}

export const LoopDiffViewer = ({ iterations }: LoopDiffViewerProps) => {
  const [fromIdx, setFromIdx] = useState(Math.max(0, iterations.length - 2))
  const [toIdx, setToIdx] = useState(Math.max(0, iterations.length - 1))

  const safeFrom = Math.min(fromIdx, Math.max(0, iterations.length - 1))
  const safeTo = Math.min(toIdx, Math.max(0, iterations.length - 1))
  const before = iterations[safeFrom]
  const after = iterations[safeTo]

  const diffLines = useMemo(
    () => (before && after ? computeLineDiff(before.text, after.text) : []),
    [after, before],
  )

  if (iterations.length < 2) {
    return (
      <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
        Run a loop node through at least 2 iterations to compare what changed between rounds.
      </p>
    )
  }

  const addedCount = diffLines.filter((d) => d.kind === "added").length
  const removedCount = diffLines.filter((d) => d.kind === "removed").length

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5">
          <span className="text-muted-foreground">Compare</span>
          <select
            aria-label="Compare earlier round"
            value={safeFrom}
            onChange={(e) => setFromIdx(Number(e.target.value))}
            className="h-7 rounded-md border bg-background px-2 text-xs"
          >
            {iterations.map((item, idx) => (
              <option key={item.round} value={idx}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground">→</span>
        <label className="flex items-center gap-1.5">
          <select
            aria-label="Compare later round"
            value={safeTo}
            onChange={(e) => setToIdx(Number(e.target.value))}
            className="h-7 rounded-md border bg-background px-2 text-xs"
          >
            {iterations.map((item, idx) => (
              <option key={item.round} value={idx}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex items-center gap-1.5 font-mono text-[10px]">
          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
            +{addedCount}
          </span>
          <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-destructive">
            -{removedCount}
          </span>
        </div>
      </div>

      <div className="max-h-80 overflow-auto rounded-lg border bg-muted/20 font-mono text-[11px]">
        {diffLines.map((line, idx) => (
          <div
            key={idx}
            className={cn(
              "flex gap-2 whitespace-pre-wrap px-2.5 py-0.5",
              line.kind === "added" && "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
              line.kind === "removed" && "bg-destructive/15 text-destructive line-through opacity-80",
            )}
          >
            <span className="w-3 shrink-0 select-none opacity-60">
              {line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " "}
            </span>
            <span className="min-w-0 flex-1 break-words">{line.text || " "}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
