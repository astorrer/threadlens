import { describe, expect, it, vi } from 'vitest'
import type { Net } from '../net'
import { exchangePairing, fetchConnectOrigin, fetchThread, findServer, sessionIdForRemoval, uploadUrl } from './http'

describe('uploadUrl', () => {
  const origin = 'https://mac.tail.ts.net'

  it('keeps a path on the paired origin', () => {
    expect(uploadUrl(origin, '/api/attachments/voice.wav')).toBe('https://mac.tail.ts.net/api/attachments/voice.wav')
    expect(uploadUrl(origin, '/api/attachments/voice.wav?sig=abc')).toBe('https://mac.tail.ts.net/api/attachments/voice.wav?sig=abc')
  })

  it('rejects anything that would leave the paired origin', () => {
    for (const bad of [
      '@other.ts.net/voice.wav',
      'https://other.ts.net/voice.wav',
      '//other.ts.net/voice.wav',
      '/voice.wav@other.ts.net',
      'voice.wav',
      '',
      '/voice.wav\nHost: other.ts.net',
    ]) {
      expect(() => uploadUrl(origin, bad)).toThrow(/rejected/)
    }
  })
})

describe('fetchConnectOrigin', () => {
  const session = { origin: 'https://m.example.ts.net', accessToken: 'x', expiresAt: 0, scope: 'orchestration:read relay:read' }
  const linked = { linked: true, linkRevoked: false, managedTunnelActive: true, tunnelHostname: 'prod-1.t3coderelay.com' }
  const ask = (body: object, status = 200, scope = session.scope) =>
    fetchConnectOrigin({ fetch: async () => Response.json(body, { status }) } as unknown as Net, { ...session, scope })
  it('gives the address only while T3 Connect is usable, and only a T3 Connect one', async () => {
    expect(await ask(linked)).toBe('https://prod-1.t3coderelay.com')
    expect(await ask({ ...linked, linkRevoked: true })).toBeNull()
    expect(await ask({ ...linked, managedTunnelActive: false })).toBeNull()
    expect(await ask({ ...linked, tunnelHostname: 'evil.example/x.t3coderelay.com' })).toBeNull()
    expect(await ask({ linked: true })).toBeNull()
    expect(await ask({}, 403)).toBeNull()
    expect(await ask(linked, 200, 'orchestration:read')).toBeNull()
  })
})

describe('findServer', () => {
  it('gives up on a server that never answers', async () => {
    vi.useFakeTimers()
    const found = findServer({ fetch: () => new Promise(() => {}) } as unknown as Net, 'https://lan.example')
    const failed = expect(found).rejects.toThrow("Can't reach lan.example")
    await vi.advanceTimersByTimeAsync(12_000)
    await failed
    vi.useRealTimers()
  })
})

describe('pairing permissions', () => {
  const target = { origin: 'https://machine.example.ts.net', credential: 'one-time' }
  it('limits even a broad pairing code to the selected scopes', async () => {
    const scopes: string[] = []
    const net = { fetch: async (_input: string, init: { body: URLSearchParams }) => {
      scopes.push(init.body.get('scope')!)
      return Response.json({ access_token: 'token', expires_in: 3600, scope: 'orchestration:read' })
    } } as unknown as Net
    const session = await exchangePairing(net, target, 'test')
    expect(session.scope).toBe('orchestration:read')
    await exchangePairing(net, target, 'test', { readOnly: true, providers: true })
    await exchangePairing(net, target, 'test', { diagnostics: true, providers: true })
    expect(scopes).toEqual([
      'orchestration:read orchestration:operate relay:read',
      'orchestration:read relay:read',
      'orchestration:read orchestration:operate diagnostics:read providers:manage relay:read',
    ])
  })

  it('never uses a token or arbitrary server text as a command argument', async () => {
    const session = { origin: target.origin, accessToken: 'secret', expiresAt: 9999999999999, scope: 'read' }
    for (const sessionId of ['secret', '-f', 'id with spaces', 'abc; echo example']) {
      const net = { fetch: async () => Response.json({ authenticated: true, sessionId }) } as unknown as Net
      expect(await sessionIdForRemoval(net, session)).toBeUndefined()
    }
  })
})

describe('fetchThread', () => {
  const session = { origin: 'https://box.test', accessToken: 't', expiresAt: Date.now() + 60_000, scope: 'orchestration:read' }
  const body = { snapshotSequence: 7, projection: { messages: [] } }

  it('asks again at a fresh address when the Even bridge hands back a bare 304', async () => {
    const fetch = vi.fn(async (input: string) => input.includes('&fresh=') ? Response.json(body) : new Response(null, { status: 304 }))
    expect(await fetchThread({ fetch } as unknown as Net, session, 'a b')).toEqual(body)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][0]).toBe('https://box.test/api/orchestration/threads/a%20b/bounded?compactTurnItems=1&dedupeBodies=1&compactIds=1')
    expect(fetch.mock.calls[1][0]).toMatch(/&fresh=\d+$/)
    expect(fetch.mock.calls.map(c => (c as unknown as [string, RequestInit])[1].cache)).toEqual(['no-store', 'no-store'])
  })

  it('asks once when the server sends the thread', async () => {
    const fetch = vi.fn(async () => Response.json(body))
    expect(await fetchThread({ fetch } as unknown as Net, session, 'a')).toEqual(body)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('still fails when the fresh ask is not answered either', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 304 }))
    await expect(fetchThread({ fetch } as unknown as Net, session, 'a')).rejects.toThrow('T3 server returned 304.')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
