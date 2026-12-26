import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_REPLY, NOW, shellThread, speech, t3Server } from '../../test/t3Server'
import { MemoryStore, SpeechCache } from '../audio/speechCache'
import { pcm16ToWav } from '../audio/wav'
import { DEFAULT_SETTINGS } from '../settings'
import type { ThreadLive } from './activity'
import { diagnose } from './diagnose'
import { Machine, THREAD_LOAD_MS, THREAD_RETRY_MS } from './machine'
import { VOICE_ANSWER } from './send'

const SHELL = 'orchestration.subscribeShell'
const THREAD = 'orchestration.subscribeThread'
const running: Machine[] = []

function setup() {
  const server = t3Server()
  const onAuthLost = vi.fn()
  const machine = new Machine(server.net, { id: 'box', label: 'Box', session: server.session }, () => {}, onAuthLost)
  running.push(machine)
  return { server, machine, onAuthLost }
}
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const say = (id: string, text: string, role = 'assistant') => ({ id, role, text, streaming: false, createdAt: NOW })
const body = (messages: unknown[], items: unknown[] = []) => ({ snapshotSequence: 5, projection: { messages, visibleTurnItems: items.map(item => ({ item })) } })
const wav = () => pcm16ToWav(speech())

beforeEach(() => { vi.useFakeTimers({ now: new Date(NOW) }) })
afterEach(() => { for (const m of running.splice(0)) m.stop(); vi.useRealTimers() })

describe('live thread list', () => {
  it('shows pushed changes and acknowledges each batch', async () => {
    const { server, machine } = setup()
    machine.start()
    await settle()
    server.push(SHELL, { kind: 'snapshot', snapshot: { snapshotSequence: 2, threads: server.threads, projects: server.projects } })
    expect(machine.link).toBe('live')
    expect(machine.pinned().map(t => t.id)).toEqual(['a', 'b'])
    expect(machine.projects()).toEqual(server.projects)

    server.push(SHELL, { kind: 'thread.updated', thread: shellThread('c', { pinnedAt: null, title: 'New one' }) }, { kind: 'thread.removed', threadId: 'a' })
    expect(machine.pinned().map(t => t.id)).toEqual(['b'])
    expect(machine.others().map(t => t.title)).toEqual(['New one'])
    expect(server.socketFor(SHELL)!.acks).toHaveLength(2)
  })

  it('reconnects after a drop, and the next snapshot replaces threads deleted meanwhile', async () => {
    const { server, machine } = setup()
    machine.start()
    await settle()
    server.push(SHELL, { kind: 'snapshot', snapshot: { threads: server.threads, projects: [] } })
    server.dropSockets()
    await settle()
    expect(machine.link).toBe('retrying')
    expect(machine.pinned()).toHaveLength(2)
    await settle(500)
    server.push(SHELL, { kind: 'snapshot', snapshot: { threads: [shellThread('b')], projects: [] } })
    expect(machine.link).toBe('live')
    expect(machine.pinned().map(t => t.id)).toEqual(['b'])
  })

  it('polls over HTTP while sockets are blocked', async () => {
    const { server, machine } = setup()
    server.state.socketsBlocked = true
    machine.start()
    await settle()
    server.threads.push(shellThread('late'))
    await settle(10_000)
    expect(machine.link).not.toBe('live')
    expect(machine.thread('late')?.title).toBe('Thread late')
  })

  it('says why a server cannot be reached, and clears it once it can', async () => {
    const { server, machine } = setup()
    server.state.offline = true
    machine.start()
    await settle()
    expect(machine.error).toBe('Network unreachable')
    server.state.offline = false
    await settle(10_000)
    expect(machine.error).toBeNull()
  })

  it('reports a revoked pairing once, and not after it is stopped', async () => {
    const { server, machine, onAuthLost } = setup()
    server.state.unauthorized = true
    await expect(machine.sendText({ id: 'a', status: 'idle' }, 'hi')).rejects.toThrow('Session expired')
    expect(onAuthLost).not.toHaveBeenCalled()
    machine.start()
    await settle()
    expect(onAuthLost).toHaveBeenCalledWith('box')
  })
})

describe('linked machines', () => {
  it('reads them on every connection, leaving out the machine itself', async () => {
    const { server, machine } = setup()
    let links = [{ environmentId: 'dev', label: 'dev' }, { environmentId: 'box', label: 'Box' }]
    server.handlers['peerLinks.names'] = () => ({ links })
    machine.start()
    await settle()
    server.push(SHELL, { kind: 'snapshot', snapshot: { threads: [], projects: [] } })
    await settle()
    expect(machine.peerLinks).toEqual([{ environmentId: 'dev', label: 'dev' }])

    links = [{ environmentId: 'mac', label: 'mac' }]
    server.dropSockets()
    await settle(500)
    server.push(SHELL, { kind: 'snapshot', snapshot: { threads: [], projects: [] } })
    await settle()
    expect(machine.peerLinks.map(l => l.environmentId)).toEqual(['mac'])
  })

  it('has none on an older server, and keeps working', async () => {
    const { server, machine } = setup()
    machine.start()
    await settle()
    server.push(SHELL, { kind: 'snapshot', snapshot: { threads: server.threads, projects: [] } })
    await settle()
    expect(machine.peerLinks).toEqual([])
    expect(machine.error).toBeNull()
    expect(machine.pinned()).toHaveLength(2)
  })

  it('drops an answer that comes after the machine stopped', async () => {
    const { server, machine } = setup()
    server.handlers['peerLinks.names'] = () => ({ links: [{ environmentId: 'dev', label: 'dev' }] })
    const loading = machine.loadPeerLinks()
    machine.stop()
    await loading
    expect(machine.peerLinks).toEqual([])
  })
})

describe('voices', () => {
  it('names the machine when it does not answer', async () => {
    const { machine } = setup()
    vi.spyOn(machine, 'speechCatalog').mockReturnValue(new Promise(() => {}))
    const asked = machine.voices('local')
    const failed = expect(asked).rejects.toThrow('Box did not answer. Reading aloud needs T3 0.1.15 or later, and the machine on.')
    await settle(10_000)
    await failed
  })

  it('passes on what the server says', async () => {
    const { machine } = setup()
    vi.spyOn(machine, 'speechCatalog').mockRejectedValue(new Error('Unlock the API key vault on the T3 machine.'))
    await expect(machine.voices('local')).rejects.toThrow('Unlock the API key vault')
  })
})

describe('an open thread', () => {
  it('loads, streams from where the snapshot ended, and stops when closed', async () => {
    const { server, machine } = setup()
    server.bodies.a = body([say('1', 'Looking')])
    const seen: ThreadLive[] = []
    const open = machine.openThread('a', live => seen.push(live))
    await settle()
    expect(server.calls.find(c => c.tag === THREAD)?.payload).toEqual({ threadId: 'a', afterSequence: 5 })
    server.push(THREAD, { kind: 'event', sequence: 6, event: { type: 'message.updated', payload: say('2', 'Fixed') } })
    expect(seen.at(-1)?.messages.map(m => m.text)).toEqual(['Looking', 'Fixed'])

    const socket = server.socketFor(THREAD)!
    const count = seen.length
    open.close()
    socket.receive({ _tag: 'Chunk', requestId: socket.streams.get(THREAD), values: [{ kind: 'event', sequence: 7, event: { type: 'message.updated', payload: say('3', 'late') } }] })
    await settle(20_000)
    expect(seen).toHaveLength(count)
  })

  it('refetches the thread while the stream cannot connect', async () => {
    const { server, machine } = setup()
    server.state.socketsBlocked = true
    server.bodies.a = body([say('1', 'Looking')])
    let live: ThreadLive | undefined
    const open = machine.openThread('a', next => { live = next })
    await settle()
    server.bodies.a = body([say('1', 'Looking'), say('2', 'Fixed')])
    await settle(4_000)
    expect(live?.messages.at(-1)?.text).toBe('Fixed')
    open.close()
  })

  it('does not download a quiet thread every few seconds while its stream is open', async () => {
    const { server, machine } = setup()
    server.bodies.a = body([say('1', 'All done')])
    let live: ThreadLive | undefined
    const open = machine.openThread('a', next => { live = next })
    const loads = () => server.fetch.mock.calls.filter(c => String(c[0]).includes('/threads/a/')).length
    await settle(29_000)
    expect(loads()).toBe(1)
    // An open socket that says nothing may also be a dead one, so look again now and then.
    server.bodies.a = body([say('1', 'All done'), say('2', 'One more thing')])
    await settle(5_000)
    expect(loads()).toBe(2)
    expect(live?.messages.at(-1)?.text).toBe('One more thing')
    open.close()
  })

  it('tries again when the first load never answers', async () => {
    const { server, machine } = setup()
    server.bodies.a = body([say('1', 'Here now')])
    const real = server.fetch.getMockImplementation()!
    let hung = false
    server.fetch.mockImplementation((input: string, init?: RequestInit) => {
      if (hung || !input.includes('/threads/a/')) return real(input, init)
      hung = true
      return new Promise<never>(() => {})
    })
    const problems: Array<string | null> = []
    let live: ThreadLive | undefined
    const open = machine.openThread('a', next => { live = next }, problem => problems.push(problem))
    await settle(THREAD_LOAD_MS)
    expect(problems).toEqual(['T3 took too long to answer.'])
    await settle(THREAD_RETRY_MS[0])
    expect(live?.messages.map(m => m.text)).toEqual(['Here now'])
    expect(problems.at(-1)).toBeNull()
    open.close()
  })

  it('explains a thread that cannot be loaded', async () => {
    const { machine } = setup()
    machine.openThread('gone', () => {})
    await settle()
    expect(machine.error).toBe('T3 server returned 404.')
  })

  it('tries a failed first load again until it works, then streams', async () => {
    const { server, machine } = setup()
    const problems: Array<string | null> = []
    let live: ThreadLive | undefined
    const open = machine.openThread('a', next => { live = next }, problem => problems.push(problem))
    await settle()
    expect(problems).toEqual(['T3 server returned 404.'])
    expect(live).toBeUndefined()
    await settle(THREAD_RETRY_MS[0])
    expect(problems).toEqual(['T3 server returned 404.', 'T3 server returned 404.'])
    server.bodies.a = body([say('1', 'Here now')])
    await settle(THREAD_RETRY_MS[1])
    expect(live?.messages.map(m => m.text)).toEqual(['Here now'])
    expect(problems.at(-1)).toBeNull()
    expect(server.calls.find(c => c.tag === THREAD)?.payload).toEqual({ threadId: 'a', afterSequence: 5 })
    open.close()
  })

  it('stops trying once the thread is closed', async () => {
    const { server, machine } = setup()
    const open = machine.openThread('gone', () => {})
    await settle()
    open.close()
    const tries = () => server.fetch.mock.calls.filter(c => String(c[0]).includes('/threads/gone/')).length
    const before = tries()
    await settle(60_000)
    expect(tries()).toBe(before)
  })

  it('follows visible threads for the list and lets go of hidden ones', async () => {
    const { server, machine } = setup()
    server.threads[0] = shellThread('a', { status: 'running', activityRunStatus: 'running' })
    server.bodies.a = body([say('1', 'On it')], [{ id: 'cmd', type: 'command_execution', status: 'running', input: 'npm test' }])
    server.bodies.b = body([say('1', 'All done')])
    await machine.poll()
    machine.start()
    await settle()
    machine.watch(machine.pinned(), { activity: true, reply: true })
    await settle()
    expect(machine.glance('a')).toMatchObject({ step: '$ npm test', reply: 'On it' })
    expect(machine.glance('b')).toEqual({ step: null, reply: 'All done', request: null })
    expect(server.socketFor(THREAD)).toBeTruthy()
    machine.watch([], { activity: true, reply: true })
    expect(machine.glance('a')).toBeUndefined()
    expect(server.socketFor(THREAD)).toBeUndefined()
  })
})

describe('sending', () => {
  it('steers the thread with text', async () => {
    const { server, machine } = setup()
    await machine.sendText({ id: 'a', status: 'running' }, 'Also update the docs')
    expect(server.commands()).toEqual([{
      type: 'message.dispatch', createdBy: 'user', creationSource: 'mobile', threadId: 'a', text: 'Also update the docs',
      attachments: [], deliveryIntent: 'steer', dispatchMode: { type: 'start_immediately' },
    }])
  })

  it('uploads a recording, then sends it with the message', async () => {
    const { server, machine } = setup()
    const audio = wav()
    await machine.sendVoice({ id: 'a', status: 'idle' }, audio, 'Transcribe this')
    expect(server.uploads).toEqual([{ path: '/api/attachments/att-1', bytes: audio.byteLength }])
    expect(server.commands()[0]).toMatchObject({ text: 'Transcribe this', attachments: [{ id: 'att-1', mimeType: 'audio/wav', sizeBytes: audio.byteLength }] })
  })

  it('never uploads silence', async () => {
    const { server, machine } = setup()
    await expect(machine.sendVoice({ id: 'a', status: 'idle' }, pcm16ToWav(new Uint8Array(32_000)), 'x')).rejects.toThrow()
    expect(server.uploads).toEqual([])
    expect(server.calls).toEqual([])
  })

  it('answers approvals and questions, attaching a spoken answer to its question', async () => {
    const { server, machine } = setup()
    await machine.respond('a', 'r1', { decision: 'decline' })
    await machine.respond('a', 'r2', { answers: { lib: 'Recharts', why: VOICE_ANSWER }, voiceByQuestionId: { why: wav() } })
    const [approval, question] = server.commands()
    expect(approval).toEqual({ type: 'runtime-request.respond', threadId: 'a', requestId: 'r1', decision: 'decline' })
    expect(question).toMatchObject({ requestId: 'r2', answers: { lib: 'Recharts' }, attachmentsByQuestionId: { why: [{ name: 'answer-why.wav' }] } })
  })

  it('pins, settles, snoozes and stops threads', async () => {
    const { server, machine } = setup()
    await machine.poll()
    await machine.setPinned('a', false)
    await machine.setPinned('a', true)
    await machine.settleThread('a')
    await machine.unsettleThread('a')
    await machine.snoozeThread('a', NOW)
    await machine.stopThread('a')
    expect(server.commands().map(c => c.type)).toEqual(['thread.unpin', 'thread.pin', 'thread.settle', 'thread.unsettle', 'thread.snooze', 'thread.stop'])
    expect(server.commands().every(c => c.threadId === 'a')).toBe(true)
  })

  it("passes on the server's reason when it refuses", async () => {
    const { server, machine } = setup()
    server.handlers['orchestration.dispatchCommand'] = () => { throw new Error('Thread is archived') }
    await expect(machine.sendText({ id: 'a', status: 'idle' }, 'hi')).rejects.toThrow('Thread is archived')
  })

  it('gives up on a request the server never answers', async () => {
    const { server, machine } = setup()
    server.handlers['orchestration.dispatchCommand'] = () => NO_REPLY
    const send = machine.sendText({ id: 'a', status: 'idle' }, 'hi')
    const failed = expect(send).rejects.toThrow('did not answer in time')
    await settle(30_000)
    await failed
  })

  it('sends nothing from a read-only pairing', async () => {
    const { server, machine } = setup()
    server.session.scope = 'orchestration:read'
    const thread = { id: 'a', status: 'idle' as const }
    for (const attempt of [
      () => machine.sendText(thread, 'x'), () => machine.sendVoice(thread, wav(), 'x'), () => machine.respond('a', 'r', { decision: 'accept' }),
      () => machine.setPinned('a', true), () => machine.launch({ settings: DEFAULT_SETTINGS, title: 't', text: 'x' }),
    ]) await expect(attempt()).rejects.toThrow('read-only')
    expect(server.commands()).toEqual([])
    expect(server.calls.some(c => c.tag === 'orchestration.launchThread')).toBe(false)
  })
})

describe('starting a thread', () => {
  it("uses the server's default model and scratch workspace", async () => {
    const { server, machine } = setup()
    expect(await machine.launch({ settings: { ...DEFAULT_SETTINGS, projectId: 'scratch', instanceId: '', model: '' }, title: 'Idea', text: 'Try it' })).toBe('new-thread')
    expect(server.calls.at(-1)).toMatchObject({
      tag: 'orchestration.launchThread',
      payload: { projectId: 'scratch-id', title: 'Idea', generateTitle: false, modelSelection: { instanceId: 'claude', model: 'big' }, initialMessage: { text: 'Try it', attachments: [] } },
    })
  })

  it('uses the saved project and model, with the recording attached', async () => {
    const { server, machine } = setup()
    await machine.launch({
      settings: { ...DEFAULT_SETTINGS, projectId: 'web', instanceId: 'claude', model: 'small' }, title: 'Idea', autoTitle: true, text: 'Listen',
      attachment: { name: 'v.wav', mimeType: 'audio/wav', bytes: wav() },
    })
    expect(server.calls.at(-1)?.payload).toMatchObject({ projectId: 'web', generateTitle: true, modelSelection: { model: 'small' }, initialMessage: { attachments: [{ id: 'att-1' }] } })
  })

  it('lists only models a thread could start on', async () => {
    const { machine } = setup()
    expect((await machine.config()).models.map(m => m.name)).toEqual(['Big model', 'small'])
  })

  it('asks for a model when the server has no default either', async () => {
    const { server, machine } = setup()
    server.handlers['server.getConfig'] = () => ({})
    await expect(machine.launch({ settings: { ...DEFAULT_SETTINGS, instanceId: '', model: '' }, title: 't', text: 'x' })).rejects.toThrow('No model configured')
  })
})

describe('dashboard and usage data', () => {
  const totals = { uncachedInputTokens: 10, cachedInputTokens: 80, cacheCreationTokens: 10, outputTokens: 5 }
  function insights() {
    const s = setup()
    s.server.handlers['server.getHostResources'] = () => ({ cpuUtilization: 0.5, availableMemoryBytes: 4, totalMemoryBytes: 16 })
    s.server.handlers['server.getUsageSummary'] = ({ untilDay }: { untilDay: string }) => ({ buckets: [
      { day: '2000-01-01', model: 'small', costUsd: 1, totals }, { day: untilDay, model: 'big', costUsd: 3, totals },
    ] })
    s.server.handlers['scheduledTasks.list'] = () => ({ tasks: [
      { id: 'paused', title: 'Paused', enabled: false, nextRunAt: null }, { id: 'soon', title: 'Soon', enabled: true, nextRunAt: NOW, lastRunStatus: 'failed' },
    ] })
    return s
  }

  it('reads host load, spend, tasks and limits', async () => {
    const { server, machine } = insights()
    machine.refreshInsights()
    await settle()
    server.push('subscribeServerConfig', { type: 'snapshot', config: { providers: [] } }, { type: 'usageLimitSourcesUpdated', payload: { sources: [] } })
    await settle()
    expect(machine.insights.host).toEqual({ cpu: 0.5, usedMemoryBytes: 12, totalMemoryBytes: 16 })
    expect(machine.insights.usage).toMatchObject({ today: { costUsd: 3, tokens: 105, cachedShare: 0.8 }, week: { costUsd: 4 }, models: [{ model: 'big' }, { model: 'small' }] })
    expect((machine.insights.scheduled as Array<{ id: string }>).map(t => t.id)).toEqual(['soon', 'paused'])
    expect(machine.insights.limits).toEqual([])
    expect(server.socketFor('subscribeServerConfig')).toBeUndefined()
  })

  it('does not refetch fresh data, and shows why a part is missing', async () => {
    const { server, machine } = insights()
    server.session.scope = 'orchestration:read'
    server.handlers['server.getHostResources'] = () => { throw new Error('Not supported here') }
    machine.refreshInsights(false, ['host', 'usage'])
    await settle()
    machine.refreshInsights(false, ['host', 'usage'])
    await settle()
    expect(machine.insights.host).toEqual({ missing: 'Not supported here' })
    expect(machine.insights.usage).toEqual({ missing: 'needs diagnostics:read' })
    expect(server.calls.filter(c => c.tag === 'server.getHostResources')).toHaveLength(1)
  })

  it('stops waiting for limits a server never reports', async () => {
    const { machine } = insights()
    machine.refreshInsights(false, ['limits'])
    await settle(15_000)
    expect(machine.insights.limits).toEqual({ missing: 'The server did not report its limits.' })
  })

  it('runs and pauses tasks, and spends a reset credit', async () => {
    const { server, machine } = insights()
    server.handlers['scheduledTasks.runNow'] = server.handlers['scheduledTasks.setEnabled'] = () => ({})
    server.handlers['provider.consumeResetCredit'] = () => ({ outcome: 'reset' })
    await machine.runTask('soon')
    await machine.setTaskPaused('soon', true)
    expect(await machine.resetLimit({ sourceId: 's', accountId: 'x', creditId: 'c' } as never)).toEqual({ outcome: 'reset' })
    expect(server.calls).toEqual(expect.arrayContaining([
      { tag: 'scheduledTasks.runNow', payload: { id: 'soon' } }, { tag: 'scheduledTasks.setEnabled', payload: { id: 'soon', enabled: false } },
    ]))
  })
})

describe('connection test', () => {
  const summary = async (s: ReturnType<typeof t3Server>) => (await diagnose(s.net, s.session)).map(d => `${d.name}: ${d.ok ? 'ok' : d.detail}`)

  it('passes each step on a working server', async () => {
    const server = t3Server()
    expect(await summary(server)).toEqual(['Reach server: ok', 'Signed in: ok', 'Live connection: ok', 'Can send: ok'])
  })

  it('names the step that fails', async () => {
    const offline = t3Server('https://off.example.ts.net')
    offline.state.offline = true
    expect(await summary(offline)).toEqual(['Reach server: Network unreachable'])
    const blocked = t3Server('https://blocked.example.ts.net')
    blocked.state.socketsBlocked = true
    blocked.session.scope = 'orchestration:read'
    const steps = await summary(blocked)
    expect(steps[1]).toBe('Signed in: ok')
    expect(steps[2]).toContain("Can't open a live connection to blocked.example.ts.net")
    expect(steps[3]).toContain('read-only')
  })
})

describe('suggested next message', () => {
  const NEXT = 'orchestration.subscribePromptSuggestion'

  it('follows T3 while the setting is on, and stops when the thread closes', async () => {
    const { server, machine } = setup()
    server.handlers['server.getConfig'] = () => ({ settings: { promptSuggestionsEnabled: true } })
    const seen = vi.fn()
    const open = machine.openSuggestion('a', seen)
    await settle()
    server.push(NEXT, { runId: 'r1', text: 'commit this' }, null)
    expect(seen.mock.calls).toEqual([[{ runId: 'r1', text: 'commit this' }], [null]])
    expect(server.calls.find(c => c.tag === NEXT)?.payload).toEqual({ threadId: 'a' })
    open.close()
    await settle(20_000)
    expect(server.socketFor(NEXT)).toBeUndefined()
  })

  it('never asks a server that has it off or is too old to know it', async () => {
    const { server, machine } = setup()
    machine.openSuggestion('a', vi.fn())
    await settle(20_000)
    expect(server.calls.some(c => c.tag === NEXT)).toBe(false)
  })

  it('does not subscribe for a thread closed before the server answered', async () => {
    const { server, machine } = setup()
    server.handlers['server.getConfig'] = () => ({ settings: { promptSuggestionsEnabled: true } })
    machine.openSuggestion('a', vi.fn()).close()
    await settle()
    expect(server.calls.some(c => c.tag === NEXT)).toBe(false)
  })
})

describe('reading aloud', () => {
  const PATH = '/api/voice/synthesis'
  const on = { ...DEFAULT_SETTINGS.readAloud, enabled: true }
  const catalog = { defaultModel: 'small', apiKeyProvider: null, speedAppliedByProvider: false, models: [{ id: 'small', name: 'Small', voices: ['amy'] }] }

  /** A server with a voice; the voice requests it got, in order. */
  function speaking(answers: Record<string, () => Response | Promise<Response>> = {}) {
    const { server, machine, onAuthLost } = setup()
    const requests: Array<{ path: string; body?: unknown }> = []
    const other = server.fetch.getMockImplementation()!
    server.fetch.mockImplementation(async (input, init) => {
      const { pathname } = new URL(input)
      if (!pathname.startsWith(PATH)) return other(input, init)
      const path = pathname.slice(PATH.length)
      requests.push({ path, ...(init?.body ? { body: JSON.parse(init.body as string) } : {}) })
      if (answers[path]) return answers[path]()
      if (path === '/local/models') return Response.json(catalog)
      if (path === '/local/stream') return Response.json({ token: 'a b' })
      if (path === '/timings') return Response.json({ words: [], done: true })
      return Response.json({}, { status: 404 })
    })
    return { machine, onAuthLost, requests }
  }

  it('starts speech with the default voice, plays it at the chosen speed and reads its timings', async () => {
    const { machine, requests } = speaking()
    const audio = await machine.speech('Hello', { ...on, speed: 1.5 })
    expect(audio.url).toMatch(/\/api\/voice\/synthesis\/audio\?token=a%20b$/)
    expect(audio.rate).toBe(1.5)
    expect(await audio.timings!(3)).toEqual({ words: [], done: true })
    expect(requests).toEqual([
      { path: '/local/models' },
      { path: '/local/stream', body: { text: 'Hello', model: 'small', voice: 'amy', speed: 1.5, language: 'auto' } },
      { path: '/timings', body: { token: 'a b', after: 3 } },
    ])
  })

  it('asks for the voices once a minute, or again when told to', async () => {
    const { machine, requests } = speaking()
    await machine.speechCatalog('local')
    await machine.speechCatalog('local')
    expect(requests).toHaveLength(1)
    await machine.speechCatalog('local', true)
    await settle(60_000)
    await machine.speechCatalog('local')
    expect(requests).toHaveLength(3)
  })

  it('sends nothing while it is off', async () => {
    const { machine, requests } = speaking()
    await expect(machine.speech('Hello', DEFAULT_SETTINGS.readAloud)).rejects.toThrow('Read aloud is off')
    expect(requests).toEqual([])
  })

  it('says so when the server is too old, and does not remember that', async () => {
    let old = true
    const { machine } = speaking({ '/local/models': () => (old ? Response.json({}, { status: 404 }) : Response.json(catalog)) })
    await expect(machine.speech('Hello', on)).rejects.toThrow('Update it to 0.1.15')
    old = false
    await expect(machine.speech('Hello', on)).resolves.toMatchObject({ rate: 1 })
  })

  it('keeps a reply played to its end, and only makes sure of its voice the next time', async () => {
    const { machine, requests } = speaking()
    class Xhr {
      status = 200; response = new Blob(['mp3']); onload = () => {}
      open() {}
      send() { this.onload() }
    }
    vi.stubGlobal('XMLHttpRequest', Xhr)
    const audio = await machine.speech('Kept', on)
    audio.onEnded!([], 1)
    await settle()
    requests.length = 0
    expect((await machine.speech('Kept', on)).url).toMatch(/^blob:/)
    expect(requests).toEqual([{ path: '/local/models' }])
    // Another cache, like the one for a message under review, is separate.
    expect((await machine.speech('Kept', on, new SpeechCache(new MemoryStore()))).url).not.toMatch(/^blob:/)
    vi.unstubAllGlobals()
  })

  it('makes a kept reply again once the server\'s own voice is another one', async () => {
    let now = catalog
    const { machine } = speaking({ '/local/models': () => Response.json(now) })
    vi.stubGlobal('XMLHttpRequest', class { status = 200; response = new Blob(['mp3']); onload = () => {}; open() {} send() { this.onload() } })
    ;(await machine.speech('Voice', on)).onEnded!([], 1)
    await settle()
    expect((await machine.speech('Voice', on)).url).toMatch(/^blob:/)
    now = { ...catalog, defaultModel: 'big', models: [...catalog.models, { id: 'big', name: 'Big', voices: ['cat'] }] }
    expect((await machine.speech('Voice', on)).url).toMatch(/^http/)
    vi.unstubAllGlobals()
  })

  it('asked for again while it is coming joins it; another reading ends it first', async () => {
    const order: string[] = []
    const { machine, requests } = speaking({ '/local/stream': () => { order.push('make'); return Response.json({ token: 't' }) } })
    vi.stubGlobal('MediaSource', class extends EventTarget { static isTypeSupported() { return true } })
    vi.stubGlobal('XMLHttpRequest', class { open() {} overrideMimeType() {} send() { order.push('download') } abort() { order.push('abort') } })
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:live')
    const made = () => requests.filter(r => r.path === '/local/stream').length
    // Twice before T3 has answered, and once after.
    await Promise.all([machine.speech('Joined', on), machine.speech('Joined', on)])
    await machine.speech('Joined', on)
    expect(made()).toBe(1)
    await machine.speech('Another', on)
    expect(made()).toBe(2)
    expect(order).toEqual(['make', 'download', 'abort', 'make', 'download'])
    create.mockRestore()
    vi.unstubAllGlobals()
  })

  it('a reading overtaken while it waits for T3 leaves the newer one playing', async () => {
    const order: string[] = []
    let answerFirst = () => {}
    const slow = new Promise<void>(resolve => { answerFirst = resolve })
    let asks = 0
    const { machine, requests } = speaking({
      '/local/models': async () => { if (asks++ === 0) await slow; return Response.json(catalog) },
      '/local/stream': () => { order.push('make'); return Response.json({ token: 't' }) },
    })
    vi.stubGlobal('MediaSource', class extends EventTarget { static isTypeSupported() { return true } })
    vi.stubGlobal('XMLHttpRequest', class { open() {} overrideMimeType() {} send() { order.push('download') } abort() { order.push('abort') } })
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:live')
    try {
      const first = machine.speech('First', on)
      await settle()
      expect(asks).toBe(1)
      // The second reading's voices come first, and it starts.
      expect((await machine.speech('Second', on)).url).toBe('blob:live')
      answerFirst()
      // The first gives way: nothing is made for it, and the second goes on.
      expect((await first).url).toBe('')
      expect(order).toEqual(['make', 'download'])
      expect(requests.filter(r => r.path === '/local/stream').map(r => (r.body as { text: string }).text)).toEqual(['Second'])
    } finally {
      create.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('a download that stalls is not joined for ever: asked again later, T3 makes it anew', async () => {
    const { machine, requests } = speaking()
    vi.stubGlobal('MediaSource', class extends EventTarget { static isTypeSupported() { return true } })
    // Answers, then never sends another byte.
    vi.stubGlobal('XMLHttpRequest', class { status = 200; responseText = ''; open() {} overrideMimeType() {} send() {} abort() {} })
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:live')
    const made = () => requests.filter(r => r.path === '/local/stream').length
    try {
      ;(await machine.speech('Stalled', on)).release!()
      await settle(5 * 60_000)
      ;(await machine.speech('Stalled', on)).release!()
      expect(made()).toBe(2)
    } finally {
      create.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('says so when T3 does not answer and nothing is kept', async () => {
    const { server, machine } = setup()
    server.fetch.mockReturnValue(new Promise(() => {}))
    const reading = expect(machine.speech('Never kept', on)).rejects.toThrow('Cannot reach T3')
    await settle(10_000)
    await reading
  })

  it('plays a kept reply when the server does not answer in time', async () => {
    const { server, machine } = setup()
    vi.spyOn(machine, 'speechCatalog').mockResolvedValueOnce(catalog).mockReturnValue(new Promise(() => {}))
    server.fetch.mockImplementation(async () => Response.json({ token: 'a' }))
    vi.stubGlobal('XMLHttpRequest', class { status = 200; response = new Blob(['mp3']); onload = () => {}; open() {} send() { this.onload() } })
    ;(await machine.speech('Slow', on)).onEnded!([], 1)
    await settle()
    const again = machine.speech('Slow', on)
    await settle(2000)
    expect((await again).url).toMatch(/^blob:/)
    vi.unstubAllGlobals()
  })

  it('plays a kept reply when the server cannot be reached', async () => {
    const { machine } = speaking()
    vi.stubGlobal('XMLHttpRequest', class { status = 200; response = new Blob(['mp3']); onload = () => {}; open() {} send() { this.onload() } })
    ;(await machine.speech('Offline', { ...on, speed: 1.5 })).onEnded!([], 1)
    await settle()
    // Opened again: the list of voices is not known yet, and nothing answers.
    const reopened = speaking({ '/local/models': () => { throw new TypeError('offline') } }).machine
    await expect(reopened.speech('Offline', { ...on, speed: 1.5 })).resolves.toMatchObject({ url: expect.stringMatching(/^blob:/), rate: 1.5 })
    await expect(reopened.speech('Never heard', on)).rejects.toThrow()
    vi.unstubAllGlobals()
  })

  it('keeps a reply as it downloads, also when it is stopped, where the phone can play it as it arrives', async () => {
    const { machine } = speaking()
    const sent: string[] = []
    vi.stubGlobal('MediaSource', class extends EventTarget { static isTypeSupported() { return true } })
    vi.stubGlobal('XMLHttpRequest', class {
      status = 200; responseText = 'mp3'; onload = () => {}; url = ''
      open(_: string, url: string) { this.url = url }
      overrideMimeType() {}
      send() { sent.push(this.url); this.onload() }
    })
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:live')
    // Stopped at once, never played to the end.
    ;(await machine.speech('Once', on)).release!()
    await settle()
    expect(sent).toHaveLength(1)
    await machine.speech('Once', on)
    expect(sent).toHaveLength(1)
    expect((create.mock.lastCall![0] as Blob).size).toBe(3)
    create.mockRestore()
    vi.unstubAllGlobals()
  })

  it('reads the newest reply of a thread that is not open', async () => {
    const { server, machine } = setup()
    server.bodies.a = body([say('1', 'Old'), say('2', 'Go on', 'user'), say('3', 'Done')])
    expect((await machine.latestReply('a'))?.text).toBe('Done')
    server.bodies.a = body([say('1', 'Old'), say('2', 'Go on', 'user')])
    expect(await machine.latestReply('a')).toBeUndefined()
  })
})
