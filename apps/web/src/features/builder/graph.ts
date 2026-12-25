import type { InputBinding, JsonValue, NodeManifest, PortDefinition, WorkflowDefinition, WorkflowEdge, WorkflowNode } from "@/api/types"

export const cloneDefinition = (definition: WorkflowDefinition): WorkflowDefinition => {
  return structuredClone(definition)
}

export const findManifest = (catalog: NodeManifest[], type: string) => {
  return catalog.find((item) => item.type === type)
}

export const portSchemaType = (port?: PortDefinition) => {
  const schema = port?.schema
  if (!schema) {
    return "any"
  }
  const type = schema.type
  return typeof type === "string" ? type : "object"
}

export const portsCompatible = (source?: PortDefinition, target?: PortDefinition) => {
  if (!source || !target) {
    return false
  }
  if (source.direction !== "output" || target.direction !== "input") {
    return false
  }
  const sourceType = portSchemaType(source)
  const targetType = portSchemaType(target)
  if (sourceType === "any" || targetType === "any") {
    return true
  }
  if (sourceType === targetType) {
    return true
  }
  return sourceType === "object"
}

export const defaultBindingsForEdge = (
  catalog: NodeManifest[],
  source: WorkflowNode,
  target: WorkflowNode,
  sourcePort: string,
  targetPort: string,
): InputBinding[] => {
  const targetManifest = findManifest(catalog, target.type)
  const input = targetManifest?.inputs.find((port) => port.name === targetPort)
  if (!input) {
    return []
  }
  const match = input.default_bindings?.find((binding) => binding.match.source_ports.includes(sourcePort))
  if (match) {
    const sourcePath = match.match.source_paths[0] ?? "/"
    return [
      {
        target_port: targetPort,
        target_path: match.target_path,
        source_node_id: source.id,
        source_port: sourcePort,
        source_path: sourcePath,
        origin: "default",
      },
    ]
  }
  return [
    {
      target_port: targetPort,
      target_path: "/",
      source_node_id: source.id,
      source_port: sourcePort,
      source_path: "/",
      origin: "pass_through",
    },
  ]
}

export const applyEdgeBindings = (
  definition: WorkflowDefinition,
  catalog: NodeManifest[],
  edge: WorkflowEdge,
): WorkflowDefinition => {
  const next = cloneDefinition(definition)
  const source = next.nodes.find((node) => node.id === edge.source_node_id)
  const target = next.nodes.find((node) => node.id === edge.target_node_id)
  if (!source || !target) {
    return next
  }
  const created = defaultBindingsForEdge(catalog, source, target, edge.source_port, edge.target_port)
  const existing = target.input_bindings ?? []
  const merged = [
    ...existing.filter(
      (binding) =>
        !(binding.target_port === edge.target_port && binding.source_node_id === edge.source_node_id),
    ),
    ...created,
  ]
  target.input_bindings = merged
  return next
}

export const newNode = (
  type: string,
  position: { x: number; y: number },
  manifest?: NodeManifest,
): WorkflowNode => {
  const properties = manifest?.config_schema.properties
  const config: Record<string, JsonValue> = {}
  if (properties && typeof properties === "object" && !Array.isArray(properties)) {
    for (const [key, field] of Object.entries(properties)) {
      if (field && typeof field === "object" && !Array.isArray(field) && "default" in field) {
        const defaultValue = field.default
        if (defaultValue !== undefined) config[key] = defaultValue
      }
    }
  }
  return {
    id: crypto.randomUUID(),
    type,
    position,
    config,
    credential_refs: {},
    resource_refs: {},
    input_bindings: [],
  }
}

export const slugifyKey = (label: string, fallback: string) => {
  const normalized = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  if (!normalized) {
    return fallback
  }
  return /^[a-z_]/.test(normalized) ? normalized : `n_${normalized}`
}

const uniqueKey = (base: string, used: Set<string>) => {
  let candidate = base
  let index = 2
  while (used.has(candidate)) {
    candidate = `${base}_${index}`
    index += 1
  }
  used.add(candidate)
  return candidate
}

const sourceDisplayName = (node: WorkflowNode, catalog: NodeManifest[]) => {
  const custom = typeof node.metadata?.label === "string" ? node.metadata.label.trim() : ""
  if (custom) {
    return custom
  }
  return findManifest(catalog, node.type)?.display_name ?? node.type
}

const preferredScalarSourcePath = (
  catalog: NodeManifest[],
  sourceNode: WorkflowNode,
  sourcePortName: string,
): string => {
  const manifest = findManifest(catalog, sourceNode.type)
  const port = manifest?.outputs.find((p) => p.name === sourcePortName)
  const props = port?.schema?.properties
  if (props && typeof props === "object" && !Array.isArray(props)) {
    const textProp = (props as Record<string, JsonValue>).text
    if (textProp && typeof textProp === "object" && !Array.isArray(textProp) && textProp.type === "string") {
      return "/text"
    }
  }
  return "/"
}

export type CombineResult = {
  definition: WorkflowDefinition
  insertedNodeId: string
  keys: string[]
}

/**
 * Inserts one or more balanced `control.merge@1` nodes upstream of `(targetNodeId, targetPort)`
 * so multiple incoming edges combine into distinct object keys without backend changes.
 */
export const insertMergeForPort = (
  definition: WorkflowDefinition,
  catalog: NodeManifest[],
  targetNodeId: string,
  targetPort: string,
  options?: { extractScalarText?: boolean; labelPrefix?: string },
): CombineResult | null => {
  const targetNode = definition.nodes.find((n) => n.id === targetNodeId)
  if (!targetNode) {
    return null
  }
  const incoming = definition.edges.filter(
    (e) => e.target_node_id === targetNodeId && e.target_port === targetPort,
  )
  if (incoming.length < 2) {
    return null
  }

  const next = cloneDefinition(definition)
  const mergeManifest = findManifest(catalog, "control.merge@1")
  const usedKeys = new Set<string>()
  const edgeIdsToRemove = new Set(incoming.map((e) => e.id))

  const sources = incoming.map((edge, idx) => {
    const srcNode = next.nodes.find((n) => n.id === edge.source_node_id)
    const rawLabel = srcNode ? sourceDisplayName(srcNode, catalog) : `source_${idx + 1}`
    const key = uniqueKey(slugifyKey(rawLabel, `source_${idx + 1}`), usedKeys)
    const sourcePath =
      options?.extractScalarText && srcNode
        ? preferredScalarSourcePath(catalog, srcNode, edge.source_port)
        : "/"
    return { edge, key, sourcePath }
  })

  // Remove old conflicting edges and bindings pointing at this target port from those edges.
  const removedKeys = new Set(
    incoming.map((e) => `${e.source_node_id}|${e.source_port}|${e.target_port}`),
  )
  next.edges = next.edges.filter((e) => !edgeIdsToRemove.has(e.id))
  const nextTarget = next.nodes.find((n) => n.id === targetNodeId)
  if (nextTarget && nextTarget.input_bindings) {
    nextTarget.input_bindings = nextTarget.input_bindings.filter(
      (b) => !removedKeys.has(`${b.source_node_id}|${b.source_port}|${b.target_port}`),
    )
  }

  const baseX = targetNode.position.x - 260
  const baseY = targetNode.position.y
  const labelPrefix = options?.labelPrefix ?? "Combine Inputs"

  // Build left-fold chain of 2-input control.merge@1 nodes.
  let prevNodeId = sources[0].edge.source_node_id
  let prevPort = sources[0].edge.source_port
  let prevSourcePath = sources[0].sourcePath
  let prevIsSyntheticMerge = false
  let lastMergeId = ""

  for (let i = 1; i < sources.length; i += 1) {
    const right = sources[i]
    const mergeId = crypto.randomUUID()
    const isFinal = i === sources.length - 1
    const mappings: JsonValue[] = prevIsSyntheticMerge
      ? [
          { source_port: "branch_a", source_path: "/", target_path: "/" },
          { source_port: "branch_b", source_path: right.sourcePath, target_path: `/${right.key}` },
        ]
      : [
          { source_port: "branch_a", source_path: prevSourcePath, target_path: `/${sources[0].key}` },
          { source_port: "branch_b", source_path: right.sourcePath, target_path: `/${right.key}` },
        ]

    const mergeNode: WorkflowNode = {
      ...newNode(
        "control.merge@1",
        {
          x: baseX - (sources.length - 1 - i) * 240,
          y: baseY + (i - 1) * 40,
        },
        mergeManifest,
      ),
      id: mergeId,
      metadata: {
        label: sources.length === 2 || isFinal ? labelPrefix : `${labelPrefix} (${i})`,
      },
      config: {
        on_conflict: "reject",
        mappings,
      },
      input_bindings: [
        {
          target_port: "branch_a",
          target_path: "/",
          source_node_id: prevNodeId,
          source_port: prevPort,
          source_path: "/",
          origin: "user",
        },
        {
          target_port: "branch_b",
          target_path: "/",
          source_node_id: right.edge.source_node_id,
          source_port: right.edge.source_port,
          source_path: "/",
          origin: "user",
        },
      ],
    }

    next.nodes.push(mergeNode)
    next.edges.push(
      {
        id: crypto.randomUUID(),
        source_node_id: prevNodeId,
        source_port: prevPort,
        target_node_id: mergeId,
        target_port: "branch_a",
      },
      {
        id: crypto.randomUUID(),
        source_node_id: right.edge.source_node_id,
        source_port: right.edge.source_port,
        target_node_id: mergeId,
        target_port: "branch_b",
      },
    )

    prevNodeId = mergeId
    prevPort = "value"
    prevSourcePath = "/"
    prevIsSyntheticMerge = true
    lastMergeId = mergeId
  }

  // Shift target slightly right if a newly inserted merge overlaps it.
  if (nextTarget) {
    const outEdge: WorkflowEdge = {
      id: crypto.randomUUID(),
      source_node_id: lastMergeId,
      source_port: "value",
      target_node_id: targetNodeId,
      target_port: targetPort,
    }
    next.edges.push(outEdge)
    nextTarget.input_bindings = [
      ...(nextTarget.input_bindings ?? []),
      {
        target_port: targetPort,
        target_path: "/",
        source_node_id: lastMergeId,
        source_port: "value",
        source_path: "/",
        origin: "user",
      },
    ]
  }

  return {
    definition: next,
    insertedNodeId: lastMergeId,
    keys: sources.map((s) => s.key),
  }
}

/**
 * Inserts a Merge + Prompt Template chain upstream of an LLM/text target port so multiple
 * upstream outputs are cleanly formatted into one prompt with zero backend changes.
 */
export const insertPromptTemplateForPort = (
  definition: WorkflowDefinition,
  catalog: NodeManifest[],
  targetNodeId: string,
  targetPort: string,
): CombineResult | null => {
  const targetNode = definition.nodes.find((n) => n.id === targetNodeId)
  if (!targetNode) {
    return null
  }
  const incoming = definition.edges.filter(
    (e) => e.target_node_id === targetNodeId && e.target_port === targetPort,
  )
  if (incoming.length < 2) {
    return null
  }

  const next = cloneDefinition(definition)
  const promptManifest = findManifest(catalog, "ai.prompt-template@1")
  const promptId = crypto.randomUUID()
  const promptNode: WorkflowNode = {
    ...newNode(
      "ai.prompt-template@1",
      { x: targetNode.position.x - 260, y: targetNode.position.y },
      promptManifest,
    ),
    id: promptId,
    metadata: { label: "Combine Prompt" },
    config: { template: "Placeholder", required_variables: [] },
    input_bindings: [],
  }
  next.nodes.push(promptNode)

  // Move all incoming edges from target.<targetPort> onto prompt.variables so insertMergeForPort can merge them.
  const incomingIds = new Set(incoming.map((e) => e.id))
  const removedKeys = new Set(
    incoming.map((e) => `${e.source_node_id}|${e.source_port}|${e.target_port}`),
  )
  next.edges = next.edges.map((e) =>
    incomingIds.has(e.id) ? { ...e, target_node_id: promptId, target_port: "variables" } : e,
  )
  const nextTarget = next.nodes.find((n) => n.id === targetNodeId)
  if (nextTarget && nextTarget.input_bindings) {
    nextTarget.input_bindings = nextTarget.input_bindings.filter(
      (b) => !removedKeys.has(`${b.source_node_id}|${b.source_port}|${b.target_port}`),
    )
  }

  const merged = insertMergeForPort(next, catalog, promptId, "variables", {
    extractScalarText: true,
    labelPrefix: "Merge Prompt Inputs",
  })
  if (!merged) {
    return null
  }

  const finalDef = merged.definition
  const finalPrompt = finalDef.nodes.find((n) => n.id === promptId)
  if (finalPrompt) {
    finalPrompt.position = { x: targetNode.position.x - 260, y: targetNode.position.y }
    finalPrompt.config = {
      template: [
        "Use all of the following inputs to complete the task:",
        "",
        ...merged.keys.map((key) => `${key.replaceAll("_", " ")}:\n{{${key}}}`),
      ].join("\n\n"),
      required_variables: merged.keys,
    }
  }

  const finalTarget = finalDef.nodes.find((n) => n.id === targetNodeId)
  const edgeToTarget: WorkflowEdge = {
    id: crypto.randomUUID(),
    source_node_id: promptId,
    source_port: "text",
    target_node_id: targetNodeId,
    target_port: targetPort,
  }
  finalDef.edges.push(edgeToTarget)
  if (finalTarget && finalPrompt) {
    const defaultBindings = defaultBindingsForEdge(catalog, finalPrompt, finalTarget, "text", targetPort)
    finalTarget.input_bindings = [
      ...(finalTarget.input_bindings ?? []),
      ...defaultBindings,
    ]
  }

  return {
    definition: finalDef,
    insertedNodeId: promptId,
    keys: merged.keys,
  }
}

/**
 * Simple cycle-safe left-to-right topological layout for multi-node workflows.
 */
export const buildAutoLayout = (definition: WorkflowDefinition): WorkflowDefinition => {
  const next = cloneDefinition(definition)
  if (next.nodes.length === 0) {
    return next
  }

  const nodeIds = new Set(next.nodes.map((n) => n.id))
  const outgoing = new Map<string, string[]>()
  const inDegree = new Map<string, number>()
  next.nodes.forEach((n) => {
    outgoing.set(n.id, [])
    inDegree.set(n.id, 0)
  })
  next.edges.forEach((edge) => {
    if (!nodeIds.has(edge.source_node_id) || !nodeIds.has(edge.target_node_id)) {
      return
    }
    outgoing.get(edge.source_node_id)?.push(edge.target_node_id)
    inDegree.set(edge.target_node_id, (inDegree.get(edge.target_node_id) ?? 0) + 1)
  })

  // Start with roots (in-degree 0); fall back to first unvisited node when cycles exist.
  const layer = new Map<string, number>()
  const remaining = new Set(next.nodes.map((n) => n.id))

  while (remaining.size > 0) {
    const roots = [...remaining].filter((id) => (inDegree.get(id) ?? 0) === 0)
    const seedIds = roots.length > 0 ? roots : [remaining.values().next().value as string]
    const queue: string[] = []
    seedIds.forEach((id) => {
      if (!layer.has(id)) {
        layer.set(id, 0)
      }
      queue.push(id)
    })

    while (queue.length > 0) {
      const current = queue.shift() as string
      if (!remaining.has(current)) {
        continue
      }
      remaining.delete(current)
      const currentLayer = layer.get(current) ?? 0
      const children = outgoing.get(current) ?? []
      children.forEach((child) => {
        if (!remaining.has(child)) {
          return
        }
        const nextLayer = Math.max(layer.get(child) ?? 0, currentLayer + 1)
        layer.set(child, nextLayer)
        inDegree.set(child, Math.max(0, (inDegree.get(child) ?? 1) - 1))
        if ((inDegree.get(child) ?? 0) === 0) {
          queue.push(child)
        }
      })
    }
  }

  const byLayer = new Map<number, WorkflowNode[]>()
  next.nodes.forEach((node) => {
    const col = layer.get(node.id) ?? 0
    const group = byLayer.get(col) ?? []
    group.push(node)
    byLayer.set(col, group)
  })

  const colSpacing = 280
  const rowSpacing = 150
  const sortedCols = [...byLayer.keys()].sort((a, b) => a - b)
  sortedCols.forEach((col) => {
    const group = byLayer.get(col) ?? []
    group.sort((a, b) => a.position.y - b.position.y)
    const startY = Math.max(60, 220 - ((group.length - 1) * rowSpacing) / 2)
    group.forEach((node, row) => {
      node.position = {
        x: 40 + col * colSpacing,
        y: Math.round(startY + row * rowSpacing),
      }
    })
  })

  return next
}
