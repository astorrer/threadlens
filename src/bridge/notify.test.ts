import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PageMachine } from '../glasses/pages'
import { emptyInsights } from '../t3/insights'
import { DEFAULT_PREFS, isQuiet, Notifier, parsePrefs, type NotifyPrefs } from './notify'
import type { SummaryThread } from './summary'
import { notifyEndpoint } from './widget'

const thread = (id: string, over: Partial<SummaryThread> = {}): SummaryThread => ({
  machineId: 'home', machineLabel: 'home', id, title: `Thread ${id}`, project: 'p', status: 'completed',
  needsInput: false, updatedAt: '2026-12-13T10:00:00.000Z', runStartedAt: null, pinIndex: 0, ...over,
})
const asking = (id: string, updatedAt = '2026-12-13T10:00:00.000Z', over: Partial<SummaryThread> = {}) => thread(id, { needsInput: true, updatedAt, ...over })
const ask = (n: Notifier, threads: SummaryThread[], text = 'Run npm test?') => n.update(threads, () => text, [])
const bound = (prefs: Partial<NotifyPrefs> = {}) => {
  const n = new Notifier()
  n.bind('phone', { ...DEFAULT_PREFS, ...prefs })
  return n
}

describe('Notifier', () => {
  it('sends nothing to a phone that never sent the widget key', () => {
    const n = new Notifier()
    ask(n, [asking('a')])
    expect(n.poll('stranger', [])).toBeNull()
  })

  it('sends each asking thread once, oldest first, by name only by default', () => {
    const n = bound()
    ask(n, [asking('b', '2026-12-13T10:05:00.000Z'), asking('a', undefined, { pinIndex: null }), thread('c')])
    const first = n.poll('phone', [])!
    expect(first).toMatchObject({ title: 'Needs you: Thread a', description: 'Waiting for your answer.' })
    expect(n.poll('phone', [])!.id).toBe(first.id) // not accepted yet: offered again
    const second = n.poll('phone', [first.id])!
    expect(second.title).toBe('Needs you: Thread b')
    expect(n.poll('phone', [first.id, second.id])).toBeNull()
  })

  it('says what is asked when the phone wants a summary', () => {
    const n = bound({ detail: 'summary' })
    ask(n, [asking('a')])
    expect(n.poll('phone', [])!.description).toBe('Run npm test?')
  })

  it('keeps one id while a thread keeps asking, and a new one when it asks again', () => {
    const n = bound()
    ask(n, [asking('a')])
    const id = n.poll('phone', [])!.id
    ask(n, [asking('a', '2026-12-13T10:01:00.000Z')])
    expect(n.poll('phone', [])!.id).toBe(id)
    ask(n, [thread('a')])
    expect(n.poll('phone', [id])).toBeNull()
    ask(n, [asking('a', '2026-12-13T11:00:00.000Z')])
    expect(n.poll('phone', [])!.id).not.toBe(id)
  })

  it('tells of a pinned thread that finished, with its reply as the summary', () => {
    const n = bound({ detail: 'summary' })
    ask(n, [thread('a', { status: 'running' }), thread('b', { status: 'running', pinIndex: null })])
    ask(n, [thread('a', { updatedAt: '2026-12-13T10:09:00.000Z' }), thread('b', { pinIndex: null })])
    expect(n.needSummary().map(e => e.threadId)).toEqual(['a', 'b'])
    n.setSummary(n.needSummary()[0].id, 'All   tests pass.')
    const notice = n.poll('phone', [])!
    expect(notice).toMatchObject({ title: 'Finished: Thread a', description: 'All tests pass.' })
    expect(n.poll('phone', [notice.id])).toBeNull() // b is not pinned
  })

  it('follows the finished and failed choices', () => {
    const n = bound({ finishedPinned: false, failed: 'all' })
    ask(n, [thread('a', { status: 'running' }), thread('b', { status: 'running', pinIndex: null })])
    ask(n, [thread('a'), thread('b', { status: 'failed' })])
    const notice = n.poll('phone', [])!
    expect(notice.title).toBe('Failed: Thread b')
    expect(n.poll('phone', [notice.id])).toBeNull()
  })

  it('tells only of pinned threads that failed by default', () => {
    const n = bound()
    ask(n, [thread('a', { status: 'running' }), thread('b', { status: 'running', pinIndex: null })])
    ask(n, [thread('a', { status: 'failed' }), thread('b', { status: 'failed', pinIndex: null })])
    const notice = n.poll('phone', [])!
    expect(notice.title).toBe('Failed: Thread a')
    expect(n.poll('phone', [notice.id])).toBeNull()
  })

  it('does not count runs that ended before the bridge started', () => {
    const n = bound()
    ask(n, [thread('a')])
    expect(n.poll('phone', [])).toBeNull()
  })

  it('holds notices during quiet hours', () => {
    const n = bound({ quietFrom: '22:00', quietTo: '07:00', tz: 'UTC' })
    ask(n, [asking('a')])
    expect(n.poll('phone', [], Date.parse('2026-12-13T23:30:00Z'))).toBeNull()
    expect(n.poll('phone', [], Date.parse('2026-12-14T07:00:00Z'))).not.toBeNull()
  })

  it('shows a test notice once it is due, even with nothing else to say', () => {
    const n = bound()
    n.test(Date.now() + 60_000)
    expect(n.poll('phone', [])).toBeNull()
    const now = n.test(Date.now() - 1)
    expect(n.poll('phone', [])!.id).toBe(now.id)
    expect(n.poll('phone', [now.id])).toBeNull()
  })

  it('drops a test notice 10 minutes after its time', () => {
    const n = bound()
    n.test(Date.now() - 3 * 3_600_000)
    expect(n.poll('phone', [])).toBeNull()
  })

  it('waits a little for the summary of a run that ended, then goes without it', () => {
    const at = Date.parse('2026-12-13T10:10:00Z')
    const run = (n: Notifier) => {
      n.update([thread('a', { status: 'running' })], () => '', [], at)
      n.update([thread('a')], () => '', [], at)
    }
    const plain = bound()
    run(plain)
    expect(plain.poll('phone', [], at)!.description).toBe('Ready for your next message.')
    const n = bound({ detail: 'summary' })
    run(n)
    expect(n.poll('phone', [], at)).toBeNull()
    expect(n.poll('phone', [], at + 2 * 60_000)!.description).toBe('Ready for your next message.') // the read never came
    n.setSummary(n.needSummary()[0].id, 'All tests pass.')
    expect(n.poll('phone', [], at)!.description).toBe('All tests pass.')
  })

  it('keeps the ack of a notice still on offer however many others come after it', () => {
    const n = bound()
    const others = Array.from({ length: 300 }, (_, i) => asking(`t${i}`))
    ask(n, [asking('a'), ...others])
    const id = 'home:a:2026-12-13T10:00:00.000Z'
    n.poll('phone', [id])
    // Real acks of threads that then stopped asking, a few at a time.
    const ids = others.map(t => `home:${t.id}:${t.updatedAt}`)
    for (let i = 0; i < ids.length; i += 50) n.poll('phone', ids.slice(i, i + 50))
    ask(n, [asking('a')])
    expect(n.poll('phone', [])).toBeNull()
  })

  it('ignores accepted ids that are not notices on offer', () => {
    const n = bound()
    ask(n, [asking('a')])
    const id = n.poll('phone', [])!.id
    n.poll('phone', [id])
    n.poll('phone', Array.from({ length: 400 }, (_, i) => `junk:${i}`))
    expect(n.poll('phone', [])).toBeNull()
  })
})

describe('limits and spend', () => {
  const machine = (usedPercent: number, costUsd: number): PageMachine => ({
    id: 'home', label: 'home', online: true,
    insights: {
      ...emptyInsights(),
      limits: [{ key: 'a', driver: 'claudeAgent', provider: 'Claude', name: 'a@x.com', email: 'a@x.com', plan: null, source: null, machineId: 'home', workspaceId: null, windows: [{ id: 'w', kind: 'weekly', label: 'Weekly', usedPercent }], credits: 0, reset: null, unavailable: null }],
      usage: { today: { costUsd, tokens: 0, cachedShare: 0 }, week: { costUsd, tokens: 0, cachedShare: 0 }, models: [] },
    },
  })
  // 23:30 in London is already tomorrow in Tokyo.
  const late = Date.parse('2026-12-13T23:30:00Z')
  const nextDay = Date.parse('2026-12-14T23:30:00Z')

  it('warns of a limit and of the budget once a day, in the phone\'s day', () => {
    const n = bound({ budget: 25, tz: 'Europe/London' })
    n.update([], () => '', [machine(95, 30)])
    const limit = n.poll('phone', [], late)!
    expect(limit).toMatchObject({ title: 'T3 Code limit', description: 'Claude weekly 95% used' })
    const spend = n.poll('phone', [limit.id], late)!
    expect(spend).toMatchObject({ title: 'T3 Code spend', description: "Today's spend is $30.00, over your $25.00 budget." })
    expect(n.poll('phone', [spend.id], late)).toBeNull()
    expect(n.poll('phone', [], nextDay)!.id).not.toBe(limit.id)
  })

  it('counts the day in the phone\'s time zone', () => {
    const london = bound({ tz: 'Europe/London' }); london.update([], () => '', [machine(95, 0)])
    const tokyo = bound({ tz: 'Asia/Tokyo' }); tokyo.update([], () => '', [machine(95, 0)])
    expect(london.poll('phone', [], late)!.id).toMatch(/2026-12-13$/)
    expect(tokyo.poll('phone', [], late)!.id).toMatch(/2026-12-14$/)
  })

  it('stays quiet under the limit and the budget, or when turned off', () => {
    const under = bound({ budget: 25 }); under.update([], () => '', [machine(80, 20)])
    expect(under.poll('phone', [], late)).toBeNull()
    const off = bound({ budget: 25, limitPercent: 0, overBudget: false }); off.update([], () => '', [machine(95, 30)])
    expect(off.poll('phone', [], late)).toBeNull()
  })
})

describe('saved state', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true }); vi.restoreAllMocks() })
  const fileIn = () => { dir = mkdtempSync(join(tmpdir(), 'notify-')); return join(dir, 'state/notify.json') }

  it('does not show a pop-up again after a restart', () => {
    const file = fileIn()
    const before = new Notifier(file)
    before.bind('phone', DEFAULT_PREFS)
    ask(before, [asking('a')])
    const notice = before.poll('phone', [])!
    before.poll('phone', [notice.id])
    const after = new Notifier(file)
    ask(after, [asking('a')])
    expect(after.knows('phone')).toBe(true)
    expect(after.poll('phone', [])).toBeNull()
  })

  it('keeps a wait\'s id across a restart, even after the thread moved on', () => {
    const file = fileIn()
    const before = new Notifier(file)
    before.bind('phone', DEFAULT_PREFS)
    ask(before, [asking('a')])
    before.poll('phone', [before.poll('phone', [])!.id])
    ask(before, [asking('a', '2026-12-13T10:03:00.000Z')])
    expect(before.poll('phone', [])).toBeNull()
    const after = new Notifier(file)
    // Before the first read the machine is offline and its threads unknown: the wait is kept.
    after.update([], () => '', [{ id: 'home', label: 'home', online: false, insights: emptyInsights() }])
    ask(after, [asking('a', '2026-12-13T10:03:00.000Z')])
    expect(after.poll('phone', [])).toBeNull()
  })

  it('writes the whole file privately, with nothing left beside it', () => {
    const file = fileIn()
    new Notifier(file).bind('phone', DEFAULT_PREFS)
    expect(readdirSync(join(dir, 'state'))).toEqual(['notify.json'])
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, 'state')).mode & 0o777).toBe(0o700)
  })

  it('starts empty and says so when the file is corrupt', () => {
    const file = fileIn()
    new Notifier(file).bind('phone', DEFAULT_PREFS)
    writeFileSync(file, '{"recipients": [')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(new Notifier(file).knows('phone')).toBe(false)
    expect(error).toHaveBeenCalledWith(expect.stringContaining('cannot read'))
  })

  it('starts quietly when there is no file yet', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(new Notifier(fileIn()).boundCount).toBe(0)
    expect(error).not.toHaveBeenCalled()
  })
})

describe('prefs', () => {
  it('reads what the phone sends, and falls back to defaults', () => {
    expect(parsePrefs('{"asking":false,"detail":"summary","budget":25,"tz":"Europe/London","quietFrom":"22:00","quietTo":"7am"}'))
      .toMatchObject({ asking: false, detail: 'summary', budget: 25, tz: 'Europe/London', quietFrom: '22:00', quietTo: '', finishedPinned: true })
    expect(parsePrefs('not json')).toBeNull()
    expect(parsePrefs('{"tz":"Nowhere/Else"}')!.tz).toBe('UTC')
  })

  it('knows quiet hours across midnight and within a day', () => {
    const at = (t: string) => Date.parse(`2026-12-13T${t}:00Z`)
    const night = { quietFrom: '22:00', quietTo: '07:00', tz: 'UTC' }
    expect(isQuiet(night, at('23:00'))).toBe(true)
    expect(isQuiet(night, at('06:59'))).toBe(true)
    expect(isQuiet(night, at('12:00'))).toBe(false)
    expect(isQuiet({ ...night, quietFrom: '12:00', quietTo: '13:00' }, at('12:30'))).toBe(true)
    expect(isQuiet({ ...night, quietFrom: '', quietTo: '' }, at('23:00'))).toBe(false)
  })
})

it('puts the notify endpoint next to the widget endpoint', () => {
  expect(notifyEndpoint('https://home.example.ts.net:8444/widget')).toBe('https://home.example.ts.net:8444/notify')
  expect(notifyEndpoint('https://home.example.ts.net:8444/secret-path/widget')).toBe('https://home.example.ts.net:8444/secret-path/notify')
})
