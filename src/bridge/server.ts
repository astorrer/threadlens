/**
 * Optional bridge for the G2 Dashboard widget. The Even Realities app fetches widget data itself and
 * cannot send a T3 bearer token, so this small server holds the tokens, reads your T3 machines, and
 * answers GET /widget?key=... with the widget's text. The glasses app works without it.
 *
 * Environment:
 *   WIDGET_KEY    secret the widget sends as ?key= (set the same value on the phone)
 *   T3_MACHINES   JSON list: [{"label":"desk","origin":"http://127.0.0.1:3773","token":"..."}]
 *                 or, for one machine, T3_ORIGIN, T3_TOKEN and T3_LABEL (default "T3")
 *   PORT, HOST    where to listen (default 127.0.0.1:8790)
 *   BRIDGE_PATH   secret URL prefix (e.g. /<random>), strongly recommended with pop-ups; when set, the bridge
 *                 answers only under it, and without it the bridge warns at start
 *   NOTIFY_STATE  file for the phones allowed glasses notifications
 *                 (default ~/.local/state/thread-lens-bridge/notify.json)
 *
 * Tokens: `t3 auth session issue --scope orchestration:read --scope diagnostics:read --ttl 365d --token-only`
 * (diagnostics:read adds today's spend; without it the spend line is left out).
 */
import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PageMachine } from '../glasses/pages'
import { requestSummary } from '../glasses/pages'
import type { Net } from '../net'
import { fromSnapshot } from '../t3/activity'
import { fetchShell, fetchThread } from '../t3/http'
import { DIAGNOSTICS_SCOPE, emptyInsights, hasScope, readLimits, readUsage, type Insights } from '../t3/insights'
import { isOtherThread, pinnedThreads, toPinned } from '../t3/pinned'
import type { Session } from '../t3/session'
import { Notifier, parsePrefs } from './notify'
import { needsYou, widgetData, type SummaryThread } from './summary'
import type { WidgetData } from './widget'

interface MachineConfig { label: string; origin: string; token: string }

const SHELL_EVERY_MS = 30_000
const INSIGHTS_EVERY_MS = 5 * 60_000
/** How long one machine's read, or one reply read for a summary, may take before this round gives up on it. */
const READ_TIMEOUT_MS = 15_000

/** Waits for `work`, but no longer than `ms`: true if it finished in time. */
function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), ms) })
  return Promise.race([work.then(() => true, () => true), late]).finally(() => clearTimeout(timer))
}

const net: Net = { fetch: globalThis.fetch.bind(globalThis), WebSocket: globalThis.WebSocket, inEven: false }

/** Reads the machines from the environment, with errors that say which setting is wrong. */
export function machineConfigs(env: NodeJS.ProcessEnv = process.env): MachineConfig[] {
  let list: unknown
  if (env.T3_MACHINES) {
    try {
      list = JSON.parse(env.T3_MACHINES)
    } catch {
      throw new Error('T3_MACHINES is not valid JSON.')
    }
    if (!Array.isArray(list)) throw new Error('T3_MACHINES must be a JSON list of {label, origin, token}.')
  } else {
    const { T3_ORIGIN: origin, T3_TOKEN: token, T3_LABEL: label = 'T3' } = env
    list = origin || token ? [{ label, origin, token }] : []
  }
  const configs = (list as Partial<MachineConfig>[]).map((m, i) => {
    const name = m?.label || `machine ${i + 1}`
    if (typeof m?.origin !== 'string' || !/^https?:\/\//.test(m.origin)) throw new Error(`${name}: origin must start with http:// or https://.`)
    if (typeof m.token !== 'string' || !m.token) throw new Error(`${name}: token is missing.`)
    return { label: String(m.label || new URL(m.origin).host), origin: m.origin, token: m.token }
  })
  const labels = configs.map(c => c.label)
  const twice = labels.find((l, i) => labels.indexOf(l) !== i)
  if (twice) throw new Error(`Two machines are labelled "${twice}"; give each a different label.`)
  return configs
}

/** The scopes a T3 session token was issued with (its payload is base64url JSON). */
export function tokenScopes(token: string): string {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')) as { scopes?: string[] }
    return (payload.scopes ?? []).join(' ')
  } catch {
    return 'orchestration:read'
  }
}

class Watched {
  readonly session: Session
  threads: SummaryThread[] = []
  insights: Insights = emptyInsights()
  online = false
  private insightsAt = 0
  /** What each asking thread waits on, keyed by thread id and its updatedAt. */
  private waiting = new Map<string, { at: string; text: string }>()

  constructor(readonly config: MachineConfig) {
    this.session = { origin: config.origin.replace(/\/$/, ''), accessToken: config.token, expiresAt: Number.MAX_SAFE_INTEGER, scope: tokenScopes(config.token) }
  }

  get id() { return this.config.label }

  async refresh() {
    try {
      const snapshot = await fetchShell(net, this.session)
      const machine = { id: this.id, label: this.config.label }
      const pinned = pinnedThreads(snapshot, machine).map((t, i) => ({ ...t, pinIndex: i }))
      const projects = new Map(snapshot.projects.map(p => [p.id, p.title]))
      const others = snapshot.threads.filter(t => isOtherThread(t)).map(t => ({ ...toPinned(t, projects, machine), pinIndex: null }))
      this.threads = [...pinned, ...others]
      this.online = true
    } catch (error) {
      this.online = false
      console.error(`${this.config.label}: ${error instanceof Error ? error.message : error}`)
      return
    }
    await this.readWaiting()
    if (Date.now() - this.insightsAt > INSIGHTS_EVERY_MS) {
      this.insightsAt = Date.now()
      const [limits, usage] = await Promise.allSettled([
        readLimits(net, this.session, this.id),
        hasScope(this.session, DIAGNOSTICS_SCOPE) ? readUsage(net, this.session) : Promise.resolve(null),
      ])
      this.insights = {
        ...this.insights,
        limits: limits.status === 'fulfilled' ? limits.value : { missing: String(limits.reason) },
        usage: usage.status === 'fulfilled' ? usage.value : { missing: String(usage.reason) },
      }
    }
  }

  /** This round's read of the machine. One that stalls counts as offline, so the other machines go on. */
  async refreshWithin(ms = READ_TIMEOUT_MS) {
    // The stalled read is left to fail on its own; the next round starts a fresh one.
    if (await within(this.refresh(), ms)) return
    this.online = false
    console.error(`${this.config.label}: no answer in ${ms / 1000} s`)
  }

  /** Reads what each asking thread is waiting on, once per change of that thread. */
  private async readWaiting() {
    const asking = this.threads.filter(needsYou)
    for (const id of this.waiting.keys()) if (!asking.some(t => t.id === id)) this.waiting.delete(id)
    await Promise.all(asking.slice(0, 6).map(async t => {
      if (this.waiting.get(t.id)?.at === t.updatedAt) return
      try {
        const live = fromSnapshot(await fetchThread(net, this.session, t.id) as never)
        this.waiting.set(t.id, { at: t.updatedAt, text: requestSummary(live.requests[0]) })
      } catch { /* tried again next refresh */ }
    }))
  }

  waitingOn(threadId: string) { return this.waiting.get(threadId)?.text ?? '' }

  /** The newest reply in a thread, for a notification's summary. */
  async latestReply(threadId: string): Promise<string> {
    const live = fromSnapshot(await fetchThread(net, this.session, threadId) as never)
    return [...live.messages].reverse().find(m => m.role === 'assistant' && m.text.trim())?.text ?? ''
  }

  page(): PageMachine { return { id: this.id, label: this.config.label, online: this.online, insights: this.insights } }
}

function keyMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

const RECIPIENT = 'x-evenhub-recipient-id'
const recipientOf = (req: IncomingMessage) => String(req.headers[RECIPIENT] ?? '').trim()

function normalizePrefix(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '')
  return trimmed ? `/${trimmed}` : ''
}

/** The small JSON body of a notify POST ({"receivedIds": [...]}); anything else reads as empty, and null means too big. */
function readBody(req: IncomingMessage): Promise<{ receivedIds?: unknown } | null> {
  return new Promise(resolve => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 64_000) resolve(null) // the rest is read and dropped
      else chunks.push(chunk)
    })
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {}) } catch { resolve({}) } })
    req.on('error', () => resolve({}))
  })
}

/** Starts reading the machines and answering the phone. Closing the server stops both. */
export function main() {
  const key = process.env.WIDGET_KEY ?? ''
  if (key.length < 16) throw new Error('Set WIDGET_KEY to a random secret of 16 characters or more.')
  const machines = machineConfigs().map(c => new Watched(c))
  if (!machines.length) throw new Error('Set T3_MACHINES, or T3_ORIGIN and T3_TOKEN.')

  const notifier = new Notifier(process.env.NOTIFY_STATE || join(homedir(), '.local/state/thread-lens-bridge/notify.json'))
  let data: WidgetData | null = null
  const build = () => {
    const byId = new Map(machines.map(m => [m.id, m]))
    const threads = machines.flatMap(m => m.threads)
    const waitingOn = (t: SummaryThread) => byId.get(t.machineId)?.waitingOn(t.id) ?? ''
    const pages = machines.map(m => m.page())
    notifier.update(threads, waitingOn, pages)
    data = widgetData({ threads, machines: pages, waitingOn, now: Date.now() })
  }
  let refreshing = false
  const refresh = async () => {
    if (refreshing) return // a slow machine must not pile up overlapping reads
    refreshing = true
    try {
      await Promise.all(machines.map(m => m.refreshWithin()))
      build()
      // Runs that just ended: read their reply, for phones that want a summary in the pop-up.
      const byId = new Map(machines.map(m => [m.id, m]))
      // A read that fails or stalls is tried again next round; the pop-up goes out without a summary after a while.
      await Promise.all(notifier.needSummary().map(e => within((async () => {
        try { notifier.setSummary(e.id, (await byId.get(e.machineId)?.latestReply(e.threadId)) || ' ') } catch { /* next refresh */ }
      })(), READ_TIMEOUT_MS)))
    } catch (error) {
      console.error(`refresh: ${error instanceof Error ? error.message : error}`)
    } finally {
      refreshing = false
    }
  }
  void refresh()
  const timer = setInterval(() => void refresh(), SHELL_EVERY_MS)

  const port = Number(process.env.PORT ?? 8790)
  const host = process.env.HOST ?? '127.0.0.1'
  const prefix = normalizePrefix(process.env.BRIDGE_PATH ?? '')
  // Optional, but without it /notify answers to a phone's Even ID alone: say so where the bridge starts.
  if (prefix.length < 17) {
    console.warn(`Warning: ${prefix ? 'BRIDGE_PATH is short' : 'BRIDGE_PATH is not set'}. Glasses pop-ups (/notify) carry no WIDGET_KEY, so anyone who can reach this bridge and knows your phone's Even ID can read them. Set BRIDGE_PATH to a random path (openssl rand -hex 16) and add it to VITE_WIDGET_ENDPOINT. See tools/bridge/bridge.env.example.`)
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://bridge')
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    let path = url.pathname
    if (prefix) {
      const expected = `${prefix}/`
      if (path.length <= expected.length || !keyMatches(path.slice(0, expected.length), expected)) {
        return send(404, { error: 'not found' })
      }
      path = path.slice(prefix.length)
    }
    // Glasses notifications: the Even app polls with its recipient id, which a keyed widget request vouched for.
    if (path === '/notify') {
      if (req.method !== 'POST') return send(405, { error: 'method not allowed' })
      void readBody(req).then(body => {
        if (!body) return send(413, { error: 'too large' })
        const recipient = recipientOf(req)
        const notification = notifier.poll(recipient, body.receivedIds)
        const accepted = Array.isArray(body.receivedIds) ? body.receivedIds.length : 0
        if (notification || accepted) console.log(`notify: phone ${recipient.slice(0, 6)} accepted ${accepted}, sent ${notification?.id ?? 'nothing'}`)
        // The Even app wants `available: true` on a notice; null means nothing to show.
        send(200, { notification: notification ? { available: true, ...notification } : null })
      })
      return
    }
    if (req.method !== 'GET') return send(405, { error: 'method not allowed' })
    const authorized = keyMatches(url.searchParams.get('key') ?? '', key)
    // Without the key, /health says only that the bridge is up; machine names stay private.
    if (path === '/health') return send(200, authorized ? { ok: true, machines: machines.map(m => ({ label: m.config.label, online: m.online })), notifyPhones: notifier.boundCount } : { ok: true })
    // GET /notify-test?key=...&delay=30 queues a test pop-up for every bound phone.
    if (path === '/notify-test') {
      if (!authorized) return send(401, { error: 'bad key' })
      const delay = Math.min(600, Math.max(0, Number(url.searchParams.get('delay') ?? 0) || 0))
      const at = Date.now() + delay * 1000
      // ?all=1 queues one of each kind (question, finished, failed, limit, spend).
      const queued = url.searchParams.get('all') ? notifier.testAll(at) : [notifier.test(at).id]
      return send(200, { queued, phones: notifier.boundCount })
    }
    if (path !== '/widget') return send(404, { error: 'not found' })
    if (!authorized) return send(401, { error: 'bad key' })
    if (recipientOf(req) && !notifier.knows(recipientOf(req))) console.log(`notify: linked phone ${recipientOf(req).slice(0, 6)}`)
    notifier.bind(recipientOf(req), parsePrefs(url.searchParams.get('prefs')))
    try {
      build() // timers ("running 3:12") move on between refreshes
    } catch (error) {
      console.error(`build: ${error instanceof Error ? error.message : error}`)
    }
    send(200, data)
  })
  server.on('close', () => clearInterval(timer))
  return server.listen(port, host, () => console.log(`Thread Lens widget bridge on http://${host}:${port}`))
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) main()
