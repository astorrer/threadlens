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

  async function linkedSetup(linked = true) {
    const zen = t3Server('https://zen.tail.ts.net', 'zen', 'zen')
    const dev = t3Server('https://dev.tail.ts.net', 'dev', 'dev')
    const mac = t3Server('https://mac.tail.ts.net', 'mac', 'mac')
    zen.handlers['peerLinks.names'] = () => ({ links: [
      { environmentId: 'dev', label: 'dev' }, { environmentId: 'mac', label: 'mac' }, { environmentId: 'zen', label: 'zen' },
    ] })
    const store = memory()
    const fleet = new Fleet(network(zen, dev, mac), store, 'test')
    await fleet.init()
    zen.codes.add('zen-code')
    await fleet.pair('zen.tail.ts.net', 'zen-code', { linked })
    await live(zen)
    await vi.waitFor(() => expect(fleet.state.linked).toHaveLength(2))
    const stop = () => { for (const m of fleet.state.machines) fleet.machine(m.id)?.stop() }
    return { zen, dev, mac, fleet, store, stop }
  }

  it('pairs a linked machine at its Tailscale address, with the access of the one it came through', async () => {
    const { zen, dev, fleet, store, stop } = await linkedSetup()
    expect(fleet.state.linked.map(l => [l.id, l.viaLabel, l.problem])).toEqual([['dev', 'zen', undefined], ['mac', 'zen', undefined]])
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: { environmentId: string }) => {
      dev.codes.add('dev-code')
      return { type: 'credential', environmentId, label: 'dev', urls: ['https://prod-9.t3coderelay.com', 'https://dev.tail.ts.net'], credential: 'dev-code', expiresAt: NOW }
    }
    await fleet.addLinked('dev')
    expect(zen.calls.find(c => c.tag === 'peerLinks.pairClient')?.payload).toEqual({ environmentId: 'dev' })
    // Paired like a code typed by hand, without the right to pair machines further.
    expect(dev.exchanged).toEqual([{ code: 'dev-code', scope: 'orchestration:read orchestration:operate relay:read' }])
    expect(fleet.state.machines.map(m => [m.id, m.route])).toEqual([['zen', 'Tailscale'], ['dev', 'Tailscale']])
    expect(fleet.state.linked.map(l => l.id)).toEqual(['mac'])
    const saved = JSON.parse((await store.get('t3g2.machines'))!) as Array<{ id: string; session: { origin: string } }>
    expect(saved.map(r => [r.id, r.session.origin])).toEqual([['zen', 'https://zen.tail.ts.net'], ['dev', 'https://dev.tail.ts.net']])
    stop()
  })

  it('says why T3 would not pair one, and lets it be tried again', async () => {
    const { zen, fleet, stop } = await linkedSetup()
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: { environmentId: string }) => (
      { type: 'unsupported', environmentId, label: environmentId, urls: [], reason: environmentId === 'dev' ? 'link_access' : 'version' })
    await fleet.addAllLinked()
    expect(fleet.state.linked.map(l => [l.id, l.error])).toEqual([
      ['dev', expect.stringMatching(/zen links to dev with less than full access/)],
      ['mac', expect.stringMatching(/mac runs a T3 too old/)],
    ])
    zen.handlers['peerLinks.pairClient'] = () => { throw new Error('This environment is no longer linked to that one.') }
    await fleet.addLinked('dev')
    expect(fleet.state.linked[0].error).toBe('This environment is no longer linked to that one.')
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: { environmentId: string }) => (
      { type: 'credential', environmentId, label: 'dev', urls: ['https://10.0.0.5:3773'], credential: 'x', expiresAt: NOW })
    await fleet.addLinked('dev')
    expect(fleet.state.linked[0].error).toMatch(/Even Hub allows only those/)
    stop()
  })

  it('does not spend the code on a server that turns out to be another machine', async () => {
    const { zen, mac, fleet, stop } = await linkedSetup()
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: { environmentId: string }) => {
      mac.codes.add('code')
      return { type: 'credential', environmentId, label: 'dev', urls: ['https://mac.tail.ts.net'], credential: 'code', expiresAt: NOW }
    }
    await fleet.addLinked('dev')
    expect(fleet.state.linked[0].error).toMatch(/mac\.tail\.ts\.net is another machine \(mac\)/)
    expect(mac.exchanged).toEqual([])
    expect(fleet.state.machines.map(m => m.id)).toEqual(['zen'])
    stop()
  })

  it('names the permission a pairing lacks, and asks T3 nothing', async () => {
    const { zen, fleet, stop } = await linkedSetup(false)
    expect(fleet.state.linked[0].problem).toMatch(/Pair zen again with Linked machines on/)
    await fleet.addAllLinked()
    await fleet.addLinked('nope')
    expect(zen.calls.some(c => c.tag === 'peerLinks.pairClient')).toBe(false)
    stop()
  })
})
