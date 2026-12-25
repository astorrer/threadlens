import * as sdk from '@evenrealities/even_hub_sdk'
import type { EvenHubEvent } from '@evenrealities/even_hub_sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeAudio } from '../../test/fakeAudio'
import { speech } from '../../test/t3Server'
import { speaker } from '../audio/speaker'
import { Fleet } from '../fleet'
import type { Net } from '../net'
import { DEFAULT_SETTINGS, newThreadFor, readAloudFor, type NewThreadSettings, type ReadAloudSettings } from '../settings'
import { GlassesController } from './controller'

/**
 * Whole journeys on the glasses against the demo machine. They read what the display shows and pick menu
 * items by name, so they hold however the controller is organised inside.
 */

const T = sdk.OsEventTypeList
interface TextBox { containerName?: string; content?: string }
interface PageDraw { textObject?: TextBox[]; menuObject?: { menuItems?: Array<{ itemID?: number; itemName?: string }> } }

async function glasses({ demo = true, settings = {} as Partial<NewThreadSettings> } = {}) {
  const data = new Map<string, string>()
  const store = { get: async (k: string) => data.get(k) ?? null, set: async (k: string, v: string) => void data.set(k, v), remove: async (k: string) => void data.delete(k) }
  const fetch = vi.fn(async () => { throw new Error('The demo must not use the network') })
  const fleet = new Fleet({ fetch, WebSocket, inEven: false } as unknown as Net, store, 'test')
  await fleet.init()
  if (demo) await fleet.startDemo()
  await fleet.updateSettings(settings)

  const boxes = new Map<string, string>()
  let menu: Array<{ itemID?: number; itemName?: string }> = []
  let handler: (event: EvenHubEvent) => void = () => {}
  const show = (page: PageDraw) => {
    boxes.clear()
    for (const box of page.textObject ?? []) boxes.set(box.containerName!, box.content ?? '')
    menu = page.menuObject?.menuItems ?? []
  }
  const bridge = {
    onEvenHubEvent: (fn: typeof handler) => { handler = fn; return () => {} },
    createStartUpPageContainer: async (page: PageDraw) => { show(page); return 0 },
    rebuildPageContainer: async (page: PageDraw) => { show(page); return true },
    textContainerUpgrade: async (box: TextBox) => { boxes.set(box.containerName!, box.content ?? ''); return true },
    updateImageRawData: async () => 0,
    shutDownPageContainer: vi.fn(async () => true),
    audioControl: vi.fn(async () => true),
  }
  await new GlassesController(sdk, bridge as never, fleet, store).start()

  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const send = async (event: unknown) => { handler(event as EvenHubEvent); await wait(400) }
  const g = {
    fleet, bridge, fetch, wait,
    demo: () => fleet.machine('demo')!,
    text: (box: string) => (boxes.get(box) ?? '').trim(),
    screen: () => [...boxes.values()].join('\n'),
    menu: () => menu.map(i => i.itemName),
    async pick(name: string) {
      const item = menu.find(i => i.itemName === name)
      if (!item) throw new Error(`No "${name}" in the menu: ${g.menu().join(', ')}`)
      await send({ menuItemClickEvent: { itemID: item.itemID } })
    },
    /** The menu item as it is now, to pick later: the menu stays open while things change underneath. */
    menuItem(name: string) {
      const itemID = menu.find(i => i.itemName === name)!.itemID
      return () => send({ menuItemClickEvent: { itemID } })
    },
    tap: () => send({ textEvent: {} }),
    doubleTap: () => send({ sysEvent: { eventType: T.DOUBLE_CLICK_EVENT } }),
    event: send,
    /** An event without the pause after it. */
    now: (event: EvenHubEvent) => handler(event),
    down: () => send({ textEvent: { eventType: T.SCROLL_BOTTOM_EVENT } }),
    up: () => send({ textEvent: { eventType: T.SCROLL_TOP_EVENT } }),
    /** One swipe reported several times, 60 ms apart. */
    async burst(times: number, way: 'up' | 'down' = 'down') {
      for (let i = 0; i < times; i++) { handler({ textEvent: { eventType: way === 'up' ? T.SCROLL_TOP_EVENT : T.SCROLL_BOTTOM_EVENT } } as EvenHubEvent); await wait(60) }
      await wait(400)
    },
    /** Something else takes the glasses screen, or gives it back. */
    system: (eventType: number) => send({ sysEvent: { eventType } }),
    press: () => send({ sysEvent: { eventType: T.LONG_PRESS_EVENT } }),
    release: () => send({ sysEvent: { eventType: T.LONG_PRESS_RELEASE_EVENT } }),
    speak: () => send({ audioEvent: { audioPcm: speech() } }),
    /** Swipes down until the highlighted line contains `text`. */
    async choose(text: string) {
      for (let i = 0; i < 25; i++) {
        if (g.text('selected').includes(text)) return
        await g.down()
      }
      throw new Error(`"${text}" cannot be highlighted:\n${g.screen()}`)
    },
    async open(title: string) { await g.choose(title); await g.tap() },
  }
  return g
}

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00Z') }) })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('getting around', () => {
  it('starts the demo from the unpaired screen, without the network', async () => {
    const g = await glasses({ demo: false })
    expect(g.screen()).toContain('Tap to try the demo')
    await g.tap()
    expect(g.screen()).toContain('Fix flaky checkout')
    expect(g.fetch).not.toHaveBeenCalled()
  })

  it('opens a thread, reads back, returns to the newest message and goes home', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    expect(g.text('head')).toContain('Fix flaky checkout')
    const latest = g.text('body')
    await g.up()
    await g.up()
    expect(g.text('body')).not.toBe(latest)
    expect(g.text('status')).toContain('tap for latest')
    await g.tap()
    expect(g.text('body')).toBe(latest)
    await g.doubleTap()
    expect(g.text('selected')).toContain('Fix flaky checkout')
  })

  it('goes back to the first page on double tap, then leaves the app', async () => {
    const g = await glasses()
    await g.pick('Dashboard')
    expect(g.screen()).not.toContain('New thread')
    await g.doubleTap()
    expect(g.screen()).toContain('Fix flaky checkout')
    expect(g.bridge.shutDownPageContainer).not.toHaveBeenCalled()
    await g.doubleTap()
    expect(g.bridge.shutDownPageContainer).toHaveBeenCalledOnce()
  })

  it('leaves the app with one double tap when nothing is paired', async () => {
    const g = await glasses({ demo: false })
    await g.doubleTap()
    expect(g.bridge.shutDownPageContainer).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('leaves the app with one double tap after the last machine goes, whatever page was open', async () => {
    const g = await glasses()
    await g.pick('Dashboard')
    await g.fleet.remove('demo')
    await g.wait(400)
    expect(g.screen()).toContain('Tap to try the demo')
    await g.doubleTap()
    expect(g.bridge.shutDownPageContainer).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('lands on pinned threads, with every other thread below a divider', async () => {
    const g = await glasses()
    expect(g.text('body')).toContain('Fix flaky checkout')
    expect(g.menu().join()).not.toContain('Chats')
    await g.choose('Spike: cache')
    expect(g.text('body')).toContain('── Other threads ──')
    await g.tap()
    expect(g.text('head')).toContain('Spike: cache')
  })

  it('lists the other threads under their projects when asked, and swipes past the headings', async () => {
    const g = await glasses({ settings: { groupByProject: true } })
    const seen = new Set<string>()
    for (let i = 0; i < 25; i++) {
      await g.down()
      expect(g.text('selected')).not.toBe('')
      expect(g.text('selected')).not.toContain('──')
      seen.add(g.text('selected'))
    }
    expect(seen.size).toBe(g.fleet.state.threads.length + g.fleet.state.others.length)
    expect(g.text('body')).not.toContain('Other threads')
    expect(g.text('body')).toMatch(/── (storefront|billing-api) ──/)
    // Going back up, the first thread of a project brings its heading along.
    for (let i = 0; i < 25; i++) await g.up()
    expect(g.text('selected')).toContain('New thread')
  })

  it('passes a group row without redrawing the whole page, and its menu changes no thread', async () => {
    const g = await glasses()
    const demo = g.demo() as unknown as { threads: Map<string, { shell: object }>; publish(): void }
    const group = { id: 'g', name: 'Platform work' }
    demo.threads.get('o1')!.shell = { ...demo.threads.get('o1')!.shell, group, createdBy: 'agent' }
    demo.threads.get('o2')!.shell = { ...demo.threads.get('o2')!.shell, group, createdBy: 'user' }
    demo.publish()
    await g.wait(1000)
    await g.choose('Platform work')
    await g.pick('Settle')
    expect(g.screen()).toContain('Highlight a thread first')
    await g.wait(4000)
    await g.tap()
    const redraw = vi.spyOn(g.bridge, 'rebuildPageContainer')
    await g.down()
    expect(g.text('selected')).toContain('Bump Node to 24 · coordinator')
    await g.up()
    expect(g.text('selected')).toContain('Platform work')
    expect(redraw).not.toHaveBeenCalled()
  })

  it('opens a T3 group from its row, goes into a thread and back, and closes it on a double tap', async () => {
    const g = await glasses()
    const demo = g.demo() as unknown as { threads: Map<string, { shell: object }>; publish(): void }
    for (const id of ['o1', 'o2']) demo.threads.get(id)!.shell = { ...demo.threads.get(id)!.shell, group: { id: 'g', name: 'Platform work', icon: { kind: 'emoji', emoji: '🔧' } } }
    demo.publish()
    await g.wait(1000)
    await g.choose('Platform work')
    expect(g.text('selected')).toContain('2 threads')
    expect(g.screen()).not.toContain('Bump Node')
    await g.tap()
    expect(g.text('selected')).toContain('Platform work')
    expect(g.text('body')).toContain('Bump Node')
    await g.choose('Bump Node')
    await g.tap()
    expect(g.text('head')).toContain('Bump Node')
    await g.doubleTap()
    expect(g.text('selected')).toContain('Bump Node')
    await g.doubleTap()
    expect(g.text('selected')).toContain('Platform work')
    expect(g.text('body')).not.toContain('Bump Node')
    expect(g.bridge.shutDownPageContainer).not.toHaveBeenCalled()
    // A tap closes it too, and a thread opened from the phone comes back to its group's row.
    await g.tap()
    await g.tap()
    expect(g.text('body')).not.toContain('Bump Node')
    await g.fleet.openOnGlasses('demo', 'o2')
    await g.wait(400)
    await g.doubleTap()
    expect(g.text('selected')).toContain('Platform work')
    await g.fleet.updateSettings({ threadGroups: false })
    await g.wait(400)
    expect(g.screen()).not.toContain('Platform work')
  })

  it('jumps to the top of the list', async () => {
    const g = await glasses()
    await g.choose('Onboarding')
    await g.press()
    await g.release()
    expect(g.text('selected')).toContain('New thread')
  })
})

describe('menus', () => {
  it('lead with what the screen is for, and leave out the page already showing', async () => {
    const g = await glasses()
    await g.choose('Release notes')
    expect(g.menu()).toEqual(['Settle', 'Snooze until tomorrow', 'Unpin thread', 'Dashboard', 'Usage', 'Scheduled tasks', 'PRs & deploys', 'New page by voice'])
    await g.pick('Dashboard')
    expect(g.menu().at(-1)).toBe('Refresh')
    expect(g.menu()).not.toContain('Dashboard')
    expect(g.menu()).toContain('Threads')
  })

  it('put Stop within reach on a running thread, and Settle and Pin after the quick replies', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    expect(g.menu()).toEqual(['Record hands-free', 'Stop', 'Open: Migrate billing to v2 API', 'Continue', 'Ship it', 'Explain briefly', 'Stop and summarize', 'Settle', 'Unpin thread'])
  })
})

describe('the menu remembers the last pick', () => {
  it('puts it at the top on that kind of screen only, but not a reply that sends', async () => {
    const g = await glasses({ settings: { lastPickFirst: true } })
    await g.pick('Usage')
    await g.doubleTap()
    expect(g.menu()[0]).toBe('Usage')
    await g.open('Fix flaky checkout')
    expect(g.menu()[0]).toBe('Record hands-free')
    await g.pick('Continue')
    await g.wait(5000)
    expect(g.menu()[0]).toBe('Record hands-free')
  })

  it('leaves an alert above it', async () => {
    const g = await glasses({ settings: { lastPickFirst: true, alerts: { needsYou: true, finished: true, failed: true, pageUpdated: true, limitPercent: 0 } as never } })
    await g.pick('PRs & deploys')
    await g.pick('Update this page')
    await g.wait(5000)
    await g.demo().sendText({ id: 'd3', status: 'completed' }, 'One more change')
    await g.wait(6000)
    expect(g.menu()[0]).toMatch(/^Open: /)
    expect(g.menu()[1]).toBe('Update this page')
  })

  it('or keeps the order set on the phone, if that is off', async () => {
    const g = await glasses({ settings: { lastPickFirst: false, menuOrder: { thread: ['pin', 'suggestion', 'quick', 'settle', 'record', 'stop'], list: ['page:usage', 'newPage', 'settle', 'snooze', 'pin', 'page:dashboard', 'page:tasks', 'ownPages'] } } })
    expect(g.menu().slice(0, 2)).toEqual(['Usage', 'New page by voice'])
    await g.open('Fix flaky checkout')
    // Open a thread waiting on you is not in the order saved, so it keeps its place after Stop.
    const order = ['Unpin thread', 'Continue', 'Ship it', 'Explain briefly', 'Stop and summarize', 'Settle', 'Record hands-free', 'Stop', 'Open: Migrate billing to v2 API']
    expect(g.menu()).toEqual(order)
    await g.pick('Continue')
    await g.wait(5000)
    // The run has ended by now, and Stop with it.
    expect(g.menu()).toEqual(order.filter(item => item !== 'Stop'))
  })

  it('leaves what is urgent on top', async () => {
    const g = await glasses({ settings: { lastPickFirst: false, menuOrder: { list: ['newPage', 'page:usage', 'settle', 'snooze', 'pin', 'page:dashboard', 'page:tasks', 'ownPages'] } } })
    await g.choose('Release notes')
    await g.pick('Settle')
    expect(g.menu().slice(0, 2)).toEqual(['Undo settle', 'New page by voice'])
  })

  it('does not rebuild the page just to move it, as that makes the glasses forget where the menu was', async () => {
    const g = await glasses({ settings: { lastPickFirst: true } })
    await g.pick('Usage')
    const before = g.menu()
    const rebuild = vi.spyOn(g.bridge, 'rebuildPageContainer')
    await g.pick('Refresh')
    await g.wait(5000)
    expect(rebuild).not.toHaveBeenCalled()
    expect(g.menu()).toEqual(before)
    // An order set on the phone shows at once.
    await g.fleet.updateSettings({ menuOrder: { usage: ['page:tasks', 'page:pinned', 'page:dashboard', 'ownPages', 'refresh'] } })
    await g.wait(2000)
    expect(g.menu().slice(0, 2)).toEqual(['Refresh', 'Scheduled tasks'])
    await g.doubleTap()
    await g.pick('Usage')
    expect(g.menu()[0]).toBe('Refresh')
  })

  it('never puts Stop there', async () => {
    const g = await glasses({ settings: { lastPickFirst: true } })
    await g.open('Fix flaky checkout')
    await g.pick('Stop')
    await g.wait(5000)
    expect(g.menu()[0]).not.toBe('Stop')
  })

  it('keeps the read-aloud items in their place in an order set on the phone', async () => {
    const g = await glasses({ settings: { readAloud: { ...DEFAULT_SETTINGS.readAloud, enabled: true }, menuOrder: { thread: ['record', 'stop', 'readLatest', 'readHere', 'autoRead', 'suggestion', 'quick', 'pin', 'settle'] } } })
    await g.open('Fix flaky checkout')
    // A thread waiting on you, new since the order was saved, keeps its place after Stop.
    expect(g.menu().slice(0, 6)).toEqual(['Record hands-free', 'Stop', 'Open: Migrate billing to v2 API', 'Read latest reply', 'Read from here', 'Turn on auto-read'])
  })
})

describe('answering the agent', () => {
  it('sends an approval with one tap on the chosen option', async () => {
    const g = await glasses()
    const respond = vi.spyOn(g.demo(), 'respond')
    await g.open('Migrate billing')
    expect(g.text('status')).toContain('tap to answer')
    await g.tap()
    expect(g.screen()).toContain('pnpm db:migrate')
    await g.choose('Deny')
    await g.tap()
    expect(respond).toHaveBeenCalledWith('d2', 'r-d2', { decision: 'decline' })
    expect(g.text('status')).toContain('answer sent')
  })

  it('walks through a single choice and a multiple choice, then sends both', async () => {
    const g = await glasses()
    const respond = vi.spyOn(g.demo(), 'respond')
    await g.open('Pick a charting')
    await g.tap()
    await g.choose('Visx')
    await g.tap()
    expect(g.screen()).toContain('Which charts are needed')
    await g.choose('Done')
    await g.tap()
    expect(g.text('status')).toContain('Pick at least one')
    expect(respond).not.toHaveBeenCalled()
    await g.up()
    await g.tap()
    await g.up()
    await g.tap()
    await g.tap() // unticks it again
    await g.choose('Done')
    await g.tap()
    expect(respond).toHaveBeenCalledWith('d7', 'r-d7', { answers: { lib: 'Visx', charts: ['Heatmap'] } })
  })

  it('backs out without answering', async () => {
    const g = await glasses()
    const respond = vi.spyOn(g.demo(), 'respond')
    await g.open('Pick a charting')
    await g.tap()
    await g.doubleTap()
    expect(g.text('status')).toContain('tap to answer')
    expect(respond).not.toHaveBeenCalled()
  })

  it('keeps the question open when the server refuses the answer', async () => {
    const g = await glasses()
    vi.spyOn(g.demo(), 'respond').mockRejectedValue(new Error('Already answered'))
    await g.open('Migrate billing')
    await g.tap()
    await g.tap()
    expect(g.screen()).toContain('Already answered')
    expect(g.screen()).toContain('pnpm db:migrate')
  })
})

describe('dashboard', () => {
  /** The dashboard, choosing between the threads that need you, with the approval highlighted. */
  async function choosing() {
    const g = await glasses()
    await g.pick('Dashboard')
    expect(g.text('body')).not.toContain('MacBook Pro')
    await g.tap()
    await g.choose('Migrate billing')
    return { g, respond: vi.spyOn(g.demo(), 'respond') }
  }

  it('needs two taps to allow an approval, and a swipe takes back the first', async () => {
    const { g, respond } = await choosing()
    await g.tap()
    expect(g.text('status')).toContain('tap again to allow')
    await g.up()
    expect(g.text('status')).toContain('tap twice')
    await g.tap()
    expect(respond).not.toHaveBeenCalled()
    await g.tap()
    expect(respond).toHaveBeenCalledWith('d2', 'r-d2', { decision: 'accept' })
  })

  it('forgets a first tap after a few seconds', async () => {
    const { g, respond } = await choosing()
    await g.tap()
    await g.wait(10_000)
    await g.tap()
    expect(respond).not.toHaveBeenCalled()
  })

  /** Changes a demo thread behind the glasses' back, as another device would. */
  const elsewhere = async (g: Awaited<ReturnType<typeof glasses>>, id: string, change: { shell?: object; requests?: object[] }) => {
    const demo = g.demo() as unknown as { threads: Map<string, { shell: object; requests?: object[] }>; publish(): void; emit(id: string): void }
    const t = demo.threads.get(id)!
    t.shell = { ...t.shell, ...change.shell }
    if (change.requests) t.requests = change.requests
    demo.publish()
    demo.emit(id)
    await g.demo().poll()
    await g.wait(3000)
  }

  it('keeps the approval you chose when another thread starts waiting above it', async () => {
    const { g, respond } = await choosing()
    await elsewhere(g, 'd1', { shell: { status: 'waiting', activityRunStatus: 'waiting', pendingRuntimeRequest: { kind: 'user_input' } } })
    expect(g.text('head')).toContain('3 waiting')
    expect(g.text('selected')).toContain('Migrate billing')
    await g.pick('Allow')
    expect(respond).toHaveBeenCalledExactlyOnceWith('d2', 'r-d2', { decision: 'accept' })
  })

  it('allows nothing when the approval was answered elsewhere while its menu was open', async () => {
    const { g, respond } = await choosing()
    const allow = g.menuItem('Allow')
    await elsewhere(g, 'd2', { shell: { status: 'completed', pendingRuntimeRequest: null }, requests: [] })
    await elsewhere(g, 'd7', { requests: [{ kind: 'approval', requestId: 'other', itemId: 'i', what: 'Delete the branch?', detail: '', options: [{ decision: 'accept', label: 'Allow' }, { decision: 'decline', label: 'Deny' }] }] })
    await allow()
    expect(respond).not.toHaveBeenCalled()
    expect(g.text('status')).toContain('already answered')
  })

  it('does not take a first tap on one approval as consent to the next', async () => {
    const { g, respond } = await choosing()
    await g.tap()
    const demo = g.demo() as unknown as { threads: Map<string, { requests: Array<{ requestId: string }> }> }
    const [request] = demo.threads.get('d2')!.requests
    await elsewhere(g, 'd2', { requests: [{ ...request, requestId: 'r2', detail: 'rm -rf build' }] })
    await g.tap()
    expect(respond).not.toHaveBeenCalled()
  })

  it('does not offer to open the overview when there is no Threads page', async () => {
    const g = await glasses({ settings: { pages: ['dashboard'], startPage: 'dashboard' } })
    g.fleet.state = { ...g.fleet.state, machines: [...g.fleet.state.machines, { ...g.fleet.state.machines[0], id: 'desk', label: 'desk' }] }
    await g.down()
    expect(g.text('body')).toContain('All machines')
    expect(g.text('status')).toBe('swipe: next card')
  })

  it('moves on to the next thread after your own answer', async () => {
    const { g, respond } = await choosing()
    await elsewhere(g, 'd1', { shell: { status: 'waiting', activityRunStatus: 'waiting', pendingRuntimeRequest: { kind: 'user_input' } } })
    await g.pick('Allow')
    await g.wait(1000)
    expect(respond).toHaveBeenCalledOnce()
    expect(g.text('selected')).toContain('Pick a charting')
  })

  it('denies from the menu, and opens a question to answer it', async () => {
    const { g, respond } = await choosing()
    await g.pick('Deny')
    expect(respond).toHaveBeenCalledWith('d2', 'r-d2', { decision: 'decline' })
    await g.choose('Pick a charting')
    await g.tap()
    expect(g.text('head')).toContain('Pick a charting')
  })

  it('only opens an approval when answering from the dashboard is off', async () => {
    const g = await glasses({ settings: { dashboardActions: false } })
    await g.pick('Dashboard')
    await g.tap()
    await g.choose('Migrate billing')
    expect(g.menu()).not.toContain('Allow')
    await g.tap()
    expect(g.text('head')).toContain('Migrate billing')
  })

  it('swipes to a machine, opens its threads, and backs out a step at a time', async () => {
    const { g } = await choosing()
    await g.doubleTap()
    expect(g.menu()).not.toContain('Allow')
    await g.down()
    expect(g.text('body')).toMatch(/^Demo .*today/)
    await g.down()
    expect(g.text('body')).toMatch(/^Demo .*today/)
    await g.tap()
    expect(g.text('selected')).toContain('New thread')
    await g.open('Release notes')
    expect(g.text('head')).toContain('Release notes')
    await g.doubleTap()
    expect(g.text('selected')).toContain('Release notes')
    await g.press()
    expect(g.text('selected')).toContain('New thread')
    await g.tap()
    expect(g.text('head')).toContain('New thread')
    await g.doubleTap()
    await g.doubleTap()
    expect(g.text('body')).toMatch(/^Demo .*today/)
    await g.up()
    expect(g.text('body')).toContain('Needs you')
    await g.doubleTap()
    expect(g.text('selected')).toContain('New thread')
  })

  it('repaints only the card and your place on a swipe, so cards change in one go', async () => {
    const g = await glasses()
    await g.pick('Dashboard')
    expect(g.text('head')).toMatch(/\d (AM|PM)\n\n★ 2 waiting\n▶ \d running\n\$42\.18 today/)
    const text = vi.spyOn(g.bridge, 'textContainerUpgrade')
    const picture = vi.spyOn(g.bridge, 'updateImageRawData')
    const rebuild = vi.spyOn(g.bridge, 'rebuildPageContainer')
    await g.down()
    expect(g.text('body')).toMatch(/^Demo .*today/)
    expect(text.mock.calls.map(([box]) => box.containerName)).toEqual(['body'])
    expect(picture).toHaveBeenCalledOnce()
    expect(rebuild).not.toHaveBeenCalled()
  })

  it('offers the Dashboard in the menu of a machine opened from its card', async () => {
    const g = await glasses()
    await g.pick('Dashboard')
    expect(g.menu()).not.toContain('Dashboard')
    await g.down()
    await g.tap()
    expect(g.text('selected')).toContain('New thread')
    expect(g.menu()).toContain('Dashboard')
    await g.pick('Dashboard')
    expect(g.text('body')).toContain('Needs you')
    expect(g.menu()).not.toContain('Dashboard')
  })

  it('skips the place picture of a card you have already swiped past', async () => {
    const g = await glasses()
    await g.pick('Dashboard')
    const picture = vi.spyOn(g.bridge, 'updateImageRawData')
    void g.down()
    await g.up()
    expect(g.text('body')).toContain('Needs you')
    expect(picture).not.toHaveBeenCalled()
  })

  it('shows your place in text if the glasses refuse the picture', async () => {
    const g = await glasses()
    expect(g.text('side')).not.toContain('○')
    vi.spyOn(g.bridge, 'updateImageRawData').mockResolvedValue('sendFailed' as never)
    await g.pick('Dashboard')
    expect(g.text('bar')).toContain('●')
    await g.pick('Usage')
    expect(g.text('side')).toContain('○○●')
  })
})

describe('usage and tasks', () => {
  it('runs the task you highlighted, even if the list is reordered meanwhile', async () => {
    const g = await glasses()
    await g.pick('Scheduled tasks')
    const run = vi.spyOn(g.demo(), 'runTask')
    const title = g.text('selected').split(/\s{2,}/)[0]
    const insights = g.demo().insights as { scheduled: Array<{ id: string; title: string }> }
    const task = insights.scheduled.find(t => title.includes(t.title))!
    const reordered = { ...insights, scheduled: [{ ...task, id: 'new', title: 'Something sooner' }, ...insights.scheduled] }
    Object.defineProperty(g.demo(), 'insights', { get: () => reordered, set: () => {} })
    await g.wait(1000)
    expect(g.text('body')).toContain('Something sooner')
    await g.pick('Run now')
    expect(run).toHaveBeenCalledExactlyOnceWith(task.id)
  })

  it('spends a reset credit only after a second tap', async () => {
    const g = await glasses()
    const reset = vi.spyOn(g.demo(), 'resetLimit')
    await g.pick('Usage')
    await g.choose('Codex')
    await g.tap()
    expect(g.text('head')).toContain('Codex accounts')
    await g.choose('alex')
    await g.tap()
    expect(g.text('status')).toContain('tap again to spend a reset credit')
    expect(reset).not.toHaveBeenCalled()
    await g.tap()
    expect(reset).toHaveBeenCalledOnce()
    expect(g.text('status')).toContain('Limit reset')
    await g.tap()
    expect(g.text('status')).toContain('no reset credits')
    await g.doubleTap()
    expect(g.text('head')).toContain('Usage')
  })

  it('runs a task after a second tap, and pauses and resumes it from the menu', async () => {
    const g = await glasses()
    const run = vi.spyOn(g.demo(), 'runTask')
    await g.pick('Scheduled tasks')
    await g.choose('PRs & deploys page')
    await g.tap()
    expect(run).not.toHaveBeenCalled()
    await g.tap()
    expect(run).toHaveBeenCalledWith('k2')
    await g.pick('Pause')
    await g.choose('PRs & deploys page')
    await g.tap()
    expect(g.text('status')).toContain('Paused')
    expect(run).toHaveBeenCalledOnce()
    await g.pick('Resume')
    expect(g.menu()).toContain('Pause')
  })
})

describe('thread menu', () => {
  it('sends a quick reply', async () => {
    const g = await glasses({ settings: { quickReplies: ['Ship it'] } })
    const sendText = vi.spyOn(g.demo(), 'sendText')
    await g.open('Release notes')
    await g.pick('Ship it')
    expect(sendText).toHaveBeenCalledWith(expect.objectContaining({ id: 'd3' }), 'Ship it')
    expect(g.text('status')).toContain('sent: Ship it')
    expect(g.text('body')).toContain('Ship it')
  })

  it('settles a thread and brings it back with undo', async () => {
    const g = await glasses()
    await g.open('Release notes')
    await g.pick('Settle')
    expect(g.text('head')).toContain('settled')
    expect(g.fleet.state.threads.some(t => t.id === 'd3')).toBe(false)
    await g.pick('Undo settle')
    expect(g.fleet.state.threads.some(t => t.id === 'd3')).toBe(true)
  })

  it('stops, unpins and snoozes', async () => {
    const g = await glasses()
    const snooze = vi.spyOn(g.demo(), 'snoozeThread')
    await g.open('Fix flaky checkout')
    await g.pick('Stop')
    expect(g.demo().thread('d1')?.status).toBe('interrupted')
    await g.pick('Unpin thread')
    expect(g.demo().isPinned('d1')).toBe(false)
    await g.doubleTap()
    // The highlight followed the unpinned thread down to the others.
    expect(g.text('selected')).toContain('Fix flaky checkout')
    await g.press()
    await g.release()
    await g.choose('Release notes')
    await g.pick('Snooze until tomorrow')
    expect(snooze).toHaveBeenCalledWith('d3', expect.any(String))
  })

  it('pins and unpins from the list, without opening the thread', async () => {
    const g = await glasses()
    await g.choose('Release notes')
    await g.pick('Unpin thread')
    expect(g.demo().isPinned('d3')).toBe(false)
    expect(g.text('selected')).toContain('Release notes')
    await g.pick('Pin thread')
    expect(g.demo().isPinned('d3')).toBe(true)
  })

  it('shows why an action failed', async () => {
    const g = await glasses()
    vi.spyOn(g.demo(), 'stopThread').mockRejectedValue(new Error('Nothing is running'))
    await g.open('Fix flaky checkout')
    await g.pick('Stop')
    expect(g.text('status')).toContain('Nothing is running')
  })
})

describe('alerts', () => {
  it('announces a thread that finished, and opens it from the menu', async () => {
    const g = await glasses({ settings: { alerts: { needsYou: true, finished: true, failed: true, pageUpdated: true, limitPercent: 0 } as never } })
    await g.demo().sendText({ id: 'd3', status: 'completed' }, 'One more change')
    await g.wait(6_000)
    expect(g.text('head')).toContain('Release notes')
    const open = g.menu().find(name => name?.startsWith('Open:'))
    await g.pick(open!)
    expect(g.text('body')).toContain('One more change')
  })

  it('stays quiet when alerts are off', async () => {
    const g = await glasses({ settings: { alerts: { needsYou: false, finished: false, failed: false, pageUpdated: false, limitPercent: 0 } as never } })
    await g.demo().sendText({ id: 'd3', status: 'completed' }, 'One more change')
    await g.wait(6_000)
    expect(g.demo().thread('d3')?.status).toBe('completed')
    expect(g.text('head')).toContain('2 need you')
    expect(g.menu().some(name => name?.startsWith('Open:'))).toBe(false)
  })
})

describe('pages made by threads', () => {
  it('shows the page and asks its thread for an update', async () => {
    const g = await glasses()
    const sendText = vi.spyOn(g.demo(), 'sendText')
    await g.pick('PRs & deploys')
    expect(g.text('body')).toContain('PRs waiting on review (3)')
    expect(g.screen()).not.toContain('<svg')
    await g.pick('Update this page')
    expect(sendText).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), expect.stringContaining('Update this page now'))
  })
})

describe('talking', () => {
  it('pauses for a notification, then sends the whole recording', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    const sendVoice = vi.spyOn(g.demo(), 'sendVoice')
    await g.open('Release notes')
    await g.press()
    await g.speak()
    expect(g.text('status')).toContain('REC')
    await g.doubleTap()
    expect(g.text('status')).toContain('paused')
    await g.press()
    await g.speak()
    await g.release()
    expect(sendVoice).toHaveBeenCalledOnce()
    // Two seconds of 16-bit, 16 kHz audio plus the WAV header.
    expect((sendVoice.mock.calls[0] as unknown[] as [unknown, Uint8Array])[1]?.byteLength).toBeGreaterThan(64_000)
  })

  it('discards a paused recording on a swipe', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    const sendVoice = vi.spyOn(g.demo(), 'sendVoice')
    await g.open('Release notes')
    await g.press()
    await g.speak()
    await g.doubleTap()
    await g.down()
    expect(g.text('status')).toContain('Recording discarded')
    await g.release()
    expect(sendVoice).not.toHaveBeenCalled()
  })

  it('keeps a hands-free recording going until a tap', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    const sendVoice = vi.spyOn(g.demo(), 'sendVoice')
    await g.open('Release notes')
    await g.pick('Record hands-free')
    await g.release()
    await g.speak()
    await g.down()
    expect(sendVoice).not.toHaveBeenCalled()
    await g.tap()
    expect(sendVoice).toHaveBeenCalledOnce()
  })

  it('says so when the microphone cannot open', async () => {
    const g = await glasses()
    g.bridge.audioControl.mockResolvedValue(false)
    await g.open('Release notes')
    await g.press()
    expect(g.text('status')).toContain('Mic unavailable')
  })

  it('starts a thread in the chosen project and opens it', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    const launch = vi.spyOn(g.demo(), 'launch')
    await g.tap()
    await g.down()
    const project = newThreadFor(g.fleet.state.settings, 'demo').projectId
    expect(project).not.toBe('scratch')
    await g.press()
    await g.speak()
    await g.release()
    expect(launch.mock.calls[0][0].settings.projectId).toBe(project)
    await g.wait(3_000)
    expect(g.text('body')).toContain('New thread started')
  })

  it('lets T3 name a thread from the words, but not from a bare recording', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    const launch = vi.spyOn(g.demo(), 'launch')
    const heard = vi.spyOn(g.demo(), 'transcribe').mockResolvedValue('Find out why the nightly backup job\nkeeps failing on the storage server this week')
    const say = async () => { await g.tap(); await g.press(); await g.speak(); await g.release(); await g.wait(3_000) }
    await say()
    expect(launch.mock.calls[0][0]).toMatchObject({ autoTitle: true, title: 'Find out why the nightly backup job keeps failing on the…' })
    await g.doubleTap()
    heard.mockResolvedValue(null)
    await say()
    expect(launch.mock.calls[1][0]).toMatchObject({ autoTitle: false, title: expect.stringMatching(/^Glasses \w+ \d+/) })
  })

  it('answers a question by voice with the words the server heard', async () => {
    const g = await glasses()
    vi.spyOn(g.demo(), 'transcribe').mockResolvedValue('Something lighter')
    const respond = vi.spyOn(g.demo(), 'respond')
    await g.open('Pick a charting')
    await g.tap()
    await g.press()
    await g.speak()
    await g.release()
    await g.choose('Line')
    await g.tap()
    await g.choose('Done')
    await g.tap()
    expect(respond).toHaveBeenCalledWith('d7', 'r-d7', { answers: { lib: 'Something lighter', charts: ['Line'] } })
  })
})

describe('review before sending', () => {
  /** A thread open with reviewing on, and what was sent. */
  async function reviewing() {
    const g = await glasses({ settings: { reviewBeforeSend: true, sendDelay: 0 } })
    vi.spyOn(g.demo(), 'transcribe').mockResolvedValue('Ship it on Friday')
    const sent = vi.spyOn(g.demo(), 'sendText')
    await g.open('Release notes')
    return { g, sent }
  }

  it('waits for a tap after you let go', async () => {
    const { g, sent } = await reviewing()
    await g.press()
    expect(g.text('status')).toContain('release to review')
    await g.speak()
    await g.release()
    await g.wait(10_000)
    expect(g.text('status')).toMatch(/review.*tap: send/)
    expect(sent).not.toHaveBeenCalled()
    await g.tap()
    expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'd3' }), expect.stringContaining('Ship it on Friday'))
  })

  it('keeps the recording on a swipe, goes on recording on a hold, and discards on a double tap', async () => {
    const { g, sent } = await reviewing()
    await g.press()
    await g.speak()
    await g.release()
    await g.up()
    expect(g.text('status')).toMatch(/review.*2x: discard/)
    await g.press()
    expect(g.text('status')).toContain('REC')
    await g.speak()
    await g.release()
    await g.doubleTap()
    expect(g.text('status')).toContain('discarded')
    expect(sent).not.toHaveBeenCalled()
  })

  it('keeps a notification-paused recording safe from double taps', async () => {
    const { g } = await reviewing()
    await g.press()
    await g.speak()
    await g.doubleTap() // pauses mid-recording, e.g. dismissing a notification
    expect(g.text('status')).toContain('paused')
    await g.doubleTap()
    expect(g.text('status')).toContain('paused')
  })

  it('needs two taps hands-free, so a stray one sends nothing', async () => {
    const { g, sent } = await reviewing()
    await g.pick('Record hands-free')
    await g.speak()
    expect(g.text('status')).toContain('tap: stop and review')
    await g.tap()
    expect(sent).not.toHaveBeenCalled()
    await g.tap()
    expect(sent).toHaveBeenCalledOnce()
  })

  it('waits for a tap at the longest message too', async () => {
    const { g, sent } = await reviewing()
    await g.pick('Record hands-free')
    await g.speak()
    await g.wait(g.fleet.state.settings.maxRecordSeconds * 1000)
    expect(g.text('status')).toMatch(/review.*tap: send/)
    expect(g.text('status')).not.toContain('hold: continue')
    const opens = g.bridge.audioControl.mock.calls.length
    await g.press()
    expect(g.bridge.audioControl).toHaveBeenCalledTimes(opens) // the mic stays off
    expect(sent).not.toHaveBeenCalled()
    await g.tap()
    expect(sent).toHaveBeenCalledOnce()
  })

  it('has nothing to review when nothing was recorded', async () => {
    const { g } = await reviewing()
    await g.pick('Record hands-free')
    await g.tap()
    expect(g.text('status')).not.toContain('review')
    expect(g.menu()).toContain('Record hands-free')
  })

  it('does not blame the mic when you let go before it opened', async () => {
    const { g } = await reviewing()
    g.bridge.audioControl.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(true), 1000)))
    await g.press()
    await g.release()
    await g.wait(1000)
    expect(g.text('status')).not.toMatch(/Mic unavailable|review|REC/)
    expect(g.menu()).toContain('Record hands-free')
  })
})

describe('leaving while a recording waits', () => {
  /** Holds, speaks and lets go: with reviewing on, the recording waits for a tap. */
  async function record(g: Awaited<ReturnType<typeof glasses>>) {
    await g.press()
    await g.speak()
    await g.release()
  }

  it('stays in the thread, so the tap sends it where it was recorded', async () => {
    const g = await glasses({ settings: { reviewBeforeSend: true, sendDelay: 0 } })
    vi.spyOn(g.demo(), 'transcribe').mockResolvedValue('Ship it on Friday')
    const sent = vi.spyOn(g.demo(), 'sendText')
    await g.open('Release notes')
    const openOther = g.menuItem('Open: Migrate billing to v2 API') // picked from a menu opened before
    await record(g)
    expect(g.menu().some(name => name?.startsWith('Open:'))).toBe(false)
    await openOther()
    expect(g.text('status')).toContain('Send or discard the recording first.')
    expect(g.text('head')).toContain('Release notes')
    await g.tap()
    expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'd3' }), expect.stringContaining('Ship it on Friday'))
  })

  it('stays on a page, for another page or a new one, and sends to the page', async () => {
    const g = await glasses({ settings: { reviewBeforeSend: true, sendDelay: 0 } })
    vi.spyOn(g.demo(), 'transcribe').mockResolvedValue('Add the staging deploys')
    const sent = vi.spyOn(g.demo(), 'sendText')
    const launch = vi.spyOn(g.demo(), 'launch')
    await g.pick('PRs & deploys')
    const threads = g.menuItem('Threads')
    const newPage = g.menuItem('New page by voice')
    await record(g)
    expect(g.menu()).not.toContain('Threads')
    expect(g.menu()).not.toContain('New page by voice')
    expect(g.menu()).toEqual(expect.arrayContaining(['Send recording', 'Discard recording']))
    await threads()
    expect(g.text('status')).toContain('Send or discard the recording first.')
    await newPage()
    expect(g.text('body')).toContain('PRs waiting on review')
    await g.tap()
    expect(launch).not.toHaveBeenCalled()
    expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'p1' }), expect.stringContaining('Add the staging deploys'))
  })

  it('lets you move on once the send counts down, and still sends it where it was recorded', async () => {
    const g = await glasses({ settings: { sendDelay: 3 } })
    const sendVoice = vi.spyOn(g.demo(), 'sendVoice')
    vi.spyOn(g.demo(), 'transcribe').mockResolvedValue(null)
    await g.open('Release notes')
    const openOther = g.menuItem('Open: Migrate billing to v2 API')
    await record(g)
    expect(g.text('status')).toContain('sending in')
    await openOther()
    expect(g.text('head')).toContain('Migrate billing')
    await g.wait(4000)
    expect(sendVoice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'd3' }), expect.anything(), expect.anything())
  })

  it('offers Send and Discard in review with reading aloud off', async () => {
    const g = await glasses({ settings: { reviewBeforeSend: true, sendDelay: 0 } })
    vi.spyOn(g.demo(), 'transcribe').mockResolvedValue('Ship it on Friday')
    const sent = vi.spyOn(g.demo(), 'sendText')
    await g.open('Release notes')
    await record(g)
    expect(g.menu()).not.toContain('Record hands-free')
    expect(g.menu().slice(0, 2)).toEqual(['Send recording', 'Discard recording'])
    await g.pick('Send recording')
    expect(sent).toHaveBeenCalledOnce()
  })
})

describe('the new thread screen', () => {
  it('does not show the default model of a machine no longer chosen', async () => {
    const g = await glasses()
    const demo = g.demo()
    let answer!: () => void
    const real = demo.config.bind(demo)
    vi.spyOn(demo, 'config').mockImplementation(() => new Promise(resolve => { answer = () => void real().then(c => resolve({ ...c, defaultModel: { instanceId: 'demo', model: 'stale-model' } })) }))
    await g.tap() // + New thread
    // Another machine is chosen while this one's setup is read.
    const other = vi.spyOn(g.fleet, 'defaultMachine', 'get').mockReturnValue({} as never)
    answer()
    await g.wait(100)
    other.mockRestore()
    await g.down()
    expect(g.screen()).not.toContain('stale-model')
  })
})

describe('naming a project', () => {
  /** Holds, says `words` and lets go. */
  async function say(g: Awaited<ReturnType<typeof glasses>>, words: string | null) {
    vi.spyOn(g.demo(), 'transcribe').mockResolvedValue(words)
    await g.press()
    await g.speak()
    await g.release()
  }

  it('starts a new thread in the project named first, leaving the chosen project as it was', async () => {
    const g = await glasses({ settings: { sendDelay: 0, projectId: 'web' } })
    const launch = vi.spyOn(g.demo(), 'launch')
    await g.tap()
    await say(g, 'In billing API, add an invoice export')
    expect(launch.mock.calls[0][0]).toMatchObject({ settings: { projectId: 'api' }, title: 'add an invoice export' })
    expect(launch.mock.calls[0][0].text).not.toContain('In billing')
    expect(g.text('status')).toContain('new thread in billing-api')
    expect(g.fleet.state.settings.projectId).toBe('web')
  })

  it('leaves the machine’s own project as it was', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    await g.fleet.updateNewThread('demo', { projectId: 'web' })
    const launch = vi.spyOn(g.demo(), 'launch')
    await g.tap()
    await say(g, 'In billing API, add an invoice export')
    expect(launch.mock.calls[0][0].settings.projectId).toBe('api')
    expect(newThreadFor(g.fleet.state.settings, 'demo').projectId).toBe('web')
  })

  it('does not name a project for a new page', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    await g.fleet.updateNewThread('demo', { projectId: 'web' })
    const launch = vi.spyOn(g.demo(), 'launch')
    await g.pick('New page by voice')
    await say(g, 'In billing API, show open invoices')
    expect(launch.mock.calls[0][0].settings.projectId).toBe('web')
    expect(launch.mock.calls[0][0].text).toContain('In billing API, show open invoices')
  })

  it('sends a recording it could not transcribe to the chosen project', async () => {
    const g = await glasses({ settings: { sendDelay: 0 } })
    await g.fleet.updateNewThread('demo', { projectId: 'web' })
    const launch = vi.spyOn(g.demo(), 'launch')
    await g.tap()
    await say(g, null)
    expect(launch.mock.calls[0][0].settings.projectId).toBe('web')
    expect(launch.mock.calls[0][0].attachment?.mimeType).toBe('audio/wav')
  })
})

describe('hearing a recording before it is sent', () => {
  beforeEach(() => { vi.stubGlobal('Audio', FakeAudio); (speaker as unknown as { audio: null }).audio = null })
  afterEach(() => { speaker.stop(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

  /** A recording waiting for review in an open thread. */
  async function recorded({ words = 'Ship it on Friday' as string | null, settings = {} as Partial<NewThreadSettings> } = {}) {
    const g = await glasses({ settings: { reviewBeforeSend: true, sendDelay: 0, readAloud: { ...DEFAULT_SETTINGS.readAloud, enabled: true }, ...settings } })
    const heard = vi.spyOn(g.demo(), 'transcribe').mockResolvedValue(words)
    const speech = vi.spyOn(g.demo(), 'speech').mockImplementation(async (text, _settings, cache) => await cache!.lookup(JSON.stringify([text])) ?? {
      url: 'http://t3/speech.mp3', rate: 1,
      onEnded: words => { void cache!.save(JSON.stringify([text]), async () => ({ audio: new Blob(['mp3']), words }), { model: 'm', voice: 'v', rate: 1 }) },
    })
    const sent = vi.spyOn(g.demo(), 'sendText')
    await g.open('Release notes')
    await g.press()
    await g.speak()
    await g.release()
    return { g, heard, sent, spoken: () => speech.mock.calls.map(([text]) => text), player: () => (speaker as unknown as { audio: FakeAudio }).audio }
  }
  it('reads the words back on a swipe, and sends those words on a tap', async () => {
    const { g, heard, sent, spoken, player } = await recorded()
    expect(g.text('status')).toContain('swipe: hear')
    await g.down()
    expect(spoken()).toEqual(['You said: Ship it on Friday'])
    expect(g.text('status')).toContain('Ship it on Friday')
    await g.wait(10_000)
    expect(sent).not.toHaveBeenCalled()
    player().end()
    await g.wait(400)
    expect(g.text('status')).toContain('tap: send')
    await g.tap()
    expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'd3' }), expect.stringContaining('Ship it on Friday'))
    expect(heard).toHaveBeenCalledOnce()
  })

  it('plays the kept audio when heard again in the same review, and lets go of it after', async () => {
    const { g, player } = await recorded()
    await g.down()
    expect(player().src).toBe('http://t3/speech.mp3')
    player().end()
    await g.wait(400)
    await g.down()
    expect(player().src).toMatch(/^blob:/)
    await g.pick('Discard recording')
    await g.press()
    await g.speak()
    await g.release()
    await g.down()
    expect(player().src).toBe('http://t3/speech.mp3')
  })

  it('starts again on another swipe, but not on a repeat of the same one', async () => {
    const { g, sent, spoken } = await recorded()
    await g.burst(3)
    expect(spoken()).toHaveLength(1)
    await g.up()
    expect(spoken()).toHaveLength(2)
    expect(sent).not.toHaveBeenCalled()
  })

  it('has the same choices in the menu, and the double tap that closes the menu does not reach the recording', async () => {
    const { g, sent, spoken } = await recorded()
    expect(g.menu().slice(0, 3)).toEqual(['Send recording', 'Hear recording', 'Discard recording'])
    await g.pick('Hear recording')
    expect(spoken()).toHaveLength(1)
    await g.event({ sysEvent: { eventType: T.FOREGROUND_EXIT_EVENT } })
    await g.event({ sysEvent: { eventType: T.FOREGROUND_ENTER_EVENT } })
    await g.doubleTap()
    expect(speaker.busy).toBe(true)
    await g.pick('Send recording')
    expect(sent).toHaveBeenCalledOnce()
    expect(speaker.busy).toBe(false)
  })

  it('stops the voice on a double tap, and the next one leaves the recording for the usual menu', async () => {
    const { g, sent } = await recorded()
    await g.down()
    await g.doubleTap()
    expect(speaker.busy).toBe(false)
    expect(g.text('status')).toContain('tap: send')
    await g.doubleTap()
    expect(g.text('status')).toContain('discarded')
    expect(g.text('head')).toContain('Release notes')
    expect(g.menu()).toContain('Record hands-free')
    await g.wait(5000)
    expect(sent).not.toHaveBeenCalled()
  })

  it('stops a reply still being read on the first double tap, and keeps the recording', async () => {
    const { g, sent } = await recorded()
    // A reply read aloud before you recorded goes on into the review.
    void speaker.speak('reply', 'The tests pass.', async () => ({ url: 'http://t3/reply.mp3', rate: 1 }))
    await g.wait(100)
    expect(speaker.busy).toBe(true)
    await g.doubleTap()
    expect(speaker.busy).toBe(false)
    expect(g.text('status')).not.toContain('discarded')
    await g.tap()
    expect(sent).toHaveBeenCalledOnce()
  })

  it('keeps a recording paused by a double tap when more double taps come', async () => {
    const { g } = await recorded()
    await g.wait(2000)
    await g.press()
    await g.speak()
    await g.doubleTap()
    await g.doubleTap()
    await g.doubleTap()
    expect(g.text('status')).toMatch(/tap: send.*hold: continue/)
    // Once you have listened to it, it is yours to discard.
    await g.down()
    await g.doubleTap()
    await g.doubleTap()
    expect(g.text('status')).toContain('discarded')
  })

  it('stops for a hold, which adds more words, and for leaving the review', async () => {
    const { g, heard, spoken } = await recorded()
    await g.down()
    await g.wait(2000)
    await g.press()
    expect(speaker.busy).toBe(false)
    expect(g.text('status')).toContain('REC')
    await g.speak()
    await g.release()
    heard.mockResolvedValue('Ship it on Friday, not Monday')
    await g.down()
    expect(spoken().at(-1)).toBe('You said: Ship it on Friday, not Monday')
    await g.pick('Discard recording')
    expect(speaker.busy).toBe(false)
    expect(g.text('status')).toContain('discarded')
  })

  it('reads nothing when the words arrive after you discarded it', async () => {
    const { g, heard, spoken } = await recorded()
    heard.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve('Too late'), 5000)))
    await g.down()
    expect(g.text('status')).toContain('getting your words')
    await g.pick('Discard recording')
    await g.wait(6000)
    expect(spoken()).toEqual([])
    expect(speaker.busy).toBe(false)
  })

  it('plays the recording itself when the server gives no words', async () => {
    const { g, spoken, player } = await recorded({ words: null })
    await g.down()
    expect(spoken()).toEqual([])
    expect(player().src).toMatch(/^blob:/)
    expect(g.text('status')).toContain('playing your recording')
  })

  it('does not upload the recording to hear it when speech to text is off', async () => {
    const { g, heard, player } = await recorded({ settings: { transcribeOnServer: false } })
    await g.down()
    expect(heard).not.toHaveBeenCalled()
    expect(player().src).toMatch(/^blob:/)
  })

  it('says so when no words were heard, or the voice fails', async () => {
    const { g, spoken } = await recorded({ words: '' })
    await g.down()
    expect(spoken()).toEqual(['I heard no words.'])
    vi.spyOn(g.demo(), 'speech').mockRejectedValue(new Error('Download a voice model.'))
    await g.pick('Hear recording')
    expect(g.text('status')).toContain('Download a voice model.')
  })

  it('says so when your recording breaks off while it is heard', async () => {
    const { g, sent } = await recorded()
    await g.down()
    player().dispatchEvent(new Event('error'))
    await g.wait(400)
    expect(g.text('status')).toContain('The reading broke off.')
    await g.tap()
    expect(sent).toHaveBeenCalledOnce()
    function player() { return (speaker as unknown as { audio: FakeAudio }).audio }
  })

  it('says so when a reply breaks off while it is read', async () => {
    const g = await glasses()
    await g.open('Release notes')
    void speaker.speak('reply', 'The tests pass.', async () => ({ url: 'http://t3/reply.mp3', rate: 1 }))
    await g.wait(100)
    ;(speaker as unknown as { audio: FakeAudio }).audio.dispatchEvent(new Event('error'))
    await g.wait(400)
    expect(g.text('status')).toContain('The reading broke off.')
  })

  it('needs reading aloud to be on; without it a swipe only scrolls', async () => {
    const { g, sent, spoken } = await recorded({ settings: { readAloud: DEFAULT_SETTINGS.readAloud } })
    expect(g.text('status')).not.toContain('hear')
    await g.down()
    expect(spoken()).toEqual([])
    expect(g.text('status')).toContain('review')
    expect(sent).not.toHaveBeenCalled()
  })
})

describe('the suggested reply', () => {
  /** Changes what T3 suggests for the open thread. */
  const suggest = async (g: Awaited<ReturnType<typeof glasses>>, text: string) => {
    let tell: (s: { runId: string; text: string } | null) => void = () => {}
    vi.spyOn(g.demo(), 'openSuggestion').mockImplementation((_, onChange) => { tell = onChange; onChange({ runId: 'run-d3', text }); return { close: () => {} } })
    await g.open('Release notes')
    await g.wait(400)
    return async (next: string | null) => { tell(next === null ? null : { runId: 'run-d3', text: next }); await g.wait(400) }
  }

  it('shows in full, leads the quick replies, and goes once the thread moves on', async () => {
    const g = await glasses()
    const sent = vi.spyOn(g.demo(), 'sendText')
    await g.open('Release notes')
    expect(g.text('status')).toContain('next: “commit this”')
    expect(g.menu().slice(0, 4)).toEqual(['Record hands-free', 'Open: Migrate billing to v2 API', 'Send: commit this', 'Continue'])
    await g.pick('Send: commit this')
    expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'd3' }), 'commit this')
    await g.wait(15_000)
    expect(g.menu().join()).not.toContain('Send:')
  })

  it('sends nothing when it changed or went while the menu was open', async () => {
    const g = await glasses()
    const sent = vi.spyOn(g.demo(), 'sendText')
    const change = await suggest(g, 'commit this')
    const first = g.menuItem('Send: commit this')
    await change('push it')
    await first()
    expect(g.text('status')).toContain('Nothing was sent')
    const second = g.menuItem('Send: push it')
    await change(null)
    await second()
    expect(sent).not.toHaveBeenCalled()
  })

  it('is left out when it is too long to read before sending', async () => {
    const g = await glasses()
    await suggest(g, 'apply the same change to every other package in the repository and then run all of the tests again')
    expect(g.menu().join()).not.toContain('Send:')
    expect(g.text('status')).toContain('hold to talk')
  })
})

describe('a swipe the glasses report twice', () => {
  const twice = (g: Awaited<ReturnType<typeof glasses>>) => g.burst(2)

  it('moves one row', async () => {
    const g = await glasses()
    const once = await glasses()
    await once.down()
    await twice(g)
    expect(g.text('selected')).toBe(once.text('selected'))
  })

  it('still scrolls a thread line by line as far as reported', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    const latest = g.text('body')
    await g.burst(2, 'up')
    const both = g.text('body')
    expect(both).not.toBe(latest)
    await g.tap()
    await g.up()
    expect(g.text('body')).not.toBe(both)
  })
})

describe('threads that wait on you', () => {
  const away = async (g: Awaited<ReturnType<typeof glasses>>, ms: number) => {
    await g.system(T.FOREGROUND_EXIT_EVENT)
    await g.wait(ms)
    await g.system(T.FOREGROUND_ENTER_EVENT)
    await g.wait(1000)
  }
  const openOnAsk = { alerts: { ...DEFAULT_SETTINGS.alerts, openOnAsk: true } }
  /** Every demo thread that asked something is answered elsewhere, or one asks again. */
  async function waiting(g: Awaited<ReturnType<typeof glasses>>, ids: string[]) {
    const demo = g.demo() as unknown as { threads: Map<string, { shell: Record<string, unknown> }>; publish(): void }
    for (const [id, t] of demo.threads) {
      if (ids.includes(id)) t.shell = { ...t.shell, status: 'waiting', activityRunStatus: 'waiting', pendingRuntimeRequest: { kind: 'approval' } }
      else if (t.shell.pendingRuntimeRequest) t.shell = { ...t.shell, status: 'completed', activityRunStatus: 'completed', pendingRuntimeRequest: null }
    }
    demo.publish()
    await g.demo().poll()
    await g.wait(1000)
  }

  it('are counted beside the open thread, not counting it, and the menu opens the next one ready to answer', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    expect(g.text('side')).toContain('2 waiting')
    const respond = vi.spyOn(g.demo(), 'respond')
    await g.pick('Open: Migrate billing to v2 API')
    expect(g.screen()).toContain('pnpm db:migrate')
    await g.doubleTap()
    expect(g.text('head')).toContain('Migrate billing')
    expect(g.text('side')).toContain('1 waiting')
    expect(respond).not.toHaveBeenCalled()
  })

  it('open as named in the menu, or not at all', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    const open = g.menuItem('Open: Migrate billing to v2 API')
    await waiting(g, ['d7'])
    await g.wait(10_000) // the alert about it has gone
    await open()
    expect(g.text('status')).toContain('no longer waiting')
    expect(g.text('head')).toContain('Fix flaky checkout')
    expect(g.text('side')).toContain('1 waiting')
  })

  it('do not take over when the app opens, unless you turned that on', async () => {
    const g = await glasses()
    await away(g, 60_000)
    expect(g.text('body')).toContain('Fix flaky checkout')
  })

  it('open by themselves when you come back after a while, but not from a quick look away', async () => {
    const g = await glasses({ settings: openOnAsk })
    // The app opened on it; go back to the list.
    expect(g.screen()).toContain('pnpm db:migrate')
    await g.doubleTap()
    await g.doubleTap()
    await away(g, 5_000)
    expect(g.screen()).not.toContain('pnpm db:migrate')
    await away(g, 60_000)
    expect(g.screen()).toContain('pnpm db:migrate')
  })

  it('open by themselves only just after the app opened, never later', async () => {
    const g = await glasses({ settings: openOnAsk })
    await g.doubleTap()
    await g.doubleTap()
    await waiting(g, [])
    await away(g, 60_000)
    await g.wait(10_000)
    await waiting(g, ['d2'])
    expect(g.screen()).not.toContain('pnpm db:migrate')
  })

  it('ignore a tap in the moment they open', async () => {
    const g = await glasses({ settings: openOnAsk })
    const respond = vi.spyOn(g.demo(), 'respond')
    await g.doubleTap()
    await g.doubleTap()
    await g.system(T.FOREGROUND_EXIT_EVENT)
    await g.wait(60_000)
    await g.system(T.FOREGROUND_ENTER_EVENT)
    await g.tap()
    expect(respond).not.toHaveBeenCalled()
    await g.wait(1000)
    await g.tap()
    expect(respond).toHaveBeenCalledOnce()
  })
})

describe('reading aloud', () => {
  beforeEach(() => { vi.stubGlobal('Audio', FakeAudio) })
  afterEach(() => { speaker.stop(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

  /** The demo with reading aloud on, and what it was asked to say. */
  async function listening(readAloud: Partial<ReadAloudSettings> = {}) {
    const g = await glasses({ settings: { readAloud: { ...DEFAULT_SETTINGS.readAloud, enabled: true, ...readAloud } } })
    const said = vi.spyOn(g.demo(), 'speech').mockImplementation(async () => ({ url: 'http://t3/speech.mp3', rate: 1 }))
    return { g, said, spoken: () => said.mock.calls.map(([text]) => text) }
  }
  /** Plays the current reading to its end. */
  async function finishReading(g: Awaited<ReturnType<typeof glasses>>) {
    const { audio } = speaker as unknown as { audio: FakeAudio }
    audio.end()
    await g.wait(400)
  }
  /** Moves a demo thread's run on, with a new message at its end. */
  async function change(g: Awaited<ReturnType<typeof glasses>>, id: string, status: string, message?: { role: 'user' | 'assistant'; text: string }) {
    const demo = g.demo() as unknown as { threads: Map<string, { shell: object; messages: object[] }>; publish(): void; emit(id: string): void }
    const t = demo.threads.get(id)!
    t.shell = { ...t.shell, status, activityRunStatus: status, pendingRuntimeRequest: null }
    if (message) t.messages = [...t.messages, { id: `new-${t.messages.length}`, streaming: false, createdAt: new Date().toISOString(), ...message }]
    demo.publish()
    demo.emit(id)
    await g.demo().poll()
    await g.wait(3000)
  }

  it('is not offered until it is turned on', async () => {
    const g = await glasses()
    await g.open('Release notes')
    expect(g.menu().join()).not.toMatch(/reply|auto-read|Read this/)
  })

  it('reads the latest reply, pauses and resumes on a tap, and stops on a double tap without leaving', async () => {
    const { g, spoken } = await listening()
    await g.open('Release notes')
    await g.pick('Read latest reply')
    expect(spoken()).toHaveLength(1)
    expect(g.text('status')).toContain('reading aloud')
    await g.tap()
    expect(g.text('status')).toContain('paused')
    await g.tap()
    expect(g.text('status')).toContain('reading aloud')
    await g.doubleTap()
    expect(speaker.busy).toBe(false)
    expect(g.text('head')).toContain('Release notes')
  })

  it('stops from the menu, and when you leave the thread by settling it', async () => {
    const { g } = await listening()
    await g.open('Release notes')
    await g.pick('Read from here')
    await g.pick('Stop reading')
    expect(speaker.busy).toBe(false)
    await g.pick('Read latest reply')
    await g.pick('Settle')
    expect(speaker.busy).toBe(false)
  })

  it('scrolls to the start of a long reply and lights the line being read, until you swipe', async () => {
    const { g } = await listening()
    await change(g, 'd3', 'completed', { role: 'assistant', text: Array.from({ length: 40 }, (_, i) => `Sentence number ${i} of this reply.`).join('\n\n') })
    await g.open('Release notes')
    await g.pick('Read latest reply')
    expect(g.text('selected')).toContain('Sentence number 0 of')
    vi.spyOn(speaker, 'spokenOffset').mockReturnValue(speaker['textLength'] - 5)
    await g.wait(1000)
    expect(g.text('selected')).toContain('Sentence number 39')
    await g.up()
    expect(g.text('selected')).toBe('')
    expect(speaker.busy).toBe(true)
  })

  it('reads from the top of the screen on to the end, through later messages, skipping code', async () => {
    const { g, spoken } = await listening()
    const reply = (name: string) => Array.from({ length: 30 }, (_, i) => `${name} sentence ${i}.`).join('\n\n')
    await change(g, 'd3', 'completed', { role: 'assistant', text: `${reply('First')}\n\n\`\`\`sh\npnpm deploy --now\n\`\`\`\n\nAfter the code.` })
    await change(g, 'd3', 'completed', { role: 'user', text: 'And the second part?' })
    await change(g, 'd3', 'completed', { role: 'assistant', text: reply('Second') })
    await g.open('Release notes')
    while (!g.text('body').includes('First sentence 20.')) await g.up()
    const top = g.text('body').split('\n').find(line => line.trim())!
    await g.pick('Read from here')
    expect(spoken()[0].startsWith(top)).toBe(true)
    expect(spoken()[0]).toMatch(/First sentence 29\.[\s\S]*After the code\.\s+You: And the second part\?\s+Second sentence 0\.[\s\S]*Second sentence 29\.$/)
    expect(spoken()[0]).not.toContain('pnpm deploy')
    expect(g.text('selected').trim()).toBe(top)
    // The screen goes along into the next reply.
    vi.spyOn(speaker, 'spokenOffset').mockReturnValue(spoken()[0].indexOf('Second sentence 12.'))
    await g.wait(1000)
    expect(g.text('selected')).toContain('Second sentence 12.')
  })

  it('says what an approval asks after the reply', async () => {
    const { g, spoken } = await listening()
    await g.open('Migrate billing')
    await g.pick('Read latest reply')
    expect(spoken()[0]).toContain('Approval needed')
  })

  it('reads the options of a question', async () => {
    const { g, spoken } = await listening()
    await g.open('Pick a charting')
    await g.pick('Read latest reply')
    expect(spoken()[0]).toMatch(/Question: .*Options: .*Visx/)
  })

  it('says why it could not read', async () => {
    const { g, said } = await listening()
    said.mockRejectedValue(new Error('Download a voice model'))
    await g.open('Release notes')
    await g.pick('Read latest reply')
    expect(g.text('status')).toContain('Download a voice model')
  })

  it('reads a page made by a thread, and stops when you turn to another', async () => {
    const { g, spoken } = await listening()
    await g.pick(g.fleet.state.settings.threadPages[0].title)
    await g.wait(1000)
    await g.pick('Read this page')
    expect(spoken()[0].length).toBeGreaterThan(10)
    expect(g.text('status')).toContain('reading aloud')
    await g.pick('Dashboard')
    expect(speaker.busy).toBe(false)
  })

  it('turns auto-read on from the menu, and reads the open thread when it finishes', async () => {
    const { g, spoken } = await listening()
    await g.open('Release notes')
    await g.pick('Turn on auto-read')
    expect(readAloudFor(g.fleet.state.settings, 'demo').autoRead).toBe(true)
    await change(g, 'd3', 'running')
    await change(g, 'd3', 'completed', { role: 'assistant', text: 'All shipped.' })
    expect(spoken()).toEqual(['All shipped.'])
  })

  it('does not auto-read an old reply when your own message is the newest', async () => {
    const { g, spoken } = await listening({ autoRead: true })
    await g.open('Release notes')
    await change(g, 'd3', 'running', { role: 'user', text: 'And the docs?' })
    await change(g, 'd3', 'completed')
    expect(spoken()).toEqual([])
  })

  it('reads pinned threads one after the other, by name, when asked to', async () => {
    const { g, spoken } = await listening({ autoRead: true, autoReadScope: 'pinned' })
    vi.spyOn(g.demo(), 'latestReply').mockImplementation(async id => ({ id, role: 'assistant', text: `Reply of ${id}.`, streaming: false, createdAt: '' }) as never)
    for (const id of ['d1', 'd3']) await change(g, id, 'running')
    await change(g, 'd3', 'completed')
    await change(g, 'd1', 'failed')
    expect(spoken()).toHaveLength(1)
    expect(spoken()[0]).toContain('Release notes')
    await finishReading(g)
    expect(spoken()).toHaveLength(2)
    expect(spoken()[1]).toMatch(/Fix flaky checkout[\s\S]*The run failed\./)
  })

  it('leaves other threads alone when only the open one is read', async () => {
    const { g, spoken } = await listening({ autoRead: true })
    await change(g, 'd3', 'running')
    await change(g, 'd3', 'completed', { role: 'assistant', text: 'Done.' })
    expect(spoken()).toEqual([])
  })

  it('opens a row on a tap while a pinned reply is read, and pauses in the thread', async () => {
    const { g } = await listening({ autoRead: true, autoReadScope: 'pinned' })
    vi.spyOn(g.demo(), 'latestReply').mockImplementation(async id => ({ id, role: 'assistant', text: `Reply of ${id}.`, streaming: false, createdAt: '' }) as never)
    await change(g, 'd3', 'running')
    await change(g, 'd3', 'completed')
    await g.open('Fix flaky checkout')
    expect(g.screen()).toContain('CI on main')
    expect(speaker.state).toBe('playing')
    await g.tap()
    expect(speaker.state).toBe('paused')
  })

  it('opens the approval it has just read out on a tap', async () => {
    const { g } = await listening()
    await g.open('Migrate billing')
    await g.pick('Read latest reply')
    expect(g.text('status')).toContain('tap: answer')
    await g.tap()
    expect(g.screen()).toContain('Allow')
  })

  it('keeps New page by voice in the menu of a page, however many pages there are', async () => {
    const { g } = await listening()
    const extra = ['a', 'b'].map(x => ({ id: `thread:demo:x${x}` as const, machineId: 'demo', threadId: `x${x}`, title: `Extra ${x}`, updates: 'manual' as const }))
    const { threadPages, pages } = g.fleet.state.settings
    await g.fleet.updateSettings({ threadPages: [...threadPages, ...extra], pages: [...pages, ...extra.map(p => p.id)] })
    await g.pick('PRs & deploys')
    expect(g.menu()).toEqual(expect.arrayContaining(['Read this page', 'New page by voice']))
  })

  it('auto-reads each reply once, after a flicker or when it was read by hand', async () => {
    const { g, spoken } = await listening({ autoRead: true })
    await g.open('Release notes')
    await change(g, 'd3', 'running', { role: 'assistant', text: 'All shipped.' })
    await g.pick('Read latest reply')
    await finishReading(g)
    await change(g, 'd3', 'completed')
    await change(g, 'd3', 'running')
    await change(g, 'd3', 'completed')
    expect(spoken()).toEqual(['All shipped.'])
  })

  it('queues the reply of a pinned thread once, however often its run flickers', async () => {
    const { g, spoken } = await listening({ autoRead: true, autoReadScope: 'pinned' })
    vi.spyOn(g.demo(), 'latestReply').mockImplementation(async id => ({ id, role: 'assistant', text: `Reply of ${id}.`, streaming: false, createdAt: '' }) as never)
    for (let i = 0; i < 3; i++) { await change(g, 'd3', 'running'); await change(g, 'd3', 'completed') }
    for (let i = 0; i < 3; i++) await finishReading(g)
    expect(spoken()).toHaveLength(1)
  })
})

describe('glasses that miss an update', () => {
  type Upgrade = { containerName?: string; content?: string }

  it('sends a refused text again, so the screen does not stay on the old one', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    const before = g.text('body')
    const draw = g.bridge.textContainerUpgrade
    let refused = false
    g.bridge.textContainerUpgrade = async (box: Upgrade) => {
      if (refused || box.containerName !== 'body') return draw(box)
      refused = true
      return false
    }
    await g.up()
    expect(refused).toBe(true)
    await g.wait(1_000)
    expect(g.text('body')).not.toBe(before)
  })

  it('draws the page again when a text keeps being refused', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    const before = g.text('body')
    const draw = g.bridge.textContainerUpgrade
    g.bridge.textContainerUpgrade = async (box: Upgrade) => (box.containerName === 'body' ? false : draw(box))
    await g.up()
    await g.wait(5_000)
    expect(g.text('body')).not.toBe(before)
  })

  it('does not keep redrawing on an app that never says a text was shown', async () => {
    const g = await glasses()
    const draw = g.bridge.textContainerUpgrade
    g.bridge.textContainerUpgrade = async (box: Upgrade) => { await draw(box); return false }
    await g.open('Fix flaky checkout')
    await g.up()
    const rebuild = vi.spyOn(g.bridge, 'rebuildPageContainer')
    await g.wait(10_000)
    expect(rebuild).not.toHaveBeenCalled()
  })

  it('goes on drawing after a call to the glasses that never answers', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    const before = g.text('body')
    const draw = g.bridge.textContainerUpgrade
    let hung = false
    g.bridge.textContainerUpgrade = (box: Upgrade) => {
      if (hung || box.containerName !== 'body') return draw(box)
      hung = true
      return new Promise<never>(() => {})
    }
    await g.up()
    await g.wait(10_000)
    expect(hung).toBe(true)
    expect(g.text('body')).not.toBe(before)
  })

  it('draws a page again when the first try never answers or fails', async () => {
    const g = await glasses()
    await g.choose('Fix flaky checkout')
    const draw = g.bridge.rebuildPageContainer
    const fails = [() => new Promise<never>(() => {}), async () => { throw new Error('lost') }]
    g.bridge.rebuildPageContainer = page => (fails.shift() ?? (() => draw(page)))()
    await g.tap()
    expect(g.text('head')).not.toContain('Fix flaky checkout')
    await g.wait(12_000)
    expect(g.text('head')).toContain('Fix flaky checkout')
    expect(g.menu()).toContain('Stop')
  })
})

describe('a slow link to the glasses', () => {
  it('opens the microphone without drawing the page again', async () => {
    const g = await glasses()
    await g.open('Fix flaky checkout')
    const rebuild = vi.spyOn(g.bridge, 'rebuildPageContainer')
    await g.press()
    await g.speak()
    expect(g.text('status')).toContain('REC')
    expect(rebuild).not.toHaveBeenCalled()
    // Something else takes the screen: the recording waits, and the menu offers what to do with it.
    await g.system(T.FOREGROUND_EXIT_EVENT)
    expect(g.menu().slice(0, 2)).toEqual(['Send recording', 'Discard recording'])
  })

  it('sends the text of every swipe before the scrollbar', async () => {
    const g = await glasses()
    const { threads } = g.demo() as unknown as { threads: Map<string, { messages: object[] }> }
    const text = Array.from({ length: 12 }, (_, i) => `Line ${i}`).join('\n')
    threads.get('d3')!.messages = [{ id: 'long', role: 'assistant', streaming: false, createdAt: new Date().toISOString(), text }]
    await g.open('Release notes')
    const draw = g.bridge.textContainerUpgrade
    const sent: string[] = []
    g.bridge.textContainerUpgrade = async box => {
      sent.push(box.containerName!)
      await new Promise(resolve => setTimeout(resolve, 500))
      return draw(box)
    }
    const swipe = { textEvent: { eventType: T.SCROLL_TOP_EVENT } } as EvenHubEvent
    for (let i = 0; i < 3; i++) { g.now(swipe); await g.wait(300) }
    await g.wait(5_000)
    expect(sent.lastIndexOf('body')).toBeLessThan(sent.indexOf('thumb'))
    expect(sent.filter(name => name === 'thumb')).toHaveLength(1)
  })
})

describe('a page the glasses refuse', () => {
  /** Glasses that refuse every page `bad` says, and count the refusals. */
  async function picky(bad: (page: { menuObject?: { menuItems?: { itemName?: string }[] }; textObject?: { content?: string }[] }) => boolean) {
    const g = await glasses()
    const rebuild = g.bridge.rebuildPageContainer
    let refusals = 0
    g.bridge.rebuildPageContainer = async page => {
      if (bad(page as never)) { refusals++; return false }
      return rebuild(page)
    }
    return { g, refusals: () => refusals }
  }

  it('is drawn without its menu, so the thread still opens and scrolls', async () => {
    const { g, refusals } = await picky(page => !!page.menuObject)
    await g.open('Fix flaky checkout')
    await g.wait(6_000)
    expect(refusals()).toBe(4) // twice for the list, twice for the thread
    expect(g.text('body')).not.toContain('Loading')
    expect(g.text('head')).toContain('Fix flaky checkout')
    await g.wait(10_000)
    expect(refusals()).toBe(4)
  })

  it('is drawn empty and then filled in when a text is what they refuse', async () => {
    const { g, refusals } = await picky(page => !!page.textObject?.some(box => box.content?.includes('Fix flaky checkout')))
    await g.open('Fix flaky checkout')
    await g.wait(8_000)
    expect(refusals()).toBe(6) // three for the list, which names it too, and three for the thread
    expect(g.text('head')).toContain('Fix flaky checkout')
  })

  it('gets its menu back once the glasses take the whole page again', async () => {
    let refuse = true
    const { g, refusals } = await picky(page => refuse && !!page.menuObject)
    await g.open('Fix flaky checkout')
    await g.wait(6_000)
    expect(g.menu()).toEqual([])
    refuse = false
    await g.wait(61_000)
    expect(refusals()).toBe(4)
    expect(g.menu()).toContain('Record hands-free')
  })

  it('tries the whole page again less and less often while it is still refused', async () => {
    const { g, refusals } = await picky(page => !!page.menuObject)
    await g.open('Fix flaky checkout')
    await g.wait(6_000)
    expect(refusals()).toBe(4)
    await g.wait(61_000)
    expect(refusals()).toBe(5) // one try after a minute, straight back to the page without its menu
    await g.wait(61_000)
    expect(refusals()).toBe(5) // the next waits two minutes
    await g.wait(60_000)
    expect(refusals()).toBe(6)
    expect(g.text('head')).toContain('Fix flaky checkout')
  })

  it('does not try the whole page again while you hold to talk', async () => {
    const { g, refusals } = await picky(page => !!page.menuObject)
    await g.open('Fix flaky checkout')
    await g.wait(6_000)
    await g.press()
    await g.speak()
    await g.wait(61_000)
    expect(refusals()).toBe(4)
  })

  it('is drawn without its pictures when they are what the glasses refuse', async () => {
    const { g, refusals } = await picky(page => !!(page as { imageObject?: unknown[] }).imageObject?.length)
    const picture = vi.spyOn(g.bridge, 'updateImageRawData')
    await g.pick('Dashboard')
    await g.wait(8_000)
    expect(g.screen()).not.toContain('New thread')
    const refused = refusals()
    await g.wait(10_000)
    expect(refusals()).toBe(refused)
    expect(picture).not.toHaveBeenCalled()
  })

  it('keeps its menu after one refusal', async () => {
    let left = 1
    const { g } = await picky(() => left-- > 0)
    await g.open('Fix flaky checkout')
    await g.wait(4_000)
    expect(g.menu()).toContain('Record hands-free')
  })
})

it('goes on drawing when a picture never gets an answer', async () => {
  const g = await glasses()
  await g.open('Fix flaky checkout')
  g.bridge.updateImageRawData = () => new Promise(() => {})
  await g.doubleTap()
  await g.wait(10_000)
  await g.open('Release notes')
  await g.wait(10_000)
  expect(g.text('head')).toContain('Release notes')
})
