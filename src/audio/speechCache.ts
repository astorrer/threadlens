import { MAX_SPEECH_TEXT, type SpeechTimings, type SpokenWord } from '../t3/readAloud'
import type { SpeechAudio } from './speaker'

/** How long a read reply's audio is kept on the phone. */
export const KEEP_MS = 60 * 60 * 1000
/** At most this many replies are kept. */
export const MAX_ENTRIES = 5
/** And at most this much audio in all, so long replies cannot fill the phone. */
export const MAX_BYTES = 50 * 1024 * 1024
/** How long a lookup waits for the store: some web views' IndexedDB never answers, and reading aloud must not wait on it. */
export const STORE_MS = 1500

/** What a speech was made with. */
export type MadeWith = Pick<CachedSpeech, 'model' | 'voice' | 'rate'>

export interface CachedSpeech {
  key: string
  /** When it was saved (ms since epoch). */
  at: number
  audio: Blob
  /** The audio's size in bytes. */
  size: number
  /** The model and voice it was made with, which are the server's choice when the phone sets none. */
  model: string
  voice: string
  /** The player's rate: 1 when the voice was made at the chosen speed. */
  rate: number
  /** Word timings, empty when the server did not give them all. */
  words: SpokenWord[]
  duration?: number
}

/** Where the audio is kept: IndexedDB on the phone, memory when IndexedDB is not there. */
export interface SpeechStore {
  get(key: string): Promise<CachedSpeech | undefined>
  put(entry: CachedSpeech): Promise<void>
  keys(): Promise<string[]>
  all(): Promise<StoredRow[]>
  remove(keys: string[]): Promise<void>
}

export interface StoredRow { key: string; at: number; size: number }

const row = ({ key, at, size, audio }: CachedSpeech): StoredRow => ({ key, at, size: size ?? audio.size })

export class MemoryStore implements SpeechStore {
  private entries = new Map<string, CachedSpeech>()
  async get(key: string) { return this.entries.get(key) }
  async put(entry: CachedSpeech) { this.entries.set(entry.key, entry) }
  async keys() { return [...this.entries.keys()] }
  async all() { return [...this.entries.values()].map(row) }
  async remove(keys: string[]) { for (const key of keys) this.entries.delete(key) }
}

const DB = 't3-g2-speech'
const STORE = 'speech'

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

export class IdbStore implements SpeechStore {
  private db: Promise<IDBDatabase>

  constructor(factory: IDBFactory) {
    const open = factory.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'key' })
    this.db = request(open)
  }

  private async store(mode: IDBTransactionMode) {
    return (await this.db).transaction(STORE, mode).objectStore(STORE)
  }

  async get(key: string) { return request<CachedSpeech | undefined>((await this.store('readonly')).get(key)) }
  async put(entry: CachedSpeech) { await request((await this.store('readwrite')).put(entry)) }
  async keys() { return (await request((await this.store('readonly')).getAllKeys())).map(String) }
  async all() {
    const rows = await request<CachedSpeech[]>((await this.store('readonly')).getAll())
    return rows.map(row)
  }
  async remove(keys: string[]) {
    const store = await this.store('readwrite')
    await Promise.all(keys.map(key => request(store.delete(key))))
  }
}

/**
 * Everything that changes the sound: the same text in another voice or speed is another entry. Model
 * and voice are as set on the phone (empty for the server's own choice), so that a kept reply
 * can be found without the server; `lookup` then makes sure that choice is still the same.
 */
export function speechKey(parts: { origin: string; provider: string; model: string; voice: string; speed: number; text: string }): string {
  return JSON.stringify([parts.origin, parts.provider, parts.model, parts.voice, parts.speed, parts.text])
}

/** Where `key`'s text starts in `kept`'s, when that is the same sound and ends with the same words. Null when not. */
function startsAt(kept: string, key: string): number | null {
  const whole = JSON.parse(kept) as unknown[]
  const part = JSON.parse(key) as unknown[]
  const text = String(whole.pop())
  const rest = String(part.pop())
  // Text past the limit was never spoken.
  if (!rest || text.length > MAX_SPEECH_TEXT || !text.endsWith(rest)) return null
  return JSON.stringify(whole) === JSON.stringify(part) ? text.length - rest.length : null
}

/** A speech's audio and timings, once they are all there. Null when they are not to be had. */
export type WholeSpeech = () => Promise<Pick<CachedSpeech, 'audio' | 'words' | 'duration'> | null>

/**
 * Keeps the audio of replies already read, for an hour, so reading one again plays the copy on the
 * phone and is not made again. A reply is saved once all its audio has come.
 */
export class SpeechCache {
  /** Bumped by `clear`, so a save already under way is not kept after it. */
  private cleared = 0

  constructor(private store: SpeechStore, private now: () => number = Date.now) {}

  /**
   * The kept speech for `key`, ready to play, or null. `current` says what it would be made with now
   * (null when that cannot be known, such as offline): a copy in another voice is removed, not played.
   */
  async lookup(key: string, current?: () => Promise<MadeWith | null>): Promise<SpeechAudio | null> {
    try {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), STORE_MS) })
      const found = await Promise.race([this.find(key), late]).finally(() => clearTimeout(timer))
      if (!found) return null
      const { entry, offset } = found
      const now = await current?.()
      if (now && (now.model !== entry.model || now.voice !== entry.voice || now.rate !== entry.rate)) {
        await this.store.remove([entry.key])
        return null
      }
      const url = URL.createObjectURL(entry.audio)
      const words = offset ? entry.words.filter(w => w.start >= offset).map(w => ({ ...w, start: w.start - offset, end: w.end - offset })) : entry.words
      const timings = async (after: number): Promise<SpeechTimings> => ({ words: words.slice(after), done: true, durationSeconds: entry.duration })
      return { url, rate: entry.rate, from: offset ? words[0].startSeconds : undefined, timings, release: () => URL.revokeObjectURL(url) }
    } catch {
      return null
    }
  }

  /**
   * The entry for `key`, or one whose text ends with it: reading "from here" is the end of a reply kept
   * whole, from `offset` in its text. That needs its word timings, to know where to start.
   */
  private async find(key: string): Promise<{ entry: CachedSpeech; offset: number } | null> {
    const exact = await this.fresh(key)
    if (exact) return { entry: exact, offset: 0 }
    for (const other of await this.store.keys()) {
      const offset = startsAt(other, key)
      const entry = offset ? await this.fresh(other) : null
      if (offset && entry?.words.some(w => w.start >= offset)) return { entry, offset }
    }
    return null
  }

  /** The entry under `key`, unless it is too old: then it is removed. */
  private async fresh(key: string): Promise<CachedSpeech | null> {
    const entry = await this.store.get(key)
    if (!entry?.rate) return null
    if (this.now() - entry.at <= KEEP_MS) return entry
    await this.store.remove([key])
    return null
  }

  /** Saves a speech once `whole` has it, unless the cache is cleared in the meantime. Fails quietly: a missed save only means a new request later. */
  async save(key: string, whole: WholeSpeech, { model, voice, rate }: MadeWith): Promise<boolean> {
    const cleared = this.cleared
    try {
      const speech = await whole()
      if (cleared !== this.cleared || !speech) return false
      const { audio, words, duration } = speech
      if (!audio.size || audio.size > MAX_BYTES) return false
      await this.store.put({ key, at: this.now(), audio, size: audio.size, model, voice, rate, words, duration })
      await this.prune()
      return true
    } catch {
      return false
    }
  }

  /** Removes everything kept. */
  async clear(): Promise<void> {
    this.cleared++
    try {
      await this.store.remove((await this.store.all()).map(r => r.key))
    } catch {
      // What is left is removed by age, the next time the cache opens.
    }
  }

  /** Removes what is over an hour old, then the oldest past MAX_ENTRIES or past MAX_BYTES in all. */
  async prune(): Promise<void> {
    try {
      const rows = (await this.store.all()).sort((a, b) => b.at - a.at)
      const now = this.now()
      let kept = 0
      let bytes = 0
      const old: string[] = []
      for (const r of rows) {
        if (now - r.at > KEEP_MS || kept >= MAX_ENTRIES || bytes + r.size > MAX_BYTES) old.push(r.key)
        else { kept++; bytes += r.size }
      }
      if (old.length) await this.store.remove(old)
    } catch {
      // Nothing to do: the next save tries again.
    }
  }
}

function openStore(): SpeechStore {
  try {
    if (typeof indexedDB !== 'undefined') return new IdbStore(indexedDB)
  } catch {
    // Some web views refuse IndexedDB: keep the audio in memory instead.
  }
  return new MemoryStore()
}

let shared: SpeechCache | null = null

/** One cache for the app, opened on first use (main.ts opens it at start while reading aloud is on). Old entries are removed as it opens. */
export function speechCache(): SpeechCache {
  if (!shared) {
    shared = new SpeechCache(openStore())
    void shared.prune()
  }
  return shared
}
