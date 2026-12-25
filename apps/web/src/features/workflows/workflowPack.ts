import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from "@/api/types"

export const WORKFLOW_PACK_KIND = "aiw-workflow-pack"
export const WORKFLOW_PACK_SCHEMA_VERSION = "1.0"
const CUSTOM_BLOCKS_KEY = "aiw.customBlocks"

export type WorkflowPack = {
  kind: typeof WORKFLOW_PACK_KIND
  schema_version: typeof WORKFLOW_PACK_SCHEMA_VERSION
  exported_at: string
  name: string
  description: string
  definition: Omit<WorkflowDefinition, "workflow_id" | "workflow_version_id">
}

export type CustomBlock = {
  id: string
  name: string
  description: string
  createdAt: string
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
}

const stripSecretsFromNodes = (nodes: WorkflowNode[]): WorkflowNode[] =>
  nodes.map((node) => ({
    ...structuredClone(node),
    credential_refs: {},
    resource_refs: {},
  }))

export const exportWorkflowPack = (
  name: string,
  description: string,
  definition: WorkflowDefinition,
): WorkflowPack => {
  const { workflow_id: _wfId, workflow_version_id: _wfVerId, ...rest } = structuredClone(definition)
  return {
    kind: WORKFLOW_PACK_KIND,
    schema_version: WORKFLOW_PACK_SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    name: name.trim() || definition.name || "Untitled workflow",
    description: description.trim(),
    definition: {
      ...rest,
      nodes: stripSecretsFromNodes(rest.nodes),
    },
  }
}

export const downloadWorkflowPack = (pack: WorkflowPack): void => {
  const slug =
    pack.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "workflow"
  const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = `${slug}.aiw-pack.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export const parseAndSanitizeWorkflowPack = (
  rawJson: string,
  newWorkflowId: string,
): { name: string; description: string; definition: WorkflowDefinition } => {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch (err) {
    throw new Error(`Invalid JSON file: ${err instanceof Error ? err.message : "malformed JSON"}`)
  }
  if (!isRecord(parsed)) {
    throw new Error("Workflow pack must be a JSON object.")
  }
  if (parsed.kind !== WORKFLOW_PACK_KIND || parsed.schema_version !== WORKFLOW_PACK_SCHEMA_VERSION) {
    throw new Error('Unsupported file format: expected an "aiw-workflow-pack" v1.0 JSON file.')
  }
  const def = parsed.definition
  if (!isRecord(def) || !Array.isArray(def.nodes) || !Array.isArray(def.edges)) {
    throw new Error("Workflow pack is missing definition.nodes or definition.edges.")
  }

  const nodeIdMap = new Map<string, string>()
  for (const node of def.nodes) {
    if (!isRecord(node) || typeof node.id !== "string" || typeof node.type !== "string") {
      throw new Error("Each node in the workflow pack must have string id and type fields.")
    }
    nodeIdMap.set(node.id, crypto.randomUUID())
  }

  const remappedNodes: WorkflowNode[] = (def.nodes as WorkflowNode[]).map((node) => {
    const newId = nodeIdMap.get(node.id) ?? crypto.randomUUID()
    const bindings = (node.input_bindings ?? [])
      .filter((binding) => nodeIdMap.has(binding.source_node_id))
      .map((binding) => ({
        ...structuredClone(binding),
        source_node_id: nodeIdMap.get(binding.source_node_id)!,
      }))
    return {
      ...structuredClone(node),
      id: newId,
      credential_refs: {},
      resource_refs: {},
      ...(bindings.length > 0 ? { input_bindings: bindings } : { input_bindings: [] }),
    }
  })

  const remappedEdges: WorkflowEdge[] = (def.edges as WorkflowEdge[])
    .filter((edge) => nodeIdMap.has(edge.source_node_id) && nodeIdMap.has(edge.target_node_id))
    .map((edge) => ({
      ...structuredClone(edge),
      id: crypto.randomUUID(),
      source_node_id: nodeIdMap.get(edge.source_node_id)!,
      target_node_id: nodeIdMap.get(edge.target_node_id)!,
    }))

  const rawName = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "Imported Workflow"
  const rawDescription = typeof parsed.description === "string" ? parsed.description.trim() : ""
  const baseDef = def as unknown as Omit<WorkflowDefinition, "workflow_id" | "workflow_version_id">

  return {
    name: rawName,
    description: rawDescription,
    definition: {
      ...structuredClone(baseDef),
      schema_version: "1.0",
      workflow_id: newWorkflowId,
      name: rawName,
      nodes: remappedNodes,
      edges: remappedEdges,
    },
  }
}

export const instantiateCustomBlock = (
  block: CustomBlock,
  origin: { x: number; y: number },
): { nodes: WorkflowNode[]; edges: WorkflowEdge[]; entryNodeId: string | null } => {
  if (block.nodes.length === 0) {
    return { nodes: [], edges: [], entryNodeId: null }
  }
  const minX = Math.min(...block.nodes.map((n) => n.position.x))
  const minY = Math.min(...block.nodes.map((n) => n.position.y))
  const idMap = new Map<string, string>()
  for (const node of block.nodes) {
    idMap.set(node.id, crypto.randomUUID())
  }
  const nodes: WorkflowNode[] = block.nodes.map((node) => {
    const bindings = (node.input_bindings ?? [])
      .filter((b) => idMap.has(b.source_node_id))
      .map((b) => ({
        ...structuredClone(b),
        source_node_id: idMap.get(b.source_node_id)!,
      }))
    return {
      ...structuredClone(node),
      id: idMap.get(node.id)!,
      position: {
        x: origin.x + (node.position.x - minX),
        y: origin.y + (node.position.y - minY),
      },
      credential_refs: {},
      resource_refs: {},
      ...(bindings.length > 0 ? { input_bindings: bindings } : {}),
    }
  })
  const edges: WorkflowEdge[] = block.edges
    .filter((e) => idMap.has(e.source_node_id) && idMap.has(e.target_node_id))
    .map((e) => ({
      ...structuredClone(e),
      id: crypto.randomUUID(),
      source_node_id: idMap.get(e.source_node_id)!,
      target_node_id: idMap.get(e.target_node_id)!,
    }))
  return { nodes, edges, entryNodeId: nodes[0]?.id ?? null }
}

const readStorageBlocks = (): CustomBlock[] => {
  try {
    const raw = window.localStorage.getItem(CUSTOM_BLOCKS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CustomBlock[]) : []
  } catch {
    return []
  }
}

const writeStorageBlocks = (blocks: CustomBlock[]): void => {
  window.localStorage.setItem(CUSTOM_BLOCKS_KEY, JSON.stringify(blocks))
}

export const listCustomBlocks = (): CustomBlock[] => readStorageBlocks()

export const saveCustomBlock = (
  name: string,
  description: string,
  definition: WorkflowDefinition,
): CustomBlock => {
  const trimmedName = name.trim() || definition.name || "Custom Block"
  const block: CustomBlock = {
    id: crypto.randomUUID(),
    name: trimmedName,
    description: description.trim() || `${definition.nodes.length}-step reusable block`,
    createdAt: new Date().toISOString(),
    nodes: stripSecretsFromNodes(definition.nodes),
    edges: structuredClone(definition.edges),
  }
  const existing = readStorageBlocks()
  writeStorageBlocks([block, ...existing])
  return block
}

export const deleteCustomBlock = (blockId: string): CustomBlock[] => {
  const next = readStorageBlocks().filter((b) => b.id !== blockId)
  writeStorageBlocks(next)
  return next
}
