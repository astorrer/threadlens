/**
 * Glasses notifications for the Dashboard widget, shown as pop-ups even when the T3 app is closed.
 *
 * The Even Realities app POSTs to the notify endpoint every minute with only an opaque recipient id
 * (X-EvenHub-Recipient-Id) and the ids it accepted since last time. It cannot send the widget key there,
 * so the bridge trusts a recipient id only after it came with the right key on a widget data request.
 * That request also carries the phone's choices (what to notify about, quiet hours, how much to say).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { money, todaySpend, usageAccounts, type PageMachine } from '../glasses/pages'
import { DEFAULT_NOTIFY, normalizeNotify, type NotifySettings } from '../settings'
import { limitWarnings } from '../t3/limits'
import { isBusy } from '../t3/pinned'
import type { SummaryThread } from './summary'
import { needsYou } from './summary'

export interface Notice { id: string; title: string; description: string }

/** The phone's choices, plus its daily budget and time zone (for quiet hours). */
export interface NotifyPrefs extends NotifySettings { budget: number; tz: string }

export const DEFAULT_PREFS: NotifyPrefs = { ...DEFAULT_NOTIFY, budget: 0, tz: 'UTC' }

export function parsePrefs(raw: string | null | undefined): NotifyPrefs | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    const tz = typeof o.tz === 'string' && validZone(o.tz) ? o.tz : 'UTC'
    const budget = typeof o.budget === 'number' && o.budget > 0 ? o.budget : 0
    return { ...normalizeNotify(o), budget, tz }
  } catch {
    return null
  }
}

function validZone(tz: string) {
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true } catch { return false }
}

/** "HH:MM" now in that time zone. */
function clockIn(tz: string, now: number) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)
}

/** The day in that time zone, so "once a day" warnings follow the phone's day. */
function dayIn(tz: string, now: number) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now)
}

export function isQuiet(prefs: Pick<NotifyPrefs, 'quietFrom' | 'quietTo' | 'tz'>, now: number): boolean {
  const { quietFrom: from, quietTo: to } = prefs
  if (!from || !to || from === to) return false
  const t = clockIn(prefs.tz, now)
  return from < to ? t >= from && t < to : t >= from || t < to
}

type Kind = 'ask' | 'finished' | 'failed'

interface ThreadEvent {
  id: string
  kind: Kind
  pinned: boolean
  name: string
  /** What it asks, or the start of its reply; used when the phone wants a summary. */
  summary: string
  at: number
  machineId: string
  threadId: string
}

/** How long a "finished" or "failed" notice waits for the glasses (for example, while they are off). */
const EVENT_TTL_MS = 30 * 60_000
const ACKED_MAX = 300
/** How many accepted ids one notify POST may add; the Even app sends only a few. */
const RECEIVED_MAX = 50
/** How long a test notice stays on offer after its time. */
const TEST_TTL_MS = 10 * 60_000
/** How long a finished or failed notice waits for its summary before going out without one. */
const SUMMARY_WAIT_MS = 2 * 60_000
const MAX_RECIPIENTS = 20

const short = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

const WORDS: Record<Kind, [string, string]> = {
  ask: ['Needs you', 'Waiting for your answer.'],
  finished: ['Finished', 'Ready for your next message.'],
  failed: ['Failed', 'The run failed.'],
}

/** A thread's pop-up: what happened and its name, then the summary or a plain line. */
function threadNotice(e: Pick<ThreadEvent, 'kind' | 'name' | 'summary'>, prefs: NotifyPrefs): Omit<Notice, 'id'> {
  return {
    title: short(`${WORDS[e.kind][0]}: ${e.name}`, 100),
    description: short((prefs.detail === 'summary' && e.summary.trim()) || WORDS[e.kind][1], 1000),
  }
}

export class Notifier {
  private recipients: string[] = []
  private prefs = new Map<string, NotifyPrefs>()
  private acked = new Map<string, string[]>()
  /**
   * When each asking thread started asking (its updatedAt then), so its notice keeps one id.
   * Saved with the acks, so a restart does not give a wait that was already shown a new id.
   */
  private since = new Map<string, { machine: string; at: string }>()
  private asks: ThreadEvent[] = []
  /** Finished and failed runs, kept for a while so glasses that were off still hear of them. */
  private done: ThreadEvent[] = []
  private statuses: Map<string, string> | null = null
  private machines: PageMachine[] = []
  /** Test notices (from /notify-test), each shown from its time on, worded for the phone's choices. */
  private tests: Array<{ id: string; at: number; make: (prefs: NotifyPrefs) => Notice }> = []

  constructor(private readonly file?: string) {
    if (!file) return
    let saved: { recipients?: unknown; prefs?: Record<string, unknown>; acked?: Record<string, unknown>; since?: Record<string, unknown> }
    try {
      saved = JSON.parse(readFileSync(file, 'utf8')) ?? {}
    } catch (error) {
      // No file yet is a first run. Anything else forgets every phone, so say so.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`notify: cannot read ${file}, starting empty: ${error instanceof Error ? error.message : error}`)
      return
    }
    if (Array.isArray(saved.recipients)) this.recipients = saved.recipients.filter((r): r is string => typeof r === 'string')
    for (const [id, p] of Object.entries(saved.prefs ?? {})) {
      const prefs = parsePrefs(JSON.stringify(p))
      if (prefs) this.prefs.set(id, prefs)
    }
    // What each phone already showed, so a restart does not show it again.
    for (const [id, ids] of Object.entries(saved.acked ?? {})) {
      if (Array.isArray(ids)) this.acked.set(id, ids.filter((i): i is string => typeof i === 'string').slice(-ACKED_MAX))
    }
    for (const [key, v] of Object.entries(saved.since ?? {})) {
      const { machine, at } = (v ?? {}) as { machine?: unknown; at?: unknown }
      if (typeof machine === 'string' && typeof at === 'string') this.since.set(key, { machine, at })
    }
  }

  get boundCount() { return this.recipients.length }

  knows(recipient: string) { return Boolean(recipient) && this.recipients.includes(recipient) }

  /** A widget data request with the right key: notifications may go to this phone, with these choices. */
  bind(recipient: string, prefs: NotifyPrefs | null) {
    if (!recipient) return
    const known = this.recipients.includes(recipient)
    const changed = prefs && JSON.stringify(this.prefs.get(recipient)) !== JSON.stringify(prefs)
    if (known && !changed) return
    if (!known) this.recipients = [...this.recipients, recipient].slice(-MAX_RECIPIENTS)
    if (prefs) this.prefs.set(recipient, prefs)
    this.save()
  }

  private save() {
    if (!this.file) return
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
      const mine = <T>(map: Map<string, T>) => Object.fromEntries(this.recipients.flatMap(r => (map.has(r) ? [[r, map.get(r)]] : [])))
      // A whole new file, then a rename: a crash mid-write cannot leave half a file behind.
      const temp = `${this.file}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify({ recipients: this.recipients, prefs: mine(this.prefs), acked: mine(this.acked), since: Object.fromEntries(this.since) }) + '\n', { mode: 0o600 })
      renameSync(temp, this.file)
    } catch (error) {
      console.error(`notify: cannot save ${this.file}: ${error instanceof Error ? error.message : error}`)
    }
  }

  /**
   * A fresh look at the threads. Asking threads are notices for as long as they ask; a run that ends
   * (finished or failed) is one notice, kept for a while.
   */
  update(threads: SummaryThread[], waitingOn: (t: SummaryThread) => string, machines: PageMachine[], now = Date.now()) {
    this.machines = machines
    const multi = machines.length > 1
    const nameOf = (t: SummaryThread) => `${t.title}${multi ? ` (${t.machineLabel})` : ''}`
    const keyOf = (t: SummaryThread) => `${t.machineId}:${t.id}`
    const base = (t: SummaryThread) => ({ pinned: t.pinIndex !== null, name: nameOf(t), machineId: t.machineId, threadId: t.id })

    const asking = threads.filter(needsYou)
    const keys = new Set(asking.map(keyOf))
    // A machine not read yet (just after start) or offline keeps its waits: its threads are not known.
    const offline = new Set(machines.filter(m => !m.online).map(m => m.id))
    let changed = false
    for (const [key, { machine }] of this.since) {
      if (!keys.has(key) && !offline.has(machine)) { this.since.delete(key); changed = true }
    }
    this.asks = asking.map(t => {
      const key = keyOf(t)
      if (!this.since.has(key)) { this.since.set(key, { machine: t.machineId, at: t.updatedAt }); changed = true }
      const since = this.since.get(key)!.at
      return { ...base(t), id: `${key}:${since}`, kind: 'ask' as const, summary: waitingOn(t), at: Date.parse(since) || now }
    }).sort((a, b) => a.at - b.at)
    if (changed) this.save()

    // Runs that ended since the last look. Nothing counts on the first look after start-up.
    const before = this.statuses
    this.statuses = new Map(threads.map(t => [keyOf(t), t.status]))
    this.done = this.done.filter(e => now - e.at < EVENT_TTL_MS)
    if (!before) return
    for (const t of threads) {
      const was = before.get(keyOf(t))
      if (!was || was === t.status) continue
      if (t.status === 'failed') this.done.push({ ...base(t), id: `${keyOf(t)}:failed:${t.updatedAt}`, kind: 'failed', summary: '', at: now })
      else if (t.status === 'completed' && isBusy(was) && !needsYou(t)) this.done.push({ ...base(t), id: `${keyOf(t)}:done:${t.updatedAt}`, kind: 'finished', summary: '', at: now })
    }
  }

  /** Ended runs whose reply has not been read yet, for a summary. */
  needSummary(): Array<{ id: string; machineId: string; threadId: string }> {
    return this.done.filter(e => !e.summary).map(({ id, machineId, threadId }) => ({ id, machineId, threadId }))
  }

  setSummary(id: string, text: string) {
    const event = this.done.find(e => e.id === id)
    if (event) event.summary = short(text, 300)
  }

  /** Queues a test notice for every bound phone, shown from `at` on (kept for 10 minutes). */
  test(at: number): Notice {
    const notice = { id: `test:${at}`, title: 'T3 Code test', description: 'Glasses notifications work. A thread that needs you shows here.' }
    this.queueTests([{ id: notice.id, at, make: () => notice }])
    return notice
  }

  /** One sample of each kind of pop-up, in the phone's wording. The Even app takes one a minute. */
  testAll(at: number): string[] {
    const sample = (kind: Kind, name: string, summary: string, i: number) => {
      const id = `test:${at}:${kind}`
      return { id, at: at + i, make: (prefs: NotifyPrefs) => ({ ...threadNotice({ kind, name, summary }, prefs), id }) }
    }
    const items = [
      sample('ask', 'Test thread', 'Run the database migration now? (yes / no)', 0),
      sample('finished', 'Test thread', 'Done: the tests pass and the PR is ready for review.', 1),
      sample('failed', 'Test thread', 'npm test failed: 2 tests in src/api.test.ts.', 2),
      { id: `test:${at}:limit`, at: at + 3, make: () => ({ id: `test:${at}:limit`, title: 'T3 Code limit', description: 'Claude weekly 92% used · resets in 2d 4h (test)' }) },
      { id: `test:${at}:budget`, at: at + 4, make: (p: NotifyPrefs) => ({ id: `test:${at}:budget`, title: 'T3 Code spend', description: `Today's spend is $31.20, over your ${money(p.budget || 25)} budget. (test)` }) },
    ]
    this.queueTests(items)
    return items.map(t => t.id)
  }

  private queueTests(items: Notifier['tests']) {
    this.tests = [...this.tests.filter(t => t.at > Date.now() - TEST_TTL_MS), ...items]
  }

  /** Everything this phone wants to hear about now, oldest first, as pop-ups. */
  noticesFor(prefs: NotifyPrefs, now = Date.now()): Notice[] {
    const wanted = (e: ThreadEvent) =>
      e.kind === 'ask' ? prefs.asking
        : e.kind === 'finished' ? prefs.finishedPinned && e.pinned
          : prefs.failed === 'all' || (prefs.failed === 'pinned' && e.pinned)
    // A phone that wants a summary waits a little for the reply to be read, so it does not get (and accept) the plain line instead.
    const ready = (e: ThreadEvent) => e.kind === 'ask' || prefs.detail !== 'summary' || Boolean(e.summary) || now - e.at >= SUMMARY_WAIT_MS
    const threads = [...this.asks, ...this.done].filter(e => wanted(e) && ready(e)).sort((a, b) => a.at - b.at).map(e => ({ ...threadNotice(e, prefs), id: e.id }))

    const day = dayIn(prefs.tz, now)
    const limits = limitWarnings(usageAccounts(this.machines), prefs.limitPercent, now)
      .map(w => ({ id: `limit:${w.key}:${prefs.limitPercent}:${day}`, title: 'T3 Code limit', description: short(w.text, 1000) }))
    const spent = todaySpend(this.machines)
    const budget = prefs.overBudget && prefs.budget > 0 && spent !== null && spent >= prefs.budget
      ? [{ id: `budget:${prefs.budget}:${day}`, title: 'T3 Code spend', description: `Today's spend is ${money(spent)}, over your ${money(prefs.budget)} budget.` }]
      : []
    return [...threads, ...limits, ...budget]
  }

  /**
   * One notify POST: record what was accepted, then return the first notice this phone has not
   * accepted yet. Unknown recipients get nothing; quiet hours hold notices back until they end.
   */
  poll(recipient: string, receivedIds: unknown, now = Date.now()): Notice | null {
    if (!this.knows(recipient)) return null
    const prefs = this.prefs.get(recipient) ?? DEFAULT_PREFS
    this.tests = this.tests.filter(t => t.at > now - TEST_TTL_MS)
    // Only ids of notices that are still on offer count, and only a few per POST: junk cannot push real acks out.
    const live = new Set([...this.asks, ...this.done, ...this.tests, ...this.noticesFor(prefs, now)].map(n => n.id))
    const ids = Array.isArray(receivedIds) ? receivedIds.filter((id): id is string => typeof id === 'string' && live.has(id)).slice(0, RECEIVED_MAX) : []
    const acked = this.acked.get(recipient) ?? []
    const fresh = [...new Set(ids)].filter(id => !acked.includes(id))
    const next = [...acked, ...fresh]
    // Over the cap, forget acks of notices that are gone (oldest first); a live one is never forgotten.
    for (let extra = next.length - ACKED_MAX, i = 0; extra > 0 && i < next.length;) {
      if (live.has(next[i])) i++
      else { next.splice(i, 1); extra-- }
    }
    this.acked.set(recipient, next)
    if (fresh.length) this.save()
    const test = this.tests.filter(t => t.at <= now).sort((a, b) => a.at - b.at).find(t => !next.includes(t.id))
    if (test) return test.make(prefs)
    if (isQuiet(prefs, now)) return null
    return this.noticesFor(prefs, now).find(n => !next.includes(n.id)) ?? null
  }
}
