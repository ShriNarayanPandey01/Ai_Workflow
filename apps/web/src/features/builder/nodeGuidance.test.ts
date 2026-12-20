import { describe, expect, it } from "vitest"
import { getNodeDisplayLabel, getNodeGuidance, getNodeNote } from "./nodeGuidance"

describe("nodeGuidance", () => {
  it("provides plain-English summaries and wiring tips for key control/review nodes", () => {
    for (const type of [
      "control.loop@1",
      "control.for-each@1",
      "control.collect@1",
      "human.review@1",
      "ai.image-generate@1",
    ]) {
      const guidance = getNodeGuidance(type)
      expect(guidance.summary.length).toBeGreaterThan(10)
      expect(guidance.connectionTip?.length ?? 0).toBeGreaterThan(10)
    }
  })

  it("prefers custom metadata.label and falls back to manifest display_name", () => {
    expect(getNodeDisplayLabel("ai.chat-model@1", { label: "Idea Generator" })).toBe("Idea Generator")
    expect(getNodeDisplayLabel("ai.chat-model@1", {})).toBe("ai.chat-model@1")
    expect(getNodeNote({ note: "Runs Stage 1" })).toBe("Runs Stage 1")
    expect(getNodeNote({})).toBeUndefined()
  })
})
