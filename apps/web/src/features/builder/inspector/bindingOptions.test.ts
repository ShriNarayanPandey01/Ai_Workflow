import { describe, expect, it } from "vitest"
import type {
  InputBinding,
  NodeManifest,
  PortDefinition,
  WorkflowDefinition,
  WorkflowNode,
} from "@/api/types"
import {
  bindingsToShorthandJson,
  buildBindingOptions,
  detectMultiSourcePorts,
  disambiguatePromptPills,
  ensureUniqueBindingForPill,
  enumerateSchemaFields,
  extractPromptPills,
  formatSamplePreview,
  inferFieldsFromOutput,
  isValidJsonPointer,
  parseBindingJson,
  pointerSuffix,
  schemasCompatible,
  upsertInputBinding,
  type JsonSchema,
} from "./bindingOptions"

const port = (
  name: string,
  direction: "input" | "output",
  schema: JsonSchema,
): PortDefinition => ({
  name,
  direction,
  required: true,
  cardinality: "single",
  schema,
})

const manifest = (
  type: string,
  inputs: PortDefinition[],
  outputs: PortDefinition[],
  displayName = type,
): NodeManifest => ({
  type,
  display_name: displayName,
  description: "",
  category: "data",
  execution_owner: "execution-engine",
  inputs,
  outputs,
  config_schema: { type: "object" },
  credential_slots: [],
  resource_slots: [],
  ui: { icon: "box", color_token: "data" },
})

const node = (id: string, type: string): WorkflowNode => ({
  id,
  type,
  position: { x: 0, y: 0 },
  config: {},
})

const definition = (nodes: WorkflowNode[], edges: WorkflowDefinition["edges"]): WorkflowDefinition => ({
  schema_version: "1.0",
  workflow_id: "11111111-1111-4111-8111-111111111100",
  name: "Bindings",
  input_schema: {
    type: "object",
    required: ["query"],
    properties: { query: { type: "string" }, attempts: { type: "integer" } },
  },
  output_schema: {
    type: "object",
    required: ["result"],
    properties: { result: { type: "string" }, score: { type: "number" } },
  },
  nodes,
  edges,
  execution_policy: {
    timeout_seconds: 300,
    max_node_executions: 50,
    max_parallel_nodes: 4,
    max_fan_out_items: 100,
    max_task_seconds: 600,
    max_provider_calls: 100,
    max_artifact_bytes: 10485760,
    default_retry: {
      max_attempts: 3,
      initial_backoff_ms: 500,
      max_backoff_ms: 10000,
      multiplier: 2,
      jitter: true,
    },
  },
})

describe("enumerateSchemaFields", () => {
  it("includes the whole value and recursively escapes property pointers", () => {
    const fields = enumerateSchemaFields({
      type: "object",
      required: ["profile"],
      properties: {
        profile: {
          type: "object",
          required: ["display/name"],
          properties: {
            "display/name": { type: "string" },
            "til~de": { type: "integer" },
          },
        },
      },
    })

    expect(fields.map((field) => field.path)).toEqual([
      "/",
      "/profile",
      "/profile/display~1name",
      "/profile/til~0de",
    ])
    expect(fields.find((field) => field.path === "/profile")?.required).toBe(true)
    expect(fields.find((field) => field.path === "/profile/display~1name")?.required).toBe(true)
    expect(pointerSuffix("/profile/display~1name")).toBe(".profile.display/name")
  })
})

describe("buildBindingOptions", () => {
  it("resolves data input and output value ports from workflow schemas", () => {
    const inputNode = node("input-node", "data.input@1")
    const outputNode = node("output-node", "data.output@1")
    const workflow = definition(
      [inputNode, outputNode],
      [
        {
          id: "edge-1",
          source_node_id: inputNode.id,
          source_port: "value",
          target_node_id: outputNode.id,
          target_port: "value",
        },
      ],
    )
    const catalog = [
      manifest("data.input@1", [], [port("value", "output", { type: "object" })], "Input"),
      manifest("data.output@1", [port("value", "input", { type: "object" })], [], "Output"),
    ]

    const options = buildBindingOptions(workflow, catalog, outputNode.id)

    expect(options.targets.map((option) => [option.path, option.type])).toEqual([
      ["/", "object"],
      ["/result", "string"],
      ["/score", "number"],
    ])
    expect(options.sources.map((option) => [option.path, option.type])).toEqual([
      ["/", "object"],
      ["/query", "string"],
      ["/attempts", "integer"],
    ])
  })

  it("returns only direct incoming edge ports and tags their exact target ports", () => {
    const source = node("source", "test.source@1")
    const disconnected = node("disconnected", "test.source@1")
    const target = node("target", "test.target@1")
    const otherTarget = node("other-target", "test.target@1")
    const workflow = definition(
      [source, disconnected, target, otherTarget],
      [
        {
          id: "edge-first",
          source_node_id: source.id,
          source_port: "alpha",
          target_node_id: target.id,
          target_port: "first",
        },
        {
          id: "edge-second",
          source_node_id: source.id,
          source_port: "beta",
          target_node_id: target.id,
          target_port: "second",
        },
        {
          id: "edge-other-target",
          source_node_id: disconnected.id,
          source_port: "alpha",
          target_node_id: otherTarget.id,
          target_port: "first",
        },
      ],
    )
    const catalog = [
      manifest(
        "test.source@1",
        [],
        [
          port("alpha", "output", { type: "object", properties: { name: { type: "string" } } }),
          port("beta", "output", { type: "object", properties: { count: { type: "integer" } } }),
        ],
        "Source",
      ),
      manifest(
        "test.target@1",
        [
          port("first", "input", { type: "object", properties: { name: { type: "string" } } }),
          port("second", "input", { type: "object", properties: { count: { type: "number" } } }),
        ],
        [],
        "Target",
      ),
    ]

    const options = buildBindingOptions(workflow, catalog, target.id)

    expect(options.sources.filter((option) => option.targetPort === "first").map((option) => option.sourcePort)).toEqual([
      "alpha",
      "alpha",
    ])
    expect(options.sources.filter((option) => option.targetPort === "second").map((option) => option.sourcePort)).toEqual([
      "beta",
      "beta",
    ])
    expect(options.sources.some((option) => option.sourceNodeId === disconnected.id)).toBe(false)
  })
})

describe("schemasCompatible", () => {
  it("matches backend type widening and enum subset behavior", () => {
    expect(schemasCompatible({ type: "string" }, { type: "string" })).toBe(true)
    expect(schemasCompatible({ type: "string" }, { type: "number" })).toBe(false)
    expect(schemasCompatible({ type: "integer" }, { type: "number" })).toBe(true)
    expect(schemasCompatible({ type: "number" }, { type: "integer" })).toBe(false)
    expect(schemasCompatible({ type: "string", enum: ["a"] }, { type: "string", enum: ["a", "b"] })).toBe(true)
    expect(schemasCompatible({ type: "string", enum: ["a", "c"] }, { type: "string", enum: ["a", "b"] })).toBe(false)
    expect(schemasCompatible({}, { type: "boolean" })).toBe(true)
  })
})

describe("upsertInputBinding", () => {
  it("replaces and collapses mappings for the same canonical target", () => {
    const old: InputBinding = {
      target_port: "variables",
      target_path: "/name",
      source_node_id: "old",
      source_port: "value",
      source_path: "/name",
      origin: "default",
    }
    const other: InputBinding = { ...old, target_path: "/email", source_path: "/email" }
    const replacement: InputBinding = {
      ...old,
      source_node_id: "new",
      source_path: "/display_name",
      origin: "user",
    }

    expect(upsertInputBinding([old, other, { ...old, source_node_id: "duplicate" }], replacement)).toEqual([
      replacement,
      other,
    ])
  })
})

describe("isValidJsonPointer", () => {
  it("accepts canonical whole and escaped pointers and rejects malformed tokens", () => {
    expect(isValidJsonPointer("/")).toBe(true)
    expect(isValidJsonPointer("/profile/display~1name")).toBe(true)
    expect(isValidJsonPointer("profile/name")).toBe(false)
    expect(isValidJsonPointer("/profile//name")).toBe(false)
    expect(isValidJsonPointer("/profile/~2name")).toBe(false)
  })
})

describe("parseBindingJson and bindingsToShorthandJson", () => {
  const sourceNode = node("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", "test.source@1")
  const targetNode = node("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", "test.target@1")
  const catalog = [
    manifest(
      "test.source@1",
      [],
      [port("text", "output", { type: "string" })],
      "Prompt Template",
    ),
    manifest(
      "test.target@1",
      [port("prompt", "input", { type: "string" })],
      [],
      "Chat Model",
    ),
  ]
  const workflow = definition(
    [sourceNode, targetNode],
    [
      {
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        source_node_id: sourceNode.id,
        source_port: "text",
        target_node_id: targetNode.id,
        target_port: "prompt",
      },
    ],
  )
  const options = buildBindingOptions(workflow, catalog, targetNode.id)

  it("parses shorthand key-value JSON { 'input.prompt': 'output.text' }", () => {
    const json = JSON.stringify({ "input.prompt": "output.text" })
    const { bindings, errors } = parseBindingJson(json, options)
    expect(errors).toEqual([])
    expect(bindings).toHaveLength(1)
    expect(bindings[0]).toEqual({
      target_port: "prompt",
      target_path: "/",
      source_node_id: sourceNode.id,
      source_port: "text",
      source_path: "/",
      origin: "user",
    })
  })

  it("parses shorthand key-value with node label { 'input.prompt': 'Prompt Template.output.text' }", () => {
    const json = JSON.stringify({ "input.prompt": "Prompt Template.output.text" })
    const { bindings, errors } = parseBindingJson(json, options)
    expect(errors).toEqual([])
    expect(bindings).toHaveLength(1)
    expect(bindings[0].target_port).toBe("prompt")
    expect(bindings[0].source_port).toBe("text")
  })

  it("serializes bindings to shorthand JSON", () => {
    const bindings: InputBinding[] = [
      {
        target_port: "prompt",
        target_path: "/",
        source_node_id: sourceNode.id,
        source_port: "text",
        source_path: "/",
        origin: "user",
      },
    ]
    const shorthand = bindingsToShorthandJson(bindings, options)
    expect(shorthand).toEqual({
      "input.prompt": "Prompt Template.output.text",
    })
  })

  it("returns error for unresolvable target or source", () => {
    const json = JSON.stringify({ "nonexistent_input": "output.text" })
    const { bindings, errors } = parseBindingJson(json, options)
    expect(bindings).toHaveLength(0)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("could not be resolved")
  })
})

describe("Phase 2 binding options enhancements", () => {
  it("uses custom metadata.label in sourceNodeLabel and shorthand labels", () => {
    const source: WorkflowNode = {
      id: "source-1",
      type: "ai.chat-model@1",
      position: { x: 0, y: 0 },
      config: {},
      metadata: { label: "Idea Generator" },
    }
    const target = node("target-1", "human.review@1")
    const workflow = definition(
      [source, target],
      [
        {
          id: "edge-1",
          source_node_id: source.id,
          source_port: "response",
          target_node_id: target.id,
          target_port: "value",
        },
      ],
    )
    const catalog = [
      manifest("ai.chat-model@1", [], [port("response", "output", { type: "object" })], "Chat Model"),
      manifest("human.review@1", [port("value", "input", { type: "object" })], [], "Human Review"),
    ]

    const options = buildBindingOptions(workflow, catalog, target.id)
    expect(options.sources[0]?.sourceNodeLabel).toBe("Idea Generator")
    expect(options.sources[0]?.label).toBe("Idea Generator.output.response")
  })

  it("infers fields from runtime output with escaping and maxDepth", () => {
    expect(inferFieldsFromOutput("not-an-object")).toEqual([])
    expect(inferFieldsFromOutput(["a", "b"])).toEqual([])
    expect(inferFieldsFromOutput(null)).toEqual([])

    const inferred = inferFieldsFromOutput(
      {
        title: "Hello",
        nested: {
          "a/b": 42,
          deeper: {
            leaf: true,
            tooDeep: { ignored: "yes" },
          },
        },
      },
      3,
    )

    expect(inferred.map((f) => [f.path, f.type])).toEqual([
      ["/title", "string"],
      ["/nested", "object"],
      ["/nested/a~1b", "integer"],
      ["/nested/deeper", "object"],
      ["/nested/deeper/leaf", "boolean"],
      ["/nested/deeper/tooDeep", "object"],
    ])
  })

  it("unwraps control.loop@1 done.value output and attaches sample values and inferred fields", () => {
    const loopNode = node("loop-1", "control.loop@1")
    const promptNode = node("prompt-1", "ai.prompt-template@1")
    const workflow = definition(
      [loopNode, promptNode],
      [
        {
          id: "edge-loop-done",
          source_node_id: loopNode.id,
          source_port: "done",
          target_node_id: promptNode.id,
          target_port: "variables",
        },
      ],
    )
    const catalog = [
      manifest("control.loop@1", [], [port("done", "output", { type: "object" })], "Loop"),
      manifest("ai.prompt-template@1", [port("variables", "input", { type: "object" })], [], "Prompt Template"),
    ]
    const upstreamOutputs = {
      "loop-1": {
        done: {
          iterations: 2,
          value: {
            idea: "Top 10 TypeScript Tricks",
            approved: true,
            tags: ["ts", "dev"],
          },
        },
      },
    }

    const options = buildBindingOptions(workflow, catalog, promptNode.id, upstreamOutputs)
    expect(options.sources.map((s) => [s.path, s.inferred, s.type, s.sampleValue])).toEqual([
      ["/", undefined, "object", { idea: "Top 10 TypeScript Tricks", approved: true, tags: ["ts", "dev"] }],
      ["/idea", true, "string", "Top 10 TypeScript Tricks"],
      ["/approved", true, "boolean", true],
      ["/tags", true, "array", ["ts", "dev"]],
    ])
  })

  it("does not duplicate schema-declared fields when inferring from runtime output", () => {
    const inputNode = node("input-1", "data.input@1")
    const promptNode = node("prompt-1", "ai.prompt-template@1")
    const workflow = definition(
      [inputNode, promptNode],
      [
        {
          id: "edge-1",
          source_node_id: inputNode.id,
          source_port: "value",
          target_node_id: promptNode.id,
          target_port: "variables",
        },
      ],
    )
    const catalog = [
      manifest("data.input@1", [], [port("value", "output", { type: "object" })], "Input"),
      manifest("ai.prompt-template@1", [port("variables", "input", { type: "object" })], [], "Prompt Template"),
    ]

    const options = buildBindingOptions(workflow, catalog, promptNode.id, {
      "input-1": { value: { query: "robots", extra: 99 } },
    })

    const queryMatches = options.sources.filter((s) => s.path === "/query")
    expect(queryMatches).toHaveLength(1)
    expect(queryMatches[0]?.inferred).toBeUndefined()
    expect(queryMatches[0]?.sampleValue).toBe("robots")

    const extraMatches = options.sources.filter((s) => s.path === "/extra")
    expect(extraMatches).toHaveLength(1)
    expect(extraMatches[0]?.inferred).toBe(true)
    expect(extraMatches[0]?.sampleValue).toBe(99)
  })

  it("extracts prompt data pills excluding root and non-identifier keys", () => {
    const inputNode = node("input-1", "data.input@1")
    const promptNode = node("prompt-1", "ai.prompt-template@1")
    const workflow = definition(
      [inputNode, promptNode],
      [
        {
          id: "edge-1",
          source_node_id: inputNode.id,
          source_port: "value",
          target_node_id: promptNode.id,
          target_port: "variables",
        },
      ],
    )
    const catalog = [
      manifest("data.input@1", [], [port("value", "output", { type: "object" })], "Input"),
      manifest("ai.prompt-template@1", [port("variables", "input", { type: "object" })], [], "Prompt Template"),
    ]

    const options = buildBindingOptions(workflow, catalog, promptNode.id, {
      "input-1": {
        value: {
          query: "AI workflows",
          meta: { tone: "friendly" },
          "invalid-key": "skip",
          tags: ["a", "b"],
        },
      },
    })

    const pills = extractPromptPills(options)
    expect(pills.map((p) => [p.name, p.scalar, p.samplePreview, p.inferred])).toEqual([
      ["query", true, '"AI workflows"', undefined],
      ["attempts", true, undefined, undefined],
      ["meta", false, "{1 key}", true],
      ["tone", true, '"friendly"', true],
      ["tags", false, "[2 items]", true],
    ])
  })

  it("formats sample previews concisely", () => {
    expect(formatSamplePreview(undefined)).toBeUndefined()
    expect(formatSamplePreview(null)).toBe("null")
    expect(formatSamplePreview(true)).toBe("true")
    expect(formatSamplePreview(7)).toBe("7")
    expect(formatSamplePreview("a".repeat(40))).toBe(`"${"a".repeat(35)}…"`)
    expect(formatSamplePreview([1])).toBe("[1 item]")
    expect(formatSamplePreview([1, 2])).toBe("[2 items]")
    expect(formatSamplePreview({ a: 1, b: 2 })).toBe("{2 keys}")
  })
})

describe("Phase 1 multi-source binding helpers", () => {
  it("detects non-accumulating ports with 2+ incoming edges and ignores multiple-cardinality ports", () => {
    const src1: WorkflowNode = {
      id: "s1",
      type: "ai.chat-model@1",
      position: { x: 0, y: 0 },
      config: {},
      metadata: { label: "Idea Gen" },
    }
    const src2: WorkflowNode = {
      id: "s2",
      type: "ai.chat-model@1",
      position: { x: 0, y: 100 },
      config: {},
      metadata: { label: "Research" },
    }
    const target = node("t1", "ai.chat-model@1")
    const catalog = [
      manifest(
        "ai.chat-model@1",
        [
          { ...port("prompt", "input", { type: "object" }), cardinality: "single" },
          { ...port("extra", "input", { type: "object" }), cardinality: "multiple" },
        ],
        [port("response", "output", { type: "object", properties: { text: { type: "string" } } })],
        "Chat Model",
      ),
    ]
    const wf = definition(
      [src1, src2, target],
      [
        { id: "e1", source_node_id: "s1", source_port: "response", target_node_id: "t1", target_port: "prompt" },
        { id: "e2", source_node_id: "s2", source_port: "response", target_node_id: "t1", target_port: "prompt" },
        { id: "e3", source_node_id: "s1", source_port: "response", target_node_id: "t1", target_port: "extra" },
        { id: "e4", source_node_id: "s2", source_port: "response", target_node_id: "t1", target_port: "extra" },
      ],
    )

    const warnings = detectMultiSourcePorts(wf, catalog, "t1")
    expect(warnings).toHaveLength(1)
    expect(warnings[0].portName).toBe("prompt")
    expect(warnings[0].sources.map((s) => s.sourceNodeLabel)).toEqual(["Idea Gen", "Research"])
  })

  it("disambiguates colliding prompt pill names and syncs bindings", () => {
    const src1: WorkflowNode = {
      id: "s1",
      type: "ai.chat-model@1",
      position: { x: 0, y: 0 },
      config: {},
      metadata: { label: "Idea Gen" },
    }
    const src2: WorkflowNode = {
      id: "s2",
      type: "ai.chat-model@1",
      position: { x: 0, y: 100 },
      config: {},
      metadata: { label: "Research" },
    }
    const target = node("t1", "ai.prompt-template@1")
    const catalog = [
      manifest(
        "ai.chat-model@1",
        [],
        [port("response", "output", { type: "object", properties: { text: { type: "string" } } })],
        "Chat Model",
      ),
      manifest("ai.prompt-template@1", [port("variables", "input", { type: "object" })], [], "Prompt Template"),
    ]
    const wf = definition(
      [src1, src2, target],
      [
        { id: "e1", source_node_id: "s1", source_port: "response", target_node_id: "t1", target_port: "variables" },
        { id: "e2", source_node_id: "s2", source_port: "response", target_node_id: "t1", target_port: "variables" },
      ],
    )

    const pills = disambiguatePromptPills(buildBindingOptions(wf, catalog, "t1"))
    expect(pills.map((p) => p.name)).toEqual(["idea_gen_text", "research_text"])

    const nextBindings = ensureUniqueBindingForPill([], "variables", pills[0])
    expect(nextBindings).toEqual([
      {
        target_port: "variables",
        target_path: "/idea_gen_text",
        source_node_id: "s1",
        source_port: "response",
        source_path: "/text",
        origin: "user",
      },
    ])
  })
})