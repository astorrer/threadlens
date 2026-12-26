import type {
  AudioInputSource as AudioSource,
  EvenAppBridge,
  EvenHubEvent,
  OsEventTypeList as EventType,
} from '@evenrealities/even_hub_sdk'
import { holdInput, startSendHold, type SendHold } from '../audio/hold'
import { speaker, type SpeakerState } from '../audio/speaker'
import { MemoryStore, SpeechCache } from '../audio/speechCache'
import { speechText } from '../t3/readAloud'
import { followTop, lineMap, offsetAtLine, type LineOf } from './follow'
import { Recorder } from '../audio/recorder'
import { AUDIO_PROBLEM_TEXT, audioProblem, durationMs, peak, pcm16ToWav } from '../audio/wav'
import type { Fleet, FleetState } from '../fleet'
import { currentStep, emptyLive, type PendingRequest, type ThreadLive } from '../t3/activity'
import { fitNote, isThreadPage, newThreadFor, sameModel, pagePrompt, PAGES, projectOn, readAloudFor, spokenText, threadPageId, voiceText, type NewThreadSettings, type Page, type PageUpdates, type ThreadPage } from '../settings'
import { isMissing, RESET_TEXT, type Insights } from '../t3/insights'
import { families, limitWarnings, visibleLimits, type LimitAccount } from '../t3/limits'
import { VOICE_ANSWER } from '../t3/send'
import { SCRATCH } from '../t3/launch'
import { newestReply, type Machine, type OpenThread } from '../t3/machine'
import { isBusy } from '../t3/pinned'
import { offered, type Suggestion } from '../t3/suggestion'
import type { PinnedThread, ThreadMessage } from '../t3/types'
import { clipWidth, fitWidth, SAFETY_PX, textWidth, wrapWidth } from './font'
import { projectFromWords } from './voiceIntent'
import {
  age, alignRight, BAR_W, MARK, plainText, chatBar, chatLines, clock, FULL_W, LIST_ROWS, listLayers,
  listHeader, listStart, levelGlyph, markFor, rowsH, rowY, scrollbar, spinner, TEXT_W, THREAD_BODY_ROWS,
  buildRows, orderThreads, CLOCK_W, formatClock, listDetail, loadedFor, PAGE_SIZE, TITLE_SIDE_W, titleBadge, SEP_KEY, groupKey, type GroupEntry, type ListEntry, type ListRow,
  approvalView, choiceLayers, choiceStart, DONE_KEY, questionView, type AnswerView, AGENT_MARK,
} from './screens'
import { finishedThreads, freshWarnings, type FinishedHow, overBudget, snapshotOf, summarize, threadAlerts, type Alert, type SnapMap } from './alerts'
import { accountKey, approvalDecisions, askKey, money, pageDots, pageWindow, taskKey, taskLines, todaySpend, usageAccounts, usageLines, type PageLine, type PageMachine } from './pages'
import { extractSvg, hashText, renderSvgPng, type RenderedImage } from './svgImage'
import { contentChanged, initialScroll, jumpToBottom, scrollNewer, scrollOlder, swipeStep, visible, type ScrollState } from './scroll'
import { swipes } from './swipes'
import { ALL, asks, CARD_ROWS, cardDots, cardIds, cardLines, NEEDS, sideLines, spread } from './cards'
import { placeSquares, SQUARE_PITCH } from './pixels'
import { menuItems, MENU_NAMES, type MenuKey, type MenuName } from './menuOrder'
import { fitMenu, lastPickFirst, listActionItems, listMenu, MENU_SETTLE, MENU_SNOOZE, MENU_STOP, MENU_UNDO_SETTLE, settleItem, sortMenu, stopItem, undoItem } from './menus'
import { snoozeUntilTomorrow } from '../t3/threadActions'

type Sdk = typeof import('@evenrealities/even_hub_sdk')
type Screen = 'status' | 'list' | 'thread' | 'compose' | 'answer'
/** A voice message: the words the T3 server heard, or the WAV for the agent to transcribe. */
type Voice = { text: string } | { wav: Uint8Array }

const SEEN_KEY = 't3g2.seen'
const NOTICE_MS = 4_500
/** How long "settled · menu: undo" stays up, and how long Undo settle is offered. */
const SETTLE_UNDO_MS = 6_000
const RENDER_MS = 300
const LEVEL_SLOTS = 8
/** Items in the glasses' own menu (tap, then long press). */
const MENU_CANCEL_SEND = 1
const MENU_RECORD = 3
const MENU_SEND_NOW = 4
const MENU_DISCARD = 5
const MENU_REFRESH = 6
const MENU_NEW_PAGE = 7
const MENU_TASK_RUN = 9
const MENU_TASK_PAUSE = 10
const MENU_PAGE_REFRESH = 11
/** Menu ids for quick replies: MENU_QUICK + the reply's index. */
const MENU_QUICK = 40
/** Menu ids for T3's suggested message, used in turn. */
const MENU_SUGGEST = 60
/** Opens another thread that waits on you. Each thread offered gets the next id, so a menu left open still opens the one it names. */
const MENU_OPEN_WAITING = 75
const WAITING_IDS = 5
const SUGGEST_IDS = 10
const nextRow = (text: string) => `next: “${text}” · tap+hold: menu`
/** How long an alert stays in the header. */
const ALERT_MS = 8_000
/** Away from the app this long, then coming back counts as opening it (see jumpToAsk). */
const AWAY_FOR_JUMP_MS = 30_000
/** After opening, how long to watch for a thread that waits on you: the list can be a few seconds old. */
const JUMP_WINDOW_MS = 5_000
/** A question that opened by itself ignores taps this long: one may have been meant for the screen before. */
const TAP_GUARD_MS = 800
/** Extra room in the thread title row for the count of other threads waiting on you. */
const WAITING_W = 110
/** Menu ids for switching page: MENU_PAGE + the page's index in PAGES. */
const MENU_PAGE = 20
const ROWS_TOTAL = 10
/** Body rows on the dashboard and usage pages, between the header and the status row. */
const PAGE_ROWS = ROWS_TOTAL - 2

/** Container ids/names are shared across screens; each screen uses a subset. */
const C = {
  head: [1, 'head'], side: [2, 'side'], status: [3, 'status'], body: [4, 'body'], bar: [5, 'bar'], selected: [6, 'selected'], input: [7, 'input'], prompt: [8, 'prompt'], thumb: [9, 'thumb'], clock: [10, 'clock'],
} as const

/** The glasses allow 8 text containers per page (one is the invisible input layer). */
const MAX_TEXT_BOXES = 7
/** Dropped first, if a page would have too many: the scrollbar, then the clock, then the dim layer. */
const SHED_ORDER: Slot[] = ['thumb', 'bar', 'clock', 'prompt']
/** How long one call to the glasses may take before the next one goes ahead without it. */
const DRAW_WAIT_MS = 8_000
/** Sent first when several texts changed: what you are reading or moving, then what is going on. */
const FIRST: Slot[] = ['selected', 'body', 'status']
/** Tries at a text the glasses refuse before the whole page is drawn again. */
const TEXT_TRIES = 3
/** A page drawn plainer than asked tries the whole page again after this, then twice as long each time. */
const PLAIN_RETRY_MS = 60_000
const PLAIN_RETRY_MAX_MS = 10 * 60_000
/** Pictures on a page, by position in its list. */
const IMAGES: Array<[id: number, name: string]> = [[11, 'image'], [12, 'image2'], [13, 'image3']]
/** The dashboard, laid out like Even's: time and counts on the left, then the place squares, then the card. */
const SIDE_W = 140
/** The card's place on the screen, and the border and padding around its rows of text. */
const CARD = { x: SIDE_W + BAR_W + 2, y: rowY(0), w: FULL_W - SIDE_W - BAR_W - 6, h: rowsH(CARD_ROWS + 1), border: 2, pad: 10 }

const encoder = new TextEncoder()
/**
 * Longest menu label, in UTF-8 bytes. The SDK allows 32, but the glasses refused a whole page, every time,
 * whose menu had a label cut to exactly 32 bytes ending in `…`. So stay below that, and cut with plain dots.
 */
const MENU_LABEL_BYTES = 31
/** "Loading…", or why it has not loaded yet while it is tried again. */
export function loadingText(problem: string | null): string {
  return problem ? `Can't load this yet: ${problem}\nTrying again…` : 'Loading…'
}

/** A menu label the glasses accept, cut on a character boundary. */
export function menuLabel(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim() || '·'
  if (encoder.encode(clean).length <= MENU_LABEL_BYTES) return clean
  let out = ''
  for (const char of clean) {
    if (encoder.encode(`${out}${char}...`).length > MENU_LABEL_BYTES) break
    out += char
  }
  return `${out.trimEnd()}...`
}
/** How long a first tap stays armed, waiting for the second. */
const ARM_MS = 6_000
const MENU_ALLOW = 12
const MENU_DENY = 13
const MENU_OPEN_ALERT = 14
const MENU_PIN = 19
/** Read aloud. Clear of the pages (20 up), quick replies (40 up) and suggestions (60 up). */
const MENU_READ_LATEST = 70
const MENU_READ_HERE = 71
const MENU_STOP_READING = 72
const MENU_AUTO_READ = 73
const MENU_HEAR = 74
/** Why the screen did not change: a recording waits to be sent or discarded. */
const STAY_TEXT = 'Send or discard the recording first.'
const BROKE_TEXT = 'The reading broke off.'
/** A double tap this soon after the menu or a notification came or went was meant for that, not for us. */
const COVERED_MS = 1000
/** What is at hand right now keeps its place at the top of the menu, and is not remembered as the last pick. */
const MENU_URGENT = new Set([MENU_CANCEL_SEND, MENU_SEND_NOW, MENU_DISCARD, MENU_ALLOW, MENU_DENY, MENU_OPEN_ALERT, MENU_UNDO_SETTLE, MENU_STOP_READING, MENU_HEAR])
const MENU_KEYS: Partial<Record<number, MenuKey>> = {
  [MENU_SETTLE]: 'settle', [MENU_SNOOZE]: 'snooze', [MENU_PIN]: 'pin', [MENU_STOP]: 'stop', [MENU_RECORD]: 'record',
  [MENU_TASK_RUN]: 'runTask', [MENU_TASK_PAUSE]: 'pauseTask', [MENU_PAGE_REFRESH]: 'updatePage', [MENU_REFRESH]: 'refresh', [MENU_NEW_PAGE]: 'newPage',
  [MENU_READ_LATEST]: 'readLatest', [MENU_READ_HERE]: 'readHere', [MENU_AUTO_READ]: 'autoRead',
}

/** A picture on a page: a PNG for the glasses' image container. */
interface ImageSlot { /** Text can stand in for it if the glasses refuse it. */ optional?: boolean; key: string; x: number; y: number; w: number; h: number; png: Uint8Array }
type Slot = keyof typeof C

/** Text brightness, 0 (dimmest) to 4. */
const DIM = 2
const MID = 3
const BRIGHT = 4

const keyOf = (t: { machineId: string; id: string }) => `${t.machineId}:${t.id}`

/**
 * Where a voice message goes. Fixed when the recording stops, before the grace period, so opening another
 * thread (from the phone, say) while the message waits cannot send it somewhere else.
 */
type VoiceTarget =
  | { kind: 'reply'; machineId: string; thread: PinnedThread }
  | { kind: 'page'; page: ThreadPage }
  /**
   * A new thread from the compose screen. Everything the launch reads (machine, project, model, runtime and
   * voice settings) is captured with it, so changing the project or machine on the phone meanwhile cannot
   * launch it in another workspace or pair one machine with another machine's project.
   * `session` identifies the compose screen it was recorded on.
   */
  | { kind: 'new'; machineId: string | undefined; forPage: boolean; updates: PageUpdates; settings: NewThreadSettings; project: string; session: number }

/** At most `max` characters, cut at a word where there is one. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${(cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).trimEnd()}…`
}

/** Chat reads bottom-up: a short conversation sits just above the live line, not under the title. */
const bottomAnchor = (lines: string[], rows: number) =>
  lines.length ? [...Array(Math.max(0, rows - lines.length)).fill(''), ...lines].join('\n') : ''

/**
 * A reply being read in the open thread, or the page being shown; `map` caches the line lookup. With
 * `from`, everything is read from that line on, counted from the reply's first line, to the thread's end.
 */
type Follow = ({ kind: 'thread'; key: string; messageId: ThreadMessage['id']; from?: number } | { kind: 'page'; page: string }) & { spoken: string; map?: { sig: string; lineOf: LineOf } }
/** `origin` is the thread or page it came from (`thread:<key>`, `page:<id>`): leaving it stops the reading. */
interface ReadItem { machine: Machine; text: string; label: string; follow?: Follow; origin?: string; reply?: { key: string; id: ThreadMessage['id'] } }

type Spans = Map<ThreadMessage['id'], [number, number]>

/** Chat lines as they are said: your own messages start with "You:", those between agents lose their mark. */
function saidLines(lines: string[], spans: Spans): string[] {
  const inReply = new Set([...spans.values()].flatMap(([start, count]) => Array.from({ length: count }, (_, i) => start + i)))
  return lines.map((line, i) => (inReply.has(i) ? line : line.replace(/^> /, 'You: ').replace(new RegExp(`^${AGENT_MARK} `), '')))
}

/** Said after a reply when the thread stopped for a reason other than finishing. */
const HOW_SPOKEN: Record<FinishedHow, string> = { done: '', asking: 'It is waiting for you.', failed: 'The run failed.' }

/** A question or approval, as words: what is asked, then the choices. */
function requestSpeech(request: PendingRequest | undefined): string {
  if (!request) return ''
  if (request.kind === 'approval') return [`Approval needed: ${request.what}.`, request.detail].filter(Boolean).join(' ')
  return request.questions.map(q => {
    const options = q.options.map(o => o.label).join(', ')
    return `Question: ${q.question}${/[?.!]$/.test(q.question) ? '' : '?'}${options ? ` Options: ${options}.` : ''}`
  }).join('\n\n')
}

interface Box { slot: Slot; x: number; y: number; w: number; h: number; text: string; brightness: number; card?: boolean }

/**
 * The glasses UI. Every screen fills all 10 rows of the display:
 *
 *   list    PINNED 6   ▶ 1   ★ 1
 *           > ▶ glases                      3:12 │
 *             ○ local                         8m │
 *
 *   thread  glases                       ▶ 3:12
 *           ▅ $ npm test
 *           …chat, newest at the bottom…        █
 */

type ComposeField = 'machine' | 'project' | 'model'
export class GlassesController {
  private screen: Screen = 'status'
  private created = false
  private layout = ''
  private sent = new Map<Slot, string>()
  private bright = new Map<Slot, number>()
  /** Until when the app counts as just opened (see jumpToAsk). It has no end until the threads are known. */
  private jumpUntil = Infinity
  /** The threads the menu offered to open, by menu id. */
  private offeredWaiting: string[] = []
  private offerCount = 0
  /** Open the first question or approval of the thread being opened, once it loads. */
  private autoAnswer = false
  private ignoreTapsUntil = 0
  /** When something else took the glasses screen, to tell coming back from a quick menu. */
  private awayAt = 0
  private allPinned: PinnedThread[] = []
  private allOthers: PinnedThread[] = []
  private current: PinnedThread | null = null
  private live: ThreadLive = emptyLive()
  private openThread: OpenThread | null = null
  /** Why the open thread has not loaded yet, while it is tried again. */
  private loadProblem: string | null = null
  private openSuggestion: OpenThread | null = null
  /** T3's suggested next message for the open thread. */
  private suggestion: Suggestion | null = null
  /** The suggestion in the menu now. A new one gets a new id, so a menu opened before it cannot send it. */
  private suggested = { id: MENU_SUGGEST, text: '' }
  /** The menu item picked last on each kind of screen, and the menu now on offer. */
  private lastPicks = new Map<string, [number, string]>()
  private offered: { kind: string; menu: Array<[number, string]> } = { kind: '', menu: [] }
  private scroll: ScrollState = initialScroll()
  private recorder: Recorder
  private sending = false
  /** What the server heard in the voice message being sent, shown during the countdown. */
  private heard: string | null = null
  /** The countdown is over but the server is still turning the speech into text. */
  private awaitingWords = false
  /** The grace period before a voice message goes out; tap, then hold (or Cancel voice send in the menu) cancels it. */
  private hold: SendHold | null = null
  /** Where the voice message in the grace period or being sent goes; the compose screen shows its settings. */
  private queued: VoiceTarget | null = null
  /** When the last voice send was cancelled, so the menu's Cancel arriving after the hold stays quiet. */
  private cancelledAt = 0
  private notice = ''
  private noticeTimer: ReturnType<typeof setTimeout> | undefined
  /** A thread settled from the glasses, undoable while the notice is up. */
  private undoSettle: { machineId: string; threadId: string; until: number } | null = null
  private renderTimer: ReturnType<typeof setTimeout> | undefined
  private seen: Record<string, string> = {}
  private rendering: Promise<void> = Promise.resolve()
  /** The page the glasses refused, and how many times in a row. */
  private refusedPage = { layout: '', times: 0 }
  /** A page shown without some of what it asked for, and when to try all of it again. */
  private plainPage: { layout: string; at: number; wait: number } | null = null
  /** The menu asked for last, and the screen it was for. */
  private shownMenu: { layout: string; menu?: Array<[number, string]>; items: string } | null = null
  /** How often the glasses refused the text a container should show now. */
  private refused = new Map<Slot, number>()
  /** The glasses have said yes to a text, so a no means something. */
  private textAccepted = false
  /** A hands-free recording: started from the menu, so it keeps going after the touchpad is released. */
  private latched = false
  /** The recording is being played back, and what the status row says about that. */
  private hearing = false
  private hearNote: string | null = null
  /** The speaker's state when last seen, to tell a reading that broke off from one that never started. */
  private speakerWas: SpeakerState = 'idle'
  /** Bumped by every start and stop, so words that arrive after a stop are not read. */
  private hearRun = 0
  /** The words for the recording under review, and how much of it they cover. */
  private reviewed: { machine: Machine | undefined; bytes: number; words: Promise<string | null>; audio: SpeechCache } | null = null
  /** You ended the recording or listened to it, so a double tap discards it. Not one that a notification or a double tap paused. */
  private finished = false
  private coveredAt = 0
  private latest: { layout: string; boxes: Box[]; menu?: Array<[number, string]>; images: ImageSlot[] } | null = null
  private cursorKey = 'new'
  /** The top-level page the list screen shows. */
  private page: Page | null = null
  private pageTop = 0
  /** Keys of the pictures now on the glasses, by position. */
  private sentImages: string[] = []
  /** Draw the dashboard's numbers as pictures. Off for good once the glasses refuse one. */
  private drawSquares = true
  /** The dashboard card on show, and whether you are choosing between things on the "Needs you" card. */
  private card = ''
  private choosing = false
  /** A machine opened from its card: the list shows only its threads. */
  private scope: string | null = null
  /** The T3 groups opened in the list, by id. */
  private openGroups = new Set<string>()
  /**
   * The highlighted choice on a page (an account, a task, a thread that needs you). Lists reorder while you
   * look at them or have the menu open, so once drawn it is held by key; moving it lets go of the key.
   */
  private cursorAt = 0
  private heldKey: string | null = null
  private get pageCursor() { return this.cursorAt }
  private set pageCursor(at: number) { this.cursorAt = at; this.heldKey = null }
  /** The request the highlighted thread was asking, and the one you just answered here. */
  private heldRequest: string | null = null
  private answered: string | null = null
  /** Something waiting for a second tap to confirm: a reset credit, an approval, a task run. */
  private armedState: { kind: 'reset' | 'allow' | 'task'; key: string; until: number } | null = null
  /** A first tap waiting for the second, until it expires (so a stray tap minutes later cannot confirm it). */
  private get armed(): { kind: 'reset' | 'allow' | 'task'; key: string } | null {
    if (this.armedState && Date.now() > this.armedState.until) this.armedState = null
    return this.armedState
  }
  private set armed(value: { kind: 'reset' | 'allow' | 'task'; key: string } | null) {
    this.armedState = value ? { ...value, until: Date.now() + ARM_MS } : null
  }
  /** The provider whose accounts the Usage page is listing; null is the overview. */
  private usageDriver: string | null = null
  private pageImage: { key: string; png: RenderedImage | null } | null = null
  /** The last look at the threads, to notice what changed. */
  private lastSnap: SnapMap | null = null
  private limitActive = new Set<string>()
  private alert: (Alert & { until: number }) | null = null
  private alertTimer: ReturnType<typeof setTimeout> | undefined
  /** The live thread behind a thread page, while that page is showing. */
  private pageStream: { id: string; handle: OpenThread } | null = null
  private pageLive: ThreadLive = emptyLive()
  /** Why the open page has not loaded yet, while it is tried again. */
  private pageProblem: string | null = null
  /** What the compose screen starts: a thread, or a thread that becomes a page. */
  private composeKind: 'thread' | 'page' = 'thread'
  /** How a page started by voice keeps itself current. */
  private composeUpdates: PageUpdates = 'timer'
  /** Bumped each time the compose screen opens, so a send can tell whether its compose screen is still up. */
  private composeSession = 0
  /** How many threads the list has loaded so far; grows by a page as you reach the end. */
  private loaded = PAGE_SIZE
  private listTop = 0
  private tick = 0
  private levels: string[] = []
  /** What the voice is reading, so the screen can scroll along with it. */
  private follow: Follow | null = null
  private followTimer?: ReturnType<typeof setInterval>
  /** Replies waiting to be read, from auto-read. */
  private readQueue: ReadItem[] = []
  /** The last reply read in each thread, so auto-read does not read it again. */
  private lastRead = new Map<string, ThreadMessage['id']>()
  /** Where the reading now playing came from. */
  private readingOrigin: string | null = null
  private composeModel = ''
  /** Which New thread setting a swipe changes; a tap switches between them. */
  private composeField: ComposeField = 'machine'
  /** The question or approval being answered, and the answers so far. */
  private answer: {
    request: PendingRequest
    q: number
    cursor: number
    top: number
    chosen: Record<string, string[]>
    /** Spoken answers: the words if the server transcribed them, else the WAV for the agent. */
    voiced: Record<string, Uint8Array | string>
  } | null = null

  constructor(
    private readonly sdk: Sdk,
    private readonly bridge: EvenAppBridge,
    private readonly fleet: Fleet,
    private readonly store: { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void> },
  ) {
    this.recorder = new Recorder(bridge, () => void this.finishRecording(), () => this.fleet.state.settings.maxRecordSeconds * 1000)
  }

  async start() {
    swipes.reset()
    try { this.seen = JSON.parse((await this.store.get(SEEN_KEY)) ?? '{}') } catch { this.seen = {} }
    this.bridge.onEvenHubEvent(event => this.onEvent(event))
    this.fleet.subscribe(state => void this.onFleet(state))
    this.fleet.setOpenHandler((machineId, threadId) => this.openFromPhone(machineId, threadId))
    speaker.onChange(() => this.onSpeaker())
    // One clock drives timers, the activity spinner and the record meter. It only redraws what changed.
    setInterval(() => { this.tick++; this.refreshInsights(); void this.refresh() }, 1000)
    await this.onFleet(this.fleet.state)
  }

  // --- state -------------------------------------------------------------------------------

  private async onFleet(state: FleetState) {
    if (state.phase === 'loading') return this.showMessage('Thread Lens', 'Connecting...')
    if (state.phase === 'unpaired') {
      this.closeThreadStream()
      this.screen = 'status'
      return this.showMessage('Thread Lens', 'Not connected.\n\nOpen this app on your phone\nand pair it with your T3 Code machine.\n\nTap to try the demo.')
    }
    if (!this.page || !state.settings.pages.includes(this.page)) this.page = state.settings.startPage
    this.allPinned = state.threads
    this.allOthers = state.others
    if (this.scope && !state.machines.some(m => m.id === this.scope)) this.scope = null
    this.markFirstSeen()
    this.checkAlerts(state)
    if (this.jumpToAsk(state)) return
    if (this.screen === 'thread' && this.current) {
      const fresh = this.machineOf(this.current)?.thread(this.current.id)
      if (fresh) this.current = fresh
      return this.scheduleRender()
    }
    // Answering or composing is not interrupted by the feed changing underneath it.
    if (this.screen === 'compose') return
    if (this.screen === 'answer') return this.scheduleRender()
    const unreachable = state.machines.length > 0 && state.machines.every(m => m.link !== 'live' && m.error)
    if (unreachable && !state.threads.length && !state.others.length) {
      this.screen = 'status'
      return this.showMessage('Thread Lens', `Can't reach your machine.\n\n${state.machines[0]?.error ?? ''}\nRetrying...`)
    }
    if (this.screen !== 'list') { this.screen = 'list'; this.layout = '' }
    return this.renderList()
  }

  private machineOf(thread: { machineId: string }): Machine | undefined {
    return this.fleet.machine(thread.machineId)
  }

  private markFirstSeen() {
    let changed = false
    for (const thread of [...this.allPinned, ...this.allOthers]) {
      if (!(keyOf(thread) in this.seen)) { this.seen[keyOf(thread)] = thread.updatedAt; changed = true }
    }
    if (changed) void this.store.set(SEEN_KEY, JSON.stringify(this.seen))
  }

  private inScope = (t: PinnedThread) => !this.scope || t.machineId === this.scope
  private get pinnedList() { return this.allPinned.filter(this.inScope) }
  private get otherList() { return this.allOthers.filter(this.inScope) }

  private get order() {
    const { groupByProject, threadGroups } = this.fleet.state.settings
    return orderThreads(this.pinnedList, this.otherList, this.unread, { projects: groupByProject, openGroups: threadGroups ? this.openGroups : null })
  }
  private get threads(): PinnedThread[] { return this.order.threads }

  private unread = (thread: PinnedThread) => thread.updatedAt > (this.seen[keyOf(thread)] ?? '')

  private markSeen(thread: PinnedThread) {
    // Called for every piece of a streaming reply; only a change is worth the phone's storage.
    if (this.seen[keyOf(thread)] === thread.updatedAt) return
    this.seen[keyOf(thread)] = thread.updatedAt
    void this.store.set(SEEN_KEY, JSON.stringify(this.seen))
  }

  /** The menu in the order set on the phone, with the last pick on top if that is on. */
  private arrangeMenu(layout: string, menu: Array<[number, string]>) {
    const [first, page] = layout.split(':')
    const kind = first === 'page' ? page : first
    const { menuOrder, lastPickFirst: lastOnTop } = this.fleet.state.settings
    const name = MENU_NAMES.find((n): n is MenuName => n === kind)
    const items = name && menuOrder[name] ? menuItems(name, menuOrder) : undefined
    if (items || lastOnTop) {
      menu = sortMenu(menu, id => {
        if (MENU_URGENT.has(id)) return -1
        if (!items) return 0
        const key = this.menuKey(id)
        return key && items.includes(key) ? items.indexOf(key) : items.length
      })
    }
    if (lastOnTop) menu = lastPickFirst(menu, this.lastPicks.get(kind), MENU_URGENT)
    this.offered = { kind, menu }
    return menu
  }

  /** What a menu item is called in the order set on the phone. */
  private menuKey(id: number): MenuKey | undefined {
    if (id >= MENU_PAGE && id < MENU_QUICK) {
      const page = this.pages[id - MENU_PAGE]
      return isThreadPage(page) ? 'ownPages' : `page:${page}` as MenuKey
    }
    if (id >= MENU_QUICK && id < MENU_SUGGEST) return 'quick'
    if (id >= MENU_SUGGEST && id < MENU_SUGGEST + SUGGEST_IDS) return 'suggestion'
    if (id >= MENU_OPEN_WAITING && id < MENU_OPEN_WAITING + WAITING_IDS) return 'openWaiting'
    return MENU_KEYS[id]
  }

  /** Not Stop, a quick reply or the suggestion: they cannot be undone, so must not be what a quick second tap lands on. */
  private rememberPick(id: number) {
    const picked = this.offered.menu.find(([item]) => item === id)
    const sends = ['quick', 'suggestion'].includes(this.menuKey(id) ?? '')
    if (picked && id !== MENU_STOP && !sends && !MENU_URGENT.has(id)) this.lastPicks.set(this.offered.kind, picked)
  }

  // --- drawing -----------------------------------------------------------------------------

  /**
   * Draws a screen. The first draw of a layout rebuilds the page; later draws with the same layout only
   * push the containers whose text or brightness changed, which is flicker-free and cheap over BLE.
   */
  private draw(nextLayout: string, nextBoxes: Box[], menu?: Array<[number, string]>, images: ImageSlot[] = []): Promise<void> {
    // Only the newest frame matters: a frame queued behind a slow BLE update is dropped rather than
    // painted late over a newer screen.
    // The firmware takes at most 10 menu items of 32 bytes each, and rejects the whole page otherwise.
    if (menu) {
      const ids = new Set<number>()
      menu = menu.filter(([id]) => (ids.has(id) ? false : (ids.add(id), true))).slice(0, 10).map(([id, name]) => [id, menuLabel(name)])
      menu = this.arrangeMenu(nextLayout, menu)
    }
    // The menu and the pictures' places are only applied when the page is rebuilt, so a change there is a new layout.
    // Except for its order: the glasses open the menu where you left it until the page is rebuilt, so a last
    // pick that moves up waits for a rebuild that is needed anyway.
    const { menuOrder, lastPickFirst: lastOnTop } = this.fleet.state.settings
    let items = menu ? `${JSON.stringify(menuOrder)}${lastOnTop}${menu.map(([id, name]) => `${id}=${name}`).sort().join(',')}` : ''
    // Another menu means drawing the whole page again, which is slow. The menu cannot be opened while the
    // touchpad is held to talk, so it waits until you let go and the microphone opens without that in its way.
    const talking = this.recorder.busy && !this.recorder.paused && !this.latched
    if (talking && this.shownMenu?.layout === nextLayout) ({ menu, items } = this.shownMenu)
    this.shownMenu = { layout: nextLayout, menu, items }
    const signature = `${nextLayout}|${items}|${images.map(i => [i.x, i.y, i.w, i.h].join()).join(';')}`
    // Past the container limit the firmware rejects the whole page and keeps showing the old one, so
    // shed the least important layers instead.
    const boxes = [...nextBoxes]
    for (const slot of SHED_ORDER) {
      if (boxes.length <= MAX_TEXT_BOXES) break
      const at = boxes.findIndex(b => b.slot === slot)
      if (at >= 0) boxes.splice(at, 1)
    }
    if (boxes.length > MAX_TEXT_BOXES) console.error('[thread-lens] too many containers on', nextLayout, boxes.length)
    this.latest = { layout: signature, boxes, menu, images }
    this.rendering = this.rendering.catch(() => {}).then(async () => {
      const frame = this.latest
      if (!frame) return
      this.latest = null
      const { layout, boxes, menu, images } = frame
      if (layout === this.layout && this.created && !this.fullAgain(layout)) {
        // Each text is a message of its own over a slow link. Once a newer frame is waiting (another swipe),
        // the scrollbar and the rest of this one are left to it.
        const rank = (box: Box) => (FIRST.includes(box.slot) ? FIRST.indexOf(box.slot) : FIRST.length)
        for (const box of [...boxes].sort((a, b) => rank(a) - rank(b))) {
          if (this.latest && rank(box) === FIRST.length) return
          const text = box.text || ' '
          if (this.sent.get(box.slot) === text && this.bright.get(box.slot) === box.brightness) continue
          if (this.sent.get(box.slot) !== text) this.refused.delete(box.slot)
          this.sent.set(box.slot, text)
          this.bright.set(box.slot, box.brightness)
          const [id, name] = C[box.slot]
          const shown = await this.reply(this.bridge.textContainerUpgrade(new this.sdk.TextContainerUpgrade({
            containerID: id, containerName: name, content: text, textColor: box.brightness,
          })))
          if (shown) { this.textAccepted = true; this.refused.delete(box.slot); continue }
          this.missed(box.slot)
          // The link is stuck: more texts would only wait behind this one. The next refresh sends the rest.
          if (shown === null) return
        }
        return this.sendImages(images)
      }
      // Refused before: try it as it is once more, then without its menu, then also without its texts, which
      // follow one by one. A screen without a menu still scrolls and talks; a refused page is stuck.
      const plainer = this.refusedPage.layout === layout ? this.refusedPage.times % 4 : 0
      this.layout = layout
      this.sent.clear()
      this.refused.clear()
      this.bright.clear()
      this.sentImages = []
      // Input goes to an empty full-screen layer underneath everything. The firmware animates a
      // scroll "bounce" on whichever container captures swipes; with nothing in it, nothing moves.
      const input = new this.sdk.TextContainerProperty({
        xPosition: 0, yPosition: 0, width: FULL_W, height: 288, containerID: C.input[0], containerName: C.input[1],
        content: ' ', isEventCapture: 1, paddingLength: 0, borderWidth: 0,
      })
      const textObject = [input, ...boxes.map(box => {
        const [id, name] = C[box.slot]
        const text = plainer === 3 ? ' ' : box.text || ' '
        this.sent.set(box.slot, text)
        this.bright.set(box.slot, box.brightness)
        return new this.sdk.TextContainerProperty({
          xPosition: box.x, yPosition: box.y, width: box.w, height: box.h,
          containerID: id, containerName: name, content: text, textColor: box.brightness,
          isEventCapture: 0, paddingLength: box.card ? CARD.pad : 0, borderWidth: box.card ? CARD.border : 0,
          ...(box.card ? { borderColor: 10, borderRadius: 8 } : {}),
        })
      })]
      // The menu is replaced wholesale on every rebuild, so each screen declares its own.
      const menuObject = menu && plainer < 2
        ? new this.sdk.MenuContainerProperty({ menuItems: menu.map(([itemID, itemName]) => new this.sdk.MenuItemProperty({ itemID, itemName })) })
        : undefined
      const imageObject = images.length && plainer < 3 ? images.map((image, i) => new this.sdk.ImageContainerProperty({
        xPosition: image.x, yPosition: image.y, width: image.w, height: image.h, containerID: IMAGES[i][0], containerName: IMAGES[i][1],
      })) : undefined
      const page = {
        containerTotalNum: textObject.length + (imageObject?.length ?? 0), textObject,
        ...(imageObject ? { imageObject } : {}), ...(menuObject ? { menuObject } : {}),
      }
      let shown: boolean
      let refused = false
      if (!this.created) {
        const result = await this.reply(this.bridge.createStartUpPageContainer(new this.sdk.CreateStartUpPageContainer(page)))
        // A reloaded WebView already owns a page; replace it instead.
        this.created = result === 0 || !!(await this.reply(this.bridge.rebuildPageContainer(new this.sdk.RebuildPageContainer(page))))
        shown = this.created
        if (!this.created) console.error('[thread-lens] could not create the glasses page', result)
      } else {
        const result = await this.reply(this.bridge.rebuildPageContainer(new this.sdk.RebuildPageContainer(page)))
        shown = !!result
        refused = result === false // no answer at all says nothing about what is on the page
        if (!shown) console.error('[thread-lens] page rebuild rejected', layout)
      }
      if (refused) this.refusedPage = { layout, times: this.refusedPage.layout === layout ? this.refusedPage.times + 1 : 1 }
      else if (shown) this.refusedPage = { layout: '', times: 0 }
      if (shown && plainer >= 2) {
        const wait = this.plainPage?.layout === layout ? Math.min(PLAIN_RETRY_MAX_MS, this.plainPage.wait * 2) : PLAIN_RETRY_MS
        this.plainPage = { layout, at: Date.now() + wait, wait }
      } else if (shown && this.plainPage?.layout === layout) this.plainPage = null
      // The old page is still up if the glasses refused this one. Forget that this layout is showing, so
      // the next frame rebuilds instead of writing new text into the wrong page.
      if (!shown) { this.layout = ''; return }
      // Drawn without its pictures: there are no containers to send them to.
      if (plainer >= 3) this.sentImages = images.map(image => image.key)
      await this.sendImages(images)
    })
    return this.rendering
  }

  /**
   * A page drawn without its menu, or emptier still, tries all of it again from time to time: the refusal
   * may have passed. Not while you hold to talk, when a redraw would get in the way of the microphone.
   */
  private fullAgain(layout: string): boolean {
    if (this.plainPage?.layout !== layout || Date.now() < this.plainPage.at || this.recorder.busy) return false
    this.refusedPage = { layout, times: 1 } // one more refusal goes straight back to the plainer page
    return true
  }

  /**
   * What the glasses answered: false if the call failed, null if no answer came in time. Every draw waits
   * for the one before, so a call that never answers would otherwise freeze the screen for good.
   */
  private async reply<T>(call: Promise<T>): Promise<T | false | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([call, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), DRAW_WAIT_MS) })])
    } catch { return false } finally { clearTimeout(timer) }
  }

  /**
   * A text did not reach the glasses, which still show the old one. Forget that it was sent, so the next
   * refresh sends it again; if that keeps failing, draw the whole page again instead.
   */
  private missed(slot: Slot) {
    const tries = (this.refused.get(slot) ?? 0) + 1
    this.refused.set(slot, tries)
    if (tries < TEXT_TRIES) this.bright.delete(slot) // `sent` stays, to tell a retry from a new text
    else if (this.textAccepted) this.layout = ''
  }

  /** Sends the pictures that changed, one at a time as the glasses require. */
  private async sendImages(images: ImageSlot[]) {
    for (const [i, image] of images.entries()) {
      // Another swipe is already waiting: its card matters more than this picture.
      if (this.latest) return
      if (this.sentImages[i] === image.key) continue
      this.sentImages[i] = image.key
      const [containerID, containerName] = IMAGES[i]
      const answer = await this.reply<unknown>(this.bridge.updateImageRawData(new this.sdk.ImageRawDataUpdate({ containerID, containerName, imageData: image.png })))
      const result = answer === null || answer === false ? 'sendFailed' : answer
      if (typeof result !== 'string' || result === 'success' || !image.optional) continue
      // The place squares did not make it: use text dots from now on.
      this.drawSquares = false
      this.scheduleRender()
      return
    }
  }

  /** Dim track and bright thumb, overlaid. */
  private barBoxes(bar: { track: string; thumb: string }, y: number, h: number): Box[] {
    return [
      { slot: 'bar', x: FULL_W - BAR_W, y, w: BAR_W, h, text: bar.track, brightness: 1 },
      { slot: 'thumb', x: FULL_W - BAR_W, y, w: BAR_W, h, text: bar.thumb, brightness: BRIGHT },
    ]
  }

  private showMessage(title: string, body: string) {
    return this.draw(`message:${title}:${body}`, [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W, h: rowsH(1), text: title, brightness: BRIGHT },
      { slot: 'body', x: 0, y: rowY(1), w: FULL_W, h: rowsH(9), text: body, brightness: MID },
    ])
  }

  private scheduleRender() {
    if (this.renderTimer) return
    this.renderTimer = setTimeout(() => { this.renderTimer = undefined; void this.refresh() }, RENDER_MS)
  }

  private refresh() {
    if (this.screen === 'answer') return this.renderAnswer()
    if (this.screen === 'list') return this.renderList()
    if (this.screen === 'thread') return this.renderThread()
    if (this.screen === 'compose') return this.renderCompose()
  }

  // --- list --------------------------------------------------------------------------------

  private rows(): ListRow[] {
    const { listFields } = this.fleet.state.settings
    const several = this.fleet.state.machines.length > 1
    const { entries, headings, projectsFrom } = this.order
    // Under a project's heading, the project beside each title says nothing new.
    const headed = new Set(entries.slice(projectsFrom))
    const detail = (t: PinnedThread) => listDetail(headed.has(t) ? listFields.filter(f => f !== 'project') : listFields, t, this.machineOf(t)?.glance(t.id), several)
    return buildRows(entries, this.unread, Date.now(), detail, this.loaded, headings)
  }

  /** Tells each machine which threads the list is showing, so it can follow what they are doing. */
  private watchVisible() {
    const { listFields } = this.fleet.state.settings
    const wants = { activity: listFields.includes('activity'), reply: listFields.includes('reply') }
    // Keep a little beyond the window so scrolling is instant.
    const near = new Set(this.rows().slice(Math.max(0, this.listTop - 1), this.listTop + LIST_ROWS + 2).map(r => r.key))
    const shown = this.threads.filter(t => near.has(keyOf(t)))
    for (const machine of this.fleet.state.machines) {
      const machineObject = this.fleet.machine(machine.id)
      machineObject?.watch(wants.activity || wants.reply ? shown.filter(t => t.machineId === machine.id) : [], wants)
    }
  }

  private cursor(rows: ListRow[]): number {
    const at = rows.findIndex(r => r.key === this.cursorKey)
    if (at >= 0) return at
    // A thread inside a closed group: its group's row.
    const group = this.threads.find(t => keyOf(t) === this.cursorKey)?.group
    if (group) return Math.max(0, rows.findIndex(r => r.key === groupKey(group.id)))
    // A group that no longer has a row of its own: the thread left from it.
    const left = this.threads.find(t => t.group && groupKey(t.group.id) === this.cursorKey)
    return Math.max(0, left ? rows.findIndex(r => r.key === keyOf(left)) : 0)
  }

  private renderList() {
    if (this.onCards) return this.renderDashboard()
    if (this.page === 'usage') return this.renderUsage()
    if (this.page === 'tasks') return this.renderTasks()
    if (this.page && isThreadPage(this.page)) return this.renderThreadPage(this.page)
    this.closePageStream()
    this.watchVisible()
    const rows = this.rows()
    const cursor = this.cursor(rows)
    this.listTop = listStart(rows.length, cursor, this.listTop)
    // Scrolling up to the first thread under a heading brings the heading with it.
    if (this.listTop === cursor && rows[cursor - 1]?.key === SEP_KEY) this.listTop--
    const { entries, headings } = this.order
    const bar = scrollbar(entries.length + 1 + headings.size, this.listTop, LIST_ROWS)
    const width = FULL_W - (bar.thumb ? BAR_W + 4 : 0)
    const { dim, bright } = listLayers(rows, cursor, this.listTop, width)
    const machines = this.fleet.state.machines.map(m => ({ label: m.label, connected: m.link === 'live' }))
    const left = this.scope ? [machines.length > 1 ? this.fleet.machine(this.scope)?.record.label : '', listHeader(this.threads, machines).left].filter(Boolean).join('   ') : listHeader(this.threads, machines).left
    // The list has no status row: a notice (a discarded voice message, a failed send) or the voice-send
    // state borrows the header so it is not lost here.
    const transient = this.recorder.busy || this.sending || this.hold || this.notice ? this.statusRow(false).text : undefined
    const selected = this.threadAt(rows, cursor)
    // A group's row keeps the menu of the threads around it: another menu means redrawing the whole page on
    // each swipe past the row, which is slow.
    const near = selected ?? this.groupOnRow(rows[cursor].key)?.threads[0]
    const actions = near && this.machineOf(near)?.canOperateTasks ? [...listActionItems(), ...this.pinMenu(near)] : []
    const head = this.headerBoxes(left, transient)
    return this.draw(`list:${bar.thumb ? 'bar' : 'nobar'}:${head.key}`, [
      ...head.boxes,
      // Two layers at the same position: the selected row is bright, the rest dim.
      { slot: 'body', x: 0, y: rowY(1), w: width, h: rowsH(LIST_ROWS), text: dim, brightness: 1 },
      { slot: 'selected', x: 0, y: rowY(1), w: width, h: rowsH(LIST_ROWS), text: bright, brightness: BRIGHT },
      ...(bar.thumb ? this.barBoxes(bar, rowY(1), rowsH(LIST_ROWS)) : []),
    ], listMenu(this.alertMenu(), this.undoMenu(), actions, this.pageMenu(), this.newPageMenu()), head.images)
  }

  // --- pages -------------------------------------------------------------------------------

  private get pages(): Page[] { return this.fleet.state.settings.pages }

  private threadPage(page: Page): ThreadPage | undefined {
    return this.fleet.state.settings.threadPages.find(p => p.id === page)
  }

  private pageLabel(page: Page): string {
    if (isThreadPage(page)) return this.threadPage(page)?.title ?? 'Page'
    return PAGES.find(p => p.value === page)?.label ?? page
  }

  /**
   * The header row every page shares: an alert or the page's own summary, then the page dots and the time.
   * `status` (a notice or the voice-send state) takes the header on screens without a status row.
   */
  private headerBoxes(left: string, status?: string): { key: string; boxes: Box[]; images: ImageSlot[] } {
    const alert = this.activeAlert()
    const offline = this.fleet.state.machines.filter(m => m.link !== 'live')
    const spent = todaySpend(this.pageMachines())
    const budget = this.fleet.state.settings.dailyBudget
    const warnings = [
      overBudget(spent, budget) ? `$ ${money(spent ?? 0)} of $${budget}` : '',
      offline.length ? `${MARK.done} ${offline.length === 1 ? offline[0].label : `${offline.length} machines`} offline` : '',
    ].filter(Boolean)
    const drawn = this.drawSquares && !status && this.pages.length > 1
    const dots = this.pages.length > 1 && !drawn ? pageDots(this.pages, this.page ?? '') : ''
    const squaresW = drawn ? Math.max(20, this.pages.length * SQUARE_PITCH) : 0
    const time = formatClock(new Date(), this.fleet.state.settings.clock)
    const right = [dots, time].filter(Boolean).join('   ')
    // A fixed width, so the page is not rebuilt as the minutes change the clock's text.
    // A status takes the whole row, clock included, so a notice is not cut short.
    const rightW = status ? 0 : (dots ? textWidth(dots) + SAFETY_PX + 16 : 0) + (time ? CLOCK_W : 0)
    const headW = FULL_W - rightW - squaresW
    const text = status || (alert ? alert.text : [left, ...warnings].filter(Boolean).join('   '))
    return {
      key: `${rightW}:${squaresW}`,
      images: drawn ? [{ ...placeSquares(this.pages.length, this.pages.indexOf(this.page!), squaresW, 24), x: headW, y: rowY(0), optional: true }] : [],
      boxes: [
        { slot: 'head', x: 0, y: rowY(0), w: headW, h: rowsH(1), text: fitWidth(text, headW - 8), brightness: BRIGHT },
        ...(right && rightW ? [{ slot: 'side' as const, x: FULL_W - rightW, y: rowY(0), w: rightW, h: rowsH(1), text: alignRight(right, rightW), brightness: DIM }] : []),
      ],
    }
  }

  /** Menu entries that switch page. The one on screen is left out: the header dots already show it. */
  private pageMenu(): Array<[number, string]> {
    if (this.recordingWaits) return []
    return this.pages.map((page, i): [Page, number] => [page, MENU_PAGE + i])
      // A machine's threads, opened from its card, are neither the cards nor the full list: offer both.
      .filter(([page]) => page !== this.page || this.scope)
      .slice(0, 6)
      .map(([page, id]) => [id, this.pageLabel(page)])
  }

  /** Stops following the threads a list or the dashboard was showing; the next page says what it needs. */
  private unwatchAll() {
    for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.watch([], { activity: false, reply: false })
  }

  /** The dashboard's cards are showing, not a machine opened from one. */
  private get onCards() { return this.page === 'dashboard' && !this.scope }

  private switchPage(page: Page) {
    if (!this.pages.includes(page) || this.staysForRecording()) return
    if (this.page && page !== this.page) this.stopReadingFrom(`page:${this.page}`)
    this.card = ''
    this.choosing = false
    this.scope = null
    this.unwatchAll()
    this.page = page
    this.cursorKey = 'new'
    this.listTop = 0
    this.loaded = PAGE_SIZE
    this.pageTop = 0
    this.pageCursor = 0
    this.armed = null
    this.usageDriver = null
    this.screen = 'list'
    this.clearNotice()
    this.refreshInsights()
    void this.renderList()
  }

  private pageMachines(): PageMachine[] {
    const showPerModel = this.fleet.state.settings.perModelLimits
    return this.fleet.state.machines.map(m => {
      const insights = this.fleet.machine(m.id)?.insights ?? { limits: null, usage: null, host: null, scheduled: null }
      // Limits for a single model are left out everywhere (pools, free counts, warnings) when switched off.
      const limits = insights.limits && !isMissing(insights.limits) ? visibleLimits(insights.limits, showPerModel) : insights.limits
      return { id: m.id, label: m.label, online: m.link === 'live', insights: { ...insights, limits } }
    })
  }

  /**
   * Keeps the numbers behind the pages and alerts fresh. A page being looked at refreshes what it shows;
   * otherwise only what an alert or the budget needs, and only if that is switched on.
   */
  private refreshInsights() {
    if (this.fleet.state.phase !== 'ready') return
    const { alerts, dailyBudget } = this.fleet.state.settings
    const parts = new Set<keyof Insights>()
    if (this.screen === 'list') {
      if (this.page === 'dashboard') ['host', 'limits', 'usage', 'scheduled'].forEach(p => parts.add(p as keyof Insights))
      else if (this.page === 'usage') { parts.add('limits'); parts.add('usage') }
      else if (this.page === 'tasks') parts.add('scheduled')
    }
    if (alerts.limitPercent > 0) parts.add('limits')
    if (dailyBudget > 0) parts.add('usage')
    if (!parts.size) return
    for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.refreshInsights(false, [...parts])
  }

  /** A page of lines (dashboard, usage, a thread page): dim and normal lines, an optional bright choice, a status row. */
  private drawPage(kind: string, left: string, lines: PageLine[], selected: string | null, status: { text: string; brightness: number }, menu: Array<[number, string]>, image?: ImageSlot) {
    const cursorLine = selected ? lines.findIndex(l => l.select === selected) : -1
    this.pageTop = pageWindow(lines, this.pageTop, PAGE_ROWS, cursorLine)
    const shown = lines.slice(this.pageTop, this.pageTop + PAGE_ROWS)
    const bar = scrollbar(lines.length, this.pageTop, PAGE_ROWS)
    const width = image ? image.x - 8 : FULL_W - (bar.thumb ? BAR_W + 4 : 0)
    const chosen = (l: PageLine) => selected !== null && l.select === selected
    const layer = (keep: (l: PageLine) => boolean) => shown.map(l => (keep(l) ? clipWidth(l.text, width - 6) : '')).join('\n')
    const head = this.headerBoxes(left)
    // Containers are scarce (see MAX_TEXT_BOXES): the highlight layer is only there when something can be
    // chosen, and the dim layer folds into the main one when a scrollbar needs the room.
    const choosable = selected !== null
    const foldDim = bar.thumb && choosable
    const hasDim = !foldDim && lines.some(l => l.dim)
    return this.draw(`page:${kind}:${bar.thumb ? 'bar' : 'nobar'}:${choosable ? 'sel' : 'view'}:${hasDim ? 'dim' : 'flat'}:${head.key}`, [
      ...head.boxes,
      // With a choice on the page, everything else steps down so the highlighted line stands out.
      { slot: 'body', x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: layer(l => !chosen(l) && (foldDim || !l.dim)), brightness: choosable ? DIM : MID },
      ...(hasDim ? [{ slot: 'prompt' as const, x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: layer(l => !chosen(l) && Boolean(l.dim)), brightness: 1 }] : []),
      ...(choosable ? [{ slot: 'selected' as const, x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: layer(chosen), brightness: BRIGHT }] : []),
      ...(bar.thumb ? this.barBoxes(bar, rowY(1), rowsH(PAGE_ROWS)) : []),
      { slot: 'status', x: 0, y: rowY(1 + PAGE_ROWS), w: FULL_W, h: rowsH(1), text: fitWidth(status.text, FULL_W - 4), brightness: status.brightness },
    ], menu, [...head.images, ...(image ? [image] : [])])
  }

  private pageNotice(fallback: string) {
    return this.notice ? { text: this.notice, brightness: BRIGHT } : { text: fallback, brightness: DIM }
  }

  /** The lines of the page being shown, for working out what can be chosen. */
  private pageLines(): PageLine[] {
    if (this.page === 'tasks') return taskLines(this.pageMachines(), Date.now())
    return usageLines(this.pageMachines(), Date.now(), this.usageDriver)
  }

  private choices(lines: PageLine[]): string[] {
    return [...new Set(lines.flatMap(l => (l.select ? [l.select] : [])))]
  }

  /** The key of the highlighted choice, keeping the cursor inside the list. */
  private chosenKey(lines: PageLine[]): string | null {
    const keys = this.choices(lines)
    return this.holdCursor(keys)
  }

  /** Puts the cursor on its held key, or if that is gone keeps its place in the list, and holds what is there. */
  private holdCursor(keys: string[]): string | null {
    const at = this.heldKey === null ? -1 : keys.indexOf(this.heldKey)
    this.cursorAt = at >= 0 ? at : Math.max(0, Math.min(this.cursorAt, keys.length - 1))
    this.heldKey = keys[this.cursorAt] ?? null
    return this.heldKey
  }

  // --- dashboard ----------------------------------------------------------------------------

  private cardInput() {
    return {
      threads: [...this.allPinned, ...this.allOthers], machines: this.pageMachines(), now: Date.now(),
      step: (t: PinnedThread) => this.machineOf(t)?.glance(t.id)?.step ?? null,
      request: (t: PinnedThread) => this.machineOf(t)?.glance(t.id)?.request ?? null,
    }
  }

  /** The cards, and the one on show: it stays put as others come and go, and starts on the first. */
  private cards(input = this.cardInput()): { ids: string[]; at: number } {
    const ids = cardIds(input)
    if (!ids.includes(this.card)) { this.card = ids[0]; this.choosing = false; this.pageCursor = 0 }
    return { ids, at: ids.indexOf(this.card) }
  }

  /** The highlighted thread on the "Needs you" card. A single one needs no choosing. */
  private askedThread(input = this.cardInput()) {
    this.cards(input)
    const waiting = asks(input.threads)
    const keys = waiting.map(askKey)
    if (this.choosing && this.heldKey !== null) {
      // What you chose was answered somewhere else, or asks something new. Never slide onto another request:
      // the menu may be open on the old one. After your own answer, moving on to the next is what you want.
      const held = waiting.find(t => askKey(t) === this.heldKey)
      const now = held && input.request(held)?.requestId
      const changed = !held || (this.heldRequest !== null && now !== undefined && now !== this.heldRequest)
      if (changed && this.answered !== this.heldKey) { this.choosing = false; this.pageCursor = 0 }
      if (changed) { this.answered = null; this.heldRequest = null }
    }
    if (this.card !== NEEDS || !(this.choosing || waiting.length === 1)) return null
    const before = this.heldKey
    this.holdCursor(keys)
    const thread = waiting[this.cursorAt]
    const request = input.request(thread)
    this.heldRequest = request?.requestId ?? (this.heldKey === before ? this.heldRequest : null)
    const decisions = request?.kind === 'approval' && this.fleet.state.settings.dashboardActions ? approvalDecisions(request) : null
    return { thread, key: `${askKey(thread)}:${request?.requestId ?? ''}`, request, decisions, machine: this.machineOf(thread) }
  }

  private renderDashboard() {
    this.closePageStream()
    const input = this.cardInput()
    // Follow the threads that are working or asking, so the cards can say what each is doing.
    for (const m of this.fleet.state.machines) {
      const busy = input.threads.filter(t => t.machineId === m.id && (isBusy(t.status) || t.needsInput))
      this.fleet.machine(m.id)?.watch(busy.slice(0, 6), { activity: true, reply: false })
    }
    const { ids, at } = this.cards(input)
    const asked = this.askedThread(input)
    const route = (id: string) => this.fleet.state.machines.find(m => m.id === id)?.route ?? ''
    // A swipe should repaint the card in one go. Every container is its own Bluetooth message and paints by
    // itself, so the card is one container; only choosing between threads adds a second, for the highlight.
    const lines = cardLines(this.card, input, this.choosing ? this.pageCursor : null, route)
    const inset = CARD.border + CARD.pad
    const width = CARD.w - 2 * inset
    const layer = (highlight: boolean) => lines.map(l => ((this.choosing && l.tone === 'bright') === highlight ? spread(l, width) : '')).join('\n')
    const inner = { x: CARD.x + inset, y: CARD.y + inset, w: width, h: CARD.h - 2 * inset }
    const status = this.cardStatus(asked, ids.length)
    const time = formatClock(new Date(), this.fleet.state.settings.clock)
    const side = [...(time ? [time, ''] : []), ...sideLines(input, this.fleet.state.settings.dailyBudget)].map(l => fitWidth(l, SIDE_W)).join('\n')
    // As small as it can be: the picture is the slowest part of a swipe.
    const squaresH = Math.min(CARD.h, Math.max(24, ids.length * SQUARE_PITCH))
    const squares: ImageSlot[] = this.drawSquares && ids.length > 1
      ? [{ ...placeSquares(ids.length, at, BAR_W, squaresH), x: SIDE_W, y: CARD.y + Math.floor((CARD.h - squaresH) / 2), optional: true }] : []
    // A new menu rebuilds the whole page, so it waits for a tap rather than changing as cards go by.
    const engaged = this.choosing || this.armed?.kind === 'allow'
    const actions: Array<[number, string]> = !engaged ? [] : [
      ...(asked?.decisions?.allow ? [[MENU_ALLOW, 'Allow'] as [number, string]] : []),
      ...(asked?.decisions?.deny ? [[MENU_DENY, 'Deny'] as [number, string]] : []),
    ]
    return this.draw(`cards:${this.drawSquares}`, [
      { slot: 'head', x: 0, y: CARD.y + CARD.border + CARD.pad, w: SIDE_W, h: rowsH(CARD_ROWS), text: side, brightness: MID },
      { slot: 'body', ...CARD, text: layer(false), brightness: this.choosing ? DIM : BRIGHT, card: true },
      { slot: 'selected', ...inner, text: this.choosing ? layer(true) : '', brightness: BRIGHT },
      ...(this.drawSquares ? [] : [{ slot: 'bar' as const, x: SIDE_W, y: CARD.y, w: BAR_W, h: CARD.h, text: cardDots(ids.length, at, CARD_ROWS + 1), brightness: DIM }]),
      { slot: 'status', x: 0, y: rowY(1 + PAGE_ROWS), w: FULL_W, h: rowsH(1), text: fitWidth(status.text, FULL_W - 4), brightness: status.brightness },
    ], [...this.alertMenu(), ...actions, ...this.pageMenu(), [MENU_REFRESH, 'Refresh']], squares)
  }

  /** The bottom row: what a tap does here. */
  private cardStatus(asked: ReturnType<GlassesController['askedThread']>, count: number) {
    const swipe = count > 1 ? ' · swipe: next card' : ''
    const alert = this.activeAlert()
    if (this.armed?.kind === 'allow' && this.armed.key === asked?.key) return { text: `tap again to allow · swipe: cancel${asked.decisions?.deny ? ' · menu: deny' : ''}`, brightness: BRIGHT }
    // What came of your own tap goes before news.
    if (alert && !this.notice) return { text: alert.text, brightness: BRIGHT }
    if (asked) return this.pageNotice(`${asked.decisions?.allow ? `tap twice: allow${this.choosing && asked.decisions.deny ? ' · menu: deny' : ''}` : 'tap: open'}${this.choosing ? ' · double tap: back' : swipe}`)
    if (this.card === ALL && !this.pages.includes('pinned')) return this.pageNotice(count > 1 ? 'swipe: next card' : '')
    // The same words on every card, so a swipe does not repaint this row too.
    return this.pageNotice(`tap: open${swipe}`)
  }

  private swipeCards(by: number) {
    if (this.armed) this.armed = null
    else if (this.choosing) this.pageCursor = Math.max(0, this.pageCursor + by)
    else {
      const { ids, at } = this.cards()
      this.card = ids[Math.max(0, Math.min(ids.length - 1, at + by))]
      this.pageCursor = 0
    }
    void this.renderDashboard()
  }

  /** A card opens what it is about. On an approval the first tap asks and the second allows. */
  private async tapDashboard() {
    const asked = this.askedThread()
    if (!asked) {
      if (this.card === NEEDS) { this.choosing = true; this.pageCursor = 0 }
      else if (this.card === ALL) { if (this.pages.includes('pinned')) this.switchPage('pinned'); return }
      else { this.scope = this.card; this.cursorKey = 'new'; this.listTop = 0; this.loaded = PAGE_SIZE; this.unwatchAll() }
      return void this.renderList()
    }
    const { thread, key, request, decisions, machine } = asked
    if (request?.kind !== 'approval' || !decisions?.allow) return void this.open(thread)
    if (this.armed?.kind !== 'allow' || this.armed.key !== key) { this.armed = { kind: 'allow', key }; return void this.renderDashboard() }
    this.armed = null
    await this.answerApproval(thread, request, machine, 'allow')
  }

  /** Allow or deny from the menu: an explicit choice, so no second tap. */
  private async decideDashboard(which: 'allow' | 'deny') {
    const asked = this.askedThread()
    // The menu can outlive the approval it was opened on.
    if (!asked || asked.request?.kind !== 'approval' || !(this.choosing || this.armed?.key === asked.key)) return this.showNotice('That was already answered.', 3000)
    this.armed = null
    await this.answerApproval(asked.thread, asked.request, asked.machine, which)
  }

  private async answerApproval(thread: PinnedThread, request: Extract<PendingRequest, { kind: 'approval' }>, machine: Machine | undefined, which: 'allow' | 'deny') {
    if (!machine) return
    const decision = approvalDecisions(request)[which]
    if (!decision) return
    this.answered = askKey(thread)
    try {
      await machine.respond(thread.id, request.requestId, { decision })
      await this.showNotice(`${which === 'allow' ? '● allowed' : '■ denied'}: ${thread.title}`, 4000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- usage ----------------------------------------------------------------------------------

  private renderUsage() {
    this.closePageStream()
    const machines = this.pageMachines()
    const lines = usageLines(machines, Date.now(), this.usageDriver)
    const selected = this.chosenKey(lines)
    const account = selected?.startsWith('acct:') ? this.accountFor(selected) : null
    const status = this.armed?.kind === 'reset' && account
      ? { text: `tap again to spend a reset credit on ${account.name} (${account.credits} left) · swipe: cancel`, brightness: BRIGHT }
      : this.notice ? this.pageNotice('')
      : this.usageDriver ? this.pageNotice(account?.credits ? 'tap: use a reset credit · double tap: back' : 'swipe: accounts · double tap: back')
      : this.pageNotice(selected ? 'tap: see each account · swipe: next provider' : 'tap+hold: pages')
    const menu: Array<[number, string]> = [...this.alertMenu(), ...this.pageMenu(), [MENU_REFRESH, 'Refresh']]
    const title = this.usageDriver ? `${families(usageAccounts(machines)).find(f => f.driver === this.usageDriver)?.provider ?? 'Usage'} accounts` : 'Usage'
    return this.drawPage(`usage:${this.usageDriver ?? ''}`, title, lines, selected, status, menu)
  }

  private accountFor(key: string): LimitAccount | null {
    return usageAccounts(this.pageMachines()).find(a => accountKey(a.key) === key) ?? null
  }

  /** On the overview a tap opens a provider's accounts; on an account it asks, then spends a reset credit. */
  private async tapUsage() {
    const key = this.chosenKey(usageLines(this.pageMachines(), Date.now(), this.usageDriver))
    if (!key) return
    if (key.startsWith('fam:')) {
      this.usageDriver = key.slice(4)
      this.pageCursor = 0
      this.pageTop = 0
      this.armed = null
      return void this.renderUsage()
    }
    const account = this.accountFor(key)
    if (!account) return
    const machine = this.fleet.machine(account.machineId)
    if (!account.credits || !account.reset) return this.showNotice(account.windows.length ? `${account.name}: no reset credits.` : `${account.name}: no limits reported.`, 3000)
    if (!machine?.canReset) return this.showNotice('Resetting needs providers:manage. Pair again with that scope.', 6000)
    if (this.armed?.kind !== 'reset' || this.armed.key !== key) { this.armed = { kind: 'reset', key }; return void this.renderUsage() }
    this.armed = null
    await this.showNotice(`resetting ${account.name}…`, 20_000)
    try {
      const result = await machine.resetLimit(account.reset)
      await this.showNotice(result.warning ?? RESET_TEXT[result.outcome], 5000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- scheduled tasks ----------------------------------------------------------------------------

  /** The task on the highlighted line, and the machine that owns it. */
  private selectedTask() {
    const machines = this.pageMachines()
    const key = this.chosenKey(taskLines(machines, Date.now()))
    if (!key) return null
    for (const m of machines) {
      const tasks = m.insights.scheduled
      const task = tasks && !isMissing(tasks) ? tasks.find(t => taskKey(m.id, t.id) === key) : undefined
      if (task) return { key, task, machine: this.fleet.machine(m.id) }
    }
    return null
  }

  private renderTasks() {
    this.closePageStream()
    const lines = taskLines(this.pageMachines(), Date.now())
    const selected = this.chosenKey(lines)
    const chosen = this.selectedTask()
    const status = this.armed?.kind === 'task' && chosen
      ? { text: `tap again: run "${chosen.task.title}" now · swipe: cancel`, brightness: BRIGHT }
      : this.notice ? this.pageNotice('')
      : chosen ? this.pageNotice(chosen.task.enabled ? 'tap twice: run now · menu: pause' : 'paused · menu: resume')
      : this.pageNotice('tap+hold: pages')
    const menu: Array<[number, string]> = [
      ...this.alertMenu(),
      ...(chosen ? [[MENU_TASK_RUN, 'Run now'], [MENU_TASK_PAUSE, chosen.task.enabled ? 'Pause' : 'Resume']] as Array<[number, string]> : []),
      ...this.pageMenu(),
      [MENU_REFRESH, 'Refresh'],
    ]
    return this.drawPage('tasks', 'Scheduled tasks', lines, selected, status, menu)
  }

  private async tapTasks() {
    const chosen = this.selectedTask()
    if (!chosen) return
    if (!chosen.task.enabled) return this.showNotice('Paused. Resume it from the menu.', 3000)
    if (this.armed?.kind !== 'task' || this.armed.key !== chosen.key) { this.armed = { kind: 'task', key: chosen.key }; return void this.renderTasks() }
    this.armed = null
    await this.runSelectedTask()
  }

  private async runSelectedTask() {
    const chosen = this.selectedTask()
    if (!chosen?.machine) return
    if (!chosen.machine.canOperateTasks) return this.showNotice('Running tasks needs operate access. Pair again with it.', 6000)
    try {
      await chosen.machine.runTask(chosen.task.id)
      await this.showNotice(`● started: ${chosen.task.title}`, 4000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async toggleSelectedTask() {
    const chosen = this.selectedTask()
    if (!chosen?.machine) return
    if (!chosen.machine.canOperateTasks) return this.showNotice('Pausing tasks needs operate access. Pair again with it.', 6000)
    this.armed = null
    try {
      await chosen.machine.setTaskPaused(chosen.task.id, chosen.task.enabled)
      await this.showNotice(`${chosen.task.enabled ? '□ paused' : '● resumed'}: ${chosen.task.title}`, 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- thread pages ----------------------------------------------------------------------------

  private closePageStream() {
    this.pageStream?.handle.close()
    this.pageStream = null
  }

  private renderThreadPage(page: ThreadPage['id']) {
    const meta = this.threadPage(page)
    const machine = meta && this.fleet.machine(meta.machineId)
    if (!meta || !machine) return this.drawPage('tpage', this.pageLabel(page), [{ text: 'This page\'s machine is not paired.', dim: true }], null, this.pageNotice(''), this.pageMenu())
    if (this.pageStream?.id !== page) {
      this.closePageStream()
      this.pageLive = emptyLive()
      this.pageImage = null
      this.pageProblem = null
      this.pageStream = { id: page, handle: machine.openThread(meta.threadId, live => { this.pageLive = live; this.scheduleRender() }, problem => { this.pageProblem = problem; this.scheduleRender() }) }
    }
    const thread = machine.thread(meta.threadId)
    const reply = this.pageLive.messages.findLast(m => m.role === 'assistant' && m.text.trim())
    // A chart in the reply is drawn as a picture beside the text.
    const { text, svg } = reply ? extractSvg(reply.text) : { text: '', svg: null }
    const image = svg ? this.imageFor(svg) : null
    const textWidthPx = image ? FULL_W - BAR_W - 4 - image.w - 8 : TEXT_W
    const body = reply ? plainText(text).split('\n').flatMap(line => (line.trim() ? wrapWidth(line, textWidthPx - 8) : [''])) : []
    const reading = reply ? this.followPage(page, body) : null
    const lines: PageLine[] = !this.pageLive.sequence && !reply ? loadingText(this.pageProblem).split('\n').map(text => ({ text, dim: true }))
      : body.length ? body.map((text, i) => (i === reading ? { text, select: 'reading' } : { text })) : [{ text: 'Nothing here yet. Hold to say what this page should show.', dim: true }]
    const busy = thread ? isBusy(thread.status) : false
    const step = currentStep(this.pageLive)
    const updated = reply ? `updated ${age(reply.createdAt, Date.now())} ago` : ''
    const status = this.recorder.busy || this.sending || this.hold ? this.statusRow(busy)
      : !this.notice && speaker.busy ? this.readingRow()
      : busy ? { text: `${spinner(this.tick)} updating${step ? ` · ${step.label}` : '…'}`, brightness: MID }
      : this.pageNotice([updated, 'hold: change this page'].filter(Boolean).join('   ·   '))
    const title = meta.title || thread?.title || 'Page'
    const slot: ImageSlot | undefined = image ? { key: image.key, x: FULL_W - BAR_W - 4 - image.w, y: rowY(1), w: image.w, h: image.h, png: image.png } : undefined
    // The firmware takes 10 items: one for reading (auto-read is in the thread menu and on the phone), and one for a waiting thread, taking from the page switches.
    const read = this.readMenu().slice(0, 1)
    const waiting = this.waitingMenu()
    return this.drawPage(`tpage:${page}`, title, lines, reading === null ? null : 'reading', status, [...read, ...this.voiceMenu(), ...this.alertMenu(), ...waiting, [MENU_PAGE_REFRESH, 'Update this page'], ...this.pageMenu().slice(0, Math.max(0, 6 - read.length - waiting.length)), ...this.newPageMenu()], slot)
  }

  /** The picture for a page's SVG: drawn once per distinct SVG, shown when ready. */
  private imageFor(svg: string): { key: string; png: Uint8Array; w: number; h: number } | null {
    const key = hashText(svg)
    if (this.pageImage?.key === key) return this.pageImage.png ? { key, ...this.pageImage.png } : null
    this.pageImage = { key, png: null }
    // A WebView that will not draw the SVG (or read the canvas back) just shows no picture.
    void renderSvgPng(svg).catch(() => null).then(rendered => {
      if (this.pageImage?.key !== key) return
      this.pageImage = { key, png: rendered }
      if (rendered) this.scheduleRender()
    })
    return null
  }

  /** Asks the thread behind the page to rewrite it now. */
  private async refreshThreadPage() {
    const meta = this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    const machine = meta && this.fleet.machine(meta.machineId)
    const thread = meta && machine?.thread(meta.threadId)
    if (!machine || !thread) return
    try {
      await machine.sendText(thread, 'Update this page now with fresh data. Reply with the whole page.')
      await this.showNotice('● asked for an update', 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  /** Back to `+ New thread` at the top of the list. */
  private jumpToTop() {
    this.cursorKey = 'new'
    this.listTop = 0
    void this.renderList()
  }

  private moveCursor(delta: number) {
    const rows = this.rows()
    let next = Math.max(0, Math.min(rows.length - 1, this.cursor(rows) + delta))
    if (rows[next].key === SEP_KEY) next += Math.sign(delta) // a heading is a label, not a choice
    next = Math.max(0, Math.min(rows.length - 1, next))
    this.cursorKey = rows[next].key
    // Reached the last loaded thread: load the next page, so there is always more below.
    const headingsAbove = rows.slice(0, next).filter(r => r.key === SEP_KEY).length
    this.loaded = loadedFor(this.loaded, next - headingsAbove, this.order.entries.length)
    void this.renderList()
  }

  private openCursor() {
    const rows = this.rows()
    const row = rows[this.cursor(rows)]
    if (row.key === 'new') return void this.newThread()
    const group = this.groupOnRow(row.key)
    if (group) return this.toggleGroup(group.id)
    const thread = this.threads.find(t => keyOf(t) === row.key)
    if (thread) void this.open(thread)
  }

  private groupOnRow(key: string) {
    return this.order.entries.find((e): e is GroupEntry => 'open' in e && groupKey(e.group.id) === key)?.group
  }

  /** Opens or closes a group's row, which stays highlighted. */
  private toggleGroup(id: string) {
    this.cursorKey = groupKey(id)
    if (!this.openGroups.delete(id)) {
      this.openGroups.add(id)
      // Bring its threads into view: near the bottom of the screen they would open out of sight.
      const { entries } = this.order
      const at = entries.findIndex(e => 'open' in e && e.group.id === id)
      const shown = Math.min((entries[at] as GroupEntry).group.threads.length, LIST_ROWS - 1)
      this.loaded = loadedFor(this.loaded, at + 1 + shown, entries.length)
      const rows = this.rows()
      this.listTop = Math.max(this.listTop, this.cursor(rows) + shown + 1 - LIST_ROWS)
    }
    void this.renderList()
  }

  /** The open group the highlight is on or in. */
  private groupAtCursor(): string | null {
    if (this.page !== 'pinned' && !this.scope) return null
    const rows = this.rows()
    const { key } = rows[this.cursor(rows)]
    const inside = (e: ListEntry) => 'open' in e && e.open && (groupKey(e.group.id) === key || e.group.threads.some(t => keyOf(t) === key))
    return (this.order.entries.find(inside) as GroupEntry | undefined)?.group.id ?? null
  }

  /** From one machine's list, the thread starts on that machine. */
  private async newThread() {
    if (this.scope) await this.fleet.setDefaultMachine(this.scope)
    await this.openCompose()
  }

  // --- opened from the phone ---------------------------------------------------------------

  /**
   * The user tapped a thread on the phone page. Show it on the glasses from wherever they are, unless
   * they are mid-recording or sending, which a tap on the phone must not throw away.
   */
  private async openFromPhone(machineId: string, threadId: string): Promise<boolean> {
    if (this.recordingWaits || this.sending) return false
    const thread = this.fleet.machine(machineId)?.thread(threadId)
    if (!thread) return false
    this.answer = null
    await this.open(thread)
    return true
  }

  // --- thread ------------------------------------------------------------------------------

  private closeThreadStream() {
    this.openThread?.close()
    this.openThread = null
    this.openSuggestion?.close()
    this.openSuggestion = null
    this.suggestion = null
    clearTimeout(this.renderTimer)
    this.renderTimer = undefined
  }

  /** `answer`: also open its first question or approval, once it loads. */
  private async open(thread: PinnedThread, answer = false) {
    if (this.staysForRecording()) return
    this.closeThreadStream()
    this.closePageStream()
    this.unwatchAll()
    const machine = this.machineOf(thread)
    if (!machine) return
    this.current = thread
    this.screen = 'thread'
    this.autoAnswer = answer
    this.live = emptyLive()
    this.loadProblem = null
    this.scroll = initialScroll()
    this.notice = ''
    this.markSeen(thread)
    this.openThread = machine.openThread(thread.id, live => {
      this.live = live
      if (this.autoAnswer && this.screen === 'thread' && live.sequence) {
        this.autoAnswer = false
        if (live.requests[0] && !this.recorder.busy && !this.hold) {
          // Ignore taps until the question is on the glasses, then a moment more to read it.
          this.ignoreTapsUntil = Infinity
          void Promise.resolve(this.openAnswer(live.requests[0])).finally(() => { this.ignoreTapsUntil = Date.now() + TAP_GUARD_MS })
          return
        }
      }
      if (this.screen === 'answer' && this.answer && !this.sending && !live.requests.some(r => r.requestId === this.answer!.request.requestId)) {
        void this.closeAnswer('Answered somewhere else.')
        return
      }
      if (this.current) this.markSeen(this.machineOf(this.current)?.thread(this.current.id) ?? this.current)
      this.scheduleRender()
    }, problem => { this.loadProblem = problem; this.scheduleRender() })
    if (machine.canOperateTasks) {
      this.openSuggestion = machine.openSuggestion(thread.id, suggestion => {
        this.suggestion = suggestion
        this.scheduleRender()
      })
    }
    await this.renderThread()
  }

  private async closeThread() {
    if (this.current) this.stopReadingFrom(`thread:${keyOf(this.current)}`)
    this.closeThreadStream()
    this.clearNotice()
    this.current = null
    this.screen = 'list'
    await this.renderList()
  }

  /** The status row: recording beats notices beats live activity beats the scroll hint. */
  private statusRow(busy: boolean): { text: string; brightness: number } {
    // Said over the recording's own row, which would otherwise hide it.
    if (this.notice === STAY_TEXT && this.recordingWaits) return { text: STAY_TEXT, brightness: BRIGHT }
    if (this.recorder.paused && this.canHear) {
      const at = `□ ${clock(this.recorder.elapsedMs)}   `
      if (this.hearNote) return { text: clipWidth(at + this.hearNote, FULL_W), brightness: BRIGHT }
      return { text: `${at}tap: send · swipe: hear · ${this.finished ? '2x: discard' : 'hold: continue'}`, brightness: BRIGHT }
    }
    if (this.recorder.paused) {
      const how = this.finished
        ? (this.recorder.full ? 'tap: send · 2x: discard' : 'tap: send · 2x: discard · hold: continue')
        : (this.recorder.full ? 'tap: send · swipe: discard' : 'hold: continue · tap: send · swipe: discard')
      return { text: `□ ${this.finished ? 'review' : 'paused'} ${clock(this.recorder.elapsedMs)}   ${how}`, brightness: BRIGHT }
    }
    if (this.recorder.recording) {
      const next = this.reviews ? (this.latched ? 'tap: stop and review' : 'release to review') : this.latched ? 'tap: send · double tap: pause' : 'release to send'
      return { text: `● REC ${clock(this.recorder.elapsedMs)}   ${this.levels.join('')}   ${next}`, brightness: BRIGHT }
    }
    if (this.recorder.busy) return { text: '● opening mic…', brightness: BRIGHT }
    if (this.hold?.waiting) return { text: '● waiting · swipe: send · hold: cancel', brightness: BRIGHT }
    if (this.hold && this.awaitingWords) return { text: `${spinner(this.tick)} transcribing… · tap+hold: cancel`, brightness: BRIGHT }
    if (this.hold && this.heard) return { text: clipWidth(`● ${this.hold.left} · “${this.heard}”`, FULL_W), brightness: BRIGHT }
    if (this.hold) return { text: `● sending in ${this.hold.left} · swipe: send now · tap+hold: cancel`, brightness: BRIGHT }
    if (this.sending) return { text: `${spinner(this.tick)} sending ${this.heard ? 'message' : 'voice message'}…`, brightness: BRIGHT }
    if (this.notice) return { text: this.notice, brightness: BRIGHT }
    if (speaker.busy) return this.readingRow()
    const unseen = !this.scroll.following ? `▼ ${this.scroll.unseen ? `${this.scroll.unseen} new · ` : ''}tap for latest   ` : ''
    const request = this.live.requests[0]
    if (request && this.scroll.following) {
      const what = request.kind === 'question'
        ? `${request.questions.length > 1 ? `${request.questions.length} questions` : 'a question'} for you`
        : request.what.replace(/\?$/, '')
      return { text: `★ ${what} · tap to answer`, brightness: BRIGHT }
    }
    if (busy && this.current) {
      const step = currentStep(this.live)
      const what = this.current.needsInput ? '★ waiting for you in T3' : `${spinner(this.tick)} ${step ? step.label : 'working…'}`
      return { text: fitWidth(unseen + what, FULL_W), brightness: BRIGHT }
    }
    if (unseen) return { text: unseen.trim(), brightness: MID }
    const next = this.nextMessage()
    if (next) return { text: nextRow(next), brightness: MID }
    return { text: 'hold to talk   ·   tap+hold: hands-free', brightness: DIM }
  }

  /** Chat lines, naming the sending thread for agent-to-agent messages. */
  private chat(spans?: Spans) {
    const machine = this.current && this.machineOf(this.current)
    return chatLines(this.live.messages, undefined, undefined, id => machine?.shell.threads.get(id)?.title, this.fleet.state.settings.density !== 'compact', fitNote(this.fleet.state.settings), spans)
  }

  /** The time of day at the right end of the header row, or nothing (and no reserved width) when hidden. */
  private clockBox(): { w: number; boxes: Box[] } {
    const text = formatClock(new Date(), this.fleet.state.settings.clock)
    if (!text) return { w: 0, boxes: [] }
    return { w: CLOCK_W, boxes: [{ slot: 'clock', x: FULL_W - CLOCK_W, y: rowY(0), w: CLOCK_W, h: rowsH(1), text: alignRight(text, CLOCK_W), brightness: DIM }] }
  }

  private renderThread() {
    if (!this.current) return
    const thread = this.current
    const busy = isBusy(thread.status)
    const canOperate = !!this.machineOf(thread)?.canOperateTasks
    const rows = THREAD_BODY_ROWS
    const spans: Spans = new Map()
    const lines = this.chat(spans)
    this.scroll = contentChanged(this.scroll, lines.length, rows)
    const reading = this.followThread(lines, spans, rows)
    const view = visible(lines, this.scroll, rows)
    // The line being read is bright; the rest steps down so it stands out.
    const viewStart = Math.max(0, lines.length - this.scroll.fromBottom - view.lines.length)
    const at = reading === null ? -1 : reading - viewStart
    const lit = at >= 0 && at < view.lines.length
    const loading = !this.live.sequence && !this.live.messages.length
    const mark = markFor(thread.status, thread.needsInput, false)
    const runMs = thread.runStartedAt ? Date.now() - Date.parse(thread.runStartedAt) : null
    // Other threads waiting on you stay counted at the top, beside this thread's own state.
    const waiting = this.waitingThreads().length
    const sideW = TITLE_SIDE_W + (waiting ? WAITING_W : 0)
    const badge = alignRight([waiting ? `${MARK.ask}${waiting} waiting` : '', titleBadge(mark, runMs)].filter(Boolean).join('  '), sideW - 6)
    const time = this.clockBox()
    const edge = FULL_W - time.w
    const multi = this.fleet.state.machines.length > 1
    const title = [thread.title, multi ? thread.machineLabel : ''].filter(Boolean).join(' · ')
    const status = this.statusRow(busy)
    const bar = chatBar(lines.length, rows, this.scroll.fromBottom)
    return this.draw(`thread:${keyOf(thread)}:${time.w}:${sideW}:${lit ? 'read' : ''}`, [
      { slot: 'head', x: 0, y: rowY(0), w: edge - sideW, h: rowsH(1), text: fitWidth(this.activeAlert()?.text ?? title, edge - sideW - 8), brightness: BRIGHT },
      { slot: 'side', x: edge - sideW, y: rowY(0), w: sideW, h: rowsH(1), text: badge, brightness: waiting || mark === 'run' || mark === 'ask' ? BRIGHT : DIM },
      ...time.boxes,
      // Chat sits between the title and the live line, so the newest activity is at the bottom, under the newest message.
      { slot: 'body', x: 0, y: rowY(1), w: TEXT_W, h: rowsH(rows), text: loading ? loadingText(this.loadProblem) : bottomAnchor(lit ? view.lines.map((l, i) => (i === at ? '' : l)) : view.lines, rows) || 'No messages yet.', brightness: lit ? DIM : MID },
      ...(lit ? [{ slot: 'selected' as const, x: 0, y: rowY(1), w: TEXT_W, h: rowsH(rows), text: bottomAnchor(view.lines.map((l, i) => (i === at ? l : '')), rows), brightness: BRIGHT }] : []),
      ...this.barBoxes(bar, rowY(1), rowsH(rows)),
      { slot: 'status', x: 0, y: rowY(1 + rows), w: FULL_W, h: rowsH(1), text: fitWidth(status.text, FULL_W - 4), brightness: status.brightness },
    ], fitMenu(
      [...this.voiceMenu(), ...this.alertMenu(), ...this.undoMenu(), ...(canOperate && busy ? [stopItem()] : []), ...this.waitingMenu(), ...this.readMenu()],
      this.quickMenu(),
      [...(canOperate ? [settleItem()] : []), ...this.pinMenu(thread)],
    ))
  }

  // --- answering ---------------------------------------------------------------------------

  private openAnswer(request: PendingRequest) {
    this.answer = { request, q: 0, cursor: 0, top: 0, chosen: {}, voiced: {} }
    this.screen = 'answer'
    this.clearNotice()
    return this.renderAnswer()
  }

  private closeAnswer(notice?: string) {
    this.answer = null
    this.screen = 'thread'
    if (notice) void this.showNotice(notice)
    return this.renderThread()
  }

  private answerView(): AnswerView | null {
    const a = this.answer
    if (!a) return null
    if (a.request.kind === 'approval') return approvalView(a.request.what, a.request.detail, a.request.options)
    const q = a.request.questions[a.q]
    return questionView(q, a.q, a.request.questions.length, a.chosen[q.id] ?? [], Boolean(a.voiced[q.id]))
  }

  private answerHint(): { text: string; brightness: number } {
    if (this.recorder.busy || this.sending || this.hold || this.notice) return this.statusRow(false)
    const a = this.answer
    const view = this.answerView()
    if (!a || !view) return { text: 'swipe: next · tap: choose · 2x: back', brightness: DIM }
    // Where you are among the options, so it is clear there are more to swipe to.
    const where = view.rows.length > 1 ? `${Math.min(a.cursor + 1, view.rows.length)}/${view.rows.length}  ` : ''
    if (a.request.kind === 'approval') return { text: `${where}swipe: next · tap: choose · 2x: back`, brightness: DIM }
    const q = a.request.questions[a.q]
    return { text: `${where}swipe: next · tap: ${q.multiSelect ? 'tick · Done to go on' : 'choose'} · hold: say it`, brightness: DIM }
  }

  private renderAnswer() {
    const view = this.answerView()
    if (!view || !this.answer) return
    const promptRows = view.prompt.length
    const first = 1 + promptRows + (promptRows ? 1 : 0)
    const visibleRows = ROWS_TOTAL - 1 - first
    const a = this.answer
    a.cursor = Math.max(0, Math.min(view.rows.length - 1, a.cursor))
    a.top = choiceStart(view.rows, a.cursor, a.top, visibleRows)
    const { dim, bright } = choiceLayers(view.rows, a.cursor, a.top, visibleRows)
    const side = alignRight(view.side, TITLE_SIDE_W + 60 - 6)
    const hint = this.answerHint()
    return this.draw(`answer:${a.request.requestId}:${a.q}:${promptRows}`, [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W - TITLE_SIDE_W - 60, h: rowsH(1), text: fitWidth(view.head, FULL_W - TITLE_SIDE_W - 68), brightness: BRIGHT },
      { slot: 'side', x: FULL_W - TITLE_SIDE_W - 60, y: rowY(0), w: TITLE_SIDE_W + 60, h: rowsH(1), text: side, brightness: DIM },
      ...(promptRows ? [{ slot: 'prompt' as const, x: 0, y: rowY(1), w: FULL_W, h: rowsH(promptRows), text: view.prompt.join('\n'), brightness: MID }] : []),
      { slot: 'body', x: 0, y: rowY(first), w: FULL_W, h: rowsH(visibleRows), text: dim, brightness: 1 },
      { slot: 'selected', x: 0, y: rowY(first), w: FULL_W, h: rowsH(visibleRows), text: bright, brightness: BRIGHT },
      { slot: 'status', x: 0, y: rowY(ROWS_TOTAL - 1), w: FULL_W, h: rowsH(1), text: fitWidth(hint.text, FULL_W - 4), brightness: hint.brightness },
    ])
  }

  /** Records the chosen row: approvals answer immediately; questions advance, then submit. */
  private async chooseAnswer() {
    const a = this.answer
    const view = this.answerView()
    if (!a || !view) return
    const row = view.rows[a.cursor]
    if (!row) return
    if (a.request.kind === 'approval') return this.submitAnswer({ decision: row.key })
    const q = a.request.questions[a.q]
    if (q.multiSelect) {
      if (row.key === DONE_KEY) {
        if (!(a.chosen[q.id]?.length) && !a.voiced[q.id]) return this.showNotice('Pick at least one, or hold to say it.', 2500)
        return this.nextQuestion()
      }
      const current = a.chosen[q.id] ?? []
      a.chosen[q.id] = current.includes(row.key) ? current.filter(k => k !== row.key) : [...current, row.key]
      delete a.voiced[q.id]
      return this.renderAnswer()
    }
    a.chosen[q.id] = [row.key]
    delete a.voiced[q.id]
    return this.nextQuestion()
  }

  private async nextQuestion() {
    const a = this.answer
    if (!a || a.request.kind !== 'question') return
    if (a.q < a.request.questions.length - 1) {
      a.q++
      a.cursor = 0
      a.top = 0
      return this.renderAnswer()
    }
    const answers: Record<string, string | string[]> = {}
    for (const q of a.request.questions) {
      const voiced = a.voiced[q.id]
      answers[q.id] = typeof voiced === 'string' ? voiced : voiced ? VOICE_ANSWER : q.multiSelect ? (a.chosen[q.id] ?? []) : (a.chosen[q.id]?.[0] ?? '')
    }
    const wavs = Object.entries(a.voiced).filter((e): e is [string, Uint8Array] => typeof e[1] !== 'string')
    return this.submitAnswer({ answers, ...(wavs.length ? { voiceByQuestionId: Object.fromEntries(wavs) } : {}) })
  }

  private async submitAnswer(response: Parameters<Machine['respond']>[2]) {
    const a = this.answer
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!a || !thread || !machine) return
    this.sending = true
    await this.renderAnswer()
    try {
      await machine.respond(thread.id, a.request.requestId, response)
      this.sending = false
      this.live = { ...this.live, requests: this.live.requests.filter(r => r.requestId !== a.request.requestId) }
      this.scroll = jumpToBottom(this.scroll)
      await this.closeAnswer('● answer sent')
    } catch (error) {
      this.sending = false
      await this.showNotice(error, 8000)
    }
  }

  // --- compose -----------------------------------------------------------------------------

  private async openCompose(kind: 'thread' | 'page' = 'thread') {
    if (this.staysForRecording()) return
    this.composeKind = kind
    this.composeSession++
    this.closeThreadStream()
    this.closePageStream()
    this.screen = 'compose'
    this.clearNotice()
    this.composeModel = ''
    this.composeField = this.composeFields()[0]
    await this.renderCompose()
    const machine = this.fleet.defaultMachine
    if (machine && !newThreadFor(this.fleet.state.settings, machine.id).model) {
      const config = await machine.config().catch(() => null)
      // Another machine was chosen meanwhile: its own default comes from cycleComposeMachine.
      if (this.fleet.defaultMachine !== machine) return
      this.composeModel = config?.defaultModel?.model ?? ''
      if (this.screen === 'compose') await this.renderCompose()
    }
  }

  /** Switch the machine a new thread starts on, in the same order as the phone's Machines list. */
  private async cycleComposeMachine(step: number) {
    const machines = this.fleet.state.machines
    if (machines.length < 2) return
    const at = Math.max(0, machines.findIndex(m => m.id === this.fleet.defaultMachine?.id))
    await this.fleet.setDefaultMachine(machines[(at + step + machines.length) % machines.length].id)
    this.composeModel = ''
    await this.renderCompose()
    const machine = this.fleet.defaultMachine
    if (machine && !newThreadFor(this.fleet.state.settings, machine.id).model) {
      const config = await machine.config().catch(() => null)
      if (this.fleet.defaultMachine !== machine) return
      this.composeModel = config?.defaultModel?.model ?? ''
      if (this.screen === 'compose') await this.renderCompose()
    }
  }

  /** Step through "No project" and the machine's projects, and save the choice like the phone's Project picker. */
  private async cycleComposeProject(step: number) {
    const ids = [SCRATCH, ...(this.fleet.defaultMachine?.projects() ?? []).map(p => p.id)]
    if (ids.length < 2) return
    const machine = this.fleet.defaultMachine
    if (!machine) return
    const at = Math.max(0, ids.indexOf(this.composeProjectId(machine)))
    await this.fleet.updateNewThread(machine.id, { projectId: ids[(at + step + ids.length) % ids.length] })
    if (this.screen === 'compose') await this.renderCompose()
  }

  /** What a tap steps through on the compose screen: machine only with several, model only with starred ones. */
  private composeFields(): ComposeField[] {
    const machine = this.fleet.defaultMachine
    return [
      ...(this.fleet.state.machines.length > 1 ? ['machine' as const] : []),
      'project' as const,
      ...(machine && this.fleet.state.settings.favoriteModels[machine.id]?.length ? ['model' as const] : []),
    ]
  }

  /** Step through the server default and the machine's starred models, and save the choice like the phone's Model picker. */
  private async cycleComposeModel(step: number) {
    const machine = this.fleet.defaultMachine
    if (!machine) return
    // Skip stars for models the server no longer offers; with its models unknown, offer them all.
    const config = await machine.config().catch(() => null)
    const offered = (this.fleet.state.settings.favoriteModels[machine.id] ?? [])
      .filter(f => !config || config.models.some(m => sameModel(f, { instanceId: m.instanceId, model: m.slug })))
    const choices = [{ instanceId: '', model: '' }, ...offered]
    if (choices.length < 2 || this.fleet.defaultMachine !== machine) return
    const current = newThreadFor(this.fleet.state.settings, machine.id)
    const at = Math.max(0, choices.findIndex(c => sameModel(c, current)))
    const next = choices[(at + step + choices.length) % choices.length]
    await this.fleet.updateNewThread(machine.id, { instanceId: next.instanceId, model: next.model })
    if (!next.model && !this.composeModel) this.composeModel = config?.defaultModel?.model ?? ''
    if (this.screen === 'compose') await this.renderCompose()
  }

  /** The chosen project lives on one machine. On a machine that doesn't have it, start the thread with no project. */
  private composeProjectId(machine: Machine | undefined) {
    const id = newThreadFor(this.fleet.state.settings, machine?.id).projectId
    return machine ? projectOn(id, machine.projects()) : id
  }

  private renderCompose() {
    // While a message recorded here waits or sends, show where it will go, not what the phone has changed to.
    const queued = this.queued?.kind === 'new' && this.queued.session === this.composeSession ? this.queued : undefined
    const machine = queued ? this.fleet.machine(queued.machineId) : this.fleet.defaultMachine
    const settings = queued?.settings ?? newThreadFor(this.fleet.state.settings, machine?.id)
    const projectId = queued?.settings.projectId ?? this.composeProjectId(machine)
    const project = projectId === SCRATCH ? 'No project' : machine?.projects().find(p => p.id === projectId)?.title ?? 'Project'
    const multi = this.fleet.state.machines.length > 1
    const favorite = settings.model ? this.fleet.state.settings.favoriteModels[machine?.id ?? '']?.find(f => sameModel(f, settings)) : undefined
    const model = favorite?.name || settings.model || this.composeModel || 'default model'
    const fields = this.composeFields()
    // The field a swipe changes; Model drops out when its stars are all taken away.
    const on = fields.includes(this.composeField) ? this.composeField : 'project'
    const status = this.statusRow(false)
    // The setting a swipe changes is marked < like this >; with one machine only the project is shown.
    const field = (name: string, value: string, on: boolean) => `${name}  ${on ? `< ${value} >` : `  ${value}`}`
    const body = [
      ...(multi ? [field('Machine', machine?.record.label ?? '?', on === 'machine')] : []),
      field('Project', project, on === 'project'),
      fields.includes('model') ? field('Model', model, on === 'model') : model,
      '',
      ...(this.composeKind === 'page'
        ? ['Say what this page should show, and how often', 'it should update. A thread builds it and keeps it fresh.']
        : ['Hold the touchpad and say what you want.', 'Release to start the thread.']),
    ].map(line => fitWidth(line, FULL_W - 8)).join('\n')
    return this.draw('compose', [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W, h: rowsH(1), text: this.composeKind === 'page' ? '+ New page' : '+ New thread', brightness: BRIGHT },
      { slot: 'status', x: 0, y: rowY(1), w: FULL_W, h: rowsH(1), text: this.recorder.busy || this.sending || this.hold || this.notice ? status.text : fields.length > 1 ? `swipe to change · tap: ${fields.join('/')}` : 'swipe to change project · double tap back', brightness: this.recorder.busy || this.sending || this.hold || this.notice ? status.brightness : DIM },
      { slot: 'body', x: 0, y: rowY(3), w: FULL_W, h: rowsH(7), text: body, brightness: MID },
    ], this.voiceMenu())
  }

  // --- notices -----------------------------------------------------------------------------

  private clearNotice() {
    clearTimeout(this.noticeTimer)
    this.notice = ''
  }

  private async showNotice(message: unknown, ms = NOTICE_MS) {
    this.notice = message instanceof Error ? message.message : String(message)
    clearTimeout(this.noticeTimer)
    this.noticeTimer = setTimeout(() => { this.notice = ''; void this.refresh() }, ms)
    await this.refresh()
  }

  // --- alerts ------------------------------------------------------------------------------

  /** The alert in the header, while it is fresh. */
  private activeAlert(): Alert | null {
    if (this.alert && Date.now() >= this.alert.until) this.alert = null
    return this.alert
  }

  private showAlert(alert: Alert | null) {
    if (!alert) return
    this.alert = { ...alert, until: Date.now() + ALERT_MS }
    clearTimeout(this.alertTimer)
    this.alertTimer = setTimeout(() => { this.alert = null; void this.refresh() }, ALERT_MS + 50)
    void this.refresh()
  }

  /** Is this thread the one the user is looking at? Then it needs no announcement. */
  private isWatching(a: Alert): boolean {
    const target = a.action
    if (!target || target === 'usage') return false
    if (this.screen === 'thread' && this.current) return this.current.machineId === target.thread.machineId && this.current.id === target.thread.threadId
    const page = this.page && this.screen === 'list' && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    return Boolean(page && page.machineId === target.thread.machineId && page.threadId === target.thread.threadId)
  }

  /** Looks for what changed since last time (a thread needs you, finished, failed) and for limits running out. */
  private checkAlerts(state: FleetState) {
    const { alerts } = state.settings
    // Threads behind pages are not pinned or listed, so look them up by id.
    const pageThreads = state.settings.threadPages.flatMap(p => { const t = this.fleet.machine(p.machineId)?.thread(p.threadId); return t ? [t] : [] })
    const pageKeys = new Set(pageThreads.map(keyOf))
    const next = snapshotOf([...state.threads, ...state.others, ...pageThreads], pageKeys)
    const changes = threadAlerts(this.lastSnap, next, alerts).filter(a => !this.isWatching(a))
    for (const done of finishedThreads(this.lastSnap, next)) this.autoRead(done, state)
    this.lastSnap = next

    const warnings = limitWarnings(usageAccounts(this.pageMachines()), alerts.limitPercent, Date.now())
    const { fresh, active } = freshWarnings(warnings, this.limitActive)
    this.limitActive = active
    const limit: Alert[] = this.page === 'usage' ? [] : fresh.map(w => ({ key: w.key, text: `${MARK.ask} ${w.text}`, action: 'usage' as const }))
    this.showAlert(summarize([...limit, ...changes]))
  }

  /** What a tap does on an alert: open the thread, or go to Usage. */
  private followAlert(): boolean {
    const alert = this.activeAlert()
    if (!alert?.action) return false
    if (this.staysForRecording()) return true
    this.alert = null
    clearTimeout(this.alertTimer)
    if (alert.action === 'usage') {
      if (this.pages.includes('usage')) this.switchPage('usage')
      else void this.renderList()
    } else {
      const { machineId, threadId } = alert.action.thread
      const thread = this.fleet.machine(machineId)?.thread(threadId)
      if (thread) void this.open(thread, true)
    }
    return true
  }

  /** While an alert shows, the menu offers to open what it is about. */
  private alertMenu(): Array<[number, string]> {
    if (this.recordingWaits) return []
    const alert = this.activeAlert()
    return alert?.action ? [[MENU_OPEN_ALERT, alert.action === 'usage' ? 'Open Usage' : `Open: ${alert.text.replace(/^\S+\s/, '')}`]] : []
  }

  /** Threads waiting on you on any machine, pinned first, apart from the one open now. */
  private waitingThreads(): PinnedThread[] {
    const open = this.screen === 'thread' && this.current ? keyOf(this.current) : ''
    return [...this.allPinned, ...this.allOthers].filter(t => markFor(t.status, t.needsInput, false) === 'ask' && keyOf(t) !== open)
  }

  /** In a thread or on your own page: a way to the next thread that waits on you. An alert offers its own. */
  private waitingMenu(): Array<[number, string]> {
    if (this.recordingWaits) return []
    const next = this.activeAlert()?.action ? undefined : this.waitingThreads()[0]
    if (!next) return []
    let slot = this.offeredWaiting.indexOf(keyOf(next))
    if (slot < 0) {
      slot = this.offerCount++ % WAITING_IDS
      this.offeredWaiting[slot] = keyOf(next)
    }
    return [[MENU_OPEN_WAITING + slot, `Open: ${next.title}`]]
  }

  /**
   * With "Open on what needs me" on: when the app opens, or comes back after a while, go to a thread
   * that waits on you and open its question. Once per opening, and not after you have touched anything.
   */
  private jumpToAsk(state: FleetState): boolean {
    if (state.phase !== 'ready' || Date.now() > this.jumpUntil) return false
    if (!state.threads.length && !state.others.length) return false // not loaded yet
    if (!state.settings.alerts.openOnAsk || (this.screen !== 'list' && this.screen !== 'status') || this.recordingWaits || this.hold) { this.jumpUntil = 0; return false }
    this.jumpUntil = Math.min(this.jumpUntil, Date.now() + JUMP_WINDOW_MS)
    const next = this.waitingThreads()[0]
    if (!next) return false
    this.jumpUntil = 0
    void this.open(next, true)
    return true
  }

  /** What T3 suggests you say next, if the status row has room to show all of it: you see what you send. */
  private nextMessage(): string | null {
    if (!this.suggestion || !this.current) return null
    const text = offered(this.suggestion, this.machineOf(this.current)?.shell.threads.get(this.current.id))
    return text && fitWidth(nextRow(text), FULL_W - 4) === nextRow(text) ? text : null
  }

  private async sendSuggestion(id: number) {
    if (id !== this.suggested.id || this.nextMessage() !== this.suggested.text) return this.showNotice('That suggestion has changed. Nothing was sent.', 3000)
    await this.sendQuick(this.suggested.text)
  }

  /** T3's suggestion, then your canned replies: one tap sends the words. */
  private quickMenu(): Array<[number, string]> {
    if (this.hold || this.recorder.busy) return []
    const next = this.nextMessage()
    if (next && next !== this.suggested.text) this.suggested = { id: MENU_SUGGEST + ((this.suggested.id - MENU_SUGGEST + 1) % SUGGEST_IDS), text: next }
    return [
      ...(next ? [[this.suggested.id, `Send: ${next}`] as [number, string]] : []),
      ...this.fleet.state.settings.quickReplies.slice(0, 5).map((text, i): [number, string] => [MENU_QUICK + i, text]),
    ]
  }

  // --- thread actions ----------------------------------------------------------------------

  /** The thread on a list row, if that row is a thread rather than `+ New thread` or a section. */
  private threadAt(rows: ListRow[], cursor: number): PinnedThread | undefined {
    const row = rows[cursor]
    return row ? this.threads.find(t => keyOf(t) === row.key) : undefined
  }

  /** The thread a menu action applies to: the open one, or the list's highlighted row. */
  private actionThread(): PinnedThread | undefined {
    if (this.screen === 'thread') return this.current ?? undefined
    if (this.screen !== 'list') return undefined
    const rows = this.rows()
    return this.threadAt(rows, this.cursor(rows))
  }

  /** Undo settle, only while its notice is still up. */
  private undoMenu(): Array<[number, string]> {
    return this.undoSettle && Date.now() < this.undoSettle.until ? [undoItem()] : []
  }

  /**
   * Files a thread away and, from the thread screen, drops back to the list. The menu offers Undo
   * settle for as long as the notice shows.
   */
  private async settleThread(thread: PinnedThread) {
    const machine = this.machineOf(thread)
    if (!machine) return
    try {
      await machine.settleThread(thread.id)
    } catch (error) {
      return this.showNotice(error, 6000)
    }
    this.undoSettle = { machineId: thread.machineId, threadId: thread.id, until: Date.now() + SETTLE_UNDO_MS }
    if (this.screen === 'thread' && this.current && keyOf(this.current) === keyOf(thread)) {
      this.stopReadingFrom(`thread:${keyOf(thread)}`)
      this.closeThreadStream()
      this.current = null
      this.screen = 'list'
    }
    await this.showNotice('settled · menu: undo', SETTLE_UNDO_MS)
  }

  private async undoSettleAction() {
    const undo = this.undoSettle
    if (!undo || Date.now() >= undo.until) return
    this.undoSettle = null
    const machine = this.fleet.machine(undo.machineId)
    if (!machine) return
    try {
      await machine.unsettleThread(undo.threadId)
      await this.showNotice('unsettled · back in the list', 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async snoozeThread(thread: PinnedThread) {
    const machine = this.machineOf(thread)
    if (!machine) return
    const until = snoozeUntilTomorrow(new Date())
    try {
      await machine.snoozeThread(thread.id, until)
    } catch (error) {
      return this.showNotice(error, 6000)
    }
    const at = new Date(until)
    await this.showNotice(`snoozed · until ${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`, 4000)
  }

  private async stopThread(thread: PinnedThread) {
    const machine = this.machineOf(thread)
    if (!machine) return
    try {
      await machine.stopThread(thread.id)
      await this.showNotice('stopped', 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  /** Pin or unpin the open or highlighted thread, so it shows on (or leaves) the Pinned list. */
  private pinMenu(thread: PinnedThread): Array<[number, string]> {
    if (this.recorder.busy || this.hold) return []
    const machine = this.machineOf(thread)
    if (!machine?.canOperateTasks) return []
    const pinned = machine.isPinned(thread.id)
    return [[MENU_PIN, pinned ? 'Unpin thread' : 'Pin thread']]
  }

  private async togglePin(thread: PinnedThread) {
    const machine = this.machineOf(thread)
    if (!machine) return
    const pin = !machine.isPinned(thread.id)
    try {
      await machine.setPinned(thread.id, pin)
      await this.showNotice(pin ? '● Pinned' : 'Unpinned', 2500)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async sendQuick(text: string) {
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine || this.screen !== 'thread') return
    try {
      await machine.sendText(thread, text)
      this.scroll = jumpToBottom(this.scroll)
      await this.showNotice(`● sent: ${text}`, 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- read aloud --------------------------------------------------------------------------

  /** The read-aloud setup of a machine: each machine has its own. */
  private readSettingsFor(machineId: string | undefined) { return readAloudFor(this.fleet.state.settings, machineId) }

  /** The machine of the thread or page on the glasses, whose setup the menus follow. */
  private get readMachineId(): string | undefined {
    if (this.screen === 'thread' && this.current) return this.current.machineId
    const meta = this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    return meta?.machineId
  }

  private get readSettings() { return this.readSettingsFor(this.readMachineId) }

  /** Read-aloud items for the thread and page menus: stop while reading, and auto-read on or off. */
  private readMenu(): Array<[number, string]> {
    if (!this.readSettings.enabled || this.recorder.busy || this.hold) return []
    const auto: [number, string] = [MENU_AUTO_READ, this.readSettings.autoRead ? 'Turn off auto-read' : 'Turn on auto-read']
    if (speaker.busy) return [[MENU_STOP_READING, 'Stop reading'], auto]
    if (this.screen === 'thread') return [[MENU_READ_LATEST, 'Read latest reply'], [MENU_READ_HERE, 'Read from here'], auto]
    return [[MENU_READ_LATEST, 'Read this page'], auto]
  }

  /**
   * While reading aloud, a tap pauses the voice and the next tap resumes it, where a tap has nothing
   * else to do: in a thread (unless a question or approval waits) and on your own pages.
   */
  private get tapPauses() {
    return (this.screen === 'thread' && !(this.scroll.following && this.live.requests[0]))
      || (this.screen === 'list' && !!this.page && isThreadPage(this.page))
  }

  private readingRow() {
    const what = speaker.paused ? '❚❚ paused' : speaker.state === 'loading' ? `${spinner(this.tick)} getting voice` : '▶ reading aloud'
    const more = this.readQueue.length ? ` (+${this.readQueue.length})` : ''
    const tap = !this.tapPauses ? 'tap: answer' : speaker.paused ? 'tap: resume' : 'tap: pause'
    return { text: `${what}${speaker.label ? ` · ${speaker.label}` : ''}${more}   ${tap}  2x: stop`, brightness: BRIGHT }
  }

  private async toggleAutoRead() {
    const machineId = this.readMachineId
    if (!machineId) return
    const readAloud = { ...this.readSettings, autoRead: !this.readSettings.autoRead }
    await this.fleet.updateReadAloud(machineId, { autoRead: readAloud.autoRead })
    const scope = readAloud.autoReadScope === 'pinned' ? 'pinned threads' : 'this thread'
    await this.showNotice(readAloud.autoRead ? `Auto-read on: new replies in ${scope} are read aloud` : 'Auto-read off', 3500)
  }

  /** What to read: the newest reply (on a page, the page), or the thread from the first line on screen to its end. */
  private readTarget(what: 'latest' | 'here'): ReadItem | string {
    const { skipCode } = this.readSettings
    if (this.screen === 'thread' && this.current) {
      const machine = this.machineOf(this.current)
      if (!machine) return 'This machine is not paired.'
      const key = keyOf(this.current)
      const ending = this.current.status === 'failed' ? HOW_SPOKEN.failed : requestSpeech(this.live.requests[0])
      if (what === 'here') {
        const spans: Spans = new Map()
        const lines = this.chat(spans)
        const start = Math.max(0, lines.length - this.scroll.fromBottom - THREAD_BODY_ROWS)
        const text = [this.speechFrom(start, lines, spans), ending].filter(Boolean).join('\n\n')
        // Tied to the reply it starts in (or the first one after), so it holds when messages above it go.
        const anchor = [...spans].findLast(([, [first]]) => first <= start) ?? [...spans][0]
        return { machine, text, label: 'from here', origin: `thread:${key}`, follow: anchor && { kind: 'thread', key, messageId: anchor[0], from: start - anchor[1][0], spoken: text } }
      }
      const reply = this.live.messages.findLast(m => m.role === 'assistant' && m.text.trim())
      if (!reply) return 'No reply to read yet.'
      const text = [speechText(reply.text, skipCode), ending].filter(Boolean).join('\n\n')
      return { machine, text, label: reply.streaming ? 'reply so far' : 'latest reply', follow: { kind: 'thread', key, messageId: reply.id, spoken: text }, origin: `thread:${key}`, reply: { key, id: reply.id } }
    }
    const meta = this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    const machine = meta && this.fleet.machine(meta.machineId)
    if (this.screen !== 'list' || !meta || !machine) return 'Nothing to read here.'
    const reply = this.pageLive.messages.findLast(m => m.role === 'assistant' && m.text.trim())
    if (!reply) return 'Nothing on this page yet.'
    const text = speechText(extractSvg(reply.text).text, skipCode)
    return { machine, text, label: 'page', follow: { kind: 'page', page: meta.id, spoken: text }, origin: `page:${meta.id}`, reply: { key: `${meta.machineId}:${meta.threadId}`, id: reply.id } }
  }

  /** The thread as words from line `start` on. Replies are read from their own text, so code can be skipped. */
  private speechFrom(start: number, lines: string[], spans: Spans): string {
    const parts: string[] = []
    const said = saidLines(lines, spans)
    for (let i = start; i < lines.length; i++) {
      const [id, [first, count]] = [...spans].find(([, [at, n]]) => i >= at && i < at + n) ?? [null, [i, 1]]
      if (id === null) { parts.push(said[i]); continue }
      const reply = speechText(this.live.messages.find(m => m.id === id)?.text ?? '', this.readSettings.skipCode)
      parts.push(i === first ? reply : reply.slice(offsetAtLine(reply, lines.slice(first, first + count), i - first)))
      i = first + count - 1
    }
    return parts.filter(part => part.trim()).join('\n\n')
  }

  private readAloud(what: 'latest' | 'here') {
    const target = this.readTarget(what)
    if (typeof target === 'string') return this.showNotice(target, 3000)
    return this.startReading(target)
  }

  private async startReading(item: ReadItem) {
    if (!item.text.trim()) return this.showNotice('Nothing to read.', 3000)
    this.follow = item.follow ?? null
    this.readingOrigin = item.origin ?? null
    if (item.reply) this.lastRead.set(item.reply.key, item.reply.id)
    try {
      await speaker.speak(item.label, item.text, () => item.machine.speech(item.text, this.readSettingsFor(item.machine.id)), item.machine.id)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  /** The speaker started, finished or was stopped: keep the screen in step, and read what is queued next. */
  private onSpeaker() {
    clearInterval(this.followTimer)
    const was = this.speakerWas
    this.speakerWas = speaker.state
    if (speaker.state === 'playing' && this.follow) this.followTimer = setInterval(() => this.scheduleRender(), 400)
    if (speaker.state === 'idle') {
      const { hearing } = this
      this.hearing = false
      // It broke off after it had started: say so. One that fails to load throws, and that is shown already.
      const broke = speaker.lastEnd === 'failed' && (was === 'playing' || was === 'paused')
      if (hearing) this.hearNote = broke ? BROKE_TEXT : null
      else if (broke) void this.showNotice(BROKE_TEXT, 4000)
      this.follow = null
      this.readingOrigin = null
      if (speaker.lastEnd === 'stopped' && !hearing) this.readQueue = [] // hearing a recording keeps the replies waiting after it
      else this.readNext()
    }
    this.scheduleRender()
  }

  private readNext() {
    this.readQueue = this.readQueue.filter(item => this.readSettingsFor(item.machine.id).enabled)
    if (speaker.busy || !this.readQueue.length) return
    // Not over a recording: wait for it to go out.
    if (this.recorder.busy || this.hold) { setTimeout(() => this.readNext(), 2000); return }
    void this.startReading(this.readQueue.shift()!)
  }

  private queueReading(item: ReadItem) {
    // Each reply once: not one already read, or one already waiting.
    const { reply } = item
    if (reply && (this.lastRead.get(reply.key) === reply.id || this.readQueue.some(q => q.reply?.key === reply.key && q.reply.id === reply.id))) return
    this.readQueue.push(item)
    this.readNext()
  }

  /** A thread finished: with auto-read on, read its new reply (the open thread's, or any pinned one's). */
  private autoRead(done: { machineId: string; threadId: string; title: string; page: boolean; how: FinishedHow }, state: FleetState) {
    const r = readAloudFor(state.settings, done.machineId)
    if (!r.enabled || !r.autoRead) return
    const key = `${done.machineId}:${done.threadId}`
    const openThread = this.screen === 'thread' && this.current !== null && keyOf(this.current) === key
    const meta = this.screen === 'list' && this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    const openPage = Boolean(meta && `${meta.machineId}:${meta.threadId}` === key)
    if (openThread || openPage) {
      // The final words can land just after the status changes.
      setTimeout(() => {
        const stillOpen = openThread ? this.screen === 'thread' && this.current !== null && keyOf(this.current) === key : this.page === meta?.id
        // Nothing new when your own message is the latest: the run that stopped was not a reply to it yet.
        const fresh = newestReply(openThread ? this.live.messages : this.pageLive.messages)
        const target = stillOpen && fresh ? this.readTarget('latest') : null
        if (target && typeof target !== 'string') this.queueReading(target)
      }, 1500)
      return
    }
    const pinned = done.page || state.threads.some(t => t.machineId === done.machineId && t.id === done.threadId)
    if (r.autoReadScope !== 'pinned' || !pinned) return
    const machine = this.fleet.machine(done.machineId)
    if (!machine) return
    void machine.latestReply(done.threadId).then(reply => {
      if (!reply) return
      const text = [`${done.title}.`, speechText(extractSvg(reply.text).text, r.skipCode), HOW_SPOKEN[done.how]].filter(Boolean).join('\n\n')
      this.queueReading({ machine, text, label: done.title, reply: { key, id: reply.id } })
    }, () => {})
  }

  /** While a reply in this thread is read, keep the line being spoken on screen (see followTop). Returns that line. */
  private followThread(lines: string[], spans: Spans, rows: number): number | null {
    const f = this.follow
    if (f?.kind !== 'thread' || !this.current || f.key !== keyOf(this.current)) return null
    const span = spans.get(f.messageId)
    if (!span) return null
    const offset = this.followOffset()
    if (offset === null) return null
    const first = Math.max(0, span[0] + (f.from ?? 0))
    const shown = f.from === undefined ? lines.slice(first, first + span[1]) : saidLines(lines, spans).slice(first)
    const line = first + this.lineOf(f, shown)(offset)
    const total = lines.length
    const top = followTop(line, Math.max(0, total - this.scroll.fromBottom - rows), rows, total)
    const fromBottom = Math.max(0, total - top - rows)
    this.scroll = { fromBottom, following: fromBottom === 0, unseen: 0, total: lines.length }
    return line
  }

  /** The same for a page: the line being spoken, which the page keeps in view and lights up. */
  private followPage(page: string, body: string[]): number | null {
    const f = this.follow
    if (f?.kind !== 'page' || f.page !== page) return null
    const offset = this.followOffset()
    if (offset === null) return null
    const line = this.lineOf(f, body)(offset)
    this.pageTop = followTop(line, this.pageTop, PAGE_ROWS, body.length)
    return line
  }

  /**
   * Where the voice is in the text being read. Until the first word is timed (and while the voice is
   * still being made) that is the start, so the view goes to the top of the reply straight away.
   */
  private followOffset(): number | null {
    return speaker.busy ? speaker.spokenOffset() ?? 0 : null
  }

  /** Leaving a thread or page stops what is being read from it, and anything queued. */
  private stopReadingFrom(origin: string) {
    if (speaker.busy && this.readingOrigin === origin) speaker.stop()
    this.readQueue = this.readQueue.filter(item => item.origin !== origin)
  }

  /** Spoken offset to shown line, worked out again only when the shown lines change. */
  private lineOf(f: Follow, shown: string[]): LineOf {
    const sig = `${shown.length}:${shown[0] ?? ''}:${shown.at(-1) ?? ''}`
    if (f.map?.sig !== sig) f.map = { sig, lineOf: lineMap(f.spoken, shown) }
    return f.map.lineOf
  }

  // --- voice -------------------------------------------------------------------------------

  /** The glasses menu (tap, then long press) on screens that can record. */
  private voiceMenu(): Array<[number, string]> {
    if (this.hold) return [[MENU_CANCEL_SEND, 'Cancel voice send']]
    if (this.recorder.paused && this.canHear) return [[MENU_SEND_NOW, 'Send recording'], [MENU_HEAR, 'Hear recording'], [MENU_DISCARD, 'Discard recording']]
    if (this.recorder.paused || (this.latched && this.recorder.busy)) return [[MENU_SEND_NOW, 'Send recording'], [MENU_DISCARD, 'Discard recording']]
    return [[MENU_RECORD, 'Record hands-free']]
  }

  /**
   * A recording waits to be sent: being made, paused or in review. It goes to the screen it was made on,
   * so leaving that screen would send it elsewhere or lose it. Once it counts down its place is kept, so
   * you can move on then.
   */
  private get recordingWaits() { return this.recorder.busy }

  /** While a recording waits, refuses to leave the screen and says why. */
  private staysForRecording(): boolean {
    if (!this.recordingWaits) return false
    void this.showNotice(STAY_TEXT, 3000)
    return true
  }

  /** Starting a new page leaves the screen: not offered while a recording waits. */
  private newPageMenu(): Array<[number, string]> {
    return this.recordingWaits ? [] : [[MENU_NEW_PAGE, 'New page by voice']]
  }

  private async startHandsFree() {
    if (this.hold || this.recorder.busy) return
    this.latched = true
    await this.startRecording()
    if (!this.recorder.busy) this.latched = false // the mic did not open, or the screen cannot record
  }

  private async startRecording() {
    if (this.hold) return
    if (this.screen === 'answer' && this.answer?.request.kind !== 'question') return
    const onPage = this.screen === 'list' && this.page !== null && isThreadPage(this.page)
    if ((this.screen !== 'thread' && this.screen !== 'compose' && this.screen !== 'answer' && !onPage) || this.sending) return
    if (this.recorder.busy && !this.recorder.paused) return
    if (this.recorder.full) return // at the longest message: there is nothing to add
    const resuming = this.recorder.paused
    this.stopHearing()
    this.finished = false
    // Open the request socket now so sending on release doesn't wait for a handshake.
    this.voiceMachine()?.warm()
    this.clearNotice()
    if (!resuming) this.levels = Array.from({ length: LEVEL_SLOTS }, () => levelGlyph(0))
    const pending = this.refresh()
    const ok = await this.recorder.start(this.sdk.AudioInputSource.Glasses as AudioSource)
    await pending
    if (!ok) return this.showNotice('Mic unavailable. Check the Even app permissions.')
    if (this.recorder.releasedWhileOpening) return this.finishRecording()
    await this.refresh()
  }

  /** The machine a voice message on this screen goes to. */
  private voiceMachine(): Machine | undefined {
    const page = this.screen === 'list' && this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    if (this.screen === 'compose') return this.fleet.defaultMachine
    if (page) return this.fleet.machine(page.machineId)
    return this.current ? this.machineOf(this.current) : undefined
  }

  /**
   * Waits for the server's transcript with the send still cancellable (tap, then hold). Returns false
   * if it was cancelled.
   */
  private async waitForWords(words: Promise<unknown>): Promise<boolean> {
    const hold = startSendHold(() => void this.refresh(), 3600)
    this.hold = hold
    this.awaitingWords = true
    void this.refresh()
    let result = await Promise.race([hold.done, words.then(() => 'ready' as const)])
    if (result === 'ready' && hold.waiting) result = await hold.done
    hold.cancel()
    this.hold = null
    this.awaitingWords = false
    return result !== 'cancelled' && result !== 'expired'
  }

  private async stopAndSend() {
    this.latched = false
    this.finished = false
    this.stopHearing()
    const { reviewed } = this
    this.reviewed = null
    const recording = await this.recorder.release()
    if (!recording) return this.refresh()
    // Nothing is uploaded unless it is audible speech.
    const problem = audioProblem(recording.pcm)
    if (problem) return this.showNotice(AUDIO_PROBLEM_TEXT[problem])
    const ms = durationMs(recording.pcm)

    const wav = pcm16ToWav(recording.pcm)
    // Speech to text on the user's own T3 server starts now, during the countdown. null means it
    // cannot (old server, no model, an error): then the WAV goes to the agent as before.
    const machine = this.voiceMachine()
    let said: string | null | undefined
    this.heard = null
    const known = reviewed?.machine === machine && reviewed?.bytes === recording.pcm.length ? reviewed.words : null
    const words = (known ?? this.wordsFor(machine, recording.pcm))
      .then(text => {
        said = text
        if (this.hold || this.sending) { this.heard = text || null; void this.refresh() }
        return text
      })
    const nothingHeard = () => this.showNotice('Heard no words. Nothing was sent.', 3000)

    // A spoken answer to the current question.
    if (this.screen === 'answer' && this.answer?.request.kind === 'question') {
      const a = this.answer
      const q = this.answer.request.questions[a.q]
      if (said === undefined && !(await this.waitForWords(words))) return this.showNotice('Cancelled.', 2000)
      const text = await words
      if (this.answer !== a) return
      if (text === '') return nothingHeard()
      a.voiced[q.id] = text ?? wav
      delete a.chosen[q.id]
      return this.nextQuestion()
    }
    // Where it goes is decided now, not after the wait: the user may open another thread meanwhile.
    const target = this.voiceTarget()
    if (!target) return this.showNotice('This thread is no longer available.')
    this.queued = target
    try {
      // A grace period to change your mind (set on the phone; 0 sends at once). A swipe sends now; tap, then
      // hold cancels (as does Cancel voice send in the menu that gesture opens). A tap with nothing after it
      // discards the message once the wait limit passes, so a stray tap cannot leave it queued for ever.
      const delay = this.fleet.state.settings.sendDelay
      if (delay > 0) {
        const hold = startSendHold(() => void this.refresh(), delay)
        this.hold = hold
        this.heard = said || null
        void this.refresh() // the first tick fired before `this.hold` was set
        const result = await hold.done
        if (this.hold === hold) this.hold = null
        if (result !== 'sent') {
          this.heard = null
          this.cancelledAt = Date.now()
          return this.showNotice(result === 'expired' ? 'Voice message discarded (no action).' : 'Cancelled. Nothing was sent.', 3000)
        }
      }
      if (said === undefined && !(await this.waitForWords(words))) { this.heard = null; return this.showNotice('Cancelled. Nothing was sent.', 3000) }
      const text = await words
      if (text === '') { this.heard = null; return nothingHeard() }
      this.heard = text

      this.sending = true
      await this.refresh()
      try {
        const voice = text === null ? { wav } : { text }
        if (target.kind === 'new') await this.sendNewThread(target, voice)
        else if (target.kind === 'page') await this.sendToPage(target.page, voice)
        else await this.sendReply(target, voice, ms)
      } catch (error) {
        this.sending = false
        this.heard = null
        await this.showNotice(error, 8000)
      }
    } finally {
      if (this.queued === target) { this.queued = null; this.heard = null }
    }
  }

  /** Where a voice message recorded on this screen goes, or null if there is nowhere to send it. */
  private voiceTarget(): VoiceTarget | null {
    if (this.screen === 'compose') {
      const machine = this.fleet.defaultMachine
      const settings = { ...newThreadFor(this.fleet.state.settings, machine?.id), projectId: this.composeProjectId(machine) }
      const project = !machine || settings.projectId === SCRATCH ? '' : machine.projects().find(p => p.id === settings.projectId)?.title ?? ''
      return {
        kind: 'new', machineId: machine?.id, forPage: this.composeKind === 'page', updates: this.composeUpdates,
        settings, project, session: this.composeSession,
      }
    }
    const page = this.screen === 'list' && this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    if (page) return { kind: 'page', page }
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine) return null
    return { kind: 'reply', machineId: thread.machineId, thread }
  }

  private async sendReply(target: Extract<VoiceTarget, { kind: 'reply' }>, voice: Voice, ms: number) {
    const machine = this.fleet.machine(target.machineId)
    if (!machine) {
      this.sending = false
      return this.showNotice('Voice message discarded: its machine is gone.', 4000)
    }
    // Missing from the thread list is not proof the thread is gone (a reconnect can bring back a filtered
    // list), so send anyway; if the server has really lost it, it rejects the send and that error shows.
    const thread = machine.thread(target.thread.id) ?? target.thread
    const settings = this.fleet.state.settings
    if ('text' in voice) await machine.sendText(thread, spokenText(voice.text, settings))
    else await machine.sendVoice(thread, voice.wav, voiceText(settings))
    this.sending = false
    const here = this.screen === 'thread' && this.current !== null && keyOf(this.current) === keyOf(thread)
    if (here) {
      this.scroll = jumpToBottom(this.scroll)
      await this.showNotice('text' in voice ? clipWidth(`● sent: ${voice.text}`, FULL_W) : `● sent ${(ms / 1000).toFixed(1)}s of audio, waiting for reply`)
    } else {
      await this.showNotice(`● sent to ${thread.title}`, 3000)
    }
  }

  /** A voice message to the thread behind a page: what to change on it. */
  private async sendToPage(page: ThreadPage, voice: Voice) {
    const machine = this.fleet.machine(page.machineId)
    // A page removed meanwhile is discarded; its thread is sent to as in sendReply, even if not listed.
    if (!machine || !this.fleet.state.settings.threadPages.some(p => p.id === page.id)) {
      this.sending = false
      return this.showNotice('Voice message discarded: its page was removed.', 4000)
    }
    const thread = machine.thread(page.threadId) ?? { id: page.threadId, status: 'idle' as const }
    const about = 'This is about the page you keep for my glasses: reply with the whole updated page.'
    const settings = this.fleet.state.settings
    if ('text' in voice) await machine.sendText(thread, `${spokenText(voice.text, settings)}\n\n${about}`)
    else await machine.sendVoice(thread, voice.wav, `${voiceText(settings)}\n\n${about}`)
    this.sending = false
    await this.showNotice('● sent, the page will update', 3000)
  }

  private async sendNewThread(target: Extract<VoiceTarget, { kind: 'new' }>, voice: Voice) {
    const machine = target.machineId ? this.fleet.machine(target.machineId) : undefined
    if (!machine) throw new Error('No T3 machine paired.')
    // Only what was captured when the recording stopped: the phone may have changed project or machine since.
    const { forPage, updates } = target
    let { settings, project } = target
    // "In web app, add dark mode": the project comes from the words, for this thread only.
    const named = 'text' in voice && !forPage ? projectFromWords(voice.text, machine.projects()) : null
    if (named) {
      settings = { ...settings, projectId: named.project.id }
      project = named.project.title
      voice = { text: named.rest }
    }
    const stamp = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    // Words name the thread. A recording cannot: its text is our transcription prompt, so it keeps the time.
    const words = 'text' in voice ? voice.text.replace(/\s+/g, ' ').trim() : ''
    const title = forPage ? (words ? `Glasses page: ${shorten(words, 40)}` : `Glasses page ${stamp}`) : words ? shorten(words, 60) : `Glasses ${stamp}`
    const said = 'text' in voice ? spokenText(voice.text, settings) : voiceText(settings)
    const threadId = await machine.launch({
      settings, title, autoTitle: !forPage && words !== '', text: forPage ? `${pagePrompt(updates)}\n\n${said}` : said,
      ...('wav' in voice ? { attachment: { name: `voice-${Date.now()}.wav`, mimeType: 'audio/wav', bytes: voice.wav } } : {}),
    })
    // `sending` stays set until the screen is settled, so the phone cannot open a thread in between. Even so,
    // only take over the screen if the compose screen this was recorded on is still the one showing.
    const stillComposing = () => this.screen === 'compose' && this.composeSession === target.session
    if (forPage) {
      const id = threadPageId(machine.id, threadId)
      const page: ThreadPage = { id, machineId: machine.id, threadId, title: words ? shorten(words, 24) : 'New page', updates }
      // The page lists are read fresh: they may have changed during the launch, and are not launch settings.
      const current = this.fleet.state.settings
      await this.fleet.updateSettings({
        threadPages: [...current.threadPages, page],
        pages: [...current.pages, id],
      })
      this.sending = false
      if (!stillComposing()) return this.showNotice('● page started', 3000)
      this.composeKind = 'thread'
      this.screen = 'list'
      return this.switchPage(id)
    }
    this.sending = false
    const where = named ? ` in ${project}` : ''
    if (!stillComposing()) return this.showNotice(clipWidth(`● started${where}: ${title}`, FULL_W), 3000)
    // The new thread may not be in the feed yet; open it from what we know and let the stream fill in.
    await this.open(machine.thread(threadId) ?? {
      machineId: machine.id, machineLabel: machine.record.label, id: threadId, title, project,
      status: 'starting', needsInput: false, updatedAt: new Date().toISOString(), runStartedAt: new Date().toISOString(),
    })
    if (named) await this.showNotice(clipWidth(`● new thread in ${project}`, FULL_W), 3000)
  }

  /** Keeps what was said; the user can continue, send, or discard. */
  private async pauseRecording() {
    if (await this.recorder.pause()) await this.refresh()
  }

  private get reviews() { return this.fleet.state.settings.reviewBeforeSend }

  /** Released, or tapped hands-free: sends, or with "Review before sending" on, waits for a tap to send. */
  private async finishRecording() {
    if (!this.reviews) return this.stopAndSend()
    // Let go while the mic was still opening: startRecording comes back here once it has.
    if (!this.recorder.recording && !this.recorder.paused) return void await this.recorder.release()
    if (this.recorder.empty) return this.cancelRecording(AUDIO_PROBLEM_TEXT.short)
    this.latched = false
    this.finished = true
    await this.pauseRecording()
  }

  /** With reviewing and reading aloud both on, a recording can be heard before it is sent. */
  private get canHear() { return this.reviews && this.hearSettings.enabled }
  /** The read-aloud setup of the machine the message goes to. */
  private get hearSettings() { return this.readSettingsFor(this.voiceMachine()?.id) }

  /** The server's words for the recording so far, asked for once: what you hear is what is sent. Null when it cannot. */
  private reviewWords(): Promise<string | null> {
    const machine = this.voiceMachine()
    const pcm = this.recorder.captured()
    if (this.reviewed?.machine === machine && this.reviewed?.bytes === pcm.length) return this.reviewed.words
    const words = this.wordsFor(machine, pcm)
    this.reviewed = { machine, bytes: pcm.length, words, audio: new SpeechCache(new MemoryStore()) }
    return words
  }

  private wordsFor(machine: Machine | undefined, pcm: Uint8Array): Promise<string | null> {
    if (!this.fleet.state.settings.transcribeOnServer || !machine || audioProblem(pcm)) return Promise.resolve(null)
    return machine.transcribe(pcm).catch(() => null)
  }

  /** Reads back what the server heard, or plays the recording itself when there are no words for it. */
  private async hearRecording() {
    if (!this.recorder.paused || !this.canHear) return
    this.stopHearing()
    const run = this.hearRun
    const note = (text: string | null) => {
      if (run !== this.hearRun) return
      this.hearNote = text
      void this.refresh()
    }
    this.finished = true
    const pcm = this.recorder.captured()
    const problem = audioProblem(pcm)
    if (problem) return note(AUDIO_PROBLEM_TEXT[problem])
    note('getting your words…')
    const machine = this.voiceMachine()
    const text = await this.reviewWords()
    if (run !== this.hearRun || !this.recorder.paused) return
    this.follow = null
    this.readingOrigin = null
    this.hearing = true
    note(text === null ? '▶ playing your recording' : text ? `▶ “${text}”` : 'Heard no words.')
    try {
      if (text === null || !machine) {
        await speaker.speak('your message', '', async () => {
          const url = URL.createObjectURL(new Blob([pcm16ToWav(pcm) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }))
          return { url, rate: 1, release: () => URL.revokeObjectURL(url) }
        })
      } else {
        const said = text ? `You said: ${text}` : 'I heard no words.'
        // Its audio is kept only for this review, in memory: it cannot be heard after that, and in the
        // replies' own cache it would push one of those out.
        const kept = this.reviewed?.audio
        await speaker.speak('your message', said, () => machine.speech(said, this.hearSettings, kept), machine.id)
      }
    } catch (error) {
      note(error instanceof Error ? error.message : String(error))
    }
  }

  private stopHearing() {
    this.hearRun++
    this.hearNote = null
    if (this.hearing) speaker.stop()
  }

  private async cancelRecording(reason?: string) {
    this.latched = false
    this.finished = false
    this.stopHearing()
    this.reviewed = null
    await this.recorder.cancel()
    if (reason) await this.showNotice(reason, 2500)
    else await this.refresh()
  }

  // --- input -------------------------------------------------------------------------------

  private onEvent(event: EvenHubEvent) {
    const { OsEventTypeList: T } = this.sdk
    if (event.audioEvent) {
      const chunk = new Uint8Array(event.audioEvent.audioPcm)
      this.recorder.push(chunk)
      if (this.recorder.recording) {
        this.levels = [...this.levels.slice(1 - LEVEL_SLOTS), levelGlyph(peak(chunk))]
        this.scheduleRender()
      }
      return
    }
    // A single tap is eventType 0, which protobuf omits, so default it only inside a present envelope.
    const typeOf = (envelope?: { eventType?: EventType }) => (envelope ? envelope.eventType ?? T.CLICK_EVENT : null)
    const sys = typeOf(event.sysEvent)
    const text = typeOf(event.textEvent)
    const list = typeOf(event.listEvent)
    const any = (type: EventType) => sys === type || text === type || list === type

    if (any(T.SYSTEM_EXIT_EVENT) || any(T.ABNORMAL_EXIT_EVENT)) {
      speaker.stop()
      this.hold?.cancel()
      void this.cancelRecording()
      return
    }
    if (!any(T.FOREGROUND_ENTER_EVENT) && !any(T.FOREGROUND_EXIT_EVENT)) this.jumpUntil = 0
    // The glasses' own menu (tap, then long press).
    if (event.menuItemClickEvent) {
      const item = event.menuItemClickEvent.itemID ?? -1
      this.rememberPick(item)
      if (item === MENU_CANCEL_SEND) {
        if (this.hold) this.hold.cancel()
        // The hold of tap-then-hold has usually cancelled it already; keep that notice.
        else if (Date.now() - this.cancelledAt > 10_000) void this.showNotice('Nothing to cancel.', 2000)
      } else if (item >= MENU_PAGE && item < MENU_PAGE + this.pages.length) {
        this.switchPage(this.pages[item - MENU_PAGE])
      } else if (item >= MENU_QUICK && item < MENU_QUICK + 5) {
        const reply = this.fleet.state.settings.quickReplies[item - MENU_QUICK]
        if (reply) void this.sendQuick(reply)
      } else if (item >= MENU_SUGGEST && item < MENU_SUGGEST + SUGGEST_IDS) {
        void this.sendSuggestion(item)
      } else if (this.screen === 'list' && [MENU_SETTLE, MENU_SNOOZE, MENU_PIN].includes(item) && !this.actionThread()) {
        void this.showNotice('Highlight a thread first.', 3000)
      } else if (item === MENU_SETTLE) {
        const thread = this.actionThread()
        if (thread) void this.settleThread(thread)
      } else if (item === MENU_SNOOZE) {
        const thread = this.actionThread()
        if (thread) void this.snoozeThread(thread)
      } else if (item === MENU_PIN) {
        const thread = this.actionThread()
        if (thread) void this.togglePin(thread)
      } else if (item === MENU_STOP) {
        const thread = this.actionThread()
        if (thread) void this.stopThread(thread)
      } else if (item === MENU_UNDO_SETTLE) {
        void this.undoSettleAction()
      } else if (item === MENU_TASK_RUN) {
        void this.runSelectedTask()
      } else if (item === MENU_TASK_PAUSE) {
        void this.toggleSelectedTask()
      } else if (item === MENU_PAGE_REFRESH) {
        void this.refreshThreadPage()
      } else if (item >= MENU_OPEN_WAITING && item < MENU_OPEN_WAITING + WAITING_IDS) {
        const next = this.waitingThreads().find(t => keyOf(t) === this.offeredWaiting[item - MENU_OPEN_WAITING])
        if (next) void this.open(next, true)
        else void this.showNotice('That thread is no longer waiting.', 2500)
      } else if (item === MENU_READ_LATEST) {
        void this.readAloud('latest')
      } else if (item === MENU_READ_HERE) {
        void this.readAloud('here')
      } else if (item === MENU_STOP_READING) {
        speaker.stop()
      } else if (item === MENU_AUTO_READ) {
        void this.toggleAutoRead()
      } else if (item === MENU_OPEN_ALERT) {
        this.followAlert()
      } else if (item === MENU_ALLOW || item === MENU_DENY) {
        void this.decideDashboard(item === MENU_ALLOW ? 'allow' : 'deny')
      } else if (item === MENU_REFRESH) {
        for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.refreshInsights(true)
      } else if (item === MENU_NEW_PAGE) {
        void this.openCompose('page')
      } else if (item === MENU_RECORD) {
        void this.startHandsFree()
      } else if (item === MENU_SEND_NOW) {
        void this.stopAndSend()
      } else if (item === MENU_HEAR) {
        void this.hearRecording()
      } else if (item === MENU_DISCARD) {
        void this.cancelRecording('Recording discarded.')
      }
      return
    }
    const way = text === T.SCROLL_TOP_EVENT ? 'up' : text === T.SCROLL_BOTTOM_EVENT ? 'down' : null
    const repeat = way !== null && swipes.repeat(way, Date.now())
    // While a send is counting down: a swipe sends now; tap, then hold cancels. The tap stops the clock
    // so the hold (or Cancel in the menu it opens) cannot lose the race to a short countdown. A double tap
    // does nothing, so one meant for a notification cannot cancel the message by accident.
    if (this.hold) {
      if (text === T.SCROLL_TOP_EVENT || text === T.SCROLL_BOTTOM_EVENT) { if (!this.awaitingWords || this.hold.waiting) holdInput(this.hold, 'swipe') }
      else if (sys === T.LONG_PRESS_EVENT) holdInput(this.hold, 'longPress')
      else if (any(T.FOREGROUND_EXIT_EVENT)) holdInput(this.hold, 'foregroundExit') // a notification or the Even menu is up
      else if (any(T.FOREGROUND_ENTER_EVENT)) holdInput(this.hold, 'foregroundEnter')
      else if (any(T.CLICK_EVENT)) holdInput(this.hold, 'tap')
      return
    }
    if (any(T.FOREGROUND_EXIT_EVENT) || any(T.FOREGROUND_ENTER_EVENT)) this.coveredAt = Date.now()
    // Something else took the screen (a notification, the Even menu): pause, don't lose the recording.
    if (any(T.FOREGROUND_EXIT_EVENT)) {
      this.awayAt = Date.now()
      void this.pauseRecording()
      return
    }
    if (any(T.FOREGROUND_ENTER_EVENT)) {
      // Back after a while, not just from a menu or a notification: look again for a question waiting.
      if (this.awayAt && Date.now() - this.awayAt > AWAY_FOR_JUMP_MS) this.jumpUntil = Date.now() + JUMP_WINDOW_MS
      this.awayAt = 0
      if (!this.jumpToAsk(this.fleet.state)) void this.fleet.machine(this.current?.machineId ?? this.fleet.defaultMachine?.id)?.poll()
      return
    }

    if (any(T.DOUBLE_CLICK_EVENT)) {
      // Double taps while talking are usually dismissing notifications. Pause on the first; while
      // paused, ignore them so the recording survives a stack of notifications — unless you finished it for review.
      if (this.recorder.recording || (this.recorder.busy && !this.recorder.paused)) void this.pauseRecording()
      else if (this.recorder.paused) {
        // Leaves a finished recording, so the usual menu is back. One paused by a double tap or a
        // notification stays: more double taps are likely for more notifications.
        if (!this.finished || Date.now() - this.coveredAt < COVERED_MS) return
        // The first double tap stops a voice, yours or a reply's; the next one discards.
        if (this.hearing || this.hearNote || speaker.busy) { this.stopHearing(); speaker.stop(); void this.refresh() }
        else void this.cancelRecording('Recording discarded.')
      }
      else if (this.screen === 'status') void this.bridge.shutDownPageContainer(1) // nothing to go back to
      // While reading aloud, the first double tap only stops the voice; the next one goes back.
      else if (speaker.busy) speaker.stop()
      else if (this.screen === 'answer') void this.closeAnswer()
      else if (this.screen === 'thread') void this.closeThread()
      else if (this.screen === 'compose') { this.screen = 'list'; void this.renderList() }
      else if (this.armed) { this.armed = null; void this.renderList() }
      else if (this.groupAtCursor() !== null) this.toggleGroup(this.groupAtCursor()!)
      else if (this.scope) { this.scope = null; this.unwatchAll(); void this.renderList() }
      else if (this.choosing) { this.choosing = false; void this.renderList() }
      else if (this.page === 'usage' && this.usageDriver) { this.usageDriver = null; this.pageCursor = 0; this.pageTop = 0; void this.renderList() }
      else if (this.page !== this.fleet.state.settings.startPage) this.switchPage(this.fleet.state.settings.startPage)
      else { speaker.stop(); void this.bridge.shutDownPageContainer(1) }
      return
    }
    if (sys === T.LONG_PRESS_EVENT) {
      if (this.latched && !this.recorder.paused) return // hands-free: the touchpad is not held
      this.latched = false // holding to continue a paused hands-free recording goes back to push-to-talk
      if (this.screen === 'list' && this.page && isThreadPage(this.page)) void this.startRecording()
      else if (this.screen === 'list') { if (this.page === 'pinned' || this.scope) this.jumpToTop() }
      else void this.startRecording()
      return
    }
    if (sys === T.LONG_PRESS_RELEASE_EVENT) {
      if (this.latched) return
      if (this.recorder.recording || (this.recorder.busy && !this.recorder.paused)) void this.finishRecording()
      return
    }

    if (this.recorder.paused) {
      if (any(T.CLICK_EVENT)) { void this.stopAndSend(); return }
      // With replies read aloud, a swipe reads the recording back to you.
      if (way && this.canHear) { if (!repeat) void this.hearRecording(); return }
      // In review, a swipe never discards: in a thread (or on a page) it scrolls so you can read back while you think.
      if (this.finished) {
        if (!way || (this.screen !== 'thread' && !(this.screen === 'list' && this.page && isThreadPage(this.page)))) return
      } else {
        if (text === T.SCROLL_TOP_EVENT || text === T.SCROLL_BOTTOM_EVENT) void this.cancelRecording('Recording discarded.')
        return
      }
    }

    // A hands-free recording: tap sends, or stops it for review. Swipes are ignored so a stray one cannot lose it.
    if (this.latched && this.recorder.busy) {
      if (any(T.CLICK_EVENT)) void this.finishRecording()
      return
    }

    if (any(T.CLICK_EVENT)) {
      if (this.screen === 'status' && this.fleet.state.phase === 'unpaired') { void this.fleet.startDemo(); return }
      if (speaker.busy && this.tapPauses) {
        speaker.togglePause().catch(error => void this.showNotice(error, 6000))
        return
      }
      if (this.screen === 'list' && this.page === 'usage') void this.tapUsage()
      else if (this.screen === 'list' && this.onCards) void this.tapDashboard()
      else if (this.screen === 'list' && this.page === 'tasks') void this.tapTasks()
      else if (this.screen === 'list' && this.page && isThreadPage(this.page)) { this.pageTop = 0; void this.renderList() }
      else if (this.screen === 'list') this.openCursor()
      else if (this.screen === 'answer') { if (!this.sending && Date.now() >= this.ignoreTapsUntil) void this.chooseAnswer() }
      else if (this.screen === 'compose') {
        const fields = this.composeFields()
        if (fields.length < 2 || this.recorder.busy || this.sending) return
        const at = fields.indexOf(fields.includes(this.composeField) ? this.composeField : 'project')
        this.composeField = fields[(at + 1) % fields.length]
        void this.renderCompose()
      }
      // Tap in a thread: answer what the agent is asking, or jump back to the newest message.
      else if (this.screen === 'thread') {
        if (this.scroll.following && this.live.requests[0]) void this.openAnswer(this.live.requests[0])
        else { this.scroll = jumpToBottom(this.scroll); void this.renderThread() }
      }
      return
    }

    if (way) {
      const up = way === 'up'
      const by = this.fleet.state.settings.scrollBy
      // One swipe is one step. Reading line by line, a repeat only scrolls a little further.
      if (repeat && !(this.screen === 'thread' && by === 'line')) return
      // Scrolling by hand takes over from the voice; it keeps reading.
      this.follow = null
      const pageStep = (up ? -1 : 1) * swipeStep(by, PAGE_ROWS)
      if (this.screen === 'list' && this.onCards) this.swipeCards(up ? -1 : 1)
      else if (this.screen === 'list' && (this.page === 'usage' || this.page === 'tasks')) {
        this.armed = null
        // Move the highlight when there is something to choose, otherwise scroll.
        if (this.choices(this.pageLines()).length) this.pageCursor = Math.max(0, this.pageCursor + (up ? -1 : 1))
        else this.pageTop = Math.max(0, this.pageTop + (by === 'page' ? pageStep : up ? -1 : 1))
        void this.renderList()
      } else if (this.screen === 'list' && this.page && isThreadPage(this.page)) {
        this.pageTop = Math.max(0, this.pageTop + (by === 'page' ? pageStep : up ? -1 : 1))
        void this.renderList()
      } else if (this.screen === 'list') this.moveCursor(up ? -1 : 1)
      else if (this.screen === 'answer' && this.answer) { this.answer.cursor += up ? -1 : 1; void this.renderAnswer() }
      else if (this.screen === 'compose' && !this.recorder.busy && !this.sending) {
        const fields = this.composeFields()
        const field = fields.includes(this.composeField) ? this.composeField : 'project'
        this.composeField = field
        const step = up ? -1 : 1
        void (field === 'machine' ? this.cycleComposeMachine(step) : field === 'model' ? this.cycleComposeModel(step) : this.cycleComposeProject(step))
      }
      else if (this.screen === 'thread') {
        const total = this.chat().length
        const step = swipeStep(by, THREAD_BODY_ROWS)
        this.scroll = up ? scrollOlder(this.scroll, total, THREAD_BODY_ROWS, step) : scrollNewer(this.scroll, total, THREAD_BODY_ROWS, step)
        // Scrolling should feel immediate, not wait for the batched redraw.
        void this.renderThread()
      }
    }
  }
}
