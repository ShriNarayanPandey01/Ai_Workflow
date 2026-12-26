import { afterEach, describe, expect, it } from "vitest"
import type { WorkflowDefinition } from "@/api/types"
import {
  deleteCustomBlock,
  exportWorkflowPack,
  instantiateCustomBlock,
  listCustomBlocks,
  parseAndSanitizeWorkflowPack,
  saveCustomBlock,
} from "./workflowPack"

const sampleDefinition = (): WorkflowDefinition => ({
  schema_version: "1.0",
  workflow_id: "11111111-1111-4111-8111-111111111111",
  workflow_version_id: "99999999-9999-4999-8999-999999999999",
  name: "YouTube Draft Flow",
  input_schema: { type: "object" },
  output_schema: { type: "object" },
  nodes: [
    {
      id: "node-a",
      type: "ai.prompt-template@1",
      position: { x: 100, y: 120 },
      config: { template: "Write a script for {{topic}}" },
      credential_refs: { api_key: "cred-secret-123" },
      resource_refs: { dataset: "ds-tenant-456" },
    },
    {
      id: "node-b",
      type: "ai.chat-model@1",
      position: { x: 360, y: 120 },
      config: { model: "muse-ember-1.1", max_output_tokens: 1024, timeout_seconds: 60 },
      credential_refs: { api_key: "cred-secret-789" },
      resource_refs: {},
      input_bindings: [
        {
          target_port: "prompt",
          target_path: "/",
          source_node_id: "node-a",
          source_port: "text",
          source_path: "/",
          origin: "user",
        },
      ],
    },
  ],
  edges: [
    {
      id: "edge-1",
      source_node_id: "node-a",
      source_port: "text",
      target_node_id: "node-b",
      target_port: "prompt",
    },
  ],
  execution_policy: {
    timeout_seconds: 300,
    max_node_executions: 50,
    max_parallel_nodes: 4,
    max_fan_out_items: 10,
    max_task_seconds: 300,
    max_provider_calls: 20,
    max_artifact_bytes: 1048576,
    default_retry: {
      max_attempts: 1,
      initial_backoff_ms: 100,
      max_backoff_ms: 1000,
      multiplier: 2,
      jitter: true,
    },
  },
})

afterEach(() => {
  window.localStorage.clear()
})

describe("workflowPack", () => {
  it("strips credentials, resource refs, and workflow IDs on export", () => {
    const pack = exportWorkflowPack("My Pack", "Reusable flow", sampleDefinition())
    expect(pack.kind).toBe("aiw-workflow-pack")
    expect(pack.schema_version).toBe("1.0")
    expect("workflow_id" in pack.definition).toBe(false)
    expect("workflow_version_id" in pack.definition).toBe(false)
    for (const node of pack.definition.nodes) {
      expect(node.credential_refs).toEqual({})
      expect(node.resource_refs).toEqual({})
    }
  })

  it("sanitizes, regenerates IDs, and remaps edges and input bindings on import", () => {
    const pack = exportWorkflowPack("Imported Pack", "Desc", sampleDefinition())
    // Simulate a tampered pack with secrets injected back in
    pack.definition.nodes[0].credential_refs = { api_key: "leaked-cred" }
    pack.definition.nodes[0].resource_refs = { dataset: "leaked-ds" }

    const parsed = parseAndSanitizeWorkflowPack(JSON.stringify(pack), "new-wf-id")
    expect(parsed.definition.workflow_id).toBe("new-wf-id")
    expect(parsed.name).toBe("Imported Pack")
    const [nA, nB] = parsed.definition.nodes
    expect(nA.id).not.toBe("node-a")
    expect(nB.id).not.toBe("node-b")
    expect(nA.credential_refs).toEqual({})
    expect(nA.resource_refs).toEqual({})
    expect(parsed.definition.edges[0].id).not.toBe("edge-1")
    expect(parsed.definition.edges[0].source_node_id).toBe(nA.id)
    expect(parsed.definition.edges[0].target_node_id).toBe(nB.id)
    expect(nB.input_bindings?.[0].source_node_id).toBe(nA.id)
  })

  it("rejects invalid JSON or wrong pack kind", () => {
    expect(() => parseAndSanitizeWorkflowPack("{broken", "wf")).toThrow(/Invalid JSON/i)
    expect(() =>
      parseAndSanitizeWorkflowPack(JSON.stringify({ kind: "other", schema_version: "1.0" }), "wf"),
    ).toThrow(/Unsupported file format/i)
  })

  it("saves, lists, instantiates with remapped IDs/origin, and deletes custom blocks", () => {
    const saved = saveCustomBlock("Script Pair", "Two nodes", sampleDefinition())
    expect(listCustomBlocks()).toHaveLength(1)
    expect(saved.nodes[0].credential_refs).toEqual({})

    const inst = instantiateCustomBlock(saved, { x: 500, y: 200 })
    expect(inst.nodes).toHaveLength(2)
    expect(inst.nodes[0].id).not.toBe(saved.nodes[0].id)
    expect(inst.nodes[0].position).toEqual({ x: 500, y: 200 })
    expect(inst.nodes[1].position).toEqual({ x: 760, y: 200 })
    expect(inst.edges[0].source_node_id).toBe(inst.nodes[0].id)
    expect(inst.edges[0].target_node_id).toBe(inst.nodes[1].id)
    expect(inst.nodes[1].input_bindings?.[0].source_node_id).toBe(inst.nodes[0].id)

    deleteCustomBlock(saved.id)
    expect(listCustomBlocks()).toHaveLength(0)
  })
})
