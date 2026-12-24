import { describe, expect, it, vi } from 'vitest'
import { newestReply } from './machine'
import { normalizeSettings, readAloudFor } from '../settings'
import { allTimings, chooseSpeech, speechError, speechText, type SpeechCatalog } from './readAloud'

describe('speechText', () => {
  it('skips code blocks and pictures, and reads links by their text', () => {
    const md = '## Done\n\nI fixed **auth** in `auth.ts`. See [the PR](https://x.dev/1).\n\n```ts\nconst a = 1\n```\n\n<svg viewBox="0 0 1 1"><path/></svg>\n- one\n- two'
    expect(speechText(md)).toBe('Done\n\nI fixed auth in auth.ts. See the PR.\n\n(code skipped)\n\none.\ntwo')
  })

  it('reads a sentence wrapped over two lines straight on, and pauses between paragraphs', () => {
    expect(speechText('The tests pass on\nevery platform now\nand CI is green.\n\nNext, the docs.')).toBe('The tests pass on every platform now and CI is green.\n\nNext, the docs.')
  })

  it('ends a heading or list item with a pause before the next line', () => {
    expect(speechText('# Plan\nFirst we build\n1. lint\n2. test!\nthen ship')).toBe('Plan.\nFirst we build.\nlint.\ntest!\nthen ship')
  })

  it('reads code when asked, and says "link" for bare URLs', () => {
    expect(speechText('Run:\n```\nnpm test\n```\nat https://example.com/a?b=1', false)).toBe('Run:\n\nnpm test\n\nat link')
  })

  it('turns tables into pauses', () => {
    expect(speechText('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('a, b.\n1, 2')
  })

  it('keeps snake_case and arithmetic intact', () => {
    expect(speechText('set max_tokens to 2 * 3')).toBe('set max_tokens to 2 * 3')
  })
})

const catalog = (over: Partial<SpeechCatalog> = {}): SpeechCatalog => ({
  defaultModel: 'kokoro',
  apiKeyProvider: null,
  speedAppliedByProvider: true,
  models: [
    { id: 'kokoro', name: 'Kokoro', voices: ['af_heart', 'am_adam'], install: { state: 'downloadable', size: 1 } },
    { id: 'pocket', name: 'Pocket', voices: ['Alba', 'Eve'], install: { state: 'installed', size: 1 } },
  ],
  ...over,
})

describe('chooseSpeech', () => {
  it('falls back from a model that is not downloaded to one that is', () => {
    expect(chooseSpeech(catalog(), { model: '', voice: '', speed: 1.25 })).toEqual({ model: 'pocket', voice: 'Alba', speed: 1.25, rate: 1 })
  })

  it('keeps a chosen voice, and speeds up playback when the provider ignores speed', () => {
    const c = catalog({ speedAppliedByProvider: false })
    expect(chooseSpeech(c, { model: 'pocket', voice: 'Eve', speed: 1.5 })).toMatchObject({ voice: 'Eve', rate: 1.5 })
  })

  it('explains what to do when nothing is downloaded or a key is missing', () => {
    expect(() => chooseSpeech(catalog({ models: [catalog().models[0]] }), { model: '', voice: '', speed: 1 })).toThrow(/Download a voice model/)
    expect(() => chooseSpeech(catalog({ error: 'Add your Grok TTS API key in Settings → Voice.' }), { model: '', voice: '', speed: 1 })).toThrow(/T3 Settings → Voice/)
  })
})

describe('speechError', () => {
  it('maps server errors to short lines', () => {
    expect(speechError(422, { _tag: 'SpeechSynthesisError', reason: 'missing-key' }, 'openrouter').message).toBe('Add your OpenRouter API key in T3 Settings → Voice.')
    expect(speechError(403, { _tag: 'EnvironmentScopeRequiredError' }, 'local').message).toMatch(/operate access/)
    expect(speechError(404, null, 'local').message).toMatch(/0\.1\.15/)
  })
})

describe('read aloud settings', () => {
  it('starts off, without auto-read, and drops bad values', () => {
    expect(normalizeSettings({}).readAloud).toEqual({ enabled: false, provider: 'local', model: '', voice: '', speed: 1, skipCode: true, autoRead: false, autoReadScope: 'open' })
    expect(normalizeSettings({ readAloud: { provider: 'openai', speed: 9, autoRead: true, autoReadScope: 'all' } }).readAloud).toMatchObject({ provider: 'local', speed: 1, autoRead: true, autoReadScope: 'open' })
    expect(normalizeSettings({ readAloud: { enabled: true, provider: 'elevenlabs' } }).readAloud).toMatchObject({ enabled: true, provider: 'elevenlabs' })
    expect(normalizeSettings({ readAloud: { enabled: true, provider: 'off' } }).readAloud.enabled).toBe(false)
  })

  it('keeps a setup per machine, and the shared one for machines without their own', () => {
    const settings = normalizeSettings({
      readAloud: { enabled: true, voice: 'af_heart', machineId: 'zen' },
      readAloudByMachine: { zen: { enabled: true, voice: 'bm_george', speed: 1.25 }, mac: { enabled: false }, bad: 'nope' },
    })
    expect(settings.readAloudMachine).toBe('zen')
    expect(readAloudFor(settings, 'zen')).toMatchObject({ enabled: true, voice: 'bm_george', speed: 1.25 })
    expect(readAloudFor(settings, 'mac').enabled).toBe(false)
    expect(readAloudFor(settings, 'dev')).toMatchObject({ enabled: true, voice: 'af_heart' })
    expect(readAloudFor(settings, undefined).voice).toBe('af_heart')
    expect(readAloudFor(settings, 'bad')).toMatchObject({ enabled: false, provider: 'local' })
    expect(normalizeSettings({ readAloudMachine: 7 }).readAloudMachine).toBe('')
  })
})

describe('allTimings', () => {
  const word = (start: number) => ({ start, end: start + 1, startSeconds: start, endSeconds: start + 1 })

  it('reads on until the server has given every word', async () => {
    const read = vi.fn(async (after: number) => (after ? { words: [word(1)], done: true, durationSeconds: 2 } : { words: [word(0)], done: false }))
    expect(await allTimings(read)).toEqual({ words: [word(0), word(1)], duration: 2 })
    expect(read.mock.calls).toEqual([[0], [1]])
  })

  it('has no words when some cannot be had', async () => {
    expect(await allTimings(async after => { if (after) throw new Error('gone'); return { words: [word(0)], done: false } })).toEqual({ words: [] })
  })
})

describe('newestReply', () => {
  const m = (role: string, text = 'x') => ({ id: Math.random(), role, text, streaming: false, createdAt: '' })
  it('is the last reply, but nothing once you have written after it', () => {
    expect(newestReply([m('user'), m('assistant', 'hi')])?.text).toBe('hi')
    expect(newestReply([m('assistant', 'old'), m('user', 'next?')])).toBeUndefined()
    expect(newestReply([m('assistant', 'a'), m('system', 'note')])?.text).toBe('a')
  })
})
