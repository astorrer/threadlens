import { DEFAULT_SEND_DELAY, normalizeSendDelay } from './audio/hold'
import { DEFAULT_RECORD_LIMIT, DEFAULT_VOICE_PROMPT, OLD_VOICE_PROMPTS, RECORD_LIMITS } from './config'
import { normalizeMenuOrder, type MenuOrder } from './glasses/menuOrder'
import type { Store } from './t3/session'

export type RuntimeMode = 'approval-required' | 'auto-accept-edits' | 'auto' | 'full-access'

/** Where new threads are created and how they run. Edited on the phone, never on the glasses. */
export interface NewThreadSettings {
  /** A project id, or 'scratch' for a "no project" thread. */
  projectId: string
  /** Empty means "use the server's default model". */
  instanceId: string
  model: string
  runtimeMode: RuntimeMode
  voicePrompt: string
  /** Added after everything said on the glasses. {lines} and {chars} become how much reply fits. Empty adds nothing. */
  voiceNote: string
  /** Turn speech into text on the T3 server and send the text. Off, or if the server can't: send the WAV. */
  transcribeOnServer: boolean
  /** Seconds to wait before a voice message goes out, during which it can be cancelled. 0 sends at once. */
  sendDelay: number
  /** The longest voice message, in seconds; at this length it sends on its own, or stops for review. */
  maxRecordSeconds: number
  /** Releasing (or, hands-free, a tap) stops the recording and waits for a tap to send. */
  reviewBeforeSend: boolean
  /** How much the glasses fit on screen. The font itself has a fixed size. */
  density: Density
  /** What one swipe moves in a thread or a page: a couple of lines, or a whole screen. */
  scrollBy: ScrollBy
  clock: ClockFormat
  /** Shown beside each thread title in the glasses list. */
  listFields: ListField[]
  /** List threads that are not pinned under a heading for each project. */
  groupByProject: boolean
  /** Threads grouped in T3 share one row in the list, which opens to show them. */
  threadGroups: boolean
  /** Pages shown on the glasses, and the one the app opens on. */
  pages: Page[]
  startPage: Page
  threadPages: ThreadPage[]
  alerts: AlertSettings
  /** Glasses pop-ups sent by the widget bridge. */
  notify: NotifySettings
  /** Daily spend, in dollars, past which the header warns. 0 is off. */
  dailyBudget: number
  /** Replies offered in the thread menu on the glasses; empty hides them. */
  quickReplies: string[]
  /** Approve or deny from the dashboard's "needs you" lines. */
  dashboardActions: boolean
  /** Show limits that belong to one model (like "Weekly · Fable") on the Usage page, dashboard and in warnings. */
  perModelLimits: boolean
  /** The order of the glasses' menus, for the ones you changed. */
  menuOrder: MenuOrder
  /** The menu item picked last comes first the next time. */
  lastPickFirst: boolean
  /**
   * Replies read aloud on the phone (and so its Bluetooth headphones), made by the T3 server. This is
   * the setup for machines that have none of their own in `readAloudByMachine`.
   */
  readAloud: ReadAloudSettings
  /** Each machine's own read-aloud setup, by machine id: machines have their own voices and keys. */
  readAloudByMachine: Record<string, ReadAloudSettings>
  /** The machine whose read-aloud setup the Voice tab shows; empty for the default machine. */
  readAloudMachine: string
  /**
   * Each machine's own defaults for new threads, by machine id: projects and models belong to a machine.
   * The top-level project, model and permissions are for machines without their own.
   */
  newThreadByMachine: Record<string, NewThreadDefaults>
  /** Models starred on each machine, by machine id, in the order they were starred. The glasses step through them. */
  favoriteModels: Record<string, FavoriteModel[]>
}

/** A starred model. The name is kept so the glasses can show it without asking the server. */
export interface FavoriteModel {
  instanceId: string
  model: string
  name: string
}

export const sameModel = (a: { instanceId: string; model: string }, b: { instanceId: string; model: string }) =>
  a.instanceId === b.instanceId && a.model === b.model

/** What a new thread on one machine starts with. */
export type NewThreadDefaults = Pick<NewThreadSettings, 'projectId' | 'instanceId' | 'model' | 'runtimeMode'>

/** The settings a new thread on this machine starts with: its own defaults, or the shared ones. */
export function newThreadFor(settings: NewThreadSettings, machineId: string | undefined): NewThreadSettings {
  const own = machineId ? settings.newThreadByMachine[machineId] : undefined
  return own ? { ...settings, ...own } : settings
}

/**
 * A project saved for one machine may not exist on another (1.0.0 kept one project for all): there, start
 * the thread with no project. With no project list yet (still loading), keep it.
 */
export function projectOn(projectId: string, projects: { id: string }[]): string {
  return projectId === 'scratch' || !projects.length || projects.some(p => p.id === projectId) ? projectId : 'scratch'
}

export type ReadAloudProvider = 'local' | 'xai' | 'openrouter' | 'elevenlabs'

export interface ReadAloudSettings {
  /** Off by default: nothing about reading aloud shows until it is turned on. */
  enabled: boolean
  provider: ReadAloudProvider
  /** Empty means the server's default (for local, the first downloaded model). */
  model: string
  /** Empty means the model's first voice. */
  voice: string
  speed: number
  /** Say "code skipped" instead of reading code blocks. */
  skipCode: boolean
  /** Read each new reply aloud once its thread finishes. */
  autoRead: boolean
  /** Which threads auto-read listens to. */
  autoReadScope: AutoReadScope
}

/** `open`: the thread or page on the glasses. `pinned`: that, and every pinned thread and page. */
export type AutoReadScope = 'open' | 'pinned'

export const AUTO_READ_SCOPES: Array<{ value: AutoReadScope; label: string }> = [
  { value: 'open', label: 'The thread on the glasses' },
  { value: 'pinned', label: 'Every pinned thread and page' },
]

export const READ_ALOUD_PROVIDERS: Array<{ value: ReadAloudProvider; label: string }> = [
  { value: 'local', label: 'Local model (on the T3 machine)' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'elevenlabs', label: 'ElevenLabs' },
  { value: 'xai', label: 'Grok TTS' },
]
export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5]
export const DEFAULT_READ_ALOUD: ReadAloudSettings = { enabled: false, provider: 'local', model: '', voice: '', speed: 1, skipCode: true, autoRead: false, autoReadScope: 'open' }

/** A machine's read-aloud setup: its own, or the shared one until it has its own. */
export function readAloudFor(settings: Pick<NewThreadSettings, 'readAloud' | 'readAloudByMachine'>, machineId: string | undefined): ReadAloudSettings {
  return (machineId && settings.readAloudByMachine[machineId]) || settings.readAloud
}

function normalizeReadAloud(raw: unknown): ReadAloudSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_READ_ALOUD
  return {
    // An early test build had an 'off' provider instead of this switch.
    enabled: typeof o.enabled === 'boolean' ? o.enabled && o.provider !== 'off' : d.enabled,
    provider: READ_ALOUD_PROVIDERS.some(p => p.value === o.provider) ? (o.provider as ReadAloudProvider) : d.provider,
    model: typeof o.model === 'string' ? o.model.slice(0, 160) : d.model,
    voice: typeof o.voice === 'string' ? o.voice.slice(0, 160) : d.voice,
    speed: READ_ALOUD_SPEEDS.includes(o.speed as number) ? (o.speed as number) : d.speed,
    skipCode: typeof o.skipCode === 'boolean' ? o.skipCode : d.skipCode,
    autoRead: typeof o.autoRead === 'boolean' ? o.autoRead : d.autoRead,
    autoReadScope: AUTO_READ_SCOPES.some(a => a.value === o.autoReadScope) ? (o.autoReadScope as AutoReadScope) : d.autoReadScope,
  }
}

/** Short alerts across the glasses header. Each is optional. */
export interface AlertSettings {
  needsYou: boolean
  finished: boolean
  failed: boolean
  /** A page made by a thread was rewritten. */
  pageUpdated: boolean
  /** When the app opens (or comes back), go straight to a question that waits on you. */
  openOnAsk: boolean
  /** Warn when a usage limit passes this percent. 0 is off. */
  limitPercent: number
}

/** Glasses pop-ups (sent by the widget bridge), shown even when the app is closed. */
export interface NotifySettings {
  /** A pinned thread finished and waits for your next message. */
  finishedPinned: boolean
  /** Any thread (pinned or not) asks a question or wants an approval. */
  asking: boolean
  failed: 'pinned' | 'all' | 'off'
  /** A usage limit passed this percent. 0 is off. */
  limitPercent: number
  /** Today's spend reached the daily budget (when one is set). */
  overBudget: boolean
  /** Quiet hours, "HH:MM" each; equal (or empty) is off. */
  quietFrom: string
  quietTo: string
  /** What the pop-up says: the thread's name only, or a short summary too. */
  detail: 'name' | 'summary'
}

export const DEFAULT_NOTIFY: NotifySettings = {
  finishedPinned: true, asking: true, failed: 'pinned', limitPercent: 90, overBudget: true, quietFrom: '', quietTo: '', detail: 'name',
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

export function normalizeNotify(raw: unknown): NotifySettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const flag = (key: 'finishedPinned' | 'asking' | 'overBudget') => (typeof o[key] === 'boolean' ? (o[key] as boolean) : DEFAULT_NOTIFY[key])
  const time = (v: unknown) => (typeof v === 'string' && HHMM.test(v) ? v : '')
  return {
    finishedPinned: flag('finishedPinned'),
    asking: flag('asking'),
    failed: o.failed === 'all' || o.failed === 'off' ? o.failed : 'pinned',
    limitPercent: LIMIT_THRESHOLDS.includes(o.limitPercent as number) ? (o.limitPercent as number) : DEFAULT_NOTIFY.limitPercent,
    overBudget: flag('overBudget'),
    quietFrom: time(o.quietFrom),
    quietTo: time(o.quietTo),
    detail: o.detail === 'summary' ? 'summary' : 'name',
  }
}

export const LIMIT_THRESHOLDS = [0, 70, 80, 90, 95]
export const BUDGETS = [0, 10, 25, 50, 100, 250, 500]
export const DEFAULT_ALERTS: AlertSettings = { needsYou: true, finished: true, failed: true, pageUpdated: false, openOnAsk: false, limitPercent: 90 }
export const DEFAULT_QUICK_REPLIES = ['Continue', 'Ship it', 'Explain briefly', 'Stop and summarize']
/** The glasses menu allows 10 items and 32 bytes per label. */
export const MAX_QUICK_REPLIES = 5
export const MAX_QUICK_REPLY = 28

/** Trimmed, de-duplicated, capped to what the glasses menu can show. */
export function normalizeQuickReplies(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_QUICK_REPLIES]
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const text = typeof item === 'string' ? item.replace(/\s+/g, ' ').trim().slice(0, MAX_QUICK_REPLY) : ''
    if (text && !seen.has(text.toLowerCase())) { seen.add(text.toLowerCase()); out.push(text) }
  }
  return out.slice(0, MAX_QUICK_REPLIES)
}

function normalizeAlerts(raw: unknown): AlertSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const flag = (key: keyof Omit<AlertSettings, 'limitPercent'>) => (typeof o[key] === 'boolean' ? (o[key] as boolean) : DEFAULT_ALERTS[key])
  return {
    needsYou: flag('needsYou'), finished: flag('finished'), failed: flag('failed'), pageUpdated: flag('pageUpdated'), openOnAsk: flag('openOnAsk'),
    limitPercent: LIMIT_THRESHOLDS.includes(o.limitPercent as number) ? (o.limitPercent as number) : DEFAULT_ALERTS.limitPercent,
  }
}

export type Density = 'comfortable' | 'compact'

export type ScrollBy = 'line' | 'page'

export const SCROLL_BYS: Array<{ value: ScrollBy; label: string }> = [
  { value: 'line', label: 'A few lines' },
  { value: 'page', label: 'A whole screen' },
]

/** The glasses' built-in top-level pages, in the order they cycle. */
export type BuiltinPage = 'pinned' | 'dashboard' | 'usage' | 'tasks'

/** A page is a built-in one, or `thread:<machine>:<thread>`: a thread whose latest reply is the page. */
export type Page = BuiltinPage | `thread:${string}`

/** A page made by a thread: the thread keeps it up to date, and you change it by talking to the thread. */
export interface ThreadPage {
  id: `thread:${string}`
  machineId: string
  threadId: string
  title: string
  /** How the thread keeps the page current. */
  updates: PageUpdates
}

export type PageUpdates = 'timer' | 'events' | 'manual'

export const PAGE_UPDATES: Array<{ value: PageUpdates; label: string }> = [
  { value: 'timer', label: 'On a timer' },
  { value: 'events', label: 'When something happens' },
  { value: 'manual', label: 'Only when I ask' },
]

export const threadPageId = (machineId: string, threadId: string): ThreadPage['id'] => `thread:${machineId}:${threadId}`
export const isThreadPage = (page: Page): page is ThreadPage['id'] => page.startsWith('thread:')

export const PAGES: Array<{ value: BuiltinPage; label: string; hint: string }> = [
  { value: 'pinned', label: 'Threads', hint: 'Your pinned threads, then every other open thread, newest first.' },
  { value: 'dashboard', label: 'Dashboard', hint: 'What needs you, what is running, your machines, spend and limits.' },
  { value: 'usage', label: 'Usage', hint: 'Plan limits with reset credits, and token spend by model.' },
  { value: 'tasks', label: 'Scheduled tasks', hint: 'Your T3 scheduled tasks: run one now, or pause and resume it.' },
]

/** Enabled pages: built-ins in their fixed order, then thread pages in the order they were added. At least one. */
export function normalizePages(raw: unknown, threadPages: ThreadPage[] = []): Page[] {
  if (!Array.isArray(raw)) return [...PAGES.map(p => p.value), ...threadPages.map(p => p.id)]
  const pages: Page[] = [...PAGES.map(p => p.value).filter(v => raw.includes(v)), ...threadPages.map(p => p.id).filter(id => raw.includes(id))]
  return pages.length ? pages : ['pinned']
}

function normalizeThreadPages(raw: unknown): ThreadPage[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw.flatMap(p => {
    if (!p || typeof p !== 'object') return []
    const { machineId, threadId, title, updates } = p as Record<string, unknown>
    if (typeof machineId !== 'string' || typeof threadId !== 'string' || !machineId || !threadId) return []
    const id = threadPageId(machineId, threadId)
    if (seen.has(id)) return []
    seen.add(id)
    return [{ id, machineId, threadId, title: typeof title === 'string' && title ? title : 'Page', updates: PAGE_UPDATES.some(u => u.value === updates) ? (updates as PageUpdates) : 'timer' }]
  })
}

/** What the thread list shows beside each title. Shown in this order, joined with " · ". */
export type ListField = 'activity' | 'reply' | 'project' | 'machine'

export const LIST_FIELDS: Array<{ value: ListField; label: string; hint: string }> = [
  { value: 'activity', label: 'What it is doing', hint: 'The step a running thread is on, like $ pnpm test or edit auth.ts.' },
  { value: 'reply', label: 'Latest reply', hint: "The start of the agent's newest message." },
  { value: 'project', label: 'Project', hint: "The thread's project." },
  { value: 'machine', label: 'Machine', hint: 'Which machine it runs on, when you have more than one.' },
]

/** Valid, de-duplicated and in display order. Anything that is not a list falls back to the default. */
export function normalizeListFields(raw: unknown): ListField[] {
  if (!Array.isArray(raw)) return [...DEFAULT_LIST_FIELDS]
  return LIST_FIELDS.map(f => f.value).filter(v => raw.includes(v))
}

/** The time of day in the glasses' header row. */
export type ClockFormat = 'off' | '12h' | '24h'

export const CLOCKS: Array<{ value: ClockFormat; label: string }> = [
  { value: '12h', label: '12-hour (3:05 PM)' },
  { value: '24h', label: '24-hour (15:05)' },
  { value: 'off', label: 'Hidden' },
]

export const DENSITIES: Array<{ value: Density; label: string }> = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
]

export const RUNTIME_MODES: Array<{ value: RuntimeMode; label: string }> = [
  { value: 'approval-required', label: 'Ask before every action' },
  { value: 'auto-accept-edits', label: 'Auto-accept edits' },
  { value: 'auto', label: 'Auto' },
  { value: 'full-access', label: 'Full access' },
]

const DEFAULT_LIST_FIELDS: ListField[] = ['activity', 'machine']

/** Starts the default note on reply length. Messages sent before the note was editable start it this way. */
export const FIT_NOTE_START = 'I read your reply on small glasses'

/** The default note added after everything said on the glasses. */
export const DEFAULT_VOICE_NOTE = `${FIT_NOTE_START} that fit about {lines} lines of 50 characters ` +
  '(roughly {chars} characters). Keep it that short if you can: answer first, plain text, no tables or code blocks.'

export const DEFAULT_SETTINGS: NewThreadSettings = {
  projectId: 'scratch',
  instanceId: '',
  model: '',
  runtimeMode: 'auto',
  voicePrompt: DEFAULT_VOICE_PROMPT,
  voiceNote: DEFAULT_VOICE_NOTE,
  transcribeOnServer: true,
  sendDelay: DEFAULT_SEND_DELAY,
  maxRecordSeconds: DEFAULT_RECORD_LIMIT,
  reviewBeforeSend: false,
  density: 'comfortable',
  scrollBy: 'line',
  clock: '12h',
  listFields: DEFAULT_LIST_FIELDS,
  groupByProject: false,
  threadGroups: true,
  pages: PAGES.map(p => p.value),
  startPage: 'pinned',
  threadPages: [],
  alerts: DEFAULT_ALERTS,
  notify: DEFAULT_NOTIFY,
  dailyBudget: 0,
  quickReplies: DEFAULT_QUICK_REPLIES,
  dashboardActions: true,
  perModelLimits: true,
  menuOrder: {},
  lastPickFirst: false,
  readAloud: DEFAULT_READ_ALOUD,
  readAloudByMachine: {},
  readAloudMachine: '',
  newThreadByMachine: {},
  favoriteModels: {},
}

const KEY = 't3g2.settings'
const isRuntime = (v: unknown): v is RuntimeMode => RUNTIME_MODES.some(m => m.value === v)

const upgradePrompt = (prompt: string) => (!prompt || OLD_VOICE_PROMPTS.includes(prompt) ? DEFAULT_VOICE_PROMPT : prompt)

export function normalizeSettings(raw: unknown): NewThreadSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof NewThreadSettings, unknown>>
  const text = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback)
  return {
    projectId: text(o.projectId, DEFAULT_SETTINGS.projectId) || DEFAULT_SETTINGS.projectId,
    instanceId: text(o.instanceId, ''),
    model: text(o.model, ''),
    runtimeMode: isRuntime(o.runtimeMode) ? o.runtimeMode : DEFAULT_SETTINGS.runtimeMode,
    voicePrompt: upgradePrompt(text(o.voicePrompt, '').trim()),
    voiceNote: text(o.voiceNote, DEFAULT_VOICE_NOTE).trim(),
    transcribeOnServer: typeof o.transcribeOnServer === 'boolean' ? o.transcribeOnServer : true,
    sendDelay: normalizeSendDelay(o.sendDelay),
    maxRecordSeconds: RECORD_LIMITS.includes(o.maxRecordSeconds as number) ? (o.maxRecordSeconds as number) : DEFAULT_RECORD_LIMIT,
    reviewBeforeSend: o.reviewBeforeSend === true,
    density: o.density === 'compact' ? 'compact' : 'comfortable',
    scrollBy: o.scrollBy === 'page' ? 'page' : 'line',
    clock: CLOCKS.some(c => c.value === o.clock) ? (o.clock as ClockFormat) : DEFAULT_SETTINGS.clock,
    listFields: normalizeListFields(o.listFields),
    groupByProject: o.groupByProject === true,
    threadGroups: o.threadGroups !== false,
    // Settings saved before the Scheduled tasks page existed (they have no `alerts` yet) get it switched on.
    ...pagesOf(Array.isArray(o.pages) && o.alerts === undefined && !o.pages.includes('tasks') ? [...o.pages, 'tasks'] : o.pages, o.startPage, normalizeThreadPages(o.threadPages)),
    alerts: normalizeAlerts(o.alerts),
    notify: normalizeNotify(o.notify),
    dailyBudget: BUDGETS.includes(o.dailyBudget as number) ? (o.dailyBudget as number) : 0,
    quickReplies: normalizeQuickReplies(o.quickReplies),
    dashboardActions: typeof o.dashboardActions === 'boolean' ? o.dashboardActions : true,
    perModelLimits: typeof o.perModelLimits === 'boolean' ? o.perModelLimits : true,
    menuOrder: normalizeMenuOrder(o.menuOrder),
    lastPickFirst: o.lastPickFirst === true,
    readAloud: normalizeReadAloud(o.readAloud),
    readAloudByMachine: Object.fromEntries(Object.entries(o.readAloudByMachine && typeof o.readAloudByMachine === 'object' ? o.readAloudByMachine : {})
      .slice(0, 20).map(([id, r]) => [id.slice(0, 200), normalizeReadAloud(r)])),
    // Saved by 1.1.4 inside readAloud.
    readAloudMachine: typeof o.readAloudMachine === 'string' ? o.readAloudMachine.slice(0, 200)
      : typeof (o.readAloud as { machineId?: unknown } | undefined)?.machineId === 'string' ? (o.readAloud as { machineId: string }).machineId.slice(0, 200) : '',
    newThreadByMachine: Object.fromEntries(Object.entries(o.newThreadByMachine && typeof o.newThreadByMachine === 'object' ? o.newThreadByMachine : {})
      .slice(0, 20).map(([id, raw]) => {
        const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
        const own: NewThreadDefaults = {
          projectId: text(n.projectId, DEFAULT_SETTINGS.projectId) || DEFAULT_SETTINGS.projectId,
          instanceId: text(n.instanceId, ''),
          model: text(n.model, ''),
          runtimeMode: isRuntime(n.runtimeMode) ? n.runtimeMode : DEFAULT_SETTINGS.runtimeMode,
        }
        return [id.slice(0, 200), own]
      })),
    favoriteModels: normalizeFavorites(o.favoriteModels),
  }
}

function normalizeFavorites(raw: unknown): Record<string, FavoriteModel[]> {
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(Object.entries(raw).slice(0, 20).map(([id, list]) => {
    const favorites: FavoriteModel[] = []
    for (const f of Array.isArray(list) ? list : []) {
      const instanceId = typeof f?.instanceId === 'string' ? f.instanceId.slice(0, 200) : ''
      const model = typeof f?.model === 'string' ? f.model.slice(0, 200) : ''
      if (!instanceId || !model || favorites.some(x => sameModel(x, { instanceId, model }))) continue
      favorites.push({ instanceId, model, name: typeof f.name === 'string' && f.name ? f.name.slice(0, 120) : model })
    }
    return [id.slice(0, 200), favorites.slice(0, 30)]
  }))
}

/** Pinned and Chats used to be separate pages; both are now Threads, still saved as `pinned`. */
const mergedPage = (page: unknown) => (page === 'chats' ? 'pinned' : page)

function pagesOf(rawPages: unknown, rawStart: unknown, threadPages: ThreadPage[]) {
  const pages = normalizePages(Array.isArray(rawPages) ? rawPages.map(mergedPage) : rawPages, threadPages)
  const start = mergedPage(rawStart) as Page
  return { pages, threadPages, startPage: pages.includes(start) ? start : pages[0] }
}

/**
 * Sent when a thread is made into a page. The page shows only the thread's latest reply, so every reply
 * has to be the whole page, sized for the glasses.
 */
/** How each way of updating is asked for. */
export const UPDATE_RULE: Record<PageUpdates, string> = {
  timer: 'To keep the page current, use schedule_task (bound to this thread) on a sensible interval; each run gathers fresh data and replies with the full page.',
  events: 'To keep the page current, use schedule_task with a webhook trigger (bound to this thread) for the events I care about, and tell me the webhook URL once in your first reply; each delivery gathers fresh data and replies with the full page.',
  manual: 'Do not schedule anything: update the page only when I ask.',
}

/**
 * Sent when a thread is made into a page. The page shows only the thread's latest reply, so every reply
 * has to be the whole page, sized for the glasses.
 */
export const pagePrompt = (updates: PageUpdates) =>
  'This thread is a live page on my Even G2 glasses. The page shows only your latest reply, on a small ' +
  'screen: 8 lines of about 50 characters. So every reply you write is the complete page: plain text, one ' +
  'short item per line, no markdown, tables, code blocks or html_render. When I ask for a change, reply with ' +
  'the whole updated page. ' + UPDATE_RULE[updates] + ' ' +
  'When a small chart helps, add one inline <svg> after the text: viewBox 0 0 288 120 or smaller, light strokes ' +
  '(white) on a transparent background, no text smaller than 14px, no scripts or external files. What I want on the page:'

export async function loadSettings(store: Store): Promise<NewThreadSettings> {
  const raw = await store.get(KEY)
  try { return normalizeSettings(raw ? JSON.parse(raw) : null) } catch { return { ...DEFAULT_SETTINGS } }
}

export const saveSettings = (store: Store, settings: NewThreadSettings) => store.set(KEY, JSON.stringify(settings))

/** How much of an agent's reply fits the glasses thread view at each density (about 50 characters a line). */
export const REPLY_FIT: Record<Density, { lines: number; chars: number }> = {
  comfortable: { lines: 6, chars: 300 },
  compact: { lines: 8, chars: 400 },
}

/** The note with how much reply fits at this density filled in ('' when the note is turned off). */
export function fitNote(settings: Pick<NewThreadSettings, 'voiceNote' | 'density'>): string {
  const fit = REPLY_FIT[settings.density]
  return settings.voiceNote.replaceAll('{lines}', String(fit.lines)).replaceAll('{chars}', String(fit.chars)).trim()
}

const withNote = (text: string, settings: Pick<NewThreadSettings, 'voiceNote' | 'density'>) => {
  const note = fitNote(settings)
  return note ? `${text}\n\n${note}` : text
}

/** The text sent with a voice recording (WAV, the fall-back): the transcription instructions, then the note. */
export function voiceText(settings: Pick<NewThreadSettings, 'voicePrompt' | 'voiceNote' | 'density'>): string {
  // Without instructions the agent gets a bare WAV, so an empty prompt means the default (as it does after a reload).
  return withNote(settings.voicePrompt.trim() || DEFAULT_VOICE_PROMPT, settings)
}

/** A message spoken on the glasses and transcribed on the server: the words, then the note. */
export function spokenText(words: string, settings: Pick<NewThreadSettings, 'voiceNote' | 'density'>): string {
  return withNote(words, settings)
}
