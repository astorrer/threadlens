export interface ModelOption {
  instanceId: string
  provider: string
  slug: string
  name: string
}

export interface ServerConfig {
  models: ModelOption[]
  defaultModel: { instanceId: string; model: string } | null
  defaultRuntimeMode: string | null
  /** T3 suggests your next message. Servers too old to do so leave the setting out. */
  suggestions: boolean
}

interface RawProvider {
  instanceId: string
  displayName?: string
  enabled?: boolean
  installed?: boolean
  models?: Array<{ slug: string; name?: string; subProvider?: string; isLegacy?: boolean; isUnavailable?: boolean }>
}

interface RawConfig {
  providers?: RawProvider[]
  settings?: { defaultModelSelection?: { instanceId: string; model: string }; defaultRuntimeMode?: string; promptSuggestionsEnabled?: boolean }
}

/**
 * Only models a thread could actually start on: enabled, installed, not legacy or unavailable. A
 * provider like OpenRouter serves the same model from several companies, so a model names its own
 * sub-provider when it has one, the way T3's picker does.
 */
export function parseServerConfig(raw: RawConfig): ServerConfig {
  const models: ModelOption[] = []
  for (const provider of raw.providers ?? []) {
    if (provider.enabled === false || provider.installed === false) continue
    for (const model of provider.models ?? []) {
      if (model.isLegacy || model.isUnavailable) continue
      models.push({
        instanceId: provider.instanceId,
        provider: model.subProvider || provider.displayName || provider.instanceId,
        slug: model.slug,
        name: model.name ?? model.slug,
      })
    }
  }
  const dm = raw.settings?.defaultModelSelection
  return {
    models,
    defaultModel: dm ? { instanceId: dm.instanceId, model: dm.model } : null,
    defaultRuntimeMode: raw.settings?.defaultRuntimeMode ?? null,
    suggestions: raw.settings?.promptSuggestionsEnabled === true,
  }
}
