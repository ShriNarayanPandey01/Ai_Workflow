import { useMemo, useState } from "react"
import { AlertTriangle, GitMerge, Plus, Sparkles, Trash2 } from "lucide-react"
import type { InputBinding, NodeManifest } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  formatSamplePreview,
  pointerSuffix,
  schemasCompatible,
  upsertInputBinding,
  type BindingOptions,
  type MultiSourcePortWarning,
  type SourceBindingOption,
  type TargetBindingOption,
} from "./bindingOptions"

type VisualBindingsMapperProps = {
  options: BindingOptions
  bindings: InputBinding[]
  targetManifest?: NodeManifest
  multiSourceWarnings?: MultiSourcePortWarning[]
  canCombineWithPrompt?: boolean
  onCombineWithMerge?: (portName: string) => void
  onCombineWithPrompt?: (portName: string) => void
  onChange: (bindings: InputBinding[]) => void
}

const friendlyPathLabel = (path: string) => {
  if (!path || path === "/") {
    return "(whole output)"
  }
  const suffix = pointerSuffix(path)
  return suffix.startsWith(".") ? suffix.slice(1) : suffix
}

const sourceOptionValue = (source: SourceBindingOption) => source.id

export const VisualBindingsMapper = ({
  options,
  bindings,
  targetManifest,
  multiSourceWarnings = [],
  canCombineWithPrompt = false,
  onCombineWithMerge,
  onCombineWithPrompt,
  onChange,
}: VisualBindingsMapperProps) => {
  const [customVarNames, setCustomVarNames] = useState<Record<string, string>>({})
  const [customVarSources, setCustomVarSources] = useState<Record<string, string>>({})

  const portGroups = useMemo(() => {
    const order: string[] = []
    const map = new Map<string, TargetBindingOption[]>()
    options.targets.forEach((target) => {
      if (!map.has(target.port)) {
        order.push(target.port)
        map.set(target.port, [])
      }
      map.get(target.port)?.push(target)
    })
    return order.map((portName) => {
      const portDef = targetManifest?.inputs.find((p) => p.name === portName)
      const targets = map.get(portName) ?? []
      const warning = multiSourceWarnings.find((w) => w.portName === portName)
      const sourcesForPort = options.sources.filter((s) => s.targetPort === portName)
      const groupedSources = new Map<string, SourceBindingOption[]>()
      sourcesForPort.forEach((src) => {
        const key = `${src.sourceNodeLabel} · ${src.sourcePort}`
        const list = groupedSources.get(key) ?? []
        list.push(src)
        groupedSources.set(key, list)
      })
      const bindingsForPort = bindings.filter((b) => b.target_port === portName)
      const schemaType =
        typeof portDef?.schema?.type === "string"
          ? portDef.schema.type
          : targets[0]?.type ?? "object"
      return {
        portName,
        portDef,
        targets,
        warning,
        sourcesForPort,
        groupedSources: [...groupedSources.entries()],
        bindingsForPort,
        acceptsCustomFields: schemaType === "object",
      }
    })
  }, [bindings, multiSourceWarnings, options.sources, options.targets, targetManifest])

  const handleSelectSource = (target: TargetBindingOption, sourceId: string) => {
    if (!sourceId) {
      onChange(
        bindings.filter(
          (b) => !(b.target_port === target.port && b.target_path === target.path),
        ),
      )
      return
    }
    const source = options.sources.find((s) => s.id === sourceId)
    if (!source) {
      return
    }
    onChange(
      upsertInputBinding(bindings, {
        target_port: target.port,
        target_path: target.path,
        source_node_id: source.sourceNodeId,
        source_port: source.sourcePort,
        source_path: source.path,
        origin: "user",
      }),
    )
  }

  const handleAddCustomVariable = (portName: string, sourcesForPort: SourceBindingOption[]) => {
    const rawName = (customVarNames[portName] ?? "").trim()
    const cleanName = rawName.replace(/^\/+/, "").replace(/[^A-Za-z0-9_]/g, "_")
    const chosenId = customVarSources[portName] || sourcesForPort[0]?.id
    if (!cleanName || !chosenId) {
      return
    }
    const source = options.sources.find((s) => s.id === chosenId)
    if (!source) {
      return
    }
    onChange(
      upsertInputBinding(bindings, {
        target_port: portName,
        target_path: `/${cleanName}`,
        source_node_id: source.sourceNodeId,
        source_port: source.sourcePort,
        source_path: source.path,
        origin: "user",
      }),
    )
    setCustomVarNames((prev) => ({ ...prev, [portName]: "" }))
  }

  const activeSourceIdFor = (target: TargetBindingOption, match: InputBinding | undefined) => {
    if (!match) {
      return ""
    }
    return (
      options.sources.find(
        (s) =>
          s.targetPort === target.port &&
          s.sourceNodeId === match.source_node_id &&
          s.sourcePort === match.source_port &&
          s.path === match.source_path,
      )?.id ?? ""
    )
  }

  if (portGroups.length === 0) {
    return (
      <div className="rounded-md border border-dashed p-2.5 text-[11px] text-muted-foreground">
        This node has no configurable inputs.
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2.5 border-b pb-3">
      <p className="text-[11px] leading-snug text-muted-foreground">
        Pick which upstream node output fills each input below.
      </p>

      {portGroups.map((group) => {
        const wholeTarget = group.targets.find((t) => t.path === "/")
        const fieldTargets = group.targets.filter((t) => t.path !== "/")
        const customBoundPaths = group.bindingsForPort
          .map((b) => b.target_path)
          .filter(
            (path, idx, arr) =>
              path !== "/" &&
              !fieldTargets.some((t) => t.path === path) &&
              arr.indexOf(path) === idx,
          )

        return (
          <div
            key={group.portName}
            className="flex flex-col gap-2 rounded-lg border bg-muted/15 p-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold">{group.portName}</span>
                  <Badge
                    variant={group.portDef?.required ? "destructive" : "outline"}
                    className="px-1 py-0 text-[9px]"
                  >
                    {group.portDef?.required ? "Required" : "Optional"}
                  </Badge>
                </div>
                {group.portDef?.description ? (
                  <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                    {group.portDef.description}
                  </p>
                ) : null}
              </div>
              {group.bindingsForPort.length > 0 ? (
                <Badge variant="secondary" className="shrink-0 text-[9px]">
                  {group.bindingsForPort.length} mapped
                </Badge>
              ) : null}
            </div>

            {group.warning ? (
              <div className="flex flex-col gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-[10px] text-amber-800 dark:text-amber-200">
                <p className="flex items-start gap-1.5 font-medium leading-snug">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    {group.warning.sources.length} nodes connect to{" "}
                    <strong>{group.portName}</strong> (
                    {group.warning.sources.map((s) => s.sourceNodeLabel).join(", ")}). Currently
                    only the <strong>last node to finish</strong> is used.
                  </span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {onCombineWithMerge ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 border-amber-500/50 bg-background px-2 text-[10px]"
                      onClick={() => onCombineWithMerge(group.portName)}
                    >
                      <GitMerge className="mr-1 size-3" />
                      Insert Merge Step
                    </Button>
                  ) : null}
                  {canCombineWithPrompt && onCombineWithPrompt ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 border-amber-500/50 bg-background px-2 text-[10px]"
                      onClick={() => onCombineWithPrompt(group.portName)}
                    >
                      <Sparkles className="mr-1 size-3" />
                      Combine via Prompt
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {group.sourcesForPort.length === 0 ? (
              <div className="rounded-md border border-dashed bg-background/60 px-2 py-1.5 text-[10px] text-muted-foreground">
                Connect an upstream node to <strong>{group.portName}</strong> on the canvas first.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {/* Whole port mapping row */}
                {wholeTarget ? (
                  <BindingSelectRow
                    label={fieldTargets.length > 0 ? `${group.portName} (whole input)` : group.portName}
                    selectAriaLabel={`Map ${group.portName}`}
                    target={wholeTarget}
                    groupedSources={group.groupedSources}
                    allBindingsForTarget={group.bindingsForPort.filter((b) => b.target_path === "/")}
                    activeValue={activeSourceIdFor(
                      wholeTarget,
                      group.bindingsForPort.find((b) => b.target_path === "/"),
                    )}
                    onSelect={(value) => handleSelectSource(wholeTarget, value)}
                    onRemoveBinding={(binding) =>
                      onChange(bindings.filter((item) => item !== binding))
                    }
                    allSources={options.sources}
                  />
                ) : null}

                {/* Schema sub-field mapping rows */}
                {fieldTargets.map((target) => {
                  const targetBindings = group.bindingsForPort.filter(
                    (b) => b.target_path === target.path,
                  )
                  return (
                    <BindingSelectRow
                      key={target.id}
                      label={friendlyPathLabel(target.path)}
                      selectAriaLabel={`Map ${group.portName}${target.path}`}
                      target={target}
                      groupedSources={group.groupedSources}
                      allBindingsForTarget={targetBindings}
                      activeValue={activeSourceIdFor(target, targetBindings[0])}
                      onSelect={(value) => handleSelectSource(target, value)}
                      onRemoveBinding={(binding) =>
                        onChange(bindings.filter((item) => item !== binding))
                      }
                      allSources={options.sources}
                    />
                  )
                })}

                {/* Existing custom variable rows (not in static schema) */}
                {customBoundPaths.map((path) => {
                  const syntheticTarget: TargetBindingOption = {
                    id: JSON.stringify([group.portName, path]),
                    port: group.portName,
                    path,
                    type: "any",
                    required: false,
                    schema: {},
                    label: `input.${group.portName}${pointerSuffix(path)}`,
                  }
                  const targetBindings = group.bindingsForPort.filter((b) => b.target_path === path)
                  return (
                    <BindingSelectRow
                      key={syntheticTarget.id}
                      label={friendlyPathLabel(path)}
                      selectAriaLabel={`Map ${group.portName}${path}`}
                      target={syntheticTarget}
                      groupedSources={group.groupedSources}
                      allBindingsForTarget={targetBindings}
                      activeValue={activeSourceIdFor(syntheticTarget, targetBindings[0])}
                      onSelect={(value) => handleSelectSource(syntheticTarget, value)}
                      onRemoveBinding={(binding) =>
                        onChange(bindings.filter((item) => item !== binding))
                      }
                      allSources={options.sources}
                      badge="custom"
                    />
                  )
                })}

                {/* Add custom variable mapping row for open object ports */}
                {group.acceptsCustomFields ? (
                  <div className="flex flex-col gap-1 rounded-md border border-dashed bg-background/50 p-1.5">
                    <p className="text-[10px] font-medium text-muted-foreground">
                      Add named variable into <strong>{group.portName}</strong>
                    </p>
                    <div className="flex items-center gap-1">
                      <Input
                        aria-label={`Custom variable name for ${group.portName}`}
                        placeholder="e.g. topic"
                        value={customVarNames[group.portName] ?? ""}
                        onChange={(e) =>
                          setCustomVarNames((prev) => ({ ...prev, [group.portName]: e.target.value }))
                        }
                        className="h-7 w-24 text-[11px]"
                      />
                      <select
                        aria-label={`Custom variable source for ${group.portName}`}
                        value={customVarSources[group.portName] ?? group.sourcesForPort[0]?.id ?? ""}
                        onChange={(e) =>
                          setCustomVarSources((prev) => ({
                            ...prev,
                            [group.portName]: e.target.value,
                          }))
                        }
                        className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-[10px]"
                      >
                        {group.groupedSources.map(([grpTitle, items]) => (
                          <optgroup key={grpTitle} label={grpTitle}>
                            {items.map((src) => (
                              <option key={src.id} value={sourceOptionValue(src)}>
                                {friendlyPathLabel(src.path)}
                                {src.inferred ? " (last run)" : ""}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      <Button
                        type="button"
                        size="icon"
                        variant="secondary"
                        className="size-7 shrink-0"
                        aria-label={`Add variable to ${group.portName}`}
                        onClick={() => handleAddCustomVariable(group.portName, group.sourcesForPort)}
                        disabled={!(customVarNames[group.portName] ?? "").trim()}
                      >
                        <Plus className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

type BindingSelectRowProps = {
  label: string
  selectAriaLabel: string
  target: TargetBindingOption
  groupedSources: Array<[string, SourceBindingOption[]]>
  allBindingsForTarget: InputBinding[]
  allSources: SourceBindingOption[]
  activeValue: string
  badge?: string
  onSelect: (sourceId: string) => void
  onRemoveBinding: (binding: InputBinding) => void
}

const BindingSelectRow = ({
  label,
  selectAriaLabel,
  target,
  groupedSources,
  allBindingsForTarget,
  allSources,
  activeValue,
  badge,
  onSelect,
  onRemoveBinding,
}: BindingSelectRowProps) => {
  const hasMultiple = allBindingsForTarget.length > 1
  const selectedSource = allSources.find((s) => s.id === activeValue)
  const preview = formatSamplePreview(selectedSource?.sampleValue)

  return (
    <div className="flex flex-col gap-1 rounded-md border bg-background/80 p-1.5">
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-[11px] font-medium">{label}</span>
        <div className="flex items-center gap-1">
          {badge ? (
            <Badge variant="outline" className="px-1 py-0 text-[8px]">
              {badge}
            </Badge>
          ) : null}
          <Badge variant="outline" className="px-1 py-0 text-[8px]">
            {target.type}
          </Badge>
        </div>
      </div>

      <select
        aria-label={selectAriaLabel}
        value={activeValue}
        onChange={(e) => onSelect(e.target.value)}
        className={cn(
          "h-8 w-full rounded-md border bg-background px-2 text-[11px] outline-none transition-colors focus:border-primary",
          activeValue ? "border-emerald-500/50" : "border-input text-muted-foreground",
        )}
      >
        <option value="">-- Not mapped --</option>
        {groupedSources.map(([grpTitle, items]) => (
          <optgroup key={grpTitle} label={grpTitle}>
            {items.map((src) => {
              const compatible = schemasCompatible(src.schema, target.schema)
              const sample = formatSamplePreview(src.sampleValue)
              return (
                <option
                  key={src.id}
                  value={sourceOptionValue(src)}
                  disabled={!compatible}
                >
                  {src.sourceNodeLabel} → {friendlyPathLabel(src.path)}
                  {src.inferred ? " (from last run)" : ""}
                  {sample ? ` · ${sample}` : ""}
                  {!compatible ? ` [type mismatch: ${src.type}]` : ""}
                </option>
              )
            })}
          </optgroup>
        ))}
      </select>

      {selectedSource?.inferred || preview ? (
        <div className="flex items-center gap-1.5 text-[9px] text-muted-foreground">
          {selectedSource?.inferred ? (
            <span className="inline-flex items-center gap-0.5 font-medium text-sky-600 dark:text-sky-400">
              <Sparkles className="size-2.5" /> From last run
            </span>
          ) : null}
          {preview ? <span className="truncate font-mono">{preview}</span> : null}
        </div>
      ) : null}

      {hasMultiple ? (
        <div className="mt-0.5 flex flex-col gap-1 border-t pt-1">
          <p className="text-[9px] font-medium text-amber-700 dark:text-amber-300">
            {allBindingsForTarget.length} sources mapped to this same input:
          </p>
          {allBindingsForTarget.map((b, idx) => {
            const matched = allSources.find(
              (s) =>
                s.targetPort === b.target_port &&
                s.sourceNodeId === b.source_node_id &&
                s.sourcePort === b.source_port &&
                s.path === b.source_path,
            )
            return (
              <div
                key={`${b.source_node_id}-${b.source_port}-${b.source_path}-${idx}`}
                className="flex items-center justify-between gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px]"
              >
                <span className="truncate">
                  {matched?.sourceNodeLabel ?? b.source_node_id.slice(0, 8)} →{" "}
                  {friendlyPathLabel(b.source_path)}
                </span>
                <button
                  type="button"
                  aria-label={`Remove duplicate source ${idx + 1}`}
                  onClick={() => onRemoveBinding(b)}
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
