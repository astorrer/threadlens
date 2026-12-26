import { describe, expect, it, vi } from 'vitest'
import { Fleet } from './fleet'
import { DEFAULT_SETTINGS, newThreadFor, normalizeSettings, projectOn } from './settings'
import type { Store } from './t3/session'
import { network, NOW, t3Server } from '../test/t3Server'

const memory = (): Store => {
  const data = new Map<string, string>()
  return { get: async k => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async k => void data.delete(k) }
}
const net = { fetch: () => { throw new Error('no network') }, WebSocket: class {}, inEven: false } as never

describe('Fleet.openOnGlasses', () => {
  it('says so when no glasses are connected', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('no-glasses')
  })
  it('hands the thread to the glasses', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    const seen: Array<[string, string]> = []
    fleet.setOpenHandler((machineId, threadId) => { seen.push([machineId, threadId]); return true })
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('ok')
    expect(seen).toEqual([['demo', 'd1']])
  })
  it('reports busy when the glasses are mid-recording', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    fleet.setOpenHandler(async () => false)
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('busy')
  })
  it('stops handing threads over once the glasses disconnect', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    fleet.setOpenHandler(() => true)
    fleet.setOpenHandler(null)
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('no-glasses')
  })
})

describe('Fleet.setMachineOn', () => {
  const record = (id: string, off?: boolean) => ({
    id, label: id, ...(off ? { off } : {}),
    session: { origin: `https://${id}.test`, accessToken: 't', expiresAt: Date.now() + 86_400_000, scope: 'orchestration:read' },
  })
  const saved = async (store: Store) => JSON.parse((await store.get('t3g2.machines')) ?? '[]') as Array<{ id: string; off?: boolean }>

  it('keeps an off machine paired but out of the machine list, and back on again', async () => {
    vi.useFakeTimers()
    const store = memory()
    await store.set('t3g2.machines', JSON.stringify([record('home', true)]))
    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    expect(fleet.state.phase).toBe('ready')
    expect(fleet.state.machines).toEqual([])
    expect(fleet.state.offMachines.map(m => [m.id, m.off])).toEqual([['home', true]])
    expect(fleet.machine('home')).toBeUndefined()

    await fleet.setMachineOn('home', true)
    expect(fleet.state.machines.map(m => m.id)).toEqual(['home'])
    expect(fleet.state.offMachines).toEqual([])
    expect(fleet.state.defaultMachineId).toBe('home')
    expect(await saved(store)).toEqual([expect.objectContaining({ id: 'home' })])
    expect((await saved(store))[0].off).toBeUndefined()

    await fleet.setMachineOn('home', false)
    expect(fleet.state.machines).toEqual([])
    expect((await saved(store))[0].off).toBe(true)

    await fleet.remove('home')
    expect(fleet.state.offMachines).toEqual([])
    expect(fleet.state.notice).toContain('t3 auth session list')
    expect(await saved(store)).toEqual([])
    expect(fleet.state.phase).toBe('unpaired')
    vi.useRealTimers()
  })
})

describe('Fleet.updateReadAloud', () => {
  it('changes one machine as a unit, leaving the others on the shared setup', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    expect(fleet.readsAloud).toBe(false)
    await fleet.updateReadAloud('demo', { enabled: true, voice: 'bm_george' })
    expect(fleet.state.settings.readAloudByMachine.demo).toMatchObject({ enabled: true, voice: 'bm_george', provider: 'local', speed: 1 })
    expect(fleet.state.settings.readAloud.enabled).toBe(false)
    expect(fleet.readsAloud).toBe(true)
    await fleet.updateReadAloud('demo', { speed: 1.5 })
    expect(fleet.state.settings.readAloudByMachine.demo).toMatchObject({ voice: 'bm_george', speed: 1.5 })
  })
})

describe('Fleet.updateNewThread', () => {
  it('keeps each machine its own project, model and permissions', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.updateSettings({ projectId: 'shared', runtimeMode: 'auto' })
    await fleet.updateNewThread('zen', { projectId: 'firmware' })
    expect(fleet.state.settings.newThreadByMachine.zen).toEqual({ projectId: 'firmware', instanceId: '', model: '', runtimeMode: 'auto' })
    expect(newThreadFor(fleet.state.settings, 'zen')).toMatchObject({ projectId: 'firmware', runtimeMode: 'auto' })
    expect(newThreadFor(fleet.state.settings, 'mac')).toMatchObject({ projectId: 'shared' })
    expect(normalizeSettings(JSON.parse(JSON.stringify(fleet.state.settings))).newThreadByMachine.zen.projectId).toBe('firmware')
    expect(normalizeSettings({ newThreadByMachine: { x: { runtimeMode: 'nope', model: 3 } } }).newThreadByMachine.x).toEqual({ projectId: 'scratch', instanceId: '', model: '', runtimeMode: DEFAULT_SETTINGS.runtimeMode })
  })
})

describe('Fleet.toggleFavoriteModel', () => {
  it('stars and unstars a model on one machine, and keeps stars through a reload', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    const fable = { instanceId: 'claude', model: 'fable', name: 'Fable' }
    await fleet.toggleFavoriteModel('zen', fable)
    await fleet.toggleFavoriteModel('zen', { instanceId: 'codex', model: 'gpt', name: 'GPT' })
    expect(fleet.state.settings.favoriteModels.zen.map(f => f.model)).toEqual(['fable', 'gpt'])
    expect(fleet.state.settings.favoriteModels.mac).toBeUndefined()
    expect(normalizeSettings(JSON.parse(JSON.stringify(fleet.state.settings))).favoriteModels.zen).toHaveLength(2)
    await fleet.toggleFavoriteModel('zen', fable)
    expect(fleet.state.settings.favoriteModels.zen.map(f => f.model)).toEqual(['gpt'])
  })

  it('drops broken and repeated stars when loading', () => {
    expect(normalizeSettings({ favoriteModels: 3 }).favoriteModels).toEqual({})
    expect(normalizeSettings({ favoriteModels: { x: [{ instanceId: 'a', model: 'm' }, { instanceId: 'a', model: 'm', name: 'M' }, { model: 'n' }, null], y: 'no' } }).favoriteModels)
      .toEqual({ x: [{ instanceId: 'a', model: 'm', name: 'm' }], y: [] })
  })
})

describe('projects saved for another machine', () => {
  it('keeps a project the machine has, or one not known yet, and drops one it lacks', () => {
    const projects = [{ id: 'web' }]
    expect(projectOn('web', projects)).toBe('web')
    expect(projectOn('scratch', projects)).toBe('scratch')
    expect(projectOn('elsewhere', projects)).toBe('scratch')
    expect(projectOn('elsewhere', [])).toBe('elsewhere')
  })

  it('makes a page with no project on a machine without the saved one', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await fleet.updateSettings({ projectId: 'elsewhere' })
    const machine = fleet.machine('demo')!
    const launch = vi.spyOn(machine, 'launch')
    await fleet.makePage('weather')
    expect(launch.mock.calls[0][0].settings.projectId).toBe('scratch')
    await fleet.updateSettings({ projectId: 'web' })
    await fleet.makePage('news')
    expect(launch.mock.calls[1][0].settings.projectId).toBe('web')
    machine.stop()
  })

  it("doesn't copy another machine's project into a machine's own defaults", async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await fleet.updateSettings({ projectId: 'elsewhere' })
    await fleet.updateNewThread('demo', { runtimeMode: 'auto' })
    expect(fleet.state.settings.newThreadByMachine.demo.projectId).toBe('scratch')
    fleet.machine('demo')!.stop()
  })
})

describe('machines linked in T3', () => {
  const SHELL = 'orchestration.subscribeShell'
  const live = async (server: ReturnType<typeof t3Server>) => {
    await vi.waitFor(() => server.push(SHELL, { kind: 'snapshot', snapshot: { threads: [], projects: [] } }))
  }
  const DEV_URLS = ['https://prod-9.t3coderelay.com', 'https://dev.tail.ts.net']
  type Ask = { environmentId: string }

  async function linkedSetup(linked = true) {
    const zen = t3Server('https://zen.tail.ts.net', 'zen', 'zen')
    const dev = t3Server('https://dev.tail.ts.net', 'dev', 'dev')
    const devRelay = t3Server('https://prod-9.t3coderelay.com', 'dev', 'dev')
    const mac = t3Server('https://mac.tail.ts.net', 'mac', 'mac')
    const links = [
      { environmentId: 'dev', label: 'dev', urls: DEV_URLS, access: 'full-access', status: 'reachable' },
      { environmentId: 'mac', label: 'mac', urls: ['https://mac.tail.ts.net'], access: 'full-access', status: 'unreachable' },
      { environmentId: 'zen', label: 'zen', urls: [], access: 'full-access', status: 'reachable' },
    ]
    zen.handlers['peerLinks.list'] = () => ({ links })
    zen.handlers['peerLinks.names'] = () => ({ links: links.map(({ environmentId, label }) => ({ environmentId, label })) })
    // Each code works once, at whichever of the machine's addresses it is used.
    let n = 0
    const credential = (environmentId: string, urls = DEV_URLS) => {
      const code = `${environmentId}-code-${++n}`
      for (const s of [dev, devRelay, mac]) s.codes.add(code)
      return { type: 'credential', environmentId, label: environmentId, urls, credential: code, expiresAt: NOW }
    }
    const store = memory()
    const fleet = new Fleet(network(zen, dev, devRelay, mac), store, 'test')
    await fleet.init()
    zen.codes.add('zen-code')
    await fleet.pair('zen.tail.ts.net', 'zen-code', { linked })
    await live(zen)
    await vi.waitFor(() => expect(fleet.state.linked).toHaveLength(2))
    const stop = () => { for (const m of fleet.state.machines) fleet.machine(m.id)?.stop() }
    return { zen, dev, devRelay, mac, fleet, store, stop, credential }
  }

  it('asks for access:read and access:write to pair linked machines, and shows what the list says', async () => {
    const { zen, fleet, stop } = await linkedSetup()
    expect(zen.exchanged[0].scope).toBe('orchestration:read orchestration:operate access:read access:write relay:read')
    expect(zen.calls.some(c => c.tag === 'peerLinks.list')).toBe(true)
    expect(fleet.state.linked.map(l => [l.id, l.viaLabel, l.details, l.problem, l.warning])).toEqual([
      ['dev', 'zen', 'Full access · Online', undefined, undefined],
      ['mac', 'zen', 'Full access · Offline', undefined, expect.stringMatching(/zen couldn't reach mac when it last tried/)],
    ])
    stop()
  })

  it('pairs both addresses of a linked machine as one machine, Tailscale first', async () => {
    const { zen, dev, devRelay, fleet, store, stop, credential } = await linkedSetup()
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: Ask) => credential(environmentId)
    await fleet.addLinked('dev')
    expect(zen.calls.filter(c => c.tag === 'peerLinks.pairClient').map(c => c.payload)).toEqual([{ environmentId: 'dev' }, { environmentId: 'dev' }])
    expect(dev.exchanged.map(e => e.code)).toEqual(['dev-code-1'])
    expect(devRelay.exchanged.map(e => e.code)).toEqual(['dev-code-2'])
    expect(fleet.state.machines.map(m => [m.id, m.route, m.automatic])).toEqual([['zen', 'Tailscale', false], ['dev', 'Tailscale', true]])
    expect(fleet.state.linked.map(l => l.id)).toEqual(['mac'])
    expect(fleet.state.notice).toBeNull()
    const saved = JSON.parse((await store.get('t3g2.machines'))!) as Array<{ id: string; session: { origin: string }; alternate?: { origin: string } }>
    expect(saved.map(r => [r.id, r.session.origin, r.alternate?.origin])).toEqual([
      ['zen', 'https://zen.tail.ts.net', undefined], ['dev', 'https://dev.tail.ts.net', 'https://prod-9.t3coderelay.com'],
    ])
    stop()
  })

  it('gives a machine added through a link no right to pair its own links', async () => {
    const { zen, dev, devRelay, fleet, stop, credential } = await linkedSetup()
    dev.handlers['peerLinks.names'] = () => ({ links: [{ environmentId: 'pi', label: 'pi' }] })
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: Ask) => credential(environmentId)
    await fleet.addLinked('dev')
    // The same access as zen, without access:read or access:write.
    for (const e of [...dev.exchanged, ...devRelay.exchanged]) expect(e.scope).toBe('orchestration:read orchestration:operate relay:read')
    await live(dev)
    await vi.waitFor(() => expect(fleet.state.linked.map(l => l.id)).toContain('pi'))
    expect(fleet.state.linked.find(l => l.id === 'pi')).toMatchObject({ viaLabel: 'dev', problem: expect.stringMatching(/Pair dev again with Linked machines on/) })
    expect(dev.calls.map(c => c.tag)).not.toContain('peerLinks.list')
    stop()
  })

  it('keeps the first address when the second cannot be paired, and says so', async () => {
    const { zen, dev, fleet, stop, credential } = await linkedSetup()
    let asked = 0
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: Ask) => {
      if (++asked === 2) return { type: 'unsupported', environmentId, label: 'dev', urls: DEV_URLS, reason: 'unreachable' }
      return credential(environmentId)
    }
    await fleet.addLinked('dev')
    expect(dev.exchanged).toHaveLength(1)
    expect(fleet.state.machines.map(m => [m.id, m.route, m.automatic])).toEqual([['zen', 'Tailscale', false], ['dev', 'Tailscale', false]])
    expect(fleet.state.notice).toMatch(/dev is paired over Tailscale, but its T3 Connect address couldn't be added: zen can't reach dev now/)
    expect(fleet.state.linked.map(l => l.id)).toEqual(['mac'])
    stop()
  })

  it('pairs the one address there is, with one code', async () => {
    const { zen, mac, fleet, stop, credential } = await linkedSetup()
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: Ask) => credential(environmentId, ['https://mac.tail.ts.net', 'http://mac.local:3773'])
    await fleet.addLinked('mac')
    expect(zen.calls.filter(c => c.tag === 'peerLinks.pairClient')).toHaveLength(1)
    expect(mac.exchanged).toHaveLength(1)
    expect(fleet.state.machines.find(m => m.id === 'mac')).toMatchObject({ route: 'Tailscale', automatic: false })
    stop()
  })

  it('says why a link cannot be added, before asking T3', async () => {
    const { zen, fleet, stop } = await linkedSetup()
    zen.handlers['peerLinks.list'] = () => ({ links: [
      { environmentId: 'dev', label: 'dev', urls: DEV_URLS, access: 'read-only', status: 'reachable' },
      { environmentId: 'mac', label: 'mac', urls: ['https://mac.tail.ts.net'], access: 'full-access', status: 'expired' },
      { environmentId: 'pi', label: 'pi', urls: ['https://10.0.0.5:3773'], access: 'full-access', status: 'reachable' },
    ] })
    await fleet.machine('zen')!.loadPeerLinks()
    await vi.waitFor(() => expect(fleet.state.linked).toHaveLength(3))
    expect(fleet.state.linked.map(l => [l.id, l.details, l.problem])).toEqual([
      ['dev', 'Read only · Online', expect.stringMatching(/zen links to dev with less than full access/)],
      ['mac', 'Full access · Expired', expect.stringMatching(/expired/)],
      ['pi', 'Full access · Online', expect.stringMatching(/Even Hub allows only those/)],
    ])
    await fleet.addAllLinked()
    expect(zen.calls.some(c => c.tag === 'peerLinks.pairClient')).toBe(false)
    stop()
  })

  it('says why T3 would not pair one, and lets it be tried again', async () => {
    const { zen, fleet, stop } = await linkedSetup()
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: Ask) => (
      { type: 'unsupported', environmentId, label: environmentId, urls: [], reason: environmentId === 'dev' ? 'link_access' : 'version' })
    await fleet.addAllLinked()
    expect(fleet.state.linked.map(l => [l.id, l.error])).toEqual([
      ['dev', expect.stringMatching(/zen links to dev with less than full access/)],
      ['mac', expect.stringMatching(/mac runs a T3 too old/)],
    ])
    zen.handlers['peerLinks.pairClient'] = () => { throw new Error('This environment is no longer linked to that one.') }
    await fleet.addLinked('dev')
    expect(fleet.state.linked[0].error).toBe('This environment is no longer linked to that one.')
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: Ask) => (
      { type: 'credential', environmentId, label: 'dev', urls: ['https://10.0.0.5:3773'], credential: 'x', expiresAt: NOW })
    await fleet.addLinked('dev')
    expect(fleet.state.linked[0].error).toMatch(/Even Hub allows only those/)
    stop()
  })

  it('does not spend the code on a server that turns out to be another machine', async () => {
    const { zen, mac, fleet, stop, credential } = await linkedSetup()
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: Ask) => credential(environmentId, ['https://mac.tail.ts.net'])
    await fleet.addLinked('dev')
    expect(fleet.state.linked[0].error).toMatch(/mac\.tail\.ts\.net is another machine \(mac\)/)
    expect(mac.exchanged).toEqual([])
    expect(fleet.state.machines.map(m => m.id)).toEqual(['zen'])
    stop()
  })

  it('lists names only for a pairing without linked machines, and asks T3 nothing', async () => {
    const { zen, fleet, stop } = await linkedSetup(false)
    expect(zen.calls.map(c => c.tag)).toContain('peerLinks.names')
    expect(zen.calls.map(c => c.tag)).not.toContain('peerLinks.list')
    expect(fleet.state.linked[0]).toMatchObject({ details: undefined, problem: expect.stringMatching(/Pair zen again with Linked machines on/) })
    await fleet.addAllLinked()
    await fleet.addLinked('nope')
    expect(zen.calls.some(c => c.tag === 'peerLinks.pairClient')).toBe(false)
    stop()
  })
})
