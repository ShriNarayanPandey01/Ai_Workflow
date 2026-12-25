import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, Info, Trash2 } from "lucide-react"
import type { InputBinding, JsonValue, NodeManifest, WorkflowDefinition, WorkflowNode } from "@/api/types"
import { credentialApi, datasetApi } from "@/api/resources"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { ConditionBuilder } from "../conditions/ConditionBuilder"
import { AI_NODE_CAPABILITY, ProviderModelPicker } from "./ProviderModelPicker"
import { PromptDataPills } from "./PromptDataPills"
import { VisualBindingsMapper } from "./VisualBindingsMapper"
import { SchemaForm } from "../inspector/SchemaForm"
import { isGateableAiNodeType } from "@/features/runs/NodeGateDrawer"
import { RichOutputViewer } from "@/features/runs/RichOutputViewer"
import { useUiMode } from "@/lib/uiMode"
import {
  findManifest,
  insertMergeForPort,
  insertPromptTemplateForPort,
} from "../graph"
import { getNodeDisplayLabel, getNodeGuidance, getNodeNote } from "../nodeGuidance"
import { removeEdges, removeNodes, updateNode, useWorkflowEditorStore } from "../workflowEditorStore"
import {
  bindingsToShorthandJson,
  buildBindingOptions,
  detectMultiSourcePorts,
  disambiguatePromptPills,
  ensureUniqueBindingForPill,
  isValidJsonPointer,
  parseBindingJson,
  sameBindingTarget,
  schemasCompatible,
  type PromptDataPill,
} from "./bindingOptions"
import { toast } from "sonner"

export type InspectorTab = "config" | "bindings" | "io"

type NodeInspectorProps = {
  projectId: string
  catalog: NodeManifest[]
  nodeIo?: { input?: JsonValue; output?: JsonValue }
  upstreamOutputs?: Record<string, JsonValue>
  requestedTab?: { tab: InspectorTab; nonce: number } | null
}

export const NodeInspector = ({
  projectId,
  catalog,
  nodeIo,
  upstreamOutputs,
  requestedTab,
}: NodeInspectorProps) => {
  const { isSimple } = useUiMode()
  const [activeTab, setActiveTab] = useState<InspectorTab>("config")
  const templateRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab.tab)
    }
  }, [requestedTab])
  const definition = useWorkflowEditorStore((s) => s.definition)
  const selectedNodeId = useWorkflowEditorStore((s) => s.selectedNodeId)
  const mutate = useWorkflowEditorStore((s) => s.mutate)
  const setSelection = useWorkflowEditorStore((s) => s.setSelection)
  const node = definition?.nodes.find((item) => item.id === selectedNodeId)
  const manifest = node ? findManifest(catalog, node.type) : undefined
  const credentials = useQuery({
    queryKey: ["credentials", projectId],
    queryFn: () => credentialApi.list(projectId),
    enabled: Boolean(projectId),
  })
  const datasets = useQuery({
    queryKey: ["datasets", projectId],
    queryFn: () => datasetApi.list(projectId),
    enabled: Boolean(projectId),
  })

  if (!definition || !node || !manifest) {
    return (
      <aside className="w-80 border-l bg-card p-3 text-xs text-muted-foreground">
        Select a node to configure it.
      </aside>
    )
  }

  const patchNode = (patch: Partial<WorkflowNode>) => {
    mutate((def) => updateNode(def, node.id, patch))
  }

  const connectedEdges = definition.edges.filter(
    (edge) => edge.source_node_id === node.id || edge.target_node_id === node.id,
  )

  const guidance = getNodeGuidance(node.type, manifest)
  const displayLabel = getNodeDisplayLabel(node.type, node.metadata, manifest)
  const currentNote = getNodeNote(node.metadata) ?? ""
  const currentLabelInput = typeof node.metadata?.label === "string" ? node.metadata.label : ""

  const patchMetadata = (key: string, val: string) => {
    const nextMeta: Record<string, JsonValue> = { ...(node.metadata ?? {}) }
    if (val.trim()) {
      nextMeta[key] = val
    } else {
      delete nextMeta[key]
    }
    patchNode({ metadata: nextMeta })
  }

  return (
    <aside className="flex w-80 flex-col border-l bg-card">
      <div className="sticky top-0 flex items-start justify-between gap-2 border-b p-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{displayLabel}</p>
          <p className="truncate font-mono text-[10px] text-muted-foreground">
            {isSimple ? manifest.display_name : `${manifest.display_name} · ${node.id.slice(0, 8)}`}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
          aria-label="Delete node"
          title="Delete node"
          onClick={() => {
            mutate((def) => removeNodes(def, [node.id]))
            setSelection(null, null)
          }}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as InspectorTab)}
        className="flex min-h-0 flex-1 flex-col p-3"
      >
        <TabsList>
          <TabsTrigger value="config">Config</TabsTrigger>
          <TabsTrigger value="bindings">Bindings</TabsTrigger>
          <TabsTrigger value="io">IO</TabsTrigger>
        </TabsList>
        <ScrollArea className="flex-1">
          <TabsContent value="config">
            <div className="mb-3 rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5 text-[11px] leading-relaxed">
              <p className="flex items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-300">
                <Info className="size-3.5 shrink-0" />
                How this node works
              </p>
              <p className="mt-1 text-foreground/90">{guidance.summary}</p>
              {guidance.connectionTip ? (
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  <strong>Wiring tip:</strong> {guidance.connectionTip}
                </p>
              ) : null}
            </div>
            <div className="mb-3 flex flex-col gap-2 rounded-md border bg-muted/15 p-2.5">
              <div className="flex flex-col gap-1">
                <Label htmlFor="node-custom-label">Label</Label>
                <Input
                  id="node-custom-label"
                  aria-label="Node label"
                  placeholder={manifest.display_name}
                  value={currentLabelInput}
                  onChange={(event) => patchMetadata("label", event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="node-custom-note">Note (optional)</Label>
                <Input
                  id="node-custom-note"
                  aria-label="Node note"
                  placeholder="Short note about this step..."
                  value={currentNote}
                  onChange={(event) => patchMetadata("note", event.target.value)}
                />
              </div>
            </div>
            {AI_NODE_CAPABILITY[node.type] ? (
              <ProviderModelPicker
                key={node.id}
                capability={AI_NODE_CAPABILITY[node.type]}
                config={node.config}
                onChange={(config) => patchNode({ config })}
              />
            ) : null}
            {isGateableAiNodeType(node.type) ? (
              <div className="mb-3 flex items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-2">
                <div className="min-w-0">
                  <Label htmlFor="node-sticky-gate" className="text-[11px] font-medium">
                    Pause after this AI step
                  </Label>
                  <p className="text-[10px] text-muted-foreground">
                    Always hold here so you can edit or regenerate before moving on.
                  </p>
                </div>
                <Switch
                  id="node-sticky-gate"
                  checked={Boolean(node.metadata?.pause_after)}
                  onCheckedChange={(checked) => {
                    const nextMeta: Record<string, JsonValue> = { ...(node.metadata ?? {}) }
                    if (checked) {
                      nextMeta.pause_after = true
                    } else {
                      delete nextMeta.pause_after
                    }
                    patchNode({ metadata: nextMeta })
                  }}
                />
              </div>
            ) : null}
            {node.type === "ai.prompt-template@1" ? (
              <div className="mb-3 flex flex-col gap-2">
                <Label htmlFor="prompt-template-editor">template *</Label>
                <Textarea
                  ref={templateRef}
                  id="prompt-template-editor"
                  aria-label="Prompt template"
                  className="min-h-24 font-mono text-xs"
                  placeholder="Write your prompt using {{variable}} placeholders..."
                  value={typeof node.config.template === "string" ? node.config.template : ""}
                  onChange={(event) => patchNode({ config: { ...node.config, template: event.target.value } })}
                />
                <PromptDataPills
                  pills={disambiguatePromptPills(buildBindingOptions(definition, catalog, node.id, upstreamOutputs))}
                  template={typeof node.config.template === "string" ? node.config.template : ""}
                  onInsert={(pill: PromptDataPill) => {
                    const current = typeof node.config.template === "string" ? node.config.template : ""
                    const token = `{{${pill.name}}}`
                    const el = templateRef.current
                    const nextTemplate =
                      el && document.activeElement === el
                        ? current.slice(0, el.selectionStart) + token + current.slice(el.selectionEnd)
                        : current
                          ? `${current}${current.endsWith(" ") || current.endsWith("\n") ? "" : " "}${token}`
                          : token
                    const existingReq = Array.isArray(node.config.required_variables)
                      ? node.config.required_variables.filter((v): v is string => typeof v === "string")
                      : []
                    const nextReq =
                      pill.scalar && !existingReq.includes(pill.name)
                        ? [...existingReq, pill.name]
                        : existingReq
                    const nextBindings = ensureUniqueBindingForPill(
                      node.input_bindings ?? [],
                      "variables",
                      pill,
                    )
                    patchNode({
                      config: {
                        ...node.config,
                        template: nextTemplate,
                        required_variables: nextReq,
                      },
                      input_bindings: nextBindings,
                    })
                  }}
                />
              </div>
            ) : null}
            <SchemaForm
              schema={manifest.config_schema}
              value={node.config}
              onChange={(config) => patchNode({ config })}
              omitKeys={[
                ...(AI_NODE_CAPABILITY[node.type] ? ["provider", "model", "base_url"] : []),
                ...(node.type === "ai.prompt-template@1" ? ["template"] : []),
                ...(isSimple ? ["timeout_seconds", "max_output_tokens", "response_format", "base_url"] : []),
              ]}
            />
            {node.type === "control.condition@1" ? (
              <div className="mt-3">
                <Label>Condition</Label>
                <ConditionBuilder
                  value={(node.config.condition as never) ?? null}
                  onChange={(condition) => patchNode({ config: { ...node.config, condition: condition as never } })}
                />
              </div>
            ) : null}
            {manifest.credential_slots?.map((slot) => (
              <div key={slot.name} className="mt-3 flex flex-col gap-1">
                <Label>{slot.name}</Label>
                <Select
                  value={node.credential_refs?.[slot.name] ?? ""}
                  onValueChange={(value) =>
                    patchNode({ credential_refs: { ...node.credential_refs, [slot.name]: value } })
                  }
                >
                  <SelectTrigger aria-label={slot.name}>
                    <SelectValue
                      placeholder={
                        slot.required
                          ? "Select credential"
                          : "Use server default (.env)"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {credentials.data
                        ?.filter((item) => item.type === slot.credential_type)
                        .map((item) => (
                          <SelectItem key={item.credentialId} value={item.credentialId}>
                            {item.name} · {item.maskedHint}
                          </SelectItem>
                        ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            ))}
            {manifest.resource_slots?.map((slot) => (
              <div key={slot.name} className="mt-3 flex flex-col gap-1">
                <Label>{slot.name}</Label>
                <Select
                  value={node.resource_refs?.[slot.name] ?? ""}
                  onValueChange={(value) =>
                    patchNode({ resource_refs: { ...node.resource_refs, [slot.name]: value } })
                  }
                >
                  <SelectTrigger aria-label={slot.name}>
                    <SelectValue placeholder="Select dataset" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {datasets.data?.map((item) => (
                        <SelectItem key={item.datasetId} value={item.datasetId}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            ))}
          </TabsContent>
          <TabsContent value="bindings">
            <BindingsTable
              key={node.id}
              definition={definition}
              catalog={catalog}
              node={node}
              bindings={node.input_bindings ?? []}
              upstreamOutputs={upstreamOutputs}
              onChange={(input_bindings) => patchNode({ input_bindings })}
              onCombineWithMerge={(portName) => {
                const res = insertMergeForPort(definition, catalog, node.id, portName)
                if (!res) return
                mutate(() => res.definition)
                toast.success(`Inserted Merge step (${res.keys.join(", ")})`, {
                  action: { label: "Undo", onClick: () => useWorkflowEditorStore.getState().undo() },
                })
              }}
              onCombineWithPrompt={(portName) => {
                const res = insertPromptTemplateForPort(definition, catalog, node.id, portName)
                if (!res) return
                mutate(() => res.definition)
                setSelection(res.insertedNodeId, null)
                toast.success(`Combined ${res.keys.length} inputs in Prompt Template`, {
                  description: `Edit template variables: ${res.keys.map((k) => `{{${k}}}`).join(", ")}`,
                  action: { label: "Undo", onClick: () => useWorkflowEditorStore.getState().undo() },
                })
              }}
            />
            <div className="mt-2 flex flex-col gap-1.5 border-t pt-3">
              <div className="flex items-center justify-between">
                <Label>Connected edges</Label>
                <Badge variant="secondary">{connectedEdges.length}</Badge>
              </div>
              {connectedEdges.length === 0 ? (
                <p className="text-xs text-muted-foreground">No connected edges.</p>
              ) : (
                connectedEdges.map((edge) => {
                  const isOutgoing = edge.source_node_id === node.id
                  const peerId = isOutgoing ? edge.target_node_id : edge.source_node_id
                  const peerNode = definition.nodes.find((item) => item.id === peerId)
                  const peerName = (peerNode ? findManifest(catalog, peerNode.type)?.display_name : undefined) ?? peerId.slice(0, 8)
                  return (
                    <div key={edge.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5">
                      <span className="min-w-0 truncate font-mono text-[10px]">
                        {isOutgoing ? `${edge.source_port} → ${peerName}.${edge.target_port}` : `${peerName}.${edge.source_port} → ${edge.target_port}`}
                      </span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-6 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`Remove edge ${edge.id}`}
                        title="Remove edge"
                        onClick={() => mutate((def) => removeEdges(def, [edge.id]))}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  )
                })
              )}
            </div>
          </TabsContent>
          <TabsContent value="io" className="space-y-3">
            <div>
              <Label className="mb-1.5 block">Input</Label>
              <RichOutputViewer
                value={nodeIo?.input}
                emptyText="No input recorded yet."
                showJsonTab={!isSimple}
                compact
              />
            </div>
            <div>
              <Label className="mb-1.5 block">Output</Label>
              <RichOutputViewer
                value={nodeIo?.output}
                emptyText="Run the workflow to see this step's output."
                showJsonTab={!isSimple}
                compact
              />
            </div>
          </TabsContent>
        </ScrollArea>
      </Tabs>
    </aside>
  )
}

export const BindingsTable = ({
  definition,
  catalog,
  node,
  bindings,
  upstreamOutputs,
  onChange,
  onCombineWithMerge,
  onCombineWithPrompt,
}: {
  definition: WorkflowDefinition
  catalog: NodeManifest[]
  node: WorkflowNode
  bindings: InputBinding[]
  upstreamOutputs?: Record<string, JsonValue>
  onChange: (bindings: InputBinding[]) => void
  onCombineWithMerge?: (portName: string) => void
  onCombineWithPrompt?: (portName: string) => void
}) => {
  const { isSimple } = useUiMode()
  const options = useMemo(
    () => buildBindingOptions(definition, catalog, node.id, upstreamOutputs),
    [catalog, definition, node.id, upstreamOutputs],
  )
  const targetManifest = useMemo(() => findManifest(catalog, node.type), [catalog, node.type])
  const multiSourceWarnings = useMemo(
    () => detectMultiSourcePorts(definition, catalog, node.id),
    [catalog, definition, node.id],
  )
  const canCombineWithPrompt = node.type === "ai.chat-model@1" || node.type === "ai.agent@1"
  const [editorMode, setEditorMode] = useState<"visual" | "json">("visual")
  const [showSchemaRef, setShowSchemaRef] = useState(false)
  const effectiveEditorMode = isSimple ? "visual" : editorMode

  // JSON editor state
  const shorthandJson = useMemo(
    () => JSON.stringify(bindingsToShorthandJson(bindings, options), null, 2),
    [bindings, options],
  )
  const [jsonText, setJsonText] = useState(shorthandJson)
  const [jsonErrors, setJsonErrors] = useState<string[]>([])

  const handleApplyJson = () => {
    const result = parseBindingJson(jsonText, options)
    if (result.errors.length > 0) {
      setJsonErrors(result.errors)
      toast.error("Invalid JSON bindings")
      return
    }
    setJsonErrors([])
    onChange(result.bindings)
    toast.success("Applied JSON bindings")
  }

  return (
    <div className="flex flex-col gap-3 pb-3">
      {/* Mode switcher (Pro mode only) */}
      {!isSimple ? (
        <div className="flex items-center justify-between gap-1 rounded-md border bg-muted/40 p-1">
          <Button
            type="button"
            size="sm"
            variant={editorMode === "visual" ? "secondary" : "ghost"}
            className="h-7 flex-1 text-xs"
            onClick={() => {
              setEditorMode("visual")
              setJsonErrors([])
            }}
          >
            Visual Mapper
          </Button>
          <Button
            type="button"
            size="sm"
            variant={editorMode === "json" ? "secondary" : "ghost"}
            className="h-7 flex-1 text-xs"
            onClick={() => {
              setEditorMode("json")
              setJsonText(JSON.stringify(bindingsToShorthandJson(bindings, options), null, 2))
              setJsonErrors([])
            }}
          >
            Advanced JSON
          </Button>
        </div>
      ) : null}

      {/* Collapsible Schemas Reference for all upstream & downstream ports (Pro mode only) */}
      {!isSimple ? (
        <div className="rounded-md border bg-muted/20 p-2">
        <button
          type="button"
          className="flex w-full items-center justify-between text-[11px] font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setShowSchemaRef((prev) => !prev)}
        >
          <span>Available Node Schemas ({options.sources.length} output fields)</span>
          <span>{showSchemaRef ? "Hide" : "Show"}</span>
        </button>
        {showSchemaRef && (
          <div className="mt-2 flex flex-col gap-2 border-t pt-2 text-[10px]">
            <div>
              <p className="font-semibold text-foreground">Connected Upstream Outputs:</p>
              {options.sources.length === 0 ? (
                <p className="italic text-muted-foreground">No upstream nodes connected.</p>
              ) : (
                <ul className="mt-1 flex flex-col gap-1">
                  {options.sources.map((s) => (
                    <li key={s.id} className="rounded border bg-card p-1">
                      <span className="font-mono font-medium text-foreground">{s.label}</span>
                      <div className="flex items-center gap-1.5 text-muted-foreground">
                        <Badge variant="outline" className="text-[9px] px-1 py-0">{s.type}</Badge>
                        <span>to target port <strong>{s.targetPort}</strong></span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <p className="font-semibold text-foreground">Target Inputs for this Node:</p>
              <ul className="mt-1 flex flex-col gap-1">
                {options.targets.map((t) => (
                  <li key={t.id} className="rounded border bg-card p-1">
                    <span className="font-mono font-medium text-foreground">{t.label}</span>
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <Badge variant="outline" className="text-[9px] px-1 py-0">{t.type}</Badge>
                      {t.required && <Badge variant="destructive" className="text-[9px] px-1 py-0">Required</Badge>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
      ) : null}

      {effectiveEditorMode === "json" ? (
        /* JSON Editor Mode */
        <div className="flex flex-col gap-2 border-b pb-3">
          <div className="flex items-center justify-between">
            <Label htmlFor="json-binding-editor">Bindings JSON</Label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 text-[10px]"
              onClick={() => {
                setJsonText(JSON.stringify(bindingsToShorthandJson(bindings, options), null, 2))
                setJsonErrors([])
              }}
            >
              Reset
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground">
            Bind input to output in JSON format, e.g. <code className="font-mono bg-muted px-1">{"{ \"input.prompt\": \"output.text\" }"}</code>
          </p>
          <Textarea
            id="json-binding-editor"
            aria-label="Bindings JSON Editor"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            className="min-h-[140px] font-mono text-[11px]"
            placeholder={'{\n  "input.prompt": "output.text"\n}'}
          />
          {jsonErrors.length > 0 && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-[11px] text-destructive">
              <p className="font-semibold">Binding Errors:</p>
              <ul className="list-inside list-disc">
                {jsonErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}
          <Button size="sm" onClick={handleApplyJson} className="gap-1.5">
            Apply JSON Bindings
          </Button>
        </div>
      ) : (
        <VisualBindingsMapper
          options={options}
          bindings={bindings}
          targetManifest={targetManifest}
          multiSourceWarnings={multiSourceWarnings}
          canCombineWithPrompt={canCombineWithPrompt}
          onCombineWithMerge={onCombineWithMerge}
          onCombineWithPrompt={onCombineWithPrompt}
          onChange={onChange}
        />
      )}

      {/* Saved Mappings List */}
      <div className="flex items-center justify-between">
        <Label>Saved mappings</Label>
        <Badge variant="secondary">{bindings.length}</Badge>
      </div>
      {bindings.length === 0 ? <p className="text-xs text-muted-foreground">No explicit mappings.</p> : null}
      {bindings.map((binding, index) => {
        const target = options.targets.find(
          (option) => option.port === binding.target_port && option.path === binding.target_path,
        )
        const source = options.sources.find(
          (option) =>
            option.targetPort === binding.target_port &&
            option.sourceNodeId === binding.source_node_id &&
            option.sourcePort === binding.source_port &&
            option.path === binding.source_path,
        )
        const duplicate = bindings.findIndex((item) => sameBindingTarget(item, binding)) !== index
        const validPointers = isValidJsonPointer(binding.target_path) && isValidJsonPointer(binding.source_path)
        const compatible = target && source ? schemasCompatible(source.schema, target.schema) : false
        const sourceNode = definition.nodes.find((item) => item.id === binding.source_node_id)
        const sourceManifest = sourceNode ? findManifest(catalog, sourceNode.type) : undefined
        const targetLabel = target?.label ?? `input.${binding.target_port}${binding.target_path === "/" ? "" : binding.target_path}`
        const sourceLabel =
          source?.label ??
          `${sourceManifest?.display_name ?? binding.source_node_id}.output.${binding.source_port}${binding.source_path === "/" ? "" : binding.source_path}`

        return (
          <div
            key={`${binding.target_port}-${binding.target_path}-${binding.source_node_id}-${binding.source_port}-${binding.source_path}-${index}`}
            className="rounded-md border p-2"
          >
            <div className="mb-1.5 flex items-start justify-between gap-2">
              <div className="flex flex-wrap gap-1">
                <Badge variant="outline">
                  {binding.origin === "default" ? "Auto" : binding.origin === "user" ? "Manual" : "Pass-through"}
                </Badge>
                {!validPointers ? <Badge variant="destructive">Invalid pointer</Badge> : null}
                {validPointers && (!target || !source) ? <Badge variant="destructive">Unresolved</Badge> : null}
                {validPointers && target && source && !compatible ? (
                  <Badge variant="destructive">Incompatible</Badge>
                ) : null}
                {duplicate ? <Badge variant="destructive">Duplicate target</Badge> : null}
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="-mr-1 -mt-1 size-7"
                aria-label={`Remove mapping ${index + 1}`}
                title="Remove mapping"
                onClick={() => onChange(bindings.filter((_, itemIndex) => itemIndex !== index))}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
            <p className="break-all font-mono text-[11px] font-medium">{targetLabel}</p>
            <div className="mt-1 flex items-start gap-1 text-muted-foreground">
              <ArrowLeft className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              <p className="break-all font-mono text-[10px]">{sourceLabel}</p>
            </div>
          </div>
        )
      })}
    </div>
  )
}
