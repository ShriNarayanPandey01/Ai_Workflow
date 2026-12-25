import { beforeEach, describe, expect, it, vi } from "vitest"
import { localValidate } from "./validation/localValidate"
import { PATTERN_BLOCKS } from "./patterns"
import type { WorkflowDefinition } from "@/api/types"

describe("PATTERN_BLOCKS", () => {
  beforeEach(() => {
    let seq = 0
    vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => {
      seq += 1
      return `22222222-2222-4222-8222-${String(seq).padStart(12, "0")}`
    })
  })

  it("instantiates all 8 patterns and connectors with unique IDs, valid internal edges, and passes localValidate", () => {
    expect(PATTERN_BLOCKS.length).toBe(8)

    for (const pattern of PATTERN_BLOCKS) {
      const a = pattern.instantiate({ x: 100, y: 100 })
      const b = pattern.instantiate({ x: 100, y: 100 })
      expect(a.nodes.length).toBe(pattern.nodeCount)
      expect(a.nodes[0].id).not.toBe(b.nodes[0].id)

      const nodeIds = new Set(a.nodes.map((n) => n.id))
      expect(nodeIds.has(a.entryNodeId)).toBe(true)
      for (const edge of a.edges) {
        expect(nodeIds.has(edge.source_node_id)).toBe(true)
        expect(nodeIds.has(edge.target_node_id)).toBe(true)
      }

      const def: WorkflowDefinition = {
        schema_version: "1.0",
        workflow_id: "11111111-1111-4111-8111-111111111111",
        name: pattern.name,
        input_schema: { type: "object" },
        output_schema: { type: "object" },
        nodes: a.nodes,
        edges: a.edges,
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
      }
      expect(localValidate(def)).toEqual([])
    }
  })
})
