// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Fleet } from '../fleet'
import { browserStore } from '../store'
import { App } from './App'

const net = { fetch: vi.fn(async () => { throw new Error('Unexpected network access') }), WebSocket, inEven: false }
const open = async () => {
  const fleet = new Fleet(net, browserStore, 'test')
  await fleet.init()
  render(<App fleet={fleet} />)
  return fleet
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  for (const name of ["localStorage", "sessionStorage"]) {
    const data = new Map<string, string>()
    vi.stubGlobal(name, { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) })
  }
  net.fetch.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  expect(net.fetch).not.toHaveBeenCalled()
})

describe('phone in demo mode', () => {
  it('opens the selected demo thread on the glasses and expands the list', async () => {
    const fleet = await open()
    const handler = vi.fn(async () => true)
    fleet.setOpenHandler(handler)
    fireEvent.click(screen.getByText('Try the demo'))
    fireEvent.click(await screen.findByText('Pick a charting library'))
    expect(handler).toHaveBeenCalledWith('demo', 'd7')
    expect((await screen.findByRole('status')).textContent).toContain('Opened')
    fireEvent.click(screen.getByText(/Show \d+ more/))
    expect(screen.getByText('Onboarding email copy')).toBeTruthy()
  })

  it('lists the other threads by project when asked', async () => {
    const fleet = await open()
    fireEvent.click(screen.getByText('Try the demo'))
    expect(await screen.findByText('Other threads')).toBeTruthy()
    await fleet.updateSettings({ groupByProject: true })
    await waitFor(() => expect(screen.queryByText('Other threads')).toBeNull())
    expect(screen.getByText('storefront')).toBeTruthy()
  })

  it('persists alert preferences and the open screen after reopening', async () => {
    const fleet = await open()
    fireEvent.click(screen.getByText('Try the demo'))
    fireEvent.click(await screen.findByRole('button', { name: 'Alerts' }))
    const getSwitch = () => screen.getByRole('switch', { name: 'A thread fails' })
    const initial = fleet.state.settings.alerts.failed
    fireEvent.click(getSwitch())
    await waitFor(() => expect(getSwitch().getAttribute('aria-checked')).toBe(String(!initial)))
    cleanup()
    const next = await open()
    expect(next.state.settings.alerts.failed).toBe(!initial)
    expect(getSwitch().getAttribute('aria-checked')).toBe(String(!initial))
  })

  it('pins and unpins a thread, and says why it could not', async () => {
    const fleet = await open()
    fireEvent.click(screen.getByText('Try the demo'))
    const pinned = () => fleet.state.threads.some(t => t.title.startsWith('Bump Node'))
    fireEvent.click(await screen.findByRole('button', { name: /^Pin Bump Node/ }))
    await waitFor(() => expect(pinned()).toBe(true))
    expect((await screen.findByRole('status')).textContent).toContain('Pinned')
    fireEvent.click(screen.getByText(/Show \d+ more/))
    const unpin = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Unpin Bump Node/ })
    await waitFor(() => expect(unpin().disabled).toBe(false))
    vi.spyOn(fleet.machine('demo')!, 'setPinned').mockRejectedValueOnce(new Error('T3 is offline'))
    fireEvent.click(unpin())
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('T3 is offline'))
    await waitFor(() => expect(unpin().disabled).toBe(false))
    fireEvent.click(unpin())
    await waitFor(() => expect(pinned()).toBe(false))
  })

  it('goes back to the home screen by swipe after a reload lost the history', async () => {
    await open()
    fireEvent.click(screen.getByText('Try the demo'))
    fireEvent.click(await screen.findByRole('button', { name: 'Display' }))
    cleanup()
    history.replaceState(null, '')
    await open()
    expect(await screen.findByRole('heading', { name: 'Display' })).toBeTruthy()
    expect(history.state).toBeNull() // not before a touch: phones would skip it
    fireEvent.pointerUp(document.body)
    expect(history.state).toEqual({ screen: 'display' })
    history.back()
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Display' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Display' })).toBeTruthy()
  })

  it('goes back to the home screen with the arrow', async () => {
    await open()
    fireEvent.click(screen.getByText('Try the demo'))
    fireEvent.click(await screen.findByRole('button', { name: 'Display' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Display')
    expect(screen.queryByText('Pinned')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByText('Pinned')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Thread Lens')
  })

  it('shows minimal scopes and supports read-only pairing without submitting', async () => {
    await open()
    const command = () => screen.getByLabelText('Pairing command').textContent
    expect(command()).toBe('t3 auth pairing create --scope orchestration:read --scope orchestration:operate --scope relay:read')
    fireEvent.click(screen.getByText(/Pairing permissions/))
    fireEvent.click(screen.getByRole('switch', { name: 'Manage providers' }))
    expect(command()).toContain('providers:manage')
    fireEvent.click(screen.getByRole('switch', { name: 'Read only' }))
    expect(command()).toBe('t3 auth pairing create --scope orchestration:read --scope relay:read')
    expect(screen.queryByRole('switch', { name: 'Manage providers' })).toBeNull()
  })
})
