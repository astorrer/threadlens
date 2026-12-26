import type { Net } from './net'
import { DEFAULT_SETTINGS, loadSettings, newThreadFor, normalizePages, projectOn, pagePrompt, readAloudFor, saveSettings, UPDATE_RULE, threadPageId, sameModel, type FavoriteModel, type NewThreadDefaults, type NewThreadSettings, type Page, type PageUpdates, type ReadAloudSettings, type ThreadPage } from './settings'
import { CANDIDATE_ORIGINS } from './config'
import { diagnose, type DiagStep } from './t3/diagnose'
import { exchangePairing, fetchConnectOrigin, fetchDescriptor, findServer, sessionIdForRemoval, type Descriptor } from './t3/http'
import { canOperate } from './t3/launch'
import { askingFirst } from './t3/pinned'
import { DEMO_ID, DEMO_PAGE_THREAD, DemoMachine } from './t3/demo'
import { Machine, type LinkState, type MachineRecord } from './t3/machine'
import { parsePairing, permissionsOf, type PairPermissions } from './t3/pairing'
import { linkDetails, linkOrigins, linkProblem, linkWarning, pairClient, unsupportedText } from './t3/peerLinks'
import { pairRoutes, routeName } from './t3/routes'
import { sessionExpired, type Store } from './t3/session'
import type { PinnedThread } from './t3/types'
import { NOTIFY_PREFS_STORAGE, WIDGET_KEY_STORAGE } from './bridge/widget'

export interface MachineView {
  id: string
  label: string
  host: string
  route?: string
  automatic?: boolean
  link: LinkState
  error: string | null
  canOperate: boolean
  threadCount: number
  /** Turned off: paired but not connected, so its threads and stats are left out everywhere. */
  off: boolean
}

/** A machine linked in T3 to a paired one, that this phone has not paired yet. */
export interface LinkedMachine {
  id: string
  label: string
  /** The paired machine it is linked to, which hands out its pairing code. */
  viaId: string
  viaLabel: string
  /** Why it can't be added from here, before asking T3. */
  problem?: string
  /** Why the last try to add it failed. It can be tried again. */
  error?: string
  /** Its access and whether it answers, when the pairing may read them, e.g. "Full access · Online". */
  details?: string
  /** Why it may not work now, though it can be tried, e.g. offline. */
  warning?: string
  adding: boolean
}

export interface ConnectOffer { id: string; label: string; origin: string; permissions: PairPermissions }

export interface FoundMachine {
  origin: string
  label: string
  os: string
}

export type Phase = 'loading' | 'unpaired' | 'ready'

export interface FleetState {
  phase: Phase
  /** Machines that are on. Off machines are only in `offMachines`, so nothing else has to filter them. */
  machines: MachineView[]
  offMachines: MachineView[]
  defaultMachineId: string | null
  threads: PinnedThread[]
  /** Open threads that are not pinned, newest first, across every machine. */
  others: PinnedThread[]
  /** Machines linked in T3 to the paired ones, not paired here yet. */
  linked: LinkedMachine[]
  settings: NewThreadSettings
  notice: string | null
}

type Listener = (state: FleetState) => void
/** The glasses screen, if one is connected. Returns false when it is busy (recording, sending). */
export type OpenHandler = (machineId: string, threadId: string) => boolean | Promise<boolean>

const MACHINES_KEY = 't3g2.machines'
const DEFAULT_KEY = 't3g2.defaultMachine'
const DEMO_KEY = 't3g2.demo'

/** Every paired T3 server, merged into one pinned list, plus the defaults for starting new threads. */
export class Fleet {
  state: FleetState = { phase: 'loading', machines: [], offMachines: [], defaultMachineId: null, threads: [], others: [], linked: [], settings: DEFAULT_SETTINGS, notice: null }
  private machines = new Map<string, Machine>()
  /** Paired machines that are turned off. They are not started. */
  private offRecords = new Map<string, MachineRecord>()
  private listeners = new Set<Listener>()
  private openHandler: OpenHandler | null = null
  private flush: ReturnType<typeof setTimeout> | undefined
  /** Why adding a linked machine last failed, by its environment ID. */
  private linkErrors = new Map<string, string>()
  private linkAdding = new Set<string>()

  constructor(
    private readonly net: Net,
    private readonly store: Store,
    private readonly clientLabel: string,
  ) {}

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Registered by the glasses UI so the phone page can send a thread to it. */
  setOpenHandler(handler: OpenHandler | null) { this.openHandler = handler }

  /** Open a thread on the glasses. `no-glasses` when none are connected, `busy` mid-recording. */
  async openOnGlasses(machineId: string, threadId: string): Promise<'ok' | 'busy' | 'no-glasses'> {
    if (!this.openHandler) return 'no-glasses'
    return (await this.openHandler(machineId, threadId)) ? 'ok' : 'busy'
  }

  machine(id: string | null | undefined): Machine | undefined {
    return id ? this.machines.get(id) : undefined
  }

  get defaultMachine(): Machine | undefined {
    return this.machine(this.state.defaultMachineId) ?? this.machines.values().next().value
  }

  async init() {
    const settings = await loadSettings(this.store)
    void this.syncNotifyPrefs(settings)
    let records: MachineRecord[]
    try { records = JSON.parse((await this.store.get(MACHINES_KEY)) ?? '[]') } catch { records = [] }
    for (const record of records) {
      if (record.alternate && sessionExpired(record.alternate)) delete record.alternate
      if (record.alternate && sessionExpired(record.session)) {
        record.session = record.alternate
        delete record.alternate
      }
    }
    const expired = records.filter(r => sessionExpired(r.session))
    records = records.filter(r => !sessionExpired(r.session))
    const defaultMachineId = await this.store.get(DEFAULT_KEY)
    this.state = { ...this.state, settings, defaultMachineId, notice: expired.length ? `${expired.map(r => r.label).join(', ')}: session expired. Pair again.` : null }
    for (const record of records) {
      if (record.off) this.offRecords.set(record.id, record)
      else this.attach(record)
    }
    const demo = await this.store.get(DEMO_KEY)
    if (demo) this.attachDemo(demo === 'showcase')
    if (expired.length) await this.persist()
    this.recompute(true)
    void this.upgradeRoutes()
    setInterval(() => void this.upgradeRoutes(), 60_000)
    // Snoozes end on the clock, not on a server event; re-evaluate the list so woken threads reappear.
    setInterval(() => this.recompute(), 30_000)
  }

  /**
   * The Even app can open secure sockets to https hosts but not reliably to plain-http addresses, and
   * sending needs a socket. If a machine we reach over http is also reachable over https, move to that.
   * The same session works on either route, so nobody has to pair again.
   */
  async upgradeRoutes() {
    const secure = CANDIDATE_ORIGINS.filter(origin => origin.startsWith('https:'))
    if (!secure.length) return
    for (const machine of [...this.machines.values()]) {
      if (machine.session.origin.startsWith('https:')) continue
      for (const origin of secure) {
        const descriptor = await fetchDescriptor(this.net, origin, 4_000).catch(() => null)
        if (descriptor?.environmentId !== machine.id) continue
        machine.stop()
        this.attach({ ...machine.record, session: { ...machine.session, origin } })
        await this.persist()
        this.recompute(true)
        break
      }
    }
  }

  diagnose(id: string): Promise<DiagStep[]> {
    const machine = this.machines.get(id)
    return machine ? diagnose(this.net, machine.session) : Promise.resolve([])
  }

  private attach(record: MachineRecord) {
    this.machines.get(record.id)?.stop()
    const machine = new Machine(this.net, record, () => this.recompute(), id => {
      if (this.machines.get(id) === machine) void this.authLost(id)
    }, () => { void this.persist(); this.recompute(true) })
    this.machines.set(record.id, machine)
    machine.start()
  }

  private attachDemo(showcase = false) {
    this.machines.get(DEMO_ID)?.stop()
    const demo = new DemoMachine(this.net, () => this.recompute(), showcase)
    this.machines.set(DEMO_ID, demo)
    demo.start()
  }

  /** Sample threads that work without a server. Remembered across launches until removed. */
  async startDemo(showcase = false) {
    this.attachDemo(showcase)
    if (!this.state.defaultMachineId || !this.machines.has(this.state.defaultMachineId)) this.state = { ...this.state, defaultMachineId: DEMO_ID }
    await this.store.set(DEMO_KEY, showcase ? 'showcase' : '1')
    // The demo comes with one page made by a thread, so that feature can be tried without a server.
    const page = { id: threadPageId(DEMO_ID, DEMO_PAGE_THREAD), machineId: DEMO_ID, threadId: DEMO_PAGE_THREAD, title: 'PRs & deploys', updates: 'timer' as const }
    const { threadPages, pages } = this.state.settings
    if (!threadPages.some(p => p.id === page.id)) await this.updateSettings({ threadPages: [...threadPages, page], pages: [...pages, page.id] })
    await this.persist()
    this.recompute(true)
  }

  get demoActive() { return this.machines.has(DEMO_ID) }

  /** Pairs a machine. With `expectedEnvironmentId`, refuses (before spending the code) a server that is another machine. */
  async pair(host: string, code: string, permissions?: PairPermissions, expectedEnvironmentId?: string) {
    const target = parsePairing(host, code)
    const descriptor = await findServer(this.net, target.origin)
    if (expectedEnvironmentId && descriptor.environmentId !== expectedEnvironmentId) {
      throw new Error(`${new URL(target.origin).host} is another machine (${descriptor.label}), not the one linked.`)
    }
    const session = await exchangePairing(this.net, target, this.clientLabel, permissions)
    const id = descriptor.environmentId
    const previous = this.machines.get(id)?.record ?? this.offRecords.get(id)
    const record: MachineRecord = { id, label: descriptor.label, ...pairRoutes(session, previous) }
    this.offRecords.delete(record.id)
    this.attach(record)
    // Cache the non-secret ID while online so unpairing also works offline.
    void sessionIdForRemoval(this.net, session).then(sessionId => {
      const current = this.machines.get(id)?.record ?? this.offRecords.get(id)
      if (!sessionId || (current?.session !== session && current?.alternate !== session)) return
      session.sessionId = sessionId
      return this.persist()
    }).catch(() => {})
    if (!this.state.defaultMachineId || this.state.defaultMachineId === DEMO_ID) this.state = { ...this.state, defaultMachineId: record.id }
    this.state = { ...this.state, notice: null }
    await this.persist()
    this.recompute(true)
  }

  /** Looks for unpaired T3 servers at the given origins. Unreachable ones are simply absent. */
  async discover(origins: string[]): Promise<FoundMachine[]> {
    const probed = await Promise.all(origins.map(async origin => {
      try { return { origin, descriptor: await fetchDescriptor(this.net, origin, 4_000) as Descriptor } } catch { return null }
    }))
    const seen = new Set<string>()
    const found: FoundMachine[] = []
    for (const hit of probed) {
      if (!hit || this.machines.has(hit.descriptor.environmentId) || this.offRecords.has(hit.descriptor.environmentId) || seen.has(hit.descriptor.environmentId)) continue
      seen.add(hit.descriptor.environmentId)
      found.push({ origin: hit.origin, label: hit.descriptor.label, os: hit.descriptor.platform?.os ?? '' })
    }
    return found
  }

  /**
   * Pairs a machine linked in T3 to a paired one: that machine asks T3 for a one-time pairing code, which
   * is then paired like a code typed by hand, at the linked machine's own address and with the same access.
   * With both a Tailscale and a T3 Connect address, a second code pairs the other one, as its other route.
   */
  async addLinked(id: string) {
    const link = this.state.linked.find(l => l.id === id)
    const via = link && this.machines.get(link.viaId)
    if (!link || !via || this.linkAdding.has(id)) return
    this.linkAdding.add(id)
    this.linkErrors.delete(id)
    this.recompute(true)
    try {
      const result = await pairClient(this.net, via.session, id)
      if (result.type !== 'credential') throw new Error(unsupportedText(result.reason, result.label || link.label, via.record.label))
      const [origin, other] = linkOrigins(result.urls)
      if (!origin) throw new Error(`${link.label} has no Tailscale (.ts.net) or T3 Connect address, and Even Hub allows only those.`)
      // The same access as the machine it came through, but not the right to pair further machines.
      const permissions = { ...permissionsOf(via.session.scope), linked: false }
      await this.pair(origin, result.credential, permissions, id)
      if (other) await this.addLinkedRoute(via, id, link.label, other, permissions)
    } catch (error) {
      this.linkErrors.set(id, error instanceof Error ? error.message : String(error))
    } finally {
      this.linkAdding.delete(id)
      this.recompute(true)
    }
  }

  /** Pairs the second address of a linked machine just added. If that fails, the first stays, and the notice says so. */
  private async addLinkedRoute(via: Machine, id: string, label: string, origin: string, permissions: PairPermissions) {
    const route = routeName(origin)
    try {
      const result = await pairClient(this.net, via.session, id)
      if (result.type !== 'credential') throw new Error(unsupportedText(result.reason, result.label || label, via.record.label))
      await this.pair(origin, result.credential, permissions, id)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      const paired = this.machines.get(id)?.session.origin
      const first = (paired && routeName(paired)) || 'its first address'
      this.state = { ...this.state, notice: `${label} is paired over ${first}, but its ${route} address couldn't be added: ${why} Add it under Add a machine or another address.` }
    }
  }

  /** Adds every linked machine that can be added from here, one after another. */
  async addAllLinked() {
    for (const link of this.state.linked.filter(l => !l.problem)) await this.addLinked(link.id)
  }

  private linkedMachines(): LinkedMachine[] {
    const paired = new Set([...this.machines.keys(), ...this.offRecords.keys()])
    const found = new Map<string, LinkedMachine>()
    for (const machine of this.machines.values()) {
      for (const link of machine.peerLinks) {
        if (paired.has(link.environmentId)) continue
        const problem = linkProblem(link, { label: machine.record.label, scope: machine.session.scope })
        const known = found.get(link.environmentId)
        // Through a machine that can add it, when several know it.
        if (known && (!known.problem || problem)) continue
        found.set(link.environmentId, {
          id: link.environmentId, label: link.label, viaId: machine.id, viaLabel: machine.record.label, problem, adding: false,
          details: linkDetails(link), warning: problem ? undefined : linkWarning(link, { label: machine.record.label }),
        })
      }
    }
    return [...found.values()].map(l => ({
      ...l, error: this.linkErrors.get(l.id), adding: this.linkAdding.has(l.id),
    }))
  }

  /** Machines paired over Tailscale whose T3 Connect address could be added as a fallback, with the access to ask for. */
  async connectOffers(): Promise<ConnectOffer[]> {
    const offers = await Promise.all([...this.machines.values()].map(async ({ id, record }) => {
      if (id === DEMO_ID || record.alternate || routeName(record.session.origin) !== 'Tailscale') return null
      const origin = await fetchConnectOrigin(this.net, record.session)
      return origin ? { id, label: record.label, origin, permissions: permissionsOf(record.session.scope) } : null
    }))
    return offers.filter(o => o !== null)
  }

  async remove(id: string) {
    const record = this.machines.get(id)?.record ?? this.offRecords.get(id)
    if (record && id !== DEMO_ID) {
      const sessions = record.alternate ? [record.session, record.alternate] : [record.session]
      const commands = sessions.map(s => s.sessionId ? 't3 auth session revoke ' + s.sessionId : null)
      if (commands.includes(null)) commands.push('t3 auth session list')
      this.state = { ...this.state, notice: [
        'Removed from this phone. Revoke access on ' + record.label + ' using the commands below.',
        ...commands.filter(Boolean),
        ...(commands.includes(null) ? ['Find any remaining Thread Lens sessions and run t3 auth session revoke <session-id> for each.'] : []),
      ].join('\n') }
    }
    if (id === DEMO_ID) await this.store.remove(DEMO_KEY)
    this.machines.get(id)?.stop()
    this.machines.delete(id)
    this.offRecords.delete(id)
    if (this.state.defaultMachineId === id) this.state = { ...this.state, defaultMachineId: this.machines.keys().next().value ?? null }
    await this.persist()
    this.recompute(true)
  }

  /**
   * Turns a paired machine off or on without forgetting it. Off, it is disconnected and its threads,
   * stats and alerts are left out everywhere. The default machine for new threads moves if needed.
   */
  async setMachineOn(id: string, on: boolean) {
    if (on) {
      const record = this.offRecords.get(id)
      if (!record) return
      this.offRecords.delete(id)
      const { off: _off, ...rest } = record
      this.attach(rest)
    } else {
      const machine = this.machines.get(id)
      if (!machine || id === DEMO_ID) return
      machine.stop()
      this.machines.delete(id)
      this.offRecords.set(id, { ...machine.record, off: true })
    }
    // Keep the chosen default when it is on; otherwise fall back to the first machine that is.
    const keep = this.state.defaultMachineId
    if (!keep || !this.machines.has(keep)) {
      const first = this.machines.keys().next().value
      if (first) this.state = { ...this.state, defaultMachineId: first }
    }
    await this.persist()
    this.recompute(true)
  }

  private async authLost(id: string) {
    const label = this.machines.get(id)?.record.label ?? 'A server'
    await this.remove(id)
    this.state = { ...this.state, notice: `${label} rejected this device. Pair it again.` }
    this.recompute(true)
  }

  /**
   * The pop-up choices, where the widget reads them: the Even app sends them to the bridge with its
   * next widget request (it re-sends when they change), so the bridge knows what to notify about.
   */
  private async syncNotifyPrefs(settings: NewThreadSettings) {
    const prefs = JSON.stringify({ ...settings.notify, budget: settings.dailyBudget, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
    if ((await this.store.get(NOTIFY_PREFS_STORAGE)) !== prefs) await this.store.set(NOTIFY_PREFS_STORAGE, prefs)
  }

  /** The key the G2 Dashboard widget sends to the bridge. Kept as its own storage entry, which the widget reads. */
  widgetKey(): Promise<string> {
    return this.store.get(WIDGET_KEY_STORAGE).then(v => v ?? '')
  }

  async setWidgetKey(key: string) {
    await this.store.set(WIDGET_KEY_STORAGE, key.trim())
  }

  async setDefaultMachine(id: string) {
    this.state = { ...this.state, defaultMachineId: id }
    await this.store.set(DEFAULT_KEY, id)
    this.recompute(true)
  }

  /** Shows or hides a page on the glasses. The last page cannot be hidden. */
  async setPageEnabled(page: Page, on: boolean) {
    const { pages, threadPages, startPage } = this.state.settings
    const next = normalizePages(on ? [...pages, page] : pages.filter(p => p !== page), threadPages)
    if (!on && next.length === pages.length) return // it was the only one
    await this.updateSettings({ pages: next, startPage: next.includes(startPage) ? startPage : next[0] })
  }

  /** Makes a thread into a glasses page, telling it how to write one. */
  async adoptPage(machineId: string, threadId: string, updates: PageUpdates = 'timer') {
    const machine = this.machines.get(machineId)
    const thread = machine?.thread(threadId)
    if (!machine || !thread) throw new Error('That thread is no longer available.')
    await machine.sendText(thread, `${pagePrompt(updates)} keep showing what this thread is about.`)
    await this.addPage({ id: threadPageId(machineId, threadId), machineId, threadId, title: thread.title, updates })
  }

  /** Starts a thread that builds a page from a description. */
  async makePage(description: string, updates: PageUpdates = 'timer') {
    const machine = this.defaultMachine
    if (!machine) throw new Error('No T3 machine paired.')
    const title = `Glasses page: ${description.slice(0, 40)}`
    const base = newThreadFor(this.state.settings, machine.id)
    const settings = { ...base, projectId: projectOn(base.projectId, machine.projects()) }
    const threadId = await machine.launch({ settings, title, text: `${pagePrompt(updates)}\n\n${description}` })
    await this.addPage({ id: threadPageId(machine.id, threadId), machineId: machine.id, threadId, title: description.slice(0, 24), updates })
  }

  private async addPage(page: ThreadPage) {
    const { threadPages, pages } = this.state.settings
    if (threadPages.some(p => p.id === page.id)) return
    await this.updateSettings({ threadPages: [...threadPages, page], pages: [...pages, page.id] })
  }

  async removePage(id: Page) {
    const { threadPages, pages, startPage } = this.state.settings
    const nextPages = normalizePages(pages.filter(p => p !== id), threadPages.filter(p => p.id !== id))
    await this.updateSettings({
      threadPages: threadPages.filter(p => p.id !== id),
      pages: nextPages,
      startPage: nextPages.includes(startPage) ? startPage : nextPages[0],
    })
  }

  /** Changes how a page keeps itself current, and tells the thread behind it. */
  async setPageUpdates(id: Page, updates: PageUpdates) {
    const page = this.state.settings.threadPages.find(p => p.id === id)
    if (!page || page.updates === updates) return
    await this.updateSettings({ threadPages: this.state.settings.threadPages.map(p => (p.id === id ? { ...p, updates } : p)) })
    const machine = this.machines.get(page.machineId)
    const thread = machine?.thread(page.threadId)
    if (machine && thread) await machine.sendText(thread, `Change how this page updates. ${UPDATE_RULE[updates]} Replace any earlier schedule or webhook for this page, then reply with the whole page.`).catch(() => undefined)
  }

  async renamePage(id: Page, title: string) {
    await this.updateSettings({ threadPages: this.state.settings.threadPages.map(p => (p.id === id ? { ...p, title } : p)) })
  }

  async updateSettings(patch: Partial<NewThreadSettings>) {
    const settings = { ...this.state.settings, ...patch }
    this.state = { ...this.state, settings }
    await saveSettings(this.store, settings)
    await this.syncNotifyPrefs(settings)
    this.recompute(true)
  }

  /** Changes one machine's read-aloud setup; it becomes that machine's own from then on. */
  async updateReadAloud(machineId: string, patch: Partial<ReadAloudSettings>) {
    const settings = this.state.settings
    const own = { ...readAloudFor(settings, machineId), ...patch }
    await this.updateSettings({ readAloudByMachine: { ...settings.readAloudByMachine, [machineId]: own } })
  }

  /** Changes one machine's defaults for new threads; they become that machine's own from then on. */
  async updateNewThread(machineId: string, patch: Partial<NewThreadDefaults>) {
    const settings = this.state.settings
    const { projectId, instanceId, model, runtimeMode } = newThreadFor(settings, machineId)
    // Not another machine's project: only one this machine has.
    const own = { projectId: projectOn(projectId, this.machines.get(machineId)?.projects() ?? []), instanceId, model, runtimeMode, ...patch }
    await this.updateSettings({ newThreadByMachine: { ...settings.newThreadByMachine, [machineId]: own } })
  }

  /** Stars a model on one machine, or takes its star away. */
  async toggleFavoriteModel(machineId: string, favorite: FavoriteModel) {
    const all = this.state.settings.favoriteModels
    const list = all[machineId] ?? []
    const next = list.some(f => sameModel(f, favorite)) ? list.filter(f => !sameModel(f, favorite)) : [...list, favorite]
    await this.updateSettings({ favoriteModels: { ...all, [machineId]: next } })
  }

  /** Whether any machine reads aloud: then the phone needs its sound turned on. */
  get readsAloud(): boolean {
    const ids = [...this.machines.keys()]
    return ids.some(id => readAloudFor(this.state.settings, id).enabled)
  }

  private async persist() {
    const on = [...this.machines.values()].filter(m => m.id !== DEMO_ID).map(m => m.record)
    await this.store.set(MACHINES_KEY, JSON.stringify([...on, ...this.offRecords.values()]))
    if (this.state.defaultMachineId) await this.store.set(DEFAULT_KEY, this.state.defaultMachineId)
    else await this.store.remove(DEFAULT_KEY)
  }

  /** Coalesces bursts of stream events so the glasses are not redrawn faster than BLE can follow. */
  private recompute(immediate = false) {
    const run = () => {
      this.flush = undefined
      const machines = [...this.machines.values()]
      const threads = askingFirst(machines.flatMap(m => m.pinned()))
      const pageThreads = new Set(this.state.settings.threadPages.map(p => p.id))
      const others = machines.flatMap(m => m.others()).filter(t => !pageThreads.has(threadPageId(t.machineId, t.id))).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      this.state = {
        ...this.state,
        phase: this.state.phase === 'loading' && !immediate ? 'loading' : machines.length || this.offRecords.size ? 'ready' : 'unpaired',
        threads,
        others,
        linked: this.linkedMachines(),
        machines: machines.map(m => ({
          id: m.id, label: m.record.label, host: new URL(m.session.origin).host, link: m.link, error: m.error,
          route: routeName(m.session.origin), automatic: !!m.record.alternate,
          canOperate: canOperate(m.session), threadCount: m.pinned().length, off: false,
        })),
        offMachines: [...this.offRecords.values()].map(r => ({
          id: r.id, label: r.label, host: new URL(r.session.origin).host, link: 'connecting' as const, error: null,
          canOperate: canOperate(r.session), threadCount: 0, off: true,
        })),
      }
      for (const listener of this.listeners) listener(this.state)
    }
    if (immediate) { clearTimeout(this.flush); run(); return }
    this.flush ??= setTimeout(run, 150)
  }
}
