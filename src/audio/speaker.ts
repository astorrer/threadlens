import type { SpeechTimings, SpokenWord } from '../t3/readAloud'
import { pcm16ToWav } from './wav'

export type SpeakerState = 'idle' | 'loading' | 'playing' | 'paused'
/** Why the last reading ended: it finished, someone stopped it, or it failed. */
/** How the last reading ended. `off`: read aloud was turned off for its machine. */
export type SpeakerEnd = 'ended' | 'stopped' | 'failed' | 'off'

/** A started speech: its MP3 stream, the playback rate, and where to read its word timings. */
export interface SpeechAudio {
  url: string
  rate: number
  /** Seconds into the audio to start at, when it holds more than what is asked for. */
  from?: number
  timings?: (after: number) => Promise<SpeechTimings>
  /** Called once the audio has played to the end, with its word timings (empty unless all arrived). */
  onEnded?: (words: SpokenWord[], durationSeconds?: number) => void
  /** Frees the audio (its object URL, and a download still running) once it is no longer played. */
  release?: () => void
}

/** A tenth of a second of silence, played from a phone tap so later playback is allowed. */
function silence(): string {
  const wav = pcm16ToWav(new Uint8Array(3200))
  let binary = ''
  for (const byte of wav) binary += String.fromCharCode(byte)
  return `data:audio/wav;base64,${btoa(binary)}`
}

/** The offset (in the spoken text) of the last word that has started by `seconds`. */
export function offsetAt(words: readonly SpokenWord[], seconds: number): number | null {
  let lo = 0
  let hi = words.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (words[mid].startSeconds <= seconds) { found = mid; lo = mid + 1 } else hi = mid - 1
  }
  return found < 0 ? null : words[found].start
}

/**
 * Plays spoken replies on the phone; the phone sends it on to whatever it plays through (Bluetooth
 * headphones, the car, its own speaker). The glasses have no speaker.
 *
 * Phone web views only play sound after a touch on the phone screen, and a glasses gesture is not
 * one. So one <audio> element is started from a phone tap (`unlock`) and reused for every reply.
 */
export class Speaker {
  state: SpeakerState = 'idle'
  lastEnd: SpeakerEnd = 'ended'
  /** What is being read, for the glasses status line. */
  label = ''
  /** The machine whose voice is reading, so turning read aloud off for one machine stops only its own. */
  machineId = ''
  private audio: HTMLAudioElement | null = null
  private unlocked = false
  /** A tap is turning the sound on: treated as on, so the button goes at once. */
  private unlocking = false
  /** Bumped by every start and stop, so a synthesis that finishes after a stop is not played. */
  private generation = 0
  private words: SpokenWord[] = []
  /** The server has sent all the word timings. */
  private timingsDone = false
  /** What is loaded in the player now. */
  private current: SpeechAudio | null = null
  private duration: number | null = null
  private textLength = 0
  /** Paused while the voice was still being made: start it paused. */
  private pauseWhenReady = false
  private listeners = new Set<() => void>()

  get busy() { return this.state !== 'idle' }
  get paused() { return this.state === 'paused' || (this.state === 'loading' && this.pauseWhenReady) }
  get ready() { return this.unlocked || this.unlocking }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed() {
    for (const listener of this.listeners) listener()
  }

  private set(state: SpeakerState, end?: SpeakerEnd) {
    if (end) this.lastEnd = end
    if (state === 'idle') { this.label = ''; this.machineId = '' }
    if (this.state === state) return
    this.state = state
    for (const listener of this.listeners) listener()
  }

  private element(): HTMLAudioElement {
    if (this.audio) return this.audio
    const audio = new Audio()
    audio.preload = 'auto'
    // A reply's audio: the server's stream (http, or blob while it downloads) or a kept copy (blob). Not the unlock silence (data).
    const speech = () => audio.src.startsWith('http') || audio.src.startsWith('blob:')
    audio.addEventListener('playing', () => { if (speech()) this.set('playing') })
    // Paused from elsewhere (headphone button, the phone's media controls). Not the pause before 'ended'.
    audio.addEventListener('pause', () => { if (speech() && !audio.ended && this.state === 'playing') this.set('paused') })
    audio.addEventListener('ended', () => {
      if (!speech()) return
      const done = this.current
      if (done?.onEnded) {
        const seconds = Number.isFinite(audio.duration) ? audio.duration : this.duration ?? undefined
        done.onEnded(this.timingsDone ? [...this.words] : [], seconds)
      }
      this.set('idle', 'ended')
    })
    // Some web views reset the rate when a new source loads.
    audio.addEventListener('loadedmetadata', () => {
      if (!this.current || !speech()) return
      audio.playbackRate = this.current.rate
      if (this.current.from) audio.currentTime = this.current.from
    })
    audio.addEventListener('error', () => { if (speech()) this.set('idle', 'failed') })
    this.audio = audio
    return audio
  }

  /** Call from a tap on the phone screen. Allows playback started later from the glasses. */
  async unlock(): Promise<boolean> {
    if (this.busy) return true
    const audio = this.element()
    // play() can take a moment to settle (longer over Bluetooth), so say so now rather than after it.
    this.unlocking = true
    this.changed()
    try {
      audio.src = silence()
      await audio.play()
      this.unlocked = true
    } catch {
      this.unlocked = false
    }
    this.unlocking = false
    this.changed()
    return this.unlocked
  }

  /**
   * Where the voice is, as an offset into the text being read: from the word timings when the server
   * has them, otherwise from how far through the audio it is. Null before that is known.
   */
  spokenOffset(): number | null {
    if ((this.state !== 'playing' && this.state !== 'paused') || !this.audio) return null
    const at = this.audio.currentTime
    if (this.words.length) return offsetAt(this.words, at)
    return this.duration ? Math.min(1, at / this.duration) * this.textLength : null
  }

  /** Reads the word timings as the server makes them, until the speech is done or replaced. */
  private async track(mine: number, timings: NonNullable<SpeechAudio['timings']>) {
    for (let failures = 0; mine === this.generation && failures < 3;) {
      try {
        const next = await timings(this.words.length)
        if (mine !== this.generation) return
        this.words.push(...next.words)
        if (next.durationSeconds) this.duration = next.durationSeconds
        if (next.done) { this.timingsDone = true; return }
      } catch {
        failures++
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
    }
  }

  /**
   * Reads `text` aloud with audio from `source`. Throws when the phone blocks the sound or the source
   * fails; a stop in the meantime wins quietly.
   */
  async speak(label: string, text: string, source: () => Promise<SpeechAudio>, machineId = ''): Promise<void> {
    const mine = ++this.generation
    this.element().pause()
    this.releaseCurrent()
    this.words = []
    this.timingsDone = false
    this.duration = null
    this.textLength = text.length
    this.pauseWhenReady = false
    this.label = label
    this.machineId = machineId
    this.set('loading')
    let next: SpeechAudio
    try {
      next = await source()
    } catch (error) {
      // Stopped or replaced meanwhile: that wins, and this failure no longer matters.
      if (mine !== this.generation) return
      this.set('idle', 'failed')
      throw error
    }
    if (mine !== this.generation) { next.release?.(); return }
    this.current = next
    if (next.timings) void this.track(mine, next.timings)
    const audio = this.element()
    audio.src = next.url
    audio.playbackRate = next.rate
    if (this.pauseWhenReady) {
      this.pauseWhenReady = false
      this.set('paused')
      return
    }
    try {
      await audio.play()
    } catch (error) {
      if (mine !== this.generation) return
      this.set('idle', 'failed')
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        this.unlocked = false
        throw new Error('Tap "Turn on sound" in the phone app first.', { cause: error })
      }
      throw new Error('The phone could not play the audio.', { cause: error })
    }
  }

  /** Holds the voice where it is. While the voice is still being made, it starts paused. */
  pause() {
    if (this.state === 'loading') {
      this.pauseWhenReady = true
      for (const listener of this.listeners) listener()
    } else if (this.state === 'playing' && this.audio) {
      this.audio.pause()
      this.set('paused')
    }
  }

  /** Goes on from where it was paused. */
  async resume(): Promise<void> {
    if (this.state === 'loading') {
      this.pauseWhenReady = false
      for (const listener of this.listeners) listener()
      return
    }
    if (this.state !== 'paused' || !this.audio) return
    const mine = this.generation
    const audio = this.audio
    try {
      await audio.play()
      // 'playing' sets the state; some web views skip it when the data is already there.
      if (mine === this.generation && this.state === 'paused' && !audio.paused) this.set('playing')
    } catch (error) {
      if (mine !== this.generation) return
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        this.unlocked = false
        throw new Error('Tap "Turn on sound" in the phone app first.', { cause: error })
      }
      throw new Error('The phone could not play the audio.', { cause: error })
    }
  }

  /** Pause when reading, resume when paused. */
  togglePause(): Promise<void> {
    if (this.paused) return this.resume()
    this.pause()
    return Promise.resolve()
  }

  private releaseCurrent() {
    this.current?.release?.()
    this.current = null
  }

  /** Read aloud was turned off for `machineId`: stops its reading, and leaves another machine's playing. */
  stopFor(machineId: string) {
    if (this.busy && this.machineId === machineId) this.stop('off')
  }

  stop(end: SpeakerEnd = 'stopped') {
    this.generation++
    this.pauseWhenReady = false
    if (this.audio) {
      this.audio.pause()
      this.audio.removeAttribute('src')
      this.audio.load()
    }
    this.releaseCurrent()
    this.set('idle', end)
  }
}

/** One speaker, shared by the phone page and the glasses. */
export const speaker = new Speaker()
