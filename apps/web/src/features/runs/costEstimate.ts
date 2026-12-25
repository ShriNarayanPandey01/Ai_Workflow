import type { JsonValue, ModelProvider } from "@/api/types"

export type TokenUsage = {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export const extractUsageFromOutput = (output: JsonValue | undefined): TokenUsage | null => {
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return null
  }
  const resp = output.response
  const rawUsage =
    resp && typeof resp === "object" && !Array.isArray(resp) && resp.usage && typeof resp.usage === "object" && !Array.isArray(resp.usage)
      ? resp.usage
      : output.usage && typeof output.usage === "object" && !Array.isArray(output.usage)
        ? output.usage
        : null
  if (!rawUsage) {
    return null
  }
  const promptTokens = Number(rawUsage.prompt_tokens ?? 0) || 0
  const completionTokens = Number(rawUsage.completion_tokens ?? 0) || 0
  const totalTokens = Number(rawUsage.total_tokens ?? promptTokens + completionTokens) || 0
  if (totalTokens === 0 && promptTokens === 0 && completionTokens === 0) {
    return null
  }
  return { promptTokens, completionTokens, totalTokens }
}

export const estimateCostUsd = (
  providers: ModelProvider[],
  modelId: string | undefined,
  usage: TokenUsage | null,
  nodeType?: string,
): number | null => {
  if (!modelId) {
    return null
  }
  for (const provider of providers) {
    for (const models of Object.values(provider.models ?? {})) {
      const spec = models?.find((m) => m.id === modelId)
      if (!spec?.pricing) {
        continue
      }
      if (nodeType === "ai.image-generate@1" && spec.pricing.per_image_usd !== undefined) {
        return spec.pricing.per_image_usd
      }
      if (usage && (spec.pricing.input_per_1m_usd !== undefined || spec.pricing.output_per_1m_usd !== undefined)) {
        const inCost = (usage.promptTokens / 1_000_000) * (spec.pricing.input_per_1m_usd ?? 0)
        const outCost = (usage.completionTokens / 1_000_000) * (spec.pricing.output_per_1m_usd ?? 0)
        return inCost + outCost
      }
    }
  }
  return null
}

export const formatCostUsd = (costUsd: number | null): string | null => {
  if (costUsd === null || !Number.isFinite(costUsd) || costUsd < 0) {
    return null
  }
  if (costUsd === 0) return "$0.00"
  if (costUsd < 0.001) return "<$0.001"
  if (costUsd < 0.01) return `~$${costUsd.toFixed(4)}`
  return `~$${costUsd.toFixed(3)}`
}

export const formatNodeMetricBadge = (params: {
  costUsd?: number | null
  durationMs?: number | null
  totalTokens?: number | null
}): string | null => {
  const parts: string[] = []
  const cost = formatCostUsd(params.costUsd ?? null)
  if (cost) parts.push(cost)
  if (params.durationMs !== undefined && params.durationMs !== null) {
    parts.push(`${(params.durationMs / 1000).toFixed(1)}s`)
  }
  if (params.totalTokens !== undefined && params.totalTokens !== null && params.totalTokens > 0) {
    parts.push(`${params.totalTokens} tok`)
  }
  return parts.length > 0 ? parts.join(" · ") : null
}
