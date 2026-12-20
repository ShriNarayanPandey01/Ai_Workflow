import { beforeEach, describe, expect, it, vi } from "vitest"
import { WORKFLOW_TEMPLATES } from "./templates"

describe("WORKFLOW_TEMPLATES", () => {
  beforeEach(() => {
    let seq = 0
    vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => {
      seq += 1
      return `11111111-1111-4111-8111-${String(seq).padStart(12, "0")}`
    })
  })

  it("provides Blank plus 5 wired starter templates with valid unique node/edge references", () => {
    expect(WORKFLOW_TEMPLATES.length).toBe(6)

    for (const template of WORKFLOW_TEMPLATES) {
      const def = template.build("11111111-1111-4111-8111-111111111111", template.name)
      if (template.id === "blank") {
        expect(def).toBeNull()
        continue
      }
      expect(def).not.toBeNull()
      if (!def) continue
      expect(def.nodes.length).toBe(template.nodeCount)

      const nodeIds = new Set(def.nodes.map((n) => n.id))
      expect(nodeIds.size).toBe(def.nodes.length)

      const edgeIds = new Set(def.edges.map((e) => e.id))
      expect(edgeIds.size).toBe(def.edges.length)

      for (const edge of def.edges) {
        expect(nodeIds.has(edge.source_node_id)).toBe(true)
        expect(nodeIds.has(edge.target_node_id)).toBe(true)
      }

      for (const node of def.nodes) {
        expect(typeof node.metadata?.label).toBe("string")
        expect(String(node.metadata?.label).length).toBeGreaterThan(0)
      }

      // Regenerating must produce fresh UUIDs
      const def2 = template.build("11111111-1111-4111-8111-111111111111", template.name)
      expect(def2?.nodes[0].id).not.toBe(def.nodes[0].id)
    }
  })
})
