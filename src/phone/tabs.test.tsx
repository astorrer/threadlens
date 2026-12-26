// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeAudio } from '../../test/fakeAudio'
import { network, NOW, t3Server } from '../../test/t3Server'
import { speaker } from '../audio/speaker'
import { speechCache } from '../audio/speechCache'
import { Fleet } from '../fleet'
import type { Net } from '../net'
import { DEFAULT_SETTINGS, newThreadFor, readAloudFor } from '../settings'
import { App } from './App'

function memoryStore(): ConstructorParameters<typeof Fleet>[1] {
  const data = new Map<string, string>()
  return { get: async k => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async k => void data.delete(k) }
}

const offline = { fetch: async () => { throw new Error('Unexpected network access') }, WebSocket, inEven: false } as unknown as Net
let fleet: Fleet

/** The app with the demo running, on the given tab. */
async function openTab(name: string) {
  fleet = new Fleet(offline, memoryStore(), 'test')
  await fleet.init()
  await fleet.startDemo()
  render(<App fleet={fleet} />)
  fireEvent.click(await screen.findByRole('button', { name }))
}

/** Picks an option in the dropdown on the settings row labelled `row`. */
async function choose(row: string, option: string | RegExp) {
  const line = screen.getByText(row, { selector: 'span' }).parentElement!.parentElement!
  fireEvent.click(within(line).getByRole('button'))
  const options = await screen.findAllByRole('button', { name: option })
  fireEvent.click(options.at(-1)!)
}
const saved = (check: () => void) => waitFor(check, { timeout: 2_000 })

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
  const data = new Map<string, string>()
  for (const name of ['localStorage', 'sessionStorage']) {
    vi.stubGlobal(name, { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) })
  }
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})
afterEach(() => {
  cleanup()
  for (const m of fleet.state.machines) fleet.machine(m.id)?.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Voice', () => {
  it('saves how voice messages are sent', async () => {
    await openTab('Voice')
    fireEvent.click(screen.getByRole('switch', { name: 'Transcribe on my T3 machine' }))
    await choose('Time to cancel', 'Send right away')
    await choose('Longest message', '5 minutes')
    expect(screen.getByText(/stops and sends at this length/)).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: 'Review before sending' }))
    expect(await screen.findByText(/stops for review at this length/)).toBeTruthy()
    await saved(() => expect(fleet.state.settings).toMatchObject({ transcribeOnServer: false, sendDelay: 0, maxRecordSeconds: 300, reviewBeforeSend: true }))
  })

  it('saves edited quick replies without the blank ones, and restores the defaults', async () => {
    await openTab('Voice')
    fireEvent.change(screen.getByLabelText('Quick reply 1'), { target: { value: 'Looks good' } })
    fireEvent.change(screen.getByLabelText('Quick reply 2'), { target: { value: '  ' } })
    await saved(() => expect(fleet.state.settings.quickReplies).toEqual(['Looks good', ...DEFAULT_SETTINGS.quickReplies.slice(2)]))
    fireEvent.click(screen.getAllByText('Remove')[0])
    await saved(() => expect(fleet.state.settings.quickReplies).toEqual(DEFAULT_SETTINGS.quickReplies.slice(2)))
    fireEvent.click(screen.getByText('Reset to default'))
    await saved(() => expect(fleet.state.settings.quickReplies).toEqual(DEFAULT_SETTINGS.quickReplies))
  })

  it('saves the text around voice messages', async () => {
    await openTab('Voice')
    fireEvent.change(screen.getByLabelText('Text added to voice messages'), { target: { value: 'Be brief' } })
    fireEvent.change(screen.getByLabelText('Instructions sent with voice messages'), { target: { value: 'Use whisper' } })
    await saved(() => expect(fleet.state.settings).toMatchObject({ voiceNote: 'Be brief', voicePrompt: 'Use whisper' }))
  })

  it('leaves new-thread defaults to the Machines tab', async () => {
    await openTab('Voice')
    expect(screen.queryByText('New threads from the glasses')).toBeNull()
    expect(screen.queryByText('Permissions')).toBeNull()
  })
})

describe('Read aloud', () => {
  const model = (id: string, name: string, voices: string[]) => ({ id, name, voices })
  const catalog = { defaultModel: 'small', apiKeyProvider: null, speedAppliedByProvider: true, models: [model('small', 'Small', ['amy', 'ben']), model('big', 'Big', ['cat', 'dan'])] }
  beforeEach(() => { vi.stubGlobal('Audio', FakeAudio) })
  afterEach(() => { speaker.stop() })

  /** The Voice tab with a machine that can speak, and reading aloud turned on. */
  async function turnedOn() {
    await openTab('Voice')
    const machine = fleet.machine('demo')!
    vi.spyOn(machine, 'speechCatalog').mockResolvedValue(catalog)
    const said = vi.spyOn(machine, 'speech').mockResolvedValue({ url: 'http://t3/speech.mp3', rate: 1 })
    fireEvent.click(screen.getByRole('switch', { name: 'Read replies aloud' }))
    await screen.findByText('Test the voice')
    return said
  }

  it('says it is getting the voices, and why it has none when the machine does not answer', async () => {
    await openTab('Voice')
    const machine = fleet.machine('demo')!
    let fail: (error: Error) => void = () => {}
    vi.spyOn(machine, 'voices').mockReturnValue(new Promise((_, reject) => { fail = reject }))
    fireEvent.click(screen.getByRole('switch', { name: 'Read replies aloud' }))
    await screen.findByText(/Getting the voices on/)
    expect(screen.getByText('Test the voice').closest('button')?.disabled).toBe(true)
    fail(new Error('Demo did not answer. Reading aloud needs T3 0.1.15 or later, and the machine on.'))
    await screen.findByText(/did not answer/)
    expect(screen.queryByText(/Getting the voices on/)).toBeNull()
  })

  it('shows only its switch until it is turned on', async () => {
    await openTab('Voice')
    expect(screen.queryByText('Voice from')).toBeNull()
    expect(screen.queryByText('Turn on sound')).toBeNull()
  })

  it('saves the voice, speed and when to read', async () => {
    await turnedOn()
    await screen.findByText('Voice model')
    await choose('Voice model', 'Big')
    await saved(() => expect(readAloudFor(fleet.state.settings, 'demo')).toMatchObject({ enabled: true, model: 'big', voice: '' }))
    await choose('Voice', 'dan')
    await choose('Speed', '1.5×')
    fireEvent.click(screen.getByRole('switch', { name: 'Skip code' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Auto-read new replies' }))
    await screen.findByText('Auto-read from')
    await choose('Auto-read from', /pinned/i)
    await saved(() => expect(readAloudFor(fleet.state.settings, 'demo')).toMatchObject({ voice: 'dan', speed: 1.5, skipCode: false, autoRead: true, autoReadScope: 'pinned' }))
    await choose('Voice from', 'ElevenLabs')
    await saved(() => expect(readAloudFor(fleet.state.settings, 'demo')).toMatchObject({ provider: 'elevenlabs', model: '', voice: '' }))
  })

  it('tests the voice, with pause and stop at the top of the page', async () => {
    const said = await turnedOn()
    await screen.findByText('Voice model')
    fireEvent.click(screen.getByText('Test the voice'))
    await screen.findByText('Reading aloud')
    expect(said).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Pause reading' }))
    await screen.findByText('Paused')
    fireEvent.click(screen.getByRole('button', { name: 'Resume reading' }))
    await screen.findByText('Reading aloud')
    fireEvent.click(screen.getByRole('button', { name: 'Stop reading' }))
    await screen.findByText('Test the voice')
    expect(speaker.busy).toBe(false)
  })

  it('turned off while reading: the voice stops and the kept audio is removed', async () => {
    await turnedOn()
    await screen.findByText('Voice model')
    const clear = vi.spyOn(speechCache(), 'clear')
    fireEvent.click(screen.getByText('Test the voice'))
    await screen.findByText('Reading aloud')
    fireEvent.click(screen.getByRole('switch', { name: 'Read replies aloud' }))
    expect(speaker.busy).toBe(false)
    expect(speaker.lastEnd).toBe('off')
    expect(clear).toHaveBeenCalledOnce()
    await saved(() => expect(readAloudFor(fleet.state.settings, 'demo').enabled).toBe(false))
  })

  it('turned off for one machine: another machine’s reading goes on', async () => {
    await turnedOn()
    await screen.findByText('Voice model')
    await speaker.speak('reply', 'From the other machine', async () => ({ url: 'http://t3/other.mp3', rate: 1 }), 'other')
    fireEvent.click(screen.getByRole('switch', { name: 'Read replies aloud' }))
    expect(speaker.busy).toBe(true)
    expect(speaker.machineId).toBe('other')
  })

  it('says what is missing on the T3 machine', async () => {
    await openTab('Voice')
    fireEvent.click(screen.getByRole('switch', { name: 'Read replies aloud' }))
    await screen.findByText('Reading aloud needs a paired T3 server.')
    expect(screen.getByText('Test the voice').closest('button')!.disabled).toBe(true)
  })

  it('asks for the tap that lets the phone play sound', async () => {
    vi.spyOn(speaker, 'ready', 'get').mockReturnValue(false)
    await turnedOn()
    const unlock = vi.spyOn(speaker, 'unlock')
    fireEvent.click(await screen.findByText('Turn on sound'))
    expect(unlock).toHaveBeenCalledOnce()
    vi.restoreAllMocks()
  })
})

describe('Pages', () => {
  it('hides a page and moves the opening page off it', async () => {
    await openTab('Pages')
    expect(fleet.state.settings.startPage).toBe('pinned')
    fireEvent.click(screen.getAllByRole('switch')[0])
    await saved(() => expect(fleet.state.settings.pages).not.toContain('pinned'))
    expect(fleet.state.settings.pages).toContain(fleet.state.settings.startPage)
  })

  it('renames and removes a page made by a thread', async () => {
    await openTab('Pages')
    fireEvent.change(screen.getByLabelText('Page name'), { target: { value: 'My PRs' } })
    await saved(() => expect(fleet.state.settings.threadPages[0].title).toBe('My PRs'))
    fireEvent.click(screen.getByText('Remove'))
    await saved(() => expect(fleet.state.settings.threadPages).toEqual([]))
    expect(fleet.state.threads.concat(fleet.state.others).some(t => t.id === 'p1')).toBe(true)
  })

  it('makes a page from a description', async () => {
    await openTab('Pages')
    const make = screen.getByText('Make page').closest('button')!
    expect(make.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('What the new page should show'), { target: { value: 'Open incidents' } })
    fireEvent.click(make)
    expect((await screen.findByRole('status')).textContent).toContain('Page added')
    expect(fleet.state.settings.threadPages.at(-1)?.title).toBe('Open incidents')
  })

  it('says why a page could not be made, and keeps the description', async () => {
    await openTab('Pages')
    vi.spyOn(fleet.machine('demo')!, 'launch').mockRejectedValue(new Error('No model configured'))
    const idea = screen.getByLabelText('What the new page should show') as HTMLTextAreaElement
    fireEvent.change(idea, { target: { value: 'Open incidents' } })
    fireEvent.click(screen.getByText('Make page'))
    expect((await screen.findByRole('status')).textContent).toContain('No model configured')
    expect(idea.value).toBe('Open incidents')
    expect(fleet.state.settings.threadPages).toHaveLength(1)
  })

  it('turns an existing thread into a page', async () => {
    await openTab('Pages')
    await choose('Use a thread', 'Release notes for 2.4')
    await saved(() => expect(fleet.state.settings.threadPages.at(-1)).toMatchObject({ threadId: 'd3', title: 'Release notes for 2.4' }))
  })
})

describe('Display', () => {
  it('saves density, scrolling, clock and list details', async () => {
    await openTab('Display')
    await choose('Density', /compact/i)
    await choose('Each swipe scrolls', /screen/i)
    await choose('Clock', /24/)
    fireEvent.click(screen.getByRole('switch', { name: 'Show per-model limits' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Group by project' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Show T3 groups' }))
    await saved(() => expect(fleet.state.settings).toMatchObject({ density: 'compact', scrollBy: 'page', clock: '24h', perModelLimits: false, groupByProject: true, threadGroups: false }))
  })

  it('shows the widget key only in builds that contain the widget', async () => {
    await openTab('Display')
    expect(screen.queryByLabelText('Widget key')).toBeNull()
  })

  it('saves the widget key', async () => {
    vi.stubEnv('VITE_WIDGET_ENDPOINT', 'https://bridge.test/widget')
    await openTab('Display')
    fireEvent.change(screen.getByLabelText('Widget key'), { target: { value: ' secret ' } })
    await waitFor(async () => expect(await fleet.widgetKey()).toBe('secret'), { timeout: 2_000 })
  })
})

describe('Glasses pop-ups', () => {
  it('are offered only in builds that contain the widget', async () => {
    await openTab('Alerts')
    expect(screen.queryByText('Glasses pop-ups')).toBeNull()
  })

  it('saves what to hear about, where the widget sends it from', async () => {
    vi.stubEnv('VITE_WIDGET_ENDPOINT', 'https://bridge.test/widget')
    const store = memoryStore()
    fleet = new Fleet(offline, store, 'test')
    await fleet.init()
    await fleet.startDemo()
    render(<App fleet={fleet} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Alerts' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Any thread asks me something' }))
    await saved(() => expect(fleet.state.settings.notify.asking).toBe(false))
    fireEvent.click(screen.getByRole('switch', { name: 'A pinned thread finishes' }))
    await saved(() => expect(fleet.state.settings.notify.finishedPinned).toBe(false))
    fireEvent.click(screen.getByRole('switch', { name: "Today's spend passes my budget" }))
    await saved(() => expect(fleet.state.settings.notify.overBudget).toBe(false))
    await choose('The pop-up shows', /summary/)
    await saved(() => expect(fleet.state.settings.notify.detail).toBe('summary'))
    await choose('A limit passes', 'Never')
    await saved(() => expect(fleet.state.settings.notify.limitPercent).toBe(0))
    fireEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }))
    await screen.findByText('From')
    await choose('From', '23:30')
    await saved(async () => expect(JSON.parse((await store.get('t3g2.notifyPrefs'))!)).toMatchObject({
      asking: false, finishedPinned: false, overBudget: false, limitPercent: 0, detail: 'summary', quietFrom: '23:30', quietTo: '07:00',
    }))
  })
})

describe('Alerts', () => {
  it('saves whether to open on what needs you', async () => {
    await openTab('Alerts')
    fireEvent.click(screen.getByRole('switch', { name: 'Open on what needs me' }))
    await saved(() => expect(fleet.state.settings.alerts.openOnAsk).toBe(true))
  })
})

describe('Machines', () => {
  it('sets what new threads on a machine start with, from what it offers', async () => {
    await openTab('Machines')
    fireEvent.click(screen.getByRole('button', { name: /Demo/ }))
    await screen.findByText('Default (demo-model)')
    await choose('Project', 'storefront')
    await choose('Model', 'Demo model · Demo')
    await choose('Permissions', 'Ask before every action')
    await saved(() => expect(newThreadFor(fleet.state.settings, 'demo')).toMatchObject({ projectId: 'web', instanceId: 'demo', model: 'demo-model' }))
    expect(fleet.state.settings.newThreadByMachine.demo.runtimeMode).not.toBe(DEFAULT_SETTINGS.runtimeMode)
    expect(fleet.state.settings.projectId).toBe(DEFAULT_SETTINGS.projectId)
  })

  it('stars models, which then come first in the model picker', async () => {
    await openTab('Machines')
    fireEvent.click(screen.getByRole('button', { name: /Demo/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Starred models/ }))
    fireEvent.click(screen.getByRole('switch', { name: 'Demo model · Demo' }))
    await saved(() => expect(fleet.state.settings.favoriteModels.demo).toEqual([{ instanceId: 'demo', model: 'demo-model', name: 'Demo model · Demo' }]))
    await choose('Model', '★ Demo model · Demo')
    await saved(() => expect(newThreadFor(fleet.state.settings, 'demo')).toMatchObject({ model: 'demo-model' }))
  })

  it('lists a star for a model the machine no longer offers, so it can be taken away', async () => {
    await openTab('Machines')
    await fleet.updateSettings({ favoriteModels: { demo: [{ instanceId: 'old', model: 'gone', name: 'Gone · Old' }] } })
    fireEvent.click(screen.getByRole('button', { name: /Demo/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Starred models/ }))
    fireEvent.click(screen.getByRole('switch', { name: /Gone · Old/ }))
    await saved(() => expect(fleet.state.settings.favoriteModels.demo).toEqual([]))
  })

  it("shows No project when the saved project isn't on this machine", async () => {
    await openTab('Machines')
    await fleet.updateSettings({ projectId: 'elsewhere' })
    fireEvent.click(screen.getByRole('button', { name: /Demo/ }))
    const line = (await screen.findByText('Project', { selector: 'span' })).parentElement!.parentElement!
    expect(within(line).getByRole('button').textContent).toContain('No project')
  })

  /** The real client against a pretend T3 server, starting unpaired. */
  async function unpaired() {
    const server = t3Server()
    const answer = server.fetch.getMockImplementation()!
    const exchange = vi.fn()
    server.fetch.mockImplementation(async (input, init) => {
      if (!input.endsWith('/oauth/token')) return answer(input, init)
      const form = init!.body as URLSearchParams
      exchange(form.get('subject_token'), form.get('scope'))
      if (form.get('subject_token') !== 'good-code') return Response.json({}, { status: 400 })
      return Response.json({ access_token: server.session.accessToken, expires_in: 3600, scope: 'orchestration:read orchestration:operate' })
    })
    fleet = new Fleet(server.net, memoryStore(), 'test')
    await fleet.init()
    render(<App fleet={fleet} />)
    return { server, exchange }
  }
  const pair = (code: string) => {
    fireEvent.change(screen.getByLabelText('Server address or pairing link'), { target: { value: 'box.example.ts.net' } })
    fireEvent.change(screen.getByLabelText('Pairing code'), { target: { value: code } })
    fireEvent.click(screen.getByText('Connect'))
  }

  it('explains a rejected code, then pairs with a good one', async () => {
    const { exchange } = await unpaired()
    pair('old-code')
    await screen.findByText(/Pairing code rejected/)
    expect(fleet.state.machines).toEqual([])
    pair('good-code')
    await saved(() => expect(fleet.state.machines.map(m => m.label)).toEqual(['Box']))
    expect(exchange).toHaveBeenLastCalledWith('good-code', 'orchestration:read orchestration:operate relay:read')
  })

  it('says what to check when the address cannot be reached', async () => {
    const { server } = await unpaired()
    server.fetch.mockRejectedValue(new TypeError('Failed to fetch'))
    pair('good-code')
    await screen.findByText(/Can't reach box\.example\.ts\.net\. Check that Tailscale is on/)
    server.fetch.mockImplementation(async () => new Response('', { status: 530 }))
    fireEvent.change(screen.getByLabelText('Server address or pairing link'), { target: { value: 'prod-1.t3coderelay.com' } })
    fireEvent.click(screen.getByText('Connect'))
    await screen.findByText(/T3 Connect on/)
  })

  it('copies the pairing command, and stays quiet when the web view refuses', async () => {
    await unpaired()
    const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined)
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }))
    fireEvent.click(screen.getByText('Copy'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('t3 auth pairing create --scope orchestration:read --scope orchestration:operate --scope relay:read'))
    expect(screen.queryByText('Copied')).toBeNull()
    fireEvent.click(screen.getByText('Copy'))
    await screen.findByText('Copied')
  })

  it('offers the T3 Connect address the machine reports, and joins it to the same machine', async () => {
    const { server, exchange } = await unpaired()
    const answer = server.fetch.getMockImplementation()!
    server.fetch.mockImplementation(async (input, init) => {
      if (input.endsWith('/api/connect/link-state')) return Response.json({ linked: true, linkRevoked: false, managedTunnelActive: true, tunnelHostname: 'prod-1.t3coderelay.com' })
      if (!input.endsWith('/oauth/token')) return answer(input, init)
      const form = init!.body as URLSearchParams
      exchange(form.get('subject_token'), form.get('scope'))
      return Response.json({ access_token: server.session.accessToken, expires_in: 3600, scope: 'orchestration:read relay:read' })
    })
    pair('good-code')
    fireEvent.click(await screen.findByRole('button', { name: 'Machines' }))
    fireEvent.click(await screen.findByText('Add T3 Connect for Box'))
    // Asks for the same access the Tailscale pairing has: here, read-only.
    expect(screen.getByLabelText('Pairing command').textContent).not.toContain('operate')
    fireEvent.change(screen.getByLabelText('Pairing code'), { target: { value: 'second' } })
    fireEvent.click(screen.getByText('Connect'))
    await saved(() => expect(fleet.state.machines).toMatchObject([{ label: 'Box', route: 'Tailscale', automatic: true }]))
    expect(exchange).toHaveBeenLastCalledWith('second', 'orchestration:read relay:read')
    await waitFor(() => expect(screen.queryByText(/T3 Connect for Box/)).toBeNull())
  })

  it('asks for access:read and access:write only when linked machines are wanted', async () => {
    await unpaired()
    expect(screen.getByLabelText('Pairing command').textContent).not.toContain('access:')
    fireEvent.click(screen.getByRole('switch', { name: 'Linked machines' }))
    expect(screen.getByLabelText('Pairing command').textContent).toContain('--scope access:read --scope access:write')
    expect(screen.getByText(/\+ extras/)).toBeTruthy()
  })

  it('offers the machines linked to a paired one, adds one, and says why another cannot be', async () => {
    const zen = t3Server('https://zen.tail.ts.net', 'zen', 'zen')
    const dev = t3Server('https://dev.tail.ts.net', 'dev', 'dev')
    zen.handlers['peerLinks.list'] = () => ({ links: [
      { environmentId: 'dev', label: 'dev', urls: ['https://dev.tail.ts.net'], access: 'full-access', status: 'reachable' },
      { environmentId: 'mac', label: 'mac', urls: ['https://mac.tail.ts.net'], access: 'full-access', status: 'unreachable' },
    ] })
    zen.handlers['peerLinks.pairClient'] = ({ environmentId }: { environmentId: string }) => {
      if (environmentId === 'mac') return { type: 'unsupported', environmentId, label: 'mac', urls: [], reason: 'unreachable' }
      dev.codes.add('dev-code')
      return { type: 'credential', environmentId, label: 'dev', urls: ['https://dev.tail.ts.net'], credential: 'dev-code', expiresAt: NOW }
    }
    fleet = new Fleet(network(zen, dev), memoryStore(), 'test')
    await fleet.init()
    zen.codes.add('zen-code')
    await fleet.pair('zen.tail.ts.net', 'zen-code', { readOnly: true, linked: true })
    await vi.waitFor(() => zen.push('orchestration.subscribeShell', { kind: 'snapshot', snapshot: { threads: [], projects: [] } }))
    render(<App fleet={fleet} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Machines' }))
    await screen.findByText('2 linked machines found')
    screen.getByText('Linked to zen · Full access · Online')
    screen.getByText('Linked to zen · Full access · Offline')
    screen.getByText(/zen couldn't reach mac when it last tried/)

    fireEvent.click(screen.getByRole('button', { name: 'Add all' }))
    await screen.findByText(/zen can't reach mac now/)
    await saved(() => expect(fleet.state.machines.map(m => m.label)).toEqual(['zen', 'dev']))
    expect(dev.exchanged[0].scope).toBe('orchestration:read relay:read')
    expect(screen.getByText('1 linked machine found')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add mac' }).textContent).toBe('Try again')
    expect(screen.queryByRole('button', { name: 'Add all' })).toBeNull()
  })

  it('tests the connection, turns the machine off and on, and removes it after asking', async () => {
    await unpaired()
    pair('good-code')
    fireEvent.click(await screen.findByRole('button', { name: 'Machines' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Box/ }))
    fireEvent.click(screen.getByText('Test connection'))
    await screen.findByText('Live connection')
    expect(screen.queryByText('Failed')).toBeNull()

    fireEvent.click(screen.getByRole('switch', { name: 'Use this machine' }))
    await saved(() => expect(fleet.state.offMachines).toHaveLength(1))
    expect(fleet.state.threads).toEqual([])
    fireEvent.click(screen.getByRole('switch', { name: 'Use this machine' }))
    await saved(() => expect(fleet.state.machines).toHaveLength(1))

    const sheet = () => within(screen.getByRole('alertdialog', { name: 'Remove Box?' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(sheet().getByText('Cancel'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(fleet.state.machines).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(sheet().getByText('Remove'))
    await saved(() => expect(fleet.state.machines).toEqual([]))
    expect(fleet.state.notice).toContain('t3 auth session')
  })
})

describe('Glasses menu', () => {
  it('moves an item in the chosen menu, and restores the default', async () => {
    await openTab('Display')
    fireEvent.click(screen.getByRole('switch', { name: 'Last pick first' }))
    await saved(() => expect(fleet.state.settings.lastPickFirst).toBe(true))
    await choose('Order of the menu on', 'Thread list')
    expect(screen.getByLabelText<HTMLButtonElement>('Move Settle up').disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Move Snooze until tomorrow up'))
    await saved(() => expect(fleet.state.settings.menuOrder.list?.slice(0, 2)).toEqual(['snooze', 'settle']))
    await saved(() => expect(within(screen.getByLabelText('Menu order: Thread list')).getAllByRole('listitem')[0].textContent).toContain('Snooze'))
    fireEvent.click(screen.getByText('Reset to default'))
    await saved(() => expect(fleet.state.settings.menuOrder).toEqual({}))
  })
})
