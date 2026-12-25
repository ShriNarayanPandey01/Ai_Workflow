import { describe, expect, it } from "vitest"
import type { NodeManifest, PortDefinition, WorkflowDefinition, WorkflowNode } from "@/api/types"
import {
  buildAutoLayout,
  defaultBindingsForEdge,
  insertMergeForPort,
  insertPromptTemplateForPort,
  newNode,
  portsCompatible,
} from "./graph"

const port = (name: string, direction: "input" | "output", type: string) => ({
  name,
  direction,
  required: true,
  cardinality: "single" as const,
  schema: { type },
})

const manifest = (type: string, inputs: ReturnType<typeof port>[], outputs: ReturnType<typeof port>[]): NodeManifest => ({
  type,
  display_name: type,
  description: "",
  category: "ai",
  execution_owner: "execution-engine",
  inputs,
  outputs,
  config_schema: { type: "object" },
  credential_slots: [],
  resource_slots: [],
  ui: { icon: "box", color_token: "ai" },
})

describe("portsCompatible", () => {
  it("accepts matching output to input", () => {
    expect(portsCompatible(port("text", "output", "string"), port("prompt", "input", "string"))).toBe(true)
  })

  it("rejects input to input", () => {
    expect(portsCompatible(port("a", "input", "string"), port("b", "input", "string"))).toBe(false)
  })
})

describe("defaultBindingsForEdge", () => {
  it("applies catalog default bindings", () => {
    const source: WorkflowNode = { id: "s", type: "ai.prompt-template@1", position: { x: 0, y: 0 }, config: {} }
    const target: WorkflowNode = { id: "t", type: "ai.chat-model@1", position: { x: 1, y: 0 }, config: {} }
    const catalog = [
      manifest("ai.prompt-template@1", [], [port("text", "output", "object")]),
      {
        ...manifest("ai.chat-model@1", [port("prompt", "input", "object")], []),
        inputs: [
          {
            ...port("prompt", "input", "object"),
            default_bindings: [
              { target_path: "/text", match: { source_ports: ["text"], source_paths: ["/text"] } },
            ],
          },
        ],
      },
    ]
    const bindings = defaultBindingsForEdge(catalog, source, target, "text", "prompt")
    expect(bindings[0]?.origin).toBe("default")
    expect(bindings[0]?.target_path).toBe("/text")
  })
})

describe("newNode", () => {
  it("applies catalog config defaults", () => {
    const chatManifest = {
      ...manifest("ai.chat-model@1", [], []),
      config_schema: {
        type: "object",
        properties: { model: { type: "string", default: "deepseek/deepseek-v4-pro" } },
      },
    }

    expect(newNode(chatManifest.type, { x: 0, y: 0 }, chatManifest).config).toEqual({
      model: "deepseek/deepseek-v4-pro",
    })
  })
})

const mkPolicy = () => ({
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
})

const combineCatalog = (): NodeManifest[] => {
  const responsePort: PortDefinition = {
    name: "response",
    direction: "output",
    required: true,
    cardinality: "single",
    schema: { type: "object", properties: { text: { type: "string" } } },
  }
  const textPort: PortDefinition = {
    name: "text",
    direction: "output",
    required: true,
    cardinality: "single",
    schema: { type: "object", properties: { text: { type: "string" } } },
  }
  return [
    {
      ...manifest("ai.chat-model@1", [port("prompt", "input", "object")], []),
      inputs: [
        {
          ...port("prompt", "input", "object"),
          default_bindings: [
            { target_path: "/text", match: { source_ports: ["text"], source_paths: ["/text"] } },
          ],
        },
      ],
      outputs: [responsePort],
    },
    manifest(
      "control.merge@1",
      [port("branch_a", "input", "object"), port("branch_b", "input", "object")],
      [port("value", "output", "object")],
    ),
    {
      ...manifest("ai.prompt-template@1", [port("variables", "input", "object")], []),
      outputs: [textPort],
    },
  ]
}

describe("insertMergeForPort", () => {
  it("merges 2 incoming edges into a single control.merge@1 node", () => {
    const def: WorkflowDefinition = {
      schema_version: "1.0",
      workflow_id: "wf-1",
      name: "Test",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      nodes: [
        { id: "a", type: "ai.chat-model@1", position: { x: 0, y: 0 }, config: {}, metadata: { label: "Idea Gen" } },
        { id: "b", type: "ai.chat-model@1", position: { x: 0, y: 150 }, config: {}, metadata: { label: "Research" } },
        { id: "t", type: "ai.chat-model@1", position: { x: 400, y: 80 }, config: {}, input_bindings: [] },
      ],
      edges: [
        { id: "e1", source_node_id: "a", source_port: "response", target_node_id: "t", target_port: "prompt" },
        { id: "e2", source_node_id: "b", source_port: "response", target_node_id: "t", target_port: "prompt" },
      ],
      execution_policy: mkPolicy(),
    }

    const res = insertMergeForPort(def, combineCatalog(), "t", "prompt")
    expect(res).not.toBeNull()
    expect(res?.keys).toEqual(["idea_gen", "research"])
    const mergeNodes = res!.definition.nodes.filter((n) => n.type === "control.merge@1")
    expect(mergeNodes).toHaveLength(1)
    expect(mergeNodes[0].config.mappings).toEqual([
      { source_port: "branch_a", source_path: "/", target_path: "/idea_gen" },
      { source_port: "branch_b", source_path: "/", target_path: "/research" },
    ])
    const edgesIntoTarget = res!.definition.edges.filter((e) => e.target_node_id === "t")
    expect(edgesIntoTarget).toHaveLength(1)
    expect(edgesIntoTarget[0].source_node_id).toBe(mergeNodes[0].id)
  })

  it("chains balanced control.merge@1 nodes for 3 incoming edges", () => {
    const def: WorkflowDefinition = {
      schema_version: "1.0",
      workflow_id: "wf-2",
      name: "Test 3",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      nodes: [
        { id: "a", type: "ai.chat-model@1", position: { x: 0, y: 0 }, config: {}, metadata: { label: "One" } },
        { id: "b", type: "ai.chat-model@1", position: { x: 0, y: 120 }, config: {}, metadata: { label: "Two" } },
        { id: "c", type: "ai.chat-model@1", position: { x: 0, y: 240 }, config: {}, metadata: { label: "Three" } },
        { id: "t", type: "ai.chat-model@1", position: { x: 500, y: 120 }, config: {}, input_bindings: [] },
      ],
      edges: [
        { id: "e1", source_node_id: "a", source_port: "response", target_node_id: "t", target_port: "prompt" },
        { id: "e2", source_node_id: "b", source_port: "response", target_node_id: "t", target_port: "prompt" },
        { id: "e3", source_node_id: "c", source_port: "response", target_node_id: "t", target_port: "prompt" },
      ],
      execution_policy: mkPolicy(),
    }

    const res = insertMergeForPort(def, combineCatalog(), "t", "prompt")
    expect(res).not.toBeNull()
    expect(res?.keys).toEqual(["one", "two", "three"])
    const mergeNodes = res!.definition.nodes.filter((n) => n.type === "control.merge@1")
    expect(mergeNodes).toHaveLength(2)
    expect(mergeNodes[1].config.mappings).toEqual([
      { source_port: "branch_a", source_path: "/", target_path: "/" },
      { source_port: "branch_b", source_path: "/", target_path: "/three" },
    ])
  })
})

describe("insertPromptTemplateForPort", () => {
  it("inserts merge + prompt template extracting /text fields for chat model", () => {
    const def: WorkflowDefinition = {
      schema_version: "1.0",
      workflow_id: "wf-3",
      name: "Prompt combine",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      nodes: [
        { id: "a", type: "ai.chat-model@1", position: { x: 0, y: 0 }, config: {}, metadata: { label: "Outline" } },
        { id: "b", type: "ai.chat-model@1", position: { x: 0, y: 120 }, config: {}, metadata: { label: "Tone" } },
        { id: "t", type: "ai.chat-model@1", position: { x: 500, y: 60 }, config: {}, input_bindings: [] },
      ],
      edges: [
        { id: "e1", source_node_id: "a", source_port: "response", target_node_id: "t", target_port: "prompt" },
        { id: "e2", source_node_id: "b", source_port: "response", target_node_id: "t", target_port: "prompt" },
      ],
      execution_policy: mkPolicy(),
    }

    const res = insertPromptTemplateForPort(def, combineCatalog(), "t", "prompt")
    expect(res).not.toBeNull()
    const promptNode = res!.definition.nodes.find((n) => n.id === res!.insertedNodeId)
    expect(promptNode?.type).toBe("ai.prompt-template@1")
    expect(String(promptNode?.config.template)).toContain("{{outline}}")
    expect(String(promptNode?.config.template)).toContain("{{tone}}")
    const mergeNode = res!.definition.nodes.find((n) => n.type === "control.merge@1")
    expect(mergeNode?.config.mappings).toEqual([
      { source_port: "branch_a", source_path: "/text", target_path: "/outline" },
      { source_port: "branch_b", source_path: "/text", target_path: "/tone" },
    ])
  })
})

describe("buildAutoLayout", () => {
  it("places connected nodes left-to-right and terminates safely on cycles", () => {
    const def: WorkflowDefinition = {
      schema_version: "1.0",
      workflow_id: "wf-4",
      name: "Cyclic",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      nodes: [
        { id: "n1", type: "data.input@1", position: { x: 900, y: 0 }, config: {} },
        { id: "n2", type: "control.loop@1", position: { x: 0, y: 0 }, config: {} },
        { id: "n3", type: "ai.chat-model@1", position: { x: 50, y: 0 }, config: {} },
      ],
      edges: [
        { id: "e1", source_node_id: "n1", source_port: "value", target_node_id: "n2", target_port: "iteration" },
        { id: "e2", source_node_id: "n2", source_port: "body", target_node_id: "n3", target_port: "prompt" },
        { id: "e3", source_node_id: "n3", source_port: "response", target_node_id: "n2", target_port: "iteration" },
      ],
      execution_policy: mkPolicy(),
    }

    const laid = buildAutoLayout(def)
    const p1 = laid.nodes.find((n) => n.id === "n1")!.position
    const p2 = laid.nodes.find((n) => n.id === "n2")!.position
    const p3 = laid.nodes.find((n) => n.id === "n3")!.position
    expect(p1.x).toBeLessThan(p2.x)
    expect(p2.x).toBeLessThan(p3.x)
  })
})
