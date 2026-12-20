import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import type { JsonValue, ModelCapability, ModelProvider } from "@/api/types"
import { modelProviderApi } from "@/api/resources"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const SERVER_DEFAULT_VALUE = "__server_default__"
const CUSTOM_MODEL_VALUE = "__custom__"

export const AI_NODE_CAPABILITY: Record<string, ModelCapability> = {
  "ai.chat-model@1": "chat",
  "ai.agent@1": "chat",
  "ai.image-generate@1": "image",
}

type ProviderModelPickerProps = {
  capability: ModelCapability
  config: Record<string, JsonValue>
  onChange: (nextConfig: Record<string, JsonValue>) => void
}

export const ProviderModelPicker = ({ capability, config, onChange }: ProviderModelPickerProps) => {
  const providersQuery = useQuery({
    queryKey: ["model-providers", capability],
    queryFn: () => modelProviderApi.list(capability),
  })
  const providers: ModelProvider[] = providersQuery.data?.items ?? []

  const currentProviderId = typeof config.provider === "string" ? config.provider : ""
  const currentModelId = typeof config.model === "string" ? config.model : ""
  const currentBaseUrl = typeof config.base_url === "string" ? config.base_url : ""

  const activeProvider = providers.find(
    (p) => p.id === currentProviderId || p.aliases?.includes(currentProviderId),
  )
  const modelsForSelect = activeProvider
    ? activeProvider.models[capability] ?? []
    : providers.flatMap((p) => p.models[capability] ?? [])

  const isKnownModel = modelsForSelect.some((m) => m.id === currentModelId)
  const [customMode, setCustomMode] = useState(Boolean(currentModelId && !isKnownModel && providers.length > 0))
  const [showAdvanced, setShowAdvanced] = useState(Boolean(currentBaseUrl))

  const modelSelectValue =
    customMode || (currentModelId && providers.length > 0 && !isKnownModel)
      ? CUSTOM_MODEL_VALUE
      : currentModelId

  const handleProviderChange = (value: string) => {
    if (value === SERVER_DEFAULT_VALUE) {
      const next = { ...config }
      delete next.provider
      onChange(next)
      return
    }
    const chosen = providers.find((p) => p.id === value)
    const nextModels = chosen?.models[capability] ?? []
    const next: Record<string, JsonValue> = { ...config, provider: value }
    if (nextModels.length > 0 && !nextModels.some((m) => m.id === currentModelId)) {
      next.model = nextModels[0].id
      setCustomMode(false)
    }
    onChange(next)
  }

  const handleModelSelect = (value: string) => {
    if (value === CUSTOM_MODEL_VALUE) {
      setCustomMode(true)
      return
    }
    setCustomMode(false)
    // When "Server default" is active and user picks a curated model, persist its owning
    // provider so e.g. selecting gpt-4o-mini routes to OpenAI instead of the default Meta endpoint.
    const ownerProvider = !activeProvider
      ? providers.find((p) => (p.models[capability] ?? []).some((m) => m.id === value))
      : undefined
    onChange(
      ownerProvider
        ? { ...config, provider: ownerProvider.id, model: value }
        : { ...config, model: value },
    )
  }

  return (
    <div className="mb-3 flex flex-col gap-3 rounded-md border bg-muted/20 p-2.5">
      <div className="flex flex-col gap-1">
        <Label htmlFor="ai-provider-select">Provider</Label>
        <Select
          value={currentProviderId || SERVER_DEFAULT_VALUE}
          onValueChange={handleProviderChange}
        >
          <SelectTrigger id="ai-provider-select" aria-label="provider">
            <SelectValue placeholder="Server default (.env)" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={SERVER_DEFAULT_VALUE}>Server default (.env)</SelectItem>
              {providers.map((provider) => (
                <SelectItem key={provider.id} value={provider.id}>
                  {provider.display_name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="ai-model-select">model *</Label>
        {providers.length > 0 ? (
          <Select value={modelSelectValue} onValueChange={handleModelSelect}>
            <SelectTrigger id="ai-model-select" aria-label="model">
              <SelectValue placeholder="Select model" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {modelsForSelect.map((model) => (
                  <SelectItem key={`${activeProvider?.id ?? "any"}:${model.id}`} value={model.id}>
                    {model.display_name} ({model.id})
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_MODEL_VALUE}>Custom model ID…</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}
        {providers.length === 0 || modelSelectValue === CUSTOM_MODEL_VALUE ? (
          <Input
            id="ai-model-custom"
            aria-label="Custom model ID"
            placeholder="e.g. muse-ember-1.1"
            value={currentModelId}
            onChange={(event) => onChange({ ...config, model: event.target.value })}
          />
        ) : null}
      </div>

      <div>
        <button
          type="button"
          className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setShowAdvanced((prev) => !prev)}
        >
          {showAdvanced ? "Hide endpoint override" : "Advanced endpoint override"}
        </button>
        {showAdvanced ? (
          <div className="mt-1.5 flex flex-col gap-1">
            <Label htmlFor="ai-base-url">base_url (optional)</Label>
            <Input
              id="ai-base-url"
              aria-label="base_url"
              placeholder={activeProvider?.default_base_url ?? "https://api.meta.ai/v1"}
              value={currentBaseUrl}
              onChange={(event) => {
                const next = { ...config }
                if (event.target.value.trim()) {
                  next.base_url = event.target.value
                } else {
                  delete next.base_url
                }
                onChange(next)
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
