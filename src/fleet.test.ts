import { describe, expect, it, vi } from 'vitest'
import { Fleet } from './fleet'
import { DEFAULT_SETTINGS, newThreadFor, normalizeSettings, projectOn } from './settings'
import type { Store } from './t3/session'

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
