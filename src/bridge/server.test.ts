import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOW, shellThread, t3Server } from '../../test/t3Server'

const KEY = 'a-long-enough-widget-key'
const web = globalThis.fetch

describe('widget bridge', () => {
  let t3: ReturnType<typeof t3Server>
  let server: Server
  let url: string
  let dir: string

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    dir = mkdtempSync(join(tmpdir(), 'bridge-'))
    t3 = t3Server()
    vi.stubGlobal('fetch', t3.net.fetch)
    vi.stubGlobal('WebSocket', t3.net.WebSocket)
    const settings = { WIDGET_KEY: KEY, T3_MACHINES: '', T3_ORIGIN: t3.session.origin, T3_TOKEN: t3.session.accessToken, T3_LABEL: 'Box', PORT: '0', HOST: '127.0.0.1', NOTIFY_STATE: join(dir, 'state/notify.json') }
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
    vi.resetModules()
    server = (await import('./server')).main()
    await new Promise(resolve => server.once('listening', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    await vi.waitFor(async () => expect(await (await web(`${url}/health?key=${KEY}`)).json()).toMatchObject({ machines: [{ label: 'Box', online: true }] }))
    // Its limits, so the first look at the machine ends.
    await vi.waitFor(() => t3.push('subscribeServerConfig', { type: 'usageLimitSourcesUpdated', payload: { sources: [] } }, { type: 'snapshot', config: { providers: [] } }))
  })
  afterEach(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
    rmSync(dir, { recursive: true })
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  const phone = { 'x-evenhub-recipient-id': 'phone-1' }
  const get = (path: string, headers = {}) => web(url + path, { headers })
  /** The phone loads the widget with these choices, which links it. */
  const link = (prefs = {}) => get(`/widget?key=${KEY}&prefs=${encodeURIComponent(JSON.stringify(prefs))}`, phone)
  const poll = async (receivedIds: string[] = [], headers: Record<string, string> = phone) =>
    (await (await web(`${url}/notify`, { method: 'POST', headers, body: JSON.stringify({ receivedIds }) })).json()).notification
  /** Changes a thread and lets the bridge read the machine again. */
  async function change(id: string, shows: string, over: Record<string, unknown>) {
    const i = t3.threads.findIndex(t => t.id === id)
    t3.threads[i] = shellThread(id, over)
    const reads = () => t3.fetch.mock.calls.filter(([to]) => to.includes('/orchestration/shell')).length
    const before = reads()
    // A tick is skipped while the last read is still going.
    await vi.waitFor(() => { vi.advanceTimersByTime(30_000); expect(reads()).toBeGreaterThan(before) }, { timeout: 5000 })
    await vi.waitFor(async () => expect(await (await get(`/widget?key=${KEY}`)).text()).toContain(shows), { timeout: 5000 })
  }

  it('gives a pop-up only to a phone that loaded the widget with the key', async () => {
    await get(`/notify-test?key=${KEY}`)
    expect(await poll()).toBeNull()
    expect((await get('/widget?key=wrong-key-wrong-key', phone)).status).toBe(401)
    expect(await poll()).toBeNull()
    await link()
    const notice = await poll()
    expect(notice).toMatchObject({ available: true, title: 'T3 Code test' })
    expect(await poll([notice.id])).toBeNull()
    expect(JSON.parse(readFileSync(join(dir, 'state/notify.json'), 'utf8')).recipients).toEqual(['phone-1'])
  })

  it('needs the key to queue a test, and only answers a POST for pop-ups', async () => {
    expect((await get('/notify-test')).status).toBe(401)
    expect((await get('/notify')).status).toBe(405)
    expect(await (await get('/health')).json()).toEqual({ ok: true })
    expect((await web(`${url}/notify`, { method: 'POST', headers: phone, body: 'not json' })).status).toBe(200)
    // The cap counts bytes: 30,000 three-byte characters are 90 kB.
    expect((await web(`${url}/notify`, { method: 'POST', headers: phone, body: '€'.repeat(30_000) })).status).toBe(413)
  })

  it('sends one of each kind when asked', async () => {
    await link()
    const { queued } = await (await get(`/notify-test?key=${KEY}&all=1`)).json()
    expect(queued).toHaveLength(5)
    const seen: string[] = []
    await vi.waitFor(async () => {
      const notice = await poll(seen)
      if (notice) seen.push(notice.id)
      expect(seen).toEqual(queued)
    })
  })

  it('says what a finished thread replied, when the phone wants a summary', async () => {
    await link({ detail: 'summary' })
    await change('a', '1 running', { status: 'running', activityRunStatus: 'running' })
    t3.bodies.a = { snapshotSequence: 5, projection: { messages: [{ id: 'm', role: 'assistant', text: 'The tests pass.', streaming: false, createdAt: NOW }], visibleTurnItems: [] } }
    await change('a', 'All quiet', { status: 'completed', activityRunStatus: 'completed' })
    await vi.waitFor(async () => expect(await poll()).toMatchObject({ title: 'Finished: Thread a', description: 'The tests pass.' }))
  })

  it('gives up on a machine that stops answering, and reads it again next round', async () => {
    // The next shell read never answers.
    const real = t3.fetch.getMockImplementation()!
    let stalled = 0
    t3.fetch.mockImplementation((to, init) => (to.includes('/orchestration/shell') && !stalled++ ? new Promise(() => {}) : real(to, init)))
    await vi.waitFor(() => { vi.advanceTimersByTime(30_000); expect(stalled).toBe(1) })
    vi.advanceTimersByTime(15_000)
    await vi.waitFor(async () => expect(await (await get(`/health?key=${KEY}`)).json()).toMatchObject({ machines: [{ online: false }] }))
    await change('a', '1 running', { status: 'running', activityRunStatus: 'running' })
    expect(await (await get(`/health?key=${KEY}`)).json()).toMatchObject({ machines: [{ online: true }] })
  })

  it('warns at start without a BRIDGE_PATH, or with a short one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const [path, warns] of [['', 'is not set'], ['/short', 'is short'], ['/9f86d081884c7d659a2feaa0c55ad015', null]] as const) {
      await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
      warn.mockClear()
      vi.stubEnv('BRIDGE_PATH', path)
      vi.resetModules()
      server = (await import('./server')).main()
      await new Promise(resolve => server.once('listening', resolve))
      if (warns) expect(warn).toHaveBeenCalledWith(expect.stringContaining(`BRIDGE_PATH ${warns}`))
      else expect(warn).not.toHaveBeenCalled()
    }
    warn.mockRestore()
  })

  it('requires BRIDGE_PATH on every route when configured', async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
    vi.stubEnv('BRIDGE_PATH', '/secret-prefix')
    vi.resetModules()
    server = (await import('./server')).main()
    await new Promise(resolve => server.once('listening', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    expect((await web(`${url}/health`)).status).toBe(404)
    expect((await web(`${url}/notify`, { method: 'POST', headers: phone, body: '{}' })).status).toBe(404)
    expect((await web(`${url}/wrong-prefix/health`)).status).toBe(404)
    expect((await web(`${url}/secret-prefix/health`)).status).toBe(200)
    expect((await web(`${url}/secret-prefix/widget?key=${KEY}`, { headers: phone })).status).toBe(200)
    expect((await web(`${url}/secret-prefix/notify`, { method: 'POST', headers: phone, body: '{}' })).status).toBe(200)
  })
})
