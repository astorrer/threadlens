import { describe, expect, it } from 'vitest'
import { parseServerConfig } from './serverConfig'

describe('parseServerConfig', () => {
  it('names each model by its sub-provider when it has one, so look-alikes differ', () => {
    const config = parseServerConfig({ providers: [
      { instanceId: 'or', displayName: 'OpenRouter', models: [
        { slug: 'a/sonnet', name: 'Claude Sonnet', subProvider: 'Anthropic' },
        { slug: 'b/sonnet', name: 'Claude Sonnet', subProvider: 'Amazon Bedrock' },
      ] },
      { instanceId: 'claude', displayName: 'Claude', models: [{ slug: 'sonnet', name: 'Claude Sonnet' }] },
      { instanceId: 'codex', models: [{ slug: 'gpt' }] },
    ] })
    expect(config.models.map(m => `${m.name} · ${m.provider}`)).toEqual([
      'Claude Sonnet · Anthropic', 'Claude Sonnet · Amazon Bedrock', 'Claude Sonnet · Claude', 'gpt · codex',
    ])
  })

  it('leaves out models and providers a thread could not start on', () => {
    const config = parseServerConfig({ providers: [
      { instanceId: 'a', models: [{ slug: 'old', isLegacy: true }, { slug: 'gone', isUnavailable: true }, { slug: 'ok' }] },
      { instanceId: 'b', enabled: false, models: [{ slug: 'off' }] },
      { instanceId: 'c', installed: false, models: [{ slug: 'missing' }] },
    ] })
    expect(config.models.map(m => m.slug)).toEqual(['ok'])
  })
})
