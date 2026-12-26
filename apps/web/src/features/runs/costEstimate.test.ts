import { describe, expect, it } from "vitest"
import type { ModelProvider } from "@/api/types"
import {
  estimateCostUsd,
  extractUsageFromOutput,
  formatNodeMetricBadge,
} from "./costEstimate"

const providers: ModelProvider[] = [
  {
    id: "meta",
    display_name: "Meta",
    api_style: "openai_compatible",
    default_base_url: "https://api.meta.ai/v1",
    capabilities: ["chat", "image"],
    models: {
      chat: [
        {
          id: "muse-ember-1.1",
          display_name: "Muse Ember 1.1",
          pricing: { input_per_1m_usd: 0.25, output_per_1m_usd: 1.0 },
        },
      ],
      image: [
        {
          id: "muse-image-2.0",
          display_name: "Muse Image 2.0",
          pricing: { per_image_usd: 0.04 },
        },
      ],
    },
  },
]

describe("costEstimate", () => {
  it("extracts token usage and computes chat + image costs", () => {
    const usage = extractUsageFromOutput({
      response: {
        text: "Hello",
        usage: { prompt_tokens: 1000, completion_tokens: 2000, total_tokens: 3000 },
      },
    })
    expect(usage).toEqual({ promptTokens: 1000, completionTokens: 2000, totalTokens: 3000 })

    const chatCost = estimateCostUsd(providers, "muse-ember-1.1", usage, "ai.chat-model@1")
    expect(chatCost).toBeCloseTo(0.00225, 6)

    const imgCost = estimateCostUsd(providers, "muse-image-2.0", null, "ai.image-generate@1")
    expect(imgCost).toBeCloseTo(0.04, 6)

    expect(
      formatNodeMetricBadge({ costUsd: chatCost, durationMs: 1400, totalTokens: 3000 }),
    ).toBe("~$0.0023 · 1.4s · 3000 tok")
  })
})
