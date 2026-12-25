import type { Net } from '../net'
import { applyEvent, currentStep, type PendingRequest, fromSnapshot as liveFromSnapshot, type ThreadEvent, type ThreadLive } from './activity'
import { AuthError, fetchThread } from './http'
import {
  DIAGNOSTICS_SCOPE, emptyInsights, hasScope, PROVIDERS_SCOPE, readHost, readLimits, readScheduled, readUsage,
  runTaskNow, setTaskEnabled, useResetCredit, type Insights,
} from './insights'
import type { ResetTarget } from './limits'
import { launchThread, type LaunchInput } from './launch'
import { isBusy, isGlassesThread, isOtherThread, toPinned } from './pinned'
import { closeRpc, rpc, warmRpc } from './rpc'
import { parseServerConfig, type ServerConfig } from './serverConfig'
import { setThreadPinned, respondToRequest, sendTextMessage, sendVoiceMessage, type RequestResponse } from './send'
import { oneDownload, type OneDownload } from '../audio/oneDownload'
import { speechCache, speechKey, type SpeechCache } from '../audio/speechCache'
import { allTimings, chooseSpeech, readCatalog, readTimings, startSpeech, type SpeechCatalog, type SpeechChoice, type SpokenWord, type SynthesisProvider } from './readAloud'
import type { SpeechAudio } from '../audio/speaker'
import type { ReadAloudSettings } from '../settings'
import { listPeerLinks, type PeerLink } from './peerLinks'
import { reachable, routeName, type Routes } from './routes'
import { sessionExpired, type Session } from './session'
import { applyShellItem, emptyShell, type ShellItem, type ShellState } from './shellStore'
import { openStream, type StreamHandle } from './stream'
import type { Suggestion } from './suggestion'
import { transcribe, TranscribeError } from './transcribe'
import { BYTES_PER_SECOND } from '../audio/wav'
import {
  settleThread as settleThreadCommand, snoozeThread as snoozeThreadCommand, stopThread as stopThreadCommand,
  unsettleThread as unsettleThreadCommand,
} from './threadActions'
import type { PinnedThread, ThreadMessage, ThreadStatus } from './types'
import { fetchShell } from './http'
import { fromSnapshot as shellFromSnapshot } from './shellStore'

export interface MachineRecord extends Routes {
  id: string
  label: string
  /** Turned off on the phone: stays paired, but is not connected and its threads are hidden. */
  off?: boolean
}

export type LinkState = 'connecting' | 'live' | 'retrying'

export interface OpenThread {
  close(): void
}

/** A thread at a glance, for the list: what it is doing now and its latest reply. */
export interface Glance {
  /** The step the agent is on, e.g. "$ pnpm test"; null when nothing is running. */
  step: string | null
  /** The newest agent reply, as written. */
  reply: string | null
  /** The oldest question or approval the agent is waiting on. */
  request: PendingRequest | null
}

/** What the list wants to know about each visible thread. */
export interface GlanceWants { activity: boolean; reply: boolean }

interface Watched {
  live: ThreadLive | null
  /** The thread's `updatedAt` when its snapshot was last fetched (replies only change when it does). */
  fetchedFor: string
  stream: OpenThread | null
}

const FALLBACK_POLL_MS = 10_000
const THREAD_FALLBACK_POLL_MS = 4_000
/** An open stream that has sent nothing yet is most likely a quiet thread, but may be dead: look this often. */
const THREAD_QUIET_POLL_MS = 30_000
/** How long a thread may take to load before it is asked for again. Each try gets this much longer. */
export const THREAD_LOAD_MS = 20_000
const THREAD_LOAD_MAX_MS = 60_000
/** Waits between tries at a thread's first load: soon at first, then every half minute. */
export const THREAD_RETRY_MS = [2_000, 4_000, 8_000, 15_000, 30_000]
const STREAM_GRACE_MS = 8_000
/** How long each part of the dashboard and usage data stays fresh. */
const INSIGHT_TTL: Record<keyof Insights, number> = { host: 15_000, limits: 60_000, scheduled: 60_000, usage: 120_000 }

/** How long a kept reply waits to hear whether its voice is still the one in use, before it plays anyway. */
const VOICE_CHECK_MS = 2000
/** A speech being made: `play` gives it to a player, from the start, as often as asked. */
interface Speaking {
  key: string
  cache: SpeechCache
  play: Promise<() => SpeechAudio>
  stop: () => void
}

/** How long T3 gets to answer before reading aloud says it cannot be reached. */
const ANSWER_MS = 10_000
const NO_ANSWER = 'Cannot reach T3, and this is not kept on the phone.'
/**
 * Given for a reading that other words overtook. The speaker has moved on to those and drops it unplayed;
 * an error instead would be shown, as the speaker passes on a failed source even when it is old.
 */
const OVERTAKEN: SpeechAudio = { url: '', rate: 1 }

/** One paired T3 server: its live thread feed, plus everything we ask of it. */
export class Machine {
  link: LinkState = 'connecting'
  shell: ShellState = emptyShell()
  error: string | null = null
  private stream: StreamHandle | null = null
  private fallback: ReturnType<typeof setInterval> | undefined
  private lastLive = 0
  private firstSnapshot = true
  private configCache: Promise<ServerConfig> | null = null
  private watched = new Map<string, Watched>()
  insights: Insights = emptyInsights()
  /** Machines linked to this one in T3, read again on every (re)connection. Empty on servers without links. */
  peerLinks: PeerLink[] = []
  private insightAt: Partial<Record<keyof Insights, number>> = {}

  private checking = false
  private stopped = true
  private nextCheck = 0
  private readonly readers = new Set<{ restart(): void; close(): void }>()

  constructor(
    private readonly net: Net,
    readonly record: MachineRecord,
    protected readonly onChange: () => void,
    private readonly onAuthLost: (id: string) => void,
    private readonly onRouteChange: () => void = () => {},
  ) {}

  get id() { return this.record.id }

  /** Get the request socket ready (called when you start talking). */
  warm() { warmRpc(this.net, this.session) }
  get session() { return this.record.session }

  start() {
    this.stopFeed()
    this.stopped = false
    this.firstSnapshot = true
    this.lastLive = 0
    this.stream = openStream<ShellItem>({
      net: this.net,
      session: this.session,
      tag: 'orchestration.subscribeShell',
      payload: () => ({ omitIdleSubagents: true, omitOlderSettled: true }),
      onItem: item => {
        // The first snapshot on a (re)connection is authoritative; keep the old view until it lands.
        if (item.kind === 'snapshot' && item.snapshot && this.firstSnapshot) {
          this.firstSnapshot = false
          this.shell = shellFromSnapshot(item.snapshot)
        } else this.shell = applyShellItem(this.shell, item)
        this.error = null
        this.onChange()
      },
      onState: state => {
        if (state === 'live' && this.link !== 'live') void this.loadPeerLinks()
        this.link = state
        if (state !== 'live') this.firstSnapshot = true
        if (state === 'live') this.lastLive = Date.now()
        this.onChange()
      },
      onAuthLost: () => this.rejected(),
    })
    // The push stream is the primary path; this only runs while it is down (and so covers a
    // WebView that blocks sockets).
    this.fallback = setInterval(() => {
      if (this.record.alternate) void this.checkRoutes()
      if (this.link !== 'live' && Date.now() - this.lastLive > STREAM_GRACE_MS) void this.poll()
    }, FALLBACK_POLL_MS)
    void this.poll()
    if (this.record.alternate) void this.checkRoutes()
  }

  private async checkRoutes() {
    const { session, alternate } = this.record
    if (!alternate || this.checking || this.stopped) return
    const prefer = routeName(alternate.origin) === 'Tailscale'
    // A quiet socket can stay open after a network change. Recheck it once a minute.
    if (this.link === 'live' && !this.error && Date.now() < this.nextCheck) return
    this.checking = true
    try {
      this.nextCheck = Date.now() + 60_000
      if (!prefer && await reachable(this.net, this.id, session)) return
      if (this.stopped || session !== this.session) return
      if (await reachable(this.net, this.id, alternate) && session === this.session && !this.stopped) {
        this.switchRoute(alternate, session)
      }
    } finally { this.checking = false }
  }

  /** Asks for this machine's links. Quiet on failure: older servers have no `peerLinks` at all. */
  async loadPeerLinks() {
    const session = this.session
    const links = await listPeerLinks(this.net, session)
    if (this.stopped || session !== this.session) return
    this.peerLinks = links.filter(link => link.environmentId !== this.id)
    this.onChange()
  }

  private rejected() {
    if (this.stopped) return
    const other = this.record.alternate
    if (other && !sessionExpired(other)) this.switchRoute(other)
    else this.onAuthLost(this.id)
  }

  private switchRoute(next: Session, alternate?: Session) {
    closeRpc(this.session)
    this.record.session = next
    this.record.alternate = alternate
    this.configCache = null
    this.error = null
    this.start()
    for (const reader of this.readers) reader.restart()
    this.onRouteChange()
  }

  stop() {
    this.stopFeed()
    for (const reader of this.readers) reader.close()
    this.readers.clear()
    closeRpc(this.session)
    if (this.record.alternate) closeRpc(this.record.alternate)
  }

  private stopFeed() {
    this.stopped = true
    for (const w of this.watched.values()) w.stream?.close()
    this.watched.clear()
    this.stream?.close()
    this.stream = null
    clearInterval(this.fallback)
  }

  async poll() {
    const session = this.session
    try {
      const snapshot = await fetchShell(this.net, session)
      if (this.stopped || session !== this.session) return
      this.shell = shellFromSnapshot(snapshot)
      this.error = null
    } catch (error) {
      if (this.stopped || session !== this.session) return
      if (error instanceof AuthError) return this.rejected()
      this.error = error instanceof Error ? error.message : 'Could not reach this server.'
    }
    this.onChange()
  }

  pinned(): PinnedThread[] {
    const snapshot = { threads: [...this.shell.threads.values()], projects: [...this.shell.projects.values()] }
    const projects = new Map(snapshot.projects.map(p => [p.id, p.title]))
    return snapshot.threads
      .filter(t => isGlassesThread(t))
      .sort(pinOrder)
      .map(t => toPinned(t, projects, { id: this.id, label: this.record.label }))
  }

  /**
   * Keeps a light view of the threads the list is showing. A running thread is followed live (for its
   * current step); others are fetched once per change, and only when replies are wanted. Threads that
   * scroll out of view are dropped. Cheap to call on every redraw.
   */
  watch(visible: PinnedThread[], wants: GlanceWants) {
    const ids = new Set(visible.map(t => t.id))
    for (const [id, w] of this.watched) {
      if (ids.has(id)) continue
      w.stream?.close()
      this.watched.delete(id)
    }
    for (const t of visible) {
      let w = this.watched.get(t.id)
      if (!w) this.watched.set(t.id, w = { live: null, fetchedFor: '', stream: null })
      const entry = w
      // Working or waiting on you: follow it live, so the step and the open request stay current.
      if (wants.activity && (isBusy(t.status) || t.needsInput)) {
        entry.stream ??= this.openThread(t.id, live => { entry.live = live; this.onChange() })
      } else {
        entry.stream?.close()
        entry.stream = null
        if (wants.reply && entry.fetchedFor !== t.updatedAt) {
          entry.fetchedFor = t.updatedAt
          void fetchThread(this.net, this.session, t.id)
            .then(snapshot => { entry.live = liveFromSnapshot(snapshot as never); this.onChange() })
            .catch(() => {}) // tried again when the thread next changes
        }
      }
    }
  }

  glance(threadId: string): Glance | undefined {
    const live = this.watched.get(threadId)?.live
    if (!live) return undefined
    const reply = live.messages.findLast(m => m.role === 'assistant' && m.text.trim())
    return { step: currentStep(live)?.label ?? null, reply: reply?.text ?? null, request: live.requests[0] ?? null }
  }

  /**
   * Refreshes whatever part of the dashboard and usage data has gone stale. Cheap to call often: each
   * part has its own lifetime, and parts the pairing has no scope for are marked missing, not fetched.
   */
  refreshInsights(force = false, only?: ReadonlyArray<keyof Insights>) {
    const now = Date.now()
    const due = (part: keyof Insights) => (!only || only.includes(part)) && (force || now - (this.insightAt[part] ?? 0) > INSIGHT_TTL[part])
    const load = <K extends keyof Insights>(part: K, read: () => Promise<Insights[K]>) => {
      if (!due(part)) return
      this.insightAt[part] = now
      void read()
        .then(value => { this.insights = { ...this.insights, [part]: value } })
        .catch(error => { this.insights = { ...this.insights, [part]: { missing: error instanceof Error ? error.message : 'Unavailable' } } })
        .finally(() => this.onChange())
    }
    load('host', () => readHost(this.net, this.session))
    load('limits', () => readLimits(this.net, this.session, this.id))
    load('scheduled', () => readScheduled(this.net, this.session))
    if (hasScope(this.session, DIAGNOSTICS_SCOPE)) load('usage', () => readUsage(this.net, this.session))
    else if (!only || only.includes('usage')) this.insights = { ...this.insights, usage: { missing: `needs ${DIAGNOSTICS_SCOPE}` } }
  }

  get canOperateTasks() { return hasScope(this.session, 'orchestration:operate') }

  async runTask(id: string) {
    await this.guard(() => runTaskNow(this.net, this.session, id))
    this.refreshInsights(true, ['scheduled'])
  }

  async setTaskPaused(id: string, paused: boolean) {
    await this.guard(() => setTaskEnabled(this.net, this.session, id, !paused))
    this.refreshInsights(true, ['scheduled'])
  }

  get canReset() { return hasScope(this.session, PROVIDERS_SCOPE) }

  async resetLimit(target: ResetTarget) {
    const result = await this.guard(() => useResetCredit(this.net, this.session, target))
    this.refreshInsights(true)
    return result
  }

  /** Open threads that are not pinned, most recently changed first. */
  others(): PinnedThread[] {
    const projects = new Map([...this.shell.projects.values()].map(p => [p.id, p.title]))
    return [...this.shell.threads.values()]
      .filter(t => isOtherThread(t))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id))
      .map(t => toPinned(t, projects, { id: this.id, label: this.record.label }))
  }

  /** Any thread this server knows, pinned or not (used right after starting a new one). */
  thread(id: string): PinnedThread | undefined {
    const t = this.shell.threads.get(id)
    if (!t) return undefined
    const projects = new Map([...this.shell.projects.values()].map(p => [p.id, p.title]))
    return toPinned(t, projects, { id: this.id, label: this.record.label })
  }

  projects() {
    return [...this.shell.projects.values()].sort((a, b) => a.title.localeCompare(b.title))
  }

  config(): Promise<ServerConfig> {
    this.configCache ??= rpc<Parameters<typeof parseServerConfig>[0]>(this.net, this.session, 'server.getConfig', {})
      .then(parseServerConfig)
      .catch(error => { this.configCache = null; throw error })
    return this.configCache
  }

  /**
   * Loads a thread, then keeps it current from the push stream. If the stream cannot connect (some
   * WebViews block sockets) it falls back to refetching the snapshot every few seconds. A first load
   * that fails is tried again until it works; `onProblem` gets why it failed, then null once it loads.
   */
  openThread(threadId: string, onLive: (live: ThreadLive) => void, onProblem?: (problem: string | null) => void): OpenThread {
    let reader = this.subscribeThread(threadId, onLive, onProblem)
    const restart = () => { reader.close(); reader = this.subscribeThread(threadId, onLive, onProblem) }
    const entry = { restart, close: () => reader.close() }
    this.readers.add(entry)
    return { close: () => { this.readers.delete(entry); entry.close() } }
  }

  /** T3's suggested next message for a thread, as it changes. Quiet when the server has them off. */
  openSuggestion(threadId: string, onChange: (suggestion: Suggestion | null) => void): OpenThread {
    let closed = false
    let handle: StreamHandle | null = null
    const connect = () => {
      handle = openStream<Suggestion | null>({
        net: this.net,
        session: this.session,
        tag: 'orchestration.subscribePromptSuggestion',
        payload: () => ({ threadId }),
        onItem: onChange,
        onAuthLost: () => this.rejected(),
      })
    }
    const entry = {
      restart: () => { if (handle) { handle.close(); connect() } },
      close: () => { closed = true; handle?.close() },
    }
    this.readers.add(entry)
    void this.config().then(config => { if (config.suggestions && !closed) connect() }, () => {})
    return { close: () => { this.readers.delete(entry); entry.close() } }
  }

  private subscribeThread(threadId: string, onLive: (live: ThreadLive) => void, onProblem?: (problem: string | null) => void): OpenThread {
    warmRpc(this.net, this.session)
    let closed = false
    let live: ThreadLive | null = null
    let handle: StreamHandle | null = null
    let streaming = false
    let open = false
    let loading = false
    let loadedAt = 0
    let poller: ReturnType<typeof setInterval> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    const emit = (next: ThreadLive) => { live = next; if (!closed) onLive(next) }

    const load = async (ms = THREAD_LOAD_MS) => {
      loading = true
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        // Even's native fetch may never answer, and may ignore an AbortSignal, so bound the wait here.
        const snapshot = await Promise.race([
          fetchThread(this.net, this.session, threadId),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('T3 took too long to answer.')), ms) }),
        ])
        loadedAt = Date.now()
        if (!closed) emit(liveFromSnapshot(snapshot as never))
      } finally { clearTimeout(timer); loading = false }
    }

    const first = async (attempt: number) => {
      try {
        await load(Math.min(THREAD_LOAD_MAX_MS, THREAD_LOAD_MS * (attempt + 1)))
      } catch (error) {
        if (closed) return
        if (error instanceof AuthError) return this.rejected()
        this.error = error instanceof Error ? error.message : 'Could not load the thread.'
        onProblem?.(this.error)
        this.onChange()
        // Until it loads there is nothing to show but "Loading…", so keep trying.
        retry = setTimeout(() => void first(attempt + 1), THREAD_RETRY_MS[Math.min(attempt, THREAD_RETRY_MS.length - 1)])
        return
      }
      if (closed) return
      if (attempt > 0) onProblem?.(null)
      handle = openStream<ThreadEvent>({
        net: this.net,
        session: this.session,
        tag: 'orchestration.subscribeThread',
        payload: () => ({ threadId, afterSequence: live?.sequence ?? 0 }),
        onItem: item => { if (live) emit(applyEvent(live, item)) },
        onOpen: () => { open = true },
        onState: state => { streaming = state === 'live'; if (state === 'retrying') open = false },
        onAuthLost: () => this.rejected(),
      })
      poller = setInterval(() => {
        if (streaming || closed || loading || (open && Date.now() - loadedAt < THREAD_QUIET_POLL_MS)) return
        void load().catch(() => {})
      }, THREAD_FALLBACK_POLL_MS)
    }
    void first(0)

    return { close() { closed = true; handle?.close(); clearInterval(poller); clearTimeout(retry) } }
  }

  sendVoice(thread: { id: string; status: ThreadStatus }, wav: Uint8Array, prompt: string) {
    return this.guard(() => sendVoiceMessage(this.net, this.session, thread, wav, prompt))
  }

  /** Set once the server shows it cannot transcribe, so later messages skip straight to the WAV. */
  private noTranscription = false

  /**
   * Speech to text on this machine's T3 server. Returns the words heard (may be empty), or null when
   * the server cannot transcribe: the caller then sends the WAV for the agent to transcribe.
   */
  async transcribe(pcm16: Uint8Array): Promise<string | null> {
    if (this.noTranscription) return null
    try {
      // Long messages take longer to transcribe: a minute, plus the length of the audio.
      const audioMs = (pcm16.byteLength / BYTES_PER_SECOND) * 1000
      return await this.guard(() => transcribe(this.net, this.session, pcm16, 60_000 + audioMs))
    } catch (error) {
      if (error instanceof AuthError) throw error
      if (error instanceof TranscribeError && error.reason === 'unsupported') this.noTranscription = true
      return null
    }
  }

  respond(threadId: string, requestId: string, response: RequestResponse) {
    return this.guard(() => respondToRequest(this.net, this.session, threadId, requestId, response))
  }

  isPinned(threadId: string): boolean {
    return Boolean(this.shell.threads.get(threadId)?.pinnedAt)
  }

  setPinned(threadId: string, pinned: boolean) {
    return this.guard(() => setThreadPinned(this.net, this.session, threadId, pinned))
  }

  sendText(thread: { id: string; status: ThreadStatus }, text: string) {
    return this.guard(() => sendTextMessage(this.net, this.session, thread, text))
  }

  /** Files a thread away; one with no latest run id here, so the server decides. */
  settleThread(threadId: string) {
    return this.guard(() => settleThreadCommand(this.net, this.session, threadId))
  }

  unsettleThread(threadId: string) {
    return this.guard(() => unsettleThreadCommand(this.net, this.session, threadId))
  }

  snoozeThread(threadId: string, snoozedUntil: string) {
    return this.guard(() => snoozeThreadCommand(this.net, this.session, threadId, snoozedUntil))
  }

  /** Stops the running turn. Named apart from `stop()`, which tears the machine's own streams down. */
  stopThread(threadId: string) {
    return this.guard(() => stopThreadCommand(this.net, this.session, threadId))
  }

  async launch(input: Omit<LaunchInput, 'config'>) {
    const config = await this.config().catch(() => null)
    return this.guard(() => launchThread(this.net, this.session, { ...input, config }))
  }

  private catalogs = new Map<SynthesisProvider, { at: number; catalog: Promise<SpeechCatalog> }>()

  /** The provider's models and voices, kept for a minute (a model download changes it). */
  speechCatalog(provider: SynthesisProvider, fresh = false): Promise<SpeechCatalog> {
    const cached = this.catalogs.get(provider)
    if (cached && !fresh && Date.now() - cached.at < 60_000) return cached.catalog
    const catalog = this.guard(() => readCatalog(this.net, this.session, provider))
    catalog.catch(() => this.catalogs.delete(provider))
    this.catalogs.set(provider, { at: Date.now(), catalog })
    return catalog
  }

  /** The voices this machine offers now, or an error when it does not answer within a few seconds. */
  voices(provider: SynthesisProvider): Promise<SpeechCatalog> {
    return this.answered(this.speechCatalog(provider, true)).catch((error: unknown) => {
      if (error instanceof Error && error.message === NO_ANSWER) throw new Error(`${this.record.label} did not answer. Reading aloud needs T3 0.1.15 or later, and the machine on.`)
      throw error
    })
  }

  /**
   * Starts reading `text` aloud on this machine; returns the audio stream's URL and its playback rate.
   * The speech is kept in `cache`, and played from there the next time.
   */
  async speech(text: string, settings: ReadAloudSettings, cache = speechCache()): Promise<SpeechAudio> {
    if (!settings.enabled) throw new Error('Read aloud is off. Turn it on in the phone app.')
    const provider = settings.provider
    const { model, voice, speed } = settings
    const key = speechKey({ origin: this.session.origin, provider, model, voice, speed, text })
    this.asked = { key, cache }
    // Other words asked for since then are read instead, so this one must not stop them.
    const overtaken = () => this.asked?.key !== key || this.asked.cache !== cache
    const kept = await cache.lookup(key, () => this.voiceNow(settings))
    if (kept) return kept
    if (overtaken()) return OVERTAKEN
    // Asked anew each time: without a connection a request can wait for ever, so this one says if there is one.
    const choice = chooseSpeech(await this.answered(this.speechCatalog(provider, true)), settings)
    if (overtaken()) return OVERTAKEN
    // The same words again while they are still coming: play what there is, rather than have them made twice.
    if (this.speaking?.key !== key || this.speaking.cache !== cache) {
      // T3 makes one voice at a time, so an earlier one still being made would hold this one up.
      this.speaking?.stop()
      this.speaking = this.startSpeaking(key, text, provider, choice, cache)
    }
    return (await this.speaking.play)()
  }

  /** The speech being made or still coming in. */
  private speaking: Speaking | null = null

  /** The words last asked for. */
  private asked: { key: string; cache: SpeechCache } | null = null

  /** Has T3 make a speech, and keeps it in `cache` once it has all come. */
  private startSpeaking(key: string, text: string, provider: SynthesisProvider, choice: SpeechChoice, cache: SpeechCache): Speaking {
    const { rate } = choice
    const made = { model: choice.model, voice: choice.voice, rate }
    let stopped = false
    let download: OneDownload | null = null
    const forget = () => { if (this.speaking === speaking) this.speaking = null }
    const start = async () => {
      const { url, token } = await this.guard(() => startSpeech(this.net, this.session, provider, text, choice))
      const timings = (after: number) => readTimings(this.net, this.session, token, after)
      const coming = download = stopped ? null : oneDownload(url)
      if (!coming) {
        forget()
        // This phone only plays the URL itself, so a copy to keep is read again after it has played.
        const onEnded = (words: SpokenWord[], duration?: number) => {
          void cache.save(key, async () => { const audio = await this.fetchAudio(url); return audio && { audio, words, duration } }, made)
        }
        return () => ({ url, rate, timings, onEnded })
      }
      // Kept once it has all come, also when the reading was stopped before that. First without the word
      // timings: those are another request, which may not be answered any more.
      void cache.save(key, async () => { const audio = await coming.whole; return audio && { audio, words: [] } }, made).then(forget)
      void cache.save(key, async () => {
        const audio = await coming.whole
        if (!audio) return null
        const timed = await allTimings(timings)
        return timed.words.length ? { audio, ...timed } : null
      }, made)
      return () => ({ ...coming.play(), rate, timings })
    }
    const play = start()
    const speaking: Speaking = { key, cache, play, stop: () => { stopped = true; download?.abort() } }
    play.catch(forget)
    return speaking
  }

  /** `request`, or an error when T3 does not answer it in time. */
  private answered<T>(request: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout>
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(NO_ANSWER)), ANSWER_MS)
    })
    return Promise.race([request, late]).finally(() => clearTimeout(timer))
  }

  /** The model and voice the server would use now; null when it does not say so soon, such as offline. */
  private voiceNow(settings: ReadAloudSettings): Promise<SpeechChoice | null> {
    const asked = this.speechCatalog(settings.provider, true).then(catalog => chooseSpeech(catalog, settings)).catch(() => null)
    return Promise.race([asked, new Promise<null>(resolve => setTimeout(() => resolve(null), VOICE_CHECK_MS))])
  }

  /** A finished speech's MP3, read again from its URL; null when the server no longer has it. */
  private fetchAudio(url: string): Promise<Blob | null> {
    // XMLHttpRequest, not net.fetch: inside the Even app fetch is a native bridge that may not carry
    // binary bodies. The audio URL needs no headers and the server allows any origin.
    return new Promise(resolve => {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', url)
      xhr.responseType = 'blob'
      xhr.timeout = 60_000
      xhr.onload = () => {
        const blob = xhr.status === 200 ? (xhr.response as Blob | null) : null
        resolve(blob && blob.size ? new Blob([blob], { type: 'audio/mpeg' }) : null)
      }
      xhr.onerror = xhr.ontimeout = () => resolve(null)
      xhr.send()
    })
  }

  /** The newest reply in a thread, read fresh from the server; none if you have written since. */
  async latestReply(threadId: string): Promise<ThreadMessage | undefined> {
    const snapshot = await this.guard(() => fetchThread(this.net, this.session, threadId))
    return newestReply(snapshot.projection.messages)
  }

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    const session = this.session
    try {
      return await run()
    } catch (error) {
      if (error instanceof AuthError && session === this.session) this.rejected()
      throw error
    }
  }
}

/** The last reply, unless a message of yours came after it (then there is nothing new to read). */
export function newestReply(messages: readonly ThreadMessage[]): ThreadMessage | undefined {
  const last = messages.findLast(m => (m.role === 'user' || m.role === 'assistant') && m.text.trim())
  return last?.role === 'assistant' ? last : undefined
}

function pinOrder(a: { id: string; pinOrderKey?: string | null; createdAt: string }, b: typeof a): number {
  const ka = a.pinOrderKey ?? null
  const kb = b.pinOrderKey ?? null
  if (ka !== null && kb !== null) return ka < kb ? -1 : ka > kb ? 1 : a.id.localeCompare(b.id)
  if (ka !== null) return -1
  if (kb !== null) return 1
  return Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id)
}
