import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IdbStore, KEEP_MS, MAX_BYTES, MAX_ENTRIES, MemoryStore, SpeechCache, speechKey, STORE_MS } from './speechCache'

const words = [{ start: 0, end: 5, startSeconds: 0, endSeconds: 0.4 }, { start: 6, end: 11, startSeconds: 0.5, endSeconds: 0.9 }]
const made = { model: 'm', voice: 'v', rate: 1 }
const bytes = (n: number) => new Blob([new Uint8Array(n)], { type: 'audio/mpeg' })
const mp3 = async () => ({ audio: bytes(3), words: [] })
const timed = async () => ({ audio: bytes(3), words, duration: 0.9 })
const key = (text: string, speed = 1) => speechKey({ origin: 'https://t3', provider: 'local', model: 'm', voice: 'v', speed, text })

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:kept', revokeObjectURL: vi.fn() }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('SpeechCache', () => {
  it('a reply read to the end plays from the phone the next time, with its word timings', async () => {
    let now = 1000
    const cache = new SpeechCache(new MemoryStore(), () => now)
    expect(await cache.lookup(key('hello world'))).toBeNull()
    expect(await cache.save(key('hello world'), timed, { ...made, rate: 1.25 })).toBe(true)
    now += 60_000
    const kept = await cache.lookup(key('hello world'))
    expect(kept?.url).toBe('blob:kept')
    expect(kept?.rate).toBe(1.25)
    expect(await kept!.timings!(1)).toEqual({ words: words.slice(1), done: true, durationSeconds: 0.9 })
  })

  it('another voice speed is another entry', async () => {
    const cache = new SpeechCache(new MemoryStore())
    await cache.save(key('hi'), mp3, made)
    expect(await cache.lookup(key('hi', 1.5))).toBeNull()
  })

  it('a copy made with another model, voice or rate than now is removed', async () => {
    const store = new MemoryStore()
    const cache = new SpeechCache(store)
    for (const change of [{ model: 'other' }, { voice: 'other' }, { rate: 2 }]) {
      await cache.save(key('hi'), mp3, made)
      expect(await cache.lookup(key('hi'), async () => made)).not.toBeNull()
      expect(await cache.lookup(key('hi'), async () => null)).not.toBeNull()
      expect(await cache.lookup(key('hi'), async () => ({ ...made, ...change }))).toBeNull()
      expect(await store.all()).toEqual([])
    }
  })

  it('reading from further on plays the end of the reply kept whole', async () => {
    const cache = new SpeechCache(new MemoryStore())
    await cache.save(key('hello world'), timed, made)
    const kept = await cache.lookup(key('world'))
    expect(kept?.from).toBe(0.5)
    expect(await kept!.timings!(0)).toEqual({ words: [{ start: 0, end: 5, startSeconds: 0.5, endSeconds: 0.9 }], done: true, durationSeconds: 0.9 })
    expect((await cache.lookup(key('hello world')))?.from).toBeUndefined()
    // Not the end of it, another speed, or no timings to find the place with.
    expect(await cache.lookup(key('hello'))).toBeNull()
    expect(await cache.lookup(key('world', 2))).toBeNull()
    await cache.save(key('one two'), mp3, made)
    expect(await cache.lookup(key('two'))).toBeNull()
  })

  it('removes audio over an hour old', async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SpeechCache(store, () => now)
    await cache.save(key('old'), mp3, made)
    now = KEEP_MS + 1
    expect(await cache.lookup(key('old'))).toBeNull()
    expect(await store.all()).toEqual([])
  })

  it('keeps only the newest MAX_ENTRIES', async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SpeechCache(store, () => now)
    for (let i = 0; i <= MAX_ENTRIES; i++) { now = i; await cache.save(key(`r${i}`), mp3, made) }
    expect((await store.all()).length).toBe(MAX_ENTRIES)
    expect(await cache.lookup(key('r0'))).toBeNull()
  })

  it('keeps at most MAX_BYTES of audio in all, newest first', async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SpeechCache(store, () => now)
    const big = async () => ({ audio: bytes(20 * 1024 * 1024), words: [] })
    for (let i = 0; i < 3; i++) { now = i; await cache.save(key(`b${i}`), big, made) }
    const rows = await store.all()
    expect(rows.map(r => r.key)).toEqual([key('b1'), key('b2')])
    expect(rows.reduce((n, r) => n + r.size, 0)).toBeLessThanOrEqual(MAX_BYTES)
    expect(await cache.save(key('huge'), async () => ({ audio: bytes(MAX_BYTES + 1), words: [] }), made)).toBe(false)
  })

  it('saves nothing when the server no longer has the audio', async () => {
    const store = new MemoryStore()
    const cache = new SpeechCache(store)
    expect(await cache.save(key('gone'), async () => null, made)).toBe(false)
    expect(await cache.save(key('fail'), async () => { throw new Error('net') }, made)).toBe(false)
    expect(await store.all()).toEqual([])
  })
  it('clear removes everything, also a reply that was being saved', async () => {
    const store = new MemoryStore()
    const cache = new SpeechCache(store)
    await cache.save(key('kept'), mp3, made)
    let arrive!: (speech: Awaited<ReturnType<typeof mp3>>) => void
    const saving = cache.save(key('late'), () => new Promise(resolve => { arrive = resolve }), made)
    await cache.clear()
    arrive(await mp3())
    expect(await saving).toBe(false)
    expect(await store.all()).toEqual([])
    expect(await cache.save(key('next'), mp3, made)).toBe(true)
  })

  it('a store that fails is an empty cache, not an error', async () => {
    const store = new MemoryStore()
    store.all = async () => { throw new Error('closed') }
    await expect(new SpeechCache(store).clear()).resolves.toBeUndefined()
  })

  it('a store that never answers (a stuck IndexedDB) does not hold up reading aloud', async () => {
    const store = new MemoryStore()
    const never = () => new Promise<never>(() => {})
    store.get = never
    store.keys = never
    vi.useFakeTimers()
    try {
      const lookup = new SpeechCache(store).lookup(key('hello'))
      await vi.advanceTimersByTimeAsync(STORE_MS)
      await expect(lookup).resolves.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

/** Just enough of IndexedDB to run IdbStore: one object store keyed by `key`, answered asynchronously. */
function fakeIdb(fail = false): IDBFactory {
  const rows = new Map<string, unknown>()
  const answer = <T>(value: () => T) => {
    const r = {} as { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void }
    setTimeout(() => {
      try { r.result = value(); r.onsuccess?.() } catch (error) { r.error = error; r.onerror?.() }
    })
    return r
  }
  const store = {
    get: (k: string) => answer(() => rows.get(k)),
    put: (v: { key: string }) => answer(() => { rows.set(v.key, v) }),
    getAll: () => answer(() => [...rows.values()]),
    getAllKeys: () => answer(() => [...rows.keys()]),
    delete: (k: string) => answer(() => { rows.delete(k) }),
  }
  const db = { transaction: () => ({ objectStore: () => store }), createObjectStore: () => store }
  return {
    open: () => {
      const r = answer(() => { if (fail) throw new DOMException('no', 'InvalidStateError'); return db }) as { result?: unknown; onupgradeneeded?: () => void }
      return r
    },
  } as unknown as IDBFactory
}

describe('IdbStore', () => {
  it('keeps, finds, prunes and clears replies', async () => {
    let now = 1000
    const cache = new SpeechCache(new IdbStore(fakeIdb()), () => now)
    for (let i = 0; i <= MAX_ENTRIES; i++) { expect(await cache.save(key(`r${i}`), timed, made)).toBe(true); now++ }
    expect(await cache.lookup(key('r0'))).toBeNull()
    expect((await cache.lookup(key(`r${MAX_ENTRIES}`)))?.url).toBe('blob:kept')
    // From further on: the end of a kept reply, found by its word timings.
    await cache.save(key('hello world'), timed, made)
    expect((await cache.lookup(key('world')))?.from).toBe(0.5)
    await cache.clear()
    expect(await cache.lookup(key(`r${MAX_ENTRIES}`))).toBeNull()
  })

  it('a database that will not open (private mode, an old web view) is an empty cache, not an error', async () => {
    const cache = new SpeechCache(new IdbStore(fakeIdb(true)))
    await expect(cache.prune()).resolves.toBeUndefined()
    expect(await cache.save(key('x'), timed, made)).toBe(false)
    expect(await cache.lookup(key('x'))).toBeNull()
    await expect(cache.clear()).resolves.toBeUndefined()
  })

  it('falls back to memory where opening IndexedDB throws, and the app still starts', async () => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('denied', 'SecurityError') } })
    const fresh = await import('./speechCache')
    const cache = fresh.speechCache()
    expect(await cache.save(key('mem'), timed, made)).toBe(true)
    expect((await cache.lookup(key('mem')))?.url).toBe('blob:kept')
  })
})
