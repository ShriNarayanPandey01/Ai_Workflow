import type {
  InputBinding,
  JsonValue,
  NodeManifest,
  PortDefinition,
  WorkflowDefinition,
  WorkflowNode,
} from "@/api/types"
import { getNodeDisplayLabel } from "../nodeGuidance"

export type JsonSchema = Record<string, JsonValue>

export type SchemaField = {
  path: string
  type: string
  required: boolean
  schema: JsonSchema
}

export type TargetBindingOption = SchemaField & {
  id: string
  port: string
  label: string
}

export type SourceBindingOption = SchemaField & {
  id: string
  sourceNodeId: string
  sourceNodeLabel: string
  sourcePort: string
  targetPort: string
  label: string
  sampleValue?: JsonValue
  inferred?: boolean
}

export type PromptDataPill = {
  id: string
  name: string
  sourceNodeId: string
  sourceNodeLabel: string
  sourcePort: string
  sourcePath: string
  type: string
  scalar: boolean
  samplePreview?: string
  inferred?: boolean
}

export type BindingOptions = {
  targets: TargetBindingOption[]
  sources: SourceBindingOption[]
}

const asSchema = (value: JsonValue | undefined): JsonSchema | undefined => {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    return undefined
  }
  return value
}

const schemaTypes = (schema: JsonSchema): Set<string> | undefined => {
  if (typeof schema.type === "string") {
    return new Set([schema.type])
  }
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((item): item is string => typeof item === "string")
    return types.length > 0 ? new Set(types) : undefined
  }
  return undefined
}

const schemaTypeLabel = (schema: JsonSchema) => {
  const types = schemaTypes(schema)
  if (types) {
    return [...types].join(" | ")
  }
  return asSchema(schema.properties) ? "object" : "any"
}

const requiredProperties = (schema: JsonSchema) => {
  if (!Array.isArray(schema.required)) {
    return new Set<string>()
  }
  return new Set(schema.required.filter((item): item is string => typeof item === "string"))
}

const escapePointerToken = (token: string) => token.replaceAll("~", "~0").replaceAll("/", "~1")

const decodePointerToken = (token: string) => token.replaceAll("~1", "/").replaceAll("~0", "~")

/** Return the whole port plus statically addressable object properties. */
export const enumerateSchemaFields = (schema: JsonSchema): SchemaField[] => {
  const fields: SchemaField[] = [{ path: "/", type: schemaTypeLabel(schema), required: false, schema }]

  const visit = (current: JsonSchema, parentPath: string) => {
    const properties = asSchema(current.properties)
    if (!properties) {
      return
    }
    const required = requiredProperties(current)

    Object.entries(properties).forEach(([name, value]) => {
      const child = asSchema(value)
      if (!child) {
        return
      }
      const path = `${parentPath}/${escapePointerToken(name)}`
      fields.push({ path, type: schemaTypeLabel(child), required: required.has(name), schema: child })
      visit(child, path)
    })
  }

  visit(schema, "")
  return fields
}

export const pointerSuffix = (path: string) => {
  if (path === "" || path === "/") {
    return ""
  }
  return path
    .slice(1)
    .split("/")
    .map(decodePointerToken)
    .map((token) => (/^\d+$/.test(token) ? `[${token}]` : `.${token}`))
    .join("")
}

export const inputReference = (port: string, path: string) => `input.${port}${pointerSuffix(path)}`

export const sourceReference = (nodeLabel: string, port: string, path: string) =>
  `${nodeLabel}.output.${port}${pointerSuffix(path)}`

const effectiveInputSchema = (
  definition: WorkflowDefinition,
  node: WorkflowNode,
  port: PortDefinition,
) => (node.type === "data.output@1" && port.name === "value" ? definition.output_schema : port.schema)

const effectiveOutputSchema = (
  definition: WorkflowDefinition,
  node: WorkflowNode,
  port: PortDefinition,
) => (node.type === "data.input@1" && port.name === "value" ? definition.input_schema : port.schema)

const nodeLabel = (node: WorkflowNode, manifest: NodeManifest) =>
  getNodeDisplayLabel(node.type, node.metadata, manifest)

const inferJsonType = (value: JsonValue): string => {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number"
  return typeof value
}

export const formatSamplePreview = (value: JsonValue | undefined): string | undefined => {
  if (value === undefined) return undefined
  if (value === null) return "null"
  if (typeof value === "string") {
    const clean = value.replace(/\s+/g, " ").trim()
    return clean.length > 36 ? `"${clean.slice(0, 35)}…"` : `"${clean}"`
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value)
  }
  if (Array.isArray(value)) {
    return `[${value.length} ${value.length === 1 ? "item" : "items"}]`
  }
  const keys = Object.keys(value)
  return `{${keys.length} ${keys.length === 1 ? "key" : "keys"}}`
}

const getValueAtPointer = (root: JsonValue | undefined, pointer: string): JsonValue | undefined => {
  if (root === undefined || pointer === "" || pointer === "/") {
    return root
  }
  if (!pointer.startsWith("/")) {
    return undefined
  }
  const tokens = pointer.slice(1).split("/").map(decodePointerToken)
  let current: JsonValue | undefined = root
  for (const token of tokens) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) {
      return undefined
    }
    if (!(token in current)) {
      return undefined
    }
    current = (current as Record<string, JsonValue>)[token]
  }
  return current
}

const unwrapPortOutput = (
  sourceNodeType: string,
  sourcePort: string,
  nodeOutput: JsonValue | undefined,
): JsonValue | undefined => {
  if (nodeOutput === null || nodeOutput === undefined || typeof nodeOutput !== "object" || Array.isArray(nodeOutput)) {
    return undefined
  }
  const portVal = (nodeOutput as Record<string, JsonValue>)[sourcePort]
  if (
    sourceNodeType === "control.loop@1" &&
    sourcePort === "done" &&
    portVal !== null &&
    typeof portVal === "object" &&
    !Array.isArray(portVal) &&
    "value" in portVal &&
    "iterations" in portVal
  ) {
    return (portVal as Record<string, JsonValue>).value
  }
  return portVal
}

export const inferFieldsFromOutput = (
  output: JsonValue | undefined,
  maxDepth = 3,
): Array<{ path: string; type: string; value: JsonValue }> => {
  if (output === null || output === undefined || typeof output !== "object" || Array.isArray(output)) {
    return []
  }
  const out: Array<{ path: string; type: string; value: JsonValue }> = []
  const visit = (current: JsonValue, parentPath: string, depth: number) => {
    if (depth > maxDepth || current === null || typeof current !== "object" || Array.isArray(current)) {
      return
    }
    Object.entries(current as Record<string, JsonValue>).forEach(([key, val]) => {
      const path = `${parentPath}/${escapePointerToken(key)}`
      out.push({ path, type: inferJsonType(val), value: val })
      if (val !== null && typeof val === "object" && !Array.isArray(val) && depth < maxDepth) {
        visit(val, path, depth + 1)
      }
    })
  }
  visit(output, "", 1)
  return out
}

export const buildBindingOptions = (
  definition: WorkflowDefinition,
  catalog: NodeManifest[],
  targetNodeId: string,
  upstreamOutputs?: Record<string, JsonValue>,
): BindingOptions => {
  const targetNode = definition.nodes.find((node) => node.id === targetNodeId)
  const targetManifest = targetNode ? catalog.find((item) => item.type === targetNode.type) : undefined
  if (!targetNode || !targetManifest) {
    return { targets: [], sources: [] }
  }

  const targets = targetManifest.inputs.flatMap((port) =>
    enumerateSchemaFields(effectiveInputSchema(definition, targetNode, port)).map((field) => ({
      ...field,
      id: JSON.stringify([port.name, field.path]),
      port: port.name,
      required: field.path === "/" ? port.required : field.required,
      label: inputReference(port.name, field.path),
    })),
  )

  const sources: SourceBindingOption[] = []
  definition.edges
    .filter((edge) => edge.target_node_id === targetNodeId)
    .forEach((edge) => {
      const sourceNode = definition.nodes.find((node) => node.id === edge.source_node_id)
      const sourceManifest = sourceNode ? catalog.find((item) => item.type === sourceNode.type) : undefined
      const sourcePort = sourceManifest?.outputs.find((port) => port.name === edge.source_port)
      const targetPort = targetManifest.inputs.find((port) => port.name === edge.target_port)
      if (!sourceNode || !sourceManifest || !sourcePort || !targetPort) {
        return
      }

      const sourceNodeLabel = nodeLabel(sourceNode, sourceManifest)
      const rawPortOutput = upstreamOutputs
        ? unwrapPortOutput(sourceNode.type, sourcePort.name, upstreamOutputs[sourceNode.id])
        : undefined
      const seenPaths = new Set<string>()

      enumerateSchemaFields(effectiveOutputSchema(definition, sourceNode, sourcePort)).forEach((field) => {
        seenPaths.add(field.path)
        const sampleValue = getValueAtPointer(rawPortOutput, field.path)
        sources.push({
          ...field,
          id: JSON.stringify([sourceNode.id, sourcePort.name, field.path, edge.target_port]),
          required: field.path === "/" ? sourcePort.required : field.required,
          sourceNodeId: sourceNode.id,
          sourceNodeLabel,
          sourcePort: sourcePort.name,
          targetPort: edge.target_port,
          label: sourceReference(sourceNodeLabel, sourcePort.name, field.path),
          sampleValue,
        })
      })

      inferFieldsFromOutput(rawPortOutput).forEach((inferred) => {
        if (seenPaths.has(inferred.path)) {
          return
        }
        seenPaths.add(inferred.path)
        sources.push({
          path: inferred.path,
          type: inferred.type,
          required: false,
          schema: { type: inferred.type },
          id: JSON.stringify([sourceNode.id, sourcePort.name, inferred.path, edge.target_port]),
          sourceNodeId: sourceNode.id,
          sourceNodeLabel,
          sourcePort: sourcePort.name,
          targetPort: edge.target_port,
          label: sourceReference(sourceNodeLabel, sourcePort.name, inferred.path),
          sampleValue: inferred.value,
          inferred: true,
        })
      })
    })

  return {
    targets,
    sources: sources.filter((option, index) => sources.findIndex((item) => item.id === option.id) === index),
  }
}

/** Extract clickable variable pills from upstream outputs for ai.prompt-template@1. */
export const extractPromptPills = (options: BindingOptions): PromptDataPill[] => {
  const seen = new Set<string>()
  const pills: PromptDataPill[] = []
  options.sources.forEach((source) => {
    if (source.path === "/") {
      return
    }
    const tokens = source.path.slice(1).split("/").map(decodePointerToken)
    const leaf = tokens[tokens.length - 1]
    if (!leaf || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(leaf)) {
      return
    }
    const key = `${source.sourceNodeId}:${source.sourcePort}:${source.path}`
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    const scalar = source.type !== "object" && source.type !== "array"
    pills.push({
      id: key,
      name: leaf,
      sourceNodeId: source.sourceNodeId,
      sourceNodeLabel: source.sourceNodeLabel,
      sourcePort: source.sourcePort,
      sourcePath: source.path,
      type: source.type,
      scalar,
      samplePreview: formatSamplePreview(source.sampleValue),
      inferred: source.inferred,
    })
  })
  return pills
}

export type MultiSourcePortWarning = {
  portName: string
  sources: Array<{
    edgeId: string
    sourceNodeId: string
    sourceNodeLabel: string
    sourcePort: string
  }>
}

/**
 * Detects target input ports where 2+ upstream edges compete on the SAME
 * `(target_port, target_path)` slot on a non-accumulating port.
 * Bindings that populate distinct sub-paths (e.g. `/topic` and `/style`)
 * no longer conflict after the Phase 4 `resolve_available_inputs()` upgrade.
 */
export const detectMultiSourcePorts = (
  definition: WorkflowDefinition,
  catalog: NodeManifest[],
  targetNodeId: string,
): MultiSourcePortWarning[] => {
  const targetNode = definition.nodes.find((node) => node.id === targetNodeId)
  const targetManifest = targetNode ? catalog.find((item) => item.type === targetNode.type) : undefined
  if (!targetNode || !targetManifest) {
    return []
  }

  const byPort = new Map<string, MultiSourcePortWarning["sources"]>()
  definition.edges
    .filter((edge) => edge.target_node_id === targetNodeId)
    .forEach((edge) => {
      const portDef = targetManifest.inputs.find((p) => p.name === edge.target_port)
      if (!portDef || portDef.cardinality === "multiple") {
        return
      }
      const sourceNode = definition.nodes.find((n) => n.id === edge.source_node_id)
      const sourceManifest = sourceNode ? catalog.find((item) => item.type === sourceNode.type) : undefined
      const label =
        sourceNode && sourceManifest
          ? nodeLabel(sourceNode, sourceManifest)
          : edge.source_node_id.slice(0, 8)
      const list = byPort.get(edge.target_port) ?? []
      list.push({
        edgeId: edge.id,
        sourceNodeId: edge.source_node_id,
        sourceNodeLabel: label,
        sourcePort: edge.source_port,
      })
      byPort.set(edge.target_port, list)
    })

  const explicitBindings = targetNode.input_bindings
  return [...byPort.entries()]
    .filter(([portName, sources]) => {
      if (sources.length < 2) {
        return false
      }
      // If explicit bindings map every connected source to a distinct target_path, no conflict exists.
      if (explicitBindings && explicitBindings.length > 0) {
        const portBindings = explicitBindings.filter((b) => b.target_port === portName)
        if (portBindings.length >= sources.length) {
          const uniquePaths = new Set(portBindings.map((b) => b.target_path))
          if (uniquePaths.size === portBindings.length && !uniquePaths.has("/")) {
            return false
          }
        }
      }
      return true
    })
    .map(([portName, sources]) => ({ portName, sources }))
}

const toVarSlug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "source"

/**
 * Like `extractPromptPills`, but automatically disambiguates colliding leaf names
 * across multiple upstream nodes (e.g. `idea_generator_text`, `research_notes_text`).
 */
export const disambiguatePromptPills = (options: BindingOptions): PromptDataPill[] => {
  const pills = extractPromptPills(options)
  const counts = new Map<string, number>()
  pills.forEach((pill) => {
    counts.set(pill.name, (counts.get(pill.name) ?? 0) + 1)
  })
  const used = new Set<string>()
  return pills.map((pill) => {
    const base = (counts.get(pill.name) ?? 0) > 1 ? `${toVarSlug(pill.sourceNodeLabel)}_${pill.name}` : pill.name
    let unique = base
    let index = 2
    while (used.has(unique)) {
      unique = `${base}_${index}`
      index += 1
    }
    used.add(unique)
    return unique === pill.name ? pill : { ...pill, name: unique }
  })
}

/**
 * Creates or updates a named variable binding when a user clicks a prompt data pill
 * on `ai.prompt-template@1`, keeping the binding and `{{variable}}` token in sync.
 */
export const ensureUniqueBindingForPill = (
  bindings: InputBinding[],
  targetPort: string,
  pill: PromptDataPill,
): InputBinding[] => {
  const next: InputBinding = {
    target_port: targetPort,
    target_path: `/${escapePointerToken(pill.name)}`,
    source_node_id: pill.sourceNodeId,
    source_port: pill.sourcePort,
    source_path: pill.sourcePath,
    origin: "user",
  }
  return upsertInputBinding(bindings, next)
}

export const sameBindingTarget = (left: InputBinding, right: Pick<InputBinding, "target_port" | "target_path">) =>
  left.target_port === right.target_port && left.target_path === right.target_path

/** Add or replace one target mapping, collapsing legacy duplicates for that target. */
export const upsertInputBinding = (bindings: InputBinding[], binding: InputBinding): InputBinding[] => {
  const firstMatch = bindings.findIndex((item) => sameBindingTarget(item, binding))
  if (firstMatch < 0) {
    return [...bindings, binding]
  }

  return bindings.flatMap((item, index) => {
    if (!sameBindingTarget(item, binding)) {
      return [item]
    }
    return index === firstMatch ? [binding] : []
  })
}

const constrainedValues = (schema: JsonSchema): string[] | undefined => {
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value) => JSON.stringify(value))
  }
  if ("const" in schema) {
    return [JSON.stringify(schema.const)]
  }
  return undefined
}

/** Mirrors the backend's pragmatic source-to-target schema compatibility check. */
export const schemasCompatible = (source: JsonSchema, target: JsonSchema) => {
  const sourceTypes = schemaTypes(source)
  const targetTypes = schemaTypes(target)
  if (!sourceTypes || !targetTypes) {
    return true
  }

  const sameTypes = sourceTypes.size === targetTypes.size && [...sourceTypes].every((type) => targetTypes.has(type))
  const sourceNumeric = [...sourceTypes].every((type) => type === "integer" || type === "number")
  const targetNumeric = [...targetTypes].every((type) => type === "integer" || type === "number")
  const numericCompatible = targetTypes.has("number") || (sourceTypes.size === 1 && sourceTypes.has("integer"))
  if (!sameTypes && !(sourceNumeric && targetNumeric && numericCompatible)) {
    return false
  }

  const sourceValues = constrainedValues(source)
  const targetValues = constrainedValues(target)
  if (!sourceValues || !targetValues) {
    return true
  }
  return sourceValues.every((value) => targetValues.includes(value))
}

export const isValidJsonPointer = (path: string) => {
  if (path === "" || path === "/") {
    return true
  }
  if (!path.startsWith("/")) {
    return false
  }
  return path.substring(1).split("/").every((token) => {
    if (token.length === 0) {
      return false
    }
    for (let index = 0; index < token.length; index += 1) {
      if (token[index] === "~" && token[index + 1] !== "0" && token[index + 1] !== "1") {
        return false
      }
      if (token[index] === "~") {
        index += 1
      }
    }
    return true
  })
}

/** Converts an array of InputBinding objects into a clean key-value JSON mapping */
export const bindingsToShorthandJson = (
  bindings: InputBinding[],
  options: BindingOptions,
): Record<string, string> => {
  const result: Record<string, string> = {}
  bindings.forEach((binding) => {
    const target = options.targets.find(
      (t) => t.port === binding.target_port && t.path === binding.target_path,
    )
    const source = options.sources.find(
      (s) =>
        s.targetPort === binding.target_port &&
        s.sourceNodeId === binding.source_node_id &&
        s.sourcePort === binding.source_port &&
        s.path === binding.source_path,
    )
    const targetKey = target?.label ?? `input.${binding.target_port}${pointerSuffix(binding.target_path)}`
    const sourceVal = source?.label ?? `output.${binding.source_port}${pointerSuffix(binding.source_path)}`
    result[targetKey] = sourceVal
  })
  return result
}

/** Parses JSON (either shorthand key-value or array of InputBindings) into valid InputBinding[] */
export const parseBindingJson = (
  jsonText: string,
  options: BindingOptions,
): { bindings: InputBinding[]; errors: string[] } => {
  const errors: string[] = []
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch (err) {
    return {
      bindings: [],
      errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : "Malformed JSON"}`],
    }
  }

  if (Array.isArray(parsed)) {
    const bindings: InputBinding[] = []
    parsed.forEach((item, index) => {
      if (typeof item !== "object" || item === null) {
        errors.push(`Item at index ${index} must be an object`)
        return
      }
      const b = item as Record<string, unknown>
      if (!b.target_port || !b.source_node_id || !b.source_port) {
        errors.push(`Item at index ${index} is missing required binding fields`)
        return
      }
      bindings.push({
        target_port: String(b.target_port),
        target_path: String(b.target_path ?? "/"),
        source_node_id: String(b.source_node_id),
        source_port: String(b.source_port),
        source_path: String(b.source_path ?? "/"),
        origin: (b.origin as "user" | "default" | "pass_through") ?? "user",
      })
    })
    return { bindings, errors }
  }

  if (typeof parsed !== "object" || parsed === null) {
    return { bindings: [], errors: ["Expected a JSON object of bindings or an array of binding objects"] }
  }

  const entries = Object.entries(parsed as Record<string, unknown>)
  const bindings: InputBinding[] = []

  const resolveTarget = (key: string): TargetBindingOption | undefined => {
    const cleanKey = key.trim()
    // Exact label match e.g. "input.prompt"
    const exact = options.targets.find((t) => t.label === cleanKey)
    if (exact) return exact

    // Match by port name e.g. "prompt"
    const portMatch = options.targets.find((t) => t.port === cleanKey && t.path === "/")
    if (portMatch) return portMatch

    // Match by stripped "input." prefix e.g. "input.prompt" -> "prompt"
    if (cleanKey.startsWith("input.")) {
      const stripped = cleanKey.slice(6)
      const direct = options.targets.find((t) => t.port === stripped && t.path === "/")
      if (direct) return direct
      const withDot = options.targets.find((t) => t.label.toLowerCase() === cleanKey.toLowerCase())
      if (withDot) return withDot
    }

    // Match by JSON Pointer e.g. "/prompt"
    if (cleanKey.startsWith("/")) {
      const ptr = options.targets.find((t) => t.path === cleanKey)
      if (ptr) return ptr
    }

    return options.targets.find(
      (t) => t.port.toLowerCase() === cleanKey.toLowerCase() || t.label.toLowerCase() === cleanKey.toLowerCase(),
    )
  }

  const resolveSource = (valueStr: string, target?: TargetBindingOption): SourceBindingOption | undefined => {
    const cleanVal = valueStr.trim()
    const pool = target ? options.sources.filter((s) => s.targetPort === target.port) : options.sources

    // 1. Exact label match e.g. "Prompt Template.output.text"
    const exact = pool.find((s) => s.label === cleanVal)
    if (exact) return exact

    // 2. Case-insensitive label match
    const caseMatch = pool.find((s) => s.label.toLowerCase() === cleanVal.toLowerCase())
    if (caseMatch) return caseMatch

    // 3. Match "output.<port>" e.g. "output.text"
    if (cleanVal.startsWith("output.")) {
      const portName = cleanVal.slice(7)
      const match = pool.find((s) => s.sourcePort === portName && s.path === "/")
      if (match) return match
      const nested = pool.find((s) => s.label.endsWith(`output.${portName}`))
      if (nested) return nested
    }

    // 4. Match raw port name e.g. "text"
    const rawPort = pool.find((s) => s.sourcePort === cleanVal && s.path === "/")
    if (rawPort) return rawPort

    // 5. Match pointer path e.g. "/text"
    if (cleanVal.startsWith("/")) {
      const ptr = pool.find((s) => s.path === cleanVal)
      if (ptr) return ptr
    }

    // 6. Suffix match
    return pool.find((s) => s.label.endsWith(cleanVal) || s.sourcePort.toLowerCase() === cleanVal.toLowerCase())
  }

  entries.forEach(([targetKey, sourceVal]) => {
    const target = resolveTarget(targetKey)
    if (!target) {
      errors.push(`Target input "${targetKey}" could not be resolved. Available inputs: ${options.targets.map((t) => t.label).join(", ")}`)
      return
    }

    if (typeof sourceVal !== "string") {
      errors.push(`Binding for "${targetKey}" must have a string source reference`)
      return
    }

    const source = resolveSource(sourceVal, target)
    if (!source) {
      const available = options.sources.filter((s) => s.targetPort === target.port)
      errors.push(
        `Source output "${sourceVal}" could not be found for target "${target.label}". Connected sources: ${
          available.length > 0 ? available.map((s) => s.label).join(", ") : "None"
        }`,
      )
      return
    }

    if (!schemasCompatible(source.schema, target.schema)) {
      errors.push(`Type mismatch: source "${source.label}" (${source.type}) is incompatible with target "${target.label}" (${target.type})`)
      return
    }

    bindings.push({
      target_port: target.port,
      target_path: target.path,
      source_node_id: source.sourceNodeId,
      source_port: source.sourcePort,
      source_path: source.path,
      origin: "user",
    })
  })

  return { bindings, errors }
}