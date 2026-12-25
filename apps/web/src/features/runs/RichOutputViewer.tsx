import { useMemo, useState, type ReactNode } from "react"
import { Check, Copy, Maximize2 } from "lucide-react"
import type { JsonValue } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

type RichOutputViewerProps = {
  value: JsonValue | undefined
  emptyText?: string
  defaultTab?: "preview" | "json"
  showJsonTab?: boolean
  compact?: boolean
}

type ExtractedImage = {
  src: string
  caption?: string
}

const isSafeImageUrl = (value: string) =>
  /^https?:\/\//i.test(value) ||
  /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/i.test(value)

const collectImages = (value: JsonValue | undefined, out: ExtractedImage[], depth = 0, label?: string) => {
  if (depth > 5 || value === undefined || value === null || out.length >= 24) {
    return
  }
  if (typeof value === "string") {
    if (isSafeImageUrl(value) && (value.startsWith("data:image/") || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(value))) {
      if (!out.some((item) => item.src === value)) {
        out.push({ src: value, caption: label })
      }
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectImages(item, out, depth + 1, label ? `${label} #${index + 1}` : `Frame ${index + 1}`))
    return
  }
  const obj = value as Record<string, JsonValue>
  const caption =
    typeof obj.prompt === "string"
      ? obj.prompt.slice(0, 80)
      : typeof obj.title === "string"
        ? obj.title
        : label

  for (const key of ["data_url", "image_url", "url"]) {
    const candidate = obj[key]
    if (typeof candidate === "string" && isSafeImageUrl(candidate)) {
      if (!out.some((item) => item.src === candidate)) {
        out.push({ src: candidate, caption })
      }
      return
    }
  }
  if (typeof obj.b64_json === "string" && obj.b64_json.length > 0) {
    const mime = typeof obj.mime_type === "string" ? obj.mime_type : "image/png"
    const src = `data:${mime};base64,${obj.b64_json}`
    if (!out.some((item) => item.src === src)) {
      out.push({ src, caption })
    }
    return
  }
  Object.entries(obj).forEach(([key, child]) => {
    collectImages(child, out, depth + 1, key === "successes" || key === "images" || key === "storyboard_images" ? "Frame" : key)
  })
}

const renderInline = (text: string): ReactNode[] => {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
          {part.slice(1, -1)}
        </code>
      )
    }
    return part
  })
}

/** Safe, dependency-free Markdown-lite renderer using React elements only. */
const MarkdownText = ({ text }: { text: string }) => {
  const lines = text.split(/\r?\n/)
  const blocks: ReactNode[] = []
  let listItems: string[] = []
  let listOrdered = false

  const flushList = (keyBase: number) => {
    if (listItems.length === 0) {
      return
    }
    const items = listItems.map((item, i) => (
      <li key={i} className="leading-relaxed">
        {renderInline(item)}
      </li>
    ))
    blocks.push(
      listOrdered ? (
        <ol key={`ol-${keyBase}`} className="ml-4 list-decimal space-y-1 text-xs">
          {items}
        </ol>
      ) : (
        <ul key={`ul-${keyBase}`} className="ml-4 list-disc space-y-1 text-xs">
          {items}
        </ul>
      ),
    )
    listItems = []
  }

  lines.forEach((rawLine, index) => {
    const line = rawLine.trimEnd()
    const trimmed = line.trim()
    if (!trimmed) {
      flushList(index)
      return
    }
    const headingMatch = /^(#{1,3})\s+(.*)$/.exec(trimmed)
    if (headingMatch) {
      flushList(index)
      const level = headingMatch[1].length
      const content = renderInline(headingMatch[2])
      if (level === 1) {
        blocks.push(
          <h3 key={`h-${index}`} className="text-sm font-bold tracking-tight">
            {content}
          </h3>,
        )
      } else if (level === 2) {
        blocks.push(
          <h4 key={`h-${index}`} className="text-xs font-bold tracking-tight">
            {content}
          </h4>,
        )
      } else {
        blocks.push(
          <h5 key={`h-${index}`} className="text-xs font-semibold">
            {content}
          </h5>,
        )
      }
      return
    }
    const bulletMatch = /^[-*]\s+(.*)$/.exec(trimmed)
    if (bulletMatch) {
      if (listOrdered) flushList(index)
      listOrdered = false
      listItems.push(bulletMatch[1])
      return
    }
    const numMatch = /^\d+\.\s+(.*)$/.exec(trimmed)
    if (numMatch) {
      if (!listOrdered) flushList(index)
      listOrdered = true
      listItems.push(numMatch[1])
      return
    }
    flushList(index)
    blocks.push(
      <p key={`p-${index}`} className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">
        {renderInline(trimmed)}
      </p>,
    )
  })
  flushList(lines.length)

  return <div className="flex flex-col gap-2">{blocks}</div>
}

const isLongText = (v: JsonValue) => typeof v === "string" && (v.includes("\n") || v.length > 60)

const friendlyKey = (key: string) =>
  key.replaceAll("_", " ").replace(/\b\w/g, (ch) => ch.toUpperCase())

const ValuePreview = ({ value, depth = 0 }: { value: JsonValue; depth?: number }) => {
  if (value === null || value === undefined) {
    return <span className="italic text-muted-foreground">None</span>
  }
  if (typeof value === "boolean") {
    return (
      <span className={value ? "font-medium text-emerald-600 dark:text-emerald-400" : "font-medium text-muted-foreground"}>
        {value ? "Yes" : "No"}
      </span>
    )
  }
  if (typeof value === "number") {
    return <span className="font-mono text-xs">{value}</span>
  }
  if (typeof value === "string") {
    if (isSafeImageUrl(value) && (value.startsWith("data:image/") || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(value))) {
      return (
        <span className="text-[10px] text-muted-foreground">Rendered in storyboard grid above</span>
      )
    }
    return isLongText(value) ? (
      <MarkdownText text={value} />
    ) : (
      <span className="text-xs text-foreground/90">{value || <em className="text-muted-foreground">(empty)</em>}</span>
    )
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="text-xs italic text-muted-foreground">Empty list</span>
    }
    if (depth >= 2) {
      return <span className="font-mono text-[10px] text-muted-foreground">[{value.length} items]</span>
    }
    return (
      <div className="flex flex-col gap-1.5">
        {value.slice(0, 12).map((item, idx) => (
          <div key={idx} className="rounded-md border bg-background/70 p-2">
            <ValuePreview value={item} depth={depth + 1} />
          </div>
        ))}
        {value.length > 12 ? (
          <span className="text-[10px] text-muted-foreground">…and {value.length - 12} more items</span>
        ) : null}
      </div>
    )
  }
  const entries = Object.entries(value).filter(([k]) => !["usage", "b64_json", "data_url"].includes(k))
  if (entries.length === 0) {
    return <span className="text-xs italic text-muted-foreground">Empty object</span>
  }
  if (depth >= 3) {
    return <span className="font-mono text-[10px] text-muted-foreground">{`{${entries.length} fields}`}</span>
  }
  return (
    <div className="flex flex-col gap-2">
      {entries.map(([key, child]) => (
        <div key={key} className="flex flex-col gap-1 rounded-md border bg-muted/15 p-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {friendlyKey(key)}
          </span>
          <ValuePreview value={child} depth={depth + 1} />
        </div>
      ))}
    </div>
  )
}

export const RichOutputViewer = ({
  value,
  emptyText = "No output recorded yet.",
  defaultTab = "preview",
  showJsonTab = true,
  compact = false,
}: RichOutputViewerProps) => {
  const [copied, setCopied] = useState(false)
  const [zoomed, setZoomed] = useState<ExtractedImage | null>(null)

  const images = useMemo(() => {
    const found: ExtractedImage[] = []
    collectImages(value, found)
    return found
  }, [value])

  const jsonText = useMemo(() => JSON.stringify(value ?? null, null, 2), [value])

  const copyText = useMemo(() => {
    if (typeof value === "string") return value
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (typeof value.text === "string") return value.text
      const response = value.response
      if (response && typeof response === "object" && !Array.isArray(response) && typeof response.text === "string") {
        return response.text
      }
    }
    return jsonText
  }, [jsonText, value])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* ignore clipboard denial */
    }
  }

  if (value === undefined || value === null) {
    return <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">{emptyText}</p>
  }

  const previewBody = (
    <div className="flex flex-col gap-3">
      {images.length > 0 ? (
        <div className={compact ? "grid grid-cols-1 gap-2" : "grid grid-cols-2 gap-2.5 sm:grid-cols-3"}>
          {images.map((img, idx) => (
            <button
              key={`${img.src.slice(0, 40)}-${idx}`}
              type="button"
              onClick={() => setZoomed(img)}
              className="group relative overflow-hidden rounded-lg border bg-muted/30 text-left transition-all hover:border-primary/60 hover:shadow-md"
              aria-label={`Zoom image ${idx + 1}`}
            >
              <img
                src={img.src}
                alt={img.caption ?? `Generated image ${idx + 1}`}
                className="aspect-video w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
              />
              <span className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
                <Maximize2 className="size-3" />
              </span>
              {img.caption ? (
                <p className="line-clamp-2 px-2 py-1.5 text-[10px] text-muted-foreground">{img.caption}</p>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      <ValuePreview value={value} />
    </div>
  )

  return (
    <div className="flex flex-col gap-2">
      {showJsonTab ? (
        <Tabs defaultValue={defaultTab} className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <TabsList className="h-7">
              <TabsTrigger value="preview" className="h-6 px-2.5 text-[11px]">
                Preview
              </TabsTrigger>
              <TabsTrigger value="json" className="h-6 px-2.5 text-[11px]">
                Raw JSON
              </TabsTrigger>
            </TabsList>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => void handleCopy()}>
              {copied ? <Check className="mr-1 size-3 text-emerald-500" /> : <Copy className="mr-1 size-3" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <TabsContent value="preview" className="mt-0">
            {previewBody}
          </TabsContent>
          <TabsContent value="json" className="mt-0">
            <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed">
              {jsonText}
            </pre>
          </TabsContent>
        </Tabs>
      ) : (
        previewBody
      )}

      <Dialog open={Boolean(zoomed)} onOpenChange={(open) => !open && setZoomed(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="text-sm">{zoomed?.caption ?? "Image preview"}</DialogTitle>
          </DialogHeader>
          {zoomed ? (
            <img src={zoomed.src} alt={zoomed.caption ?? "Preview"} className="max-h-[70vh] w-full rounded-lg object-contain" />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
