import { vi } from 'vitest'
import type { Net } from '../src/net'
import type { Session } from '../src/t3/session'
import type { ThreadShell } from '../src/t3/types'

/** What a handler for one RPC gets back: a value to succeed with, or a thrown error to fail with. */
type Handler = (payload: never) => unknown
interface Frame { _tag: string; id?: string; requestId?: string; tag?: string; payload?: unknown }

/** Returned by a handler to leave a request hanging. */
export const NO_REPLY = Symbol('no reply')
export const NOW = '2026-12-22T10:00:00.000Z'

export const shellThread = (id: string, extra: Partial<ThreadShell> = {}): ThreadShell => ({
  id, projectId: 'web', title: `Thread ${id}`, status: 'completed', pinnedAt: NOW, pinOrderKey: id, createdAt: NOW, updatedAt: NOW,
  archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: { relationshipToParent: null }, ...extra,
})

/**
 * A pretend T3 server speaking the same HTTP routes and WebSocket frames as the real one, so the client
 * code runs unmodified. Unknown requests fail loudly instead of returning an empty success.
 */
export function t3Server(origin = 'https://box.example.ts.net', environmentId = 'box', label = 'Box') {
  const session: Session = {
    origin, accessToken: `token-${Math.random()}`, expiresAt: Date.now() + 86_400_000,
    scope: 'orchestration:read orchestration:operate diagnostics:read providers:manage',
  }
  const threads = [shellThread('a'), shellThread('b')]
  const projects = [{ id: 'web', title: 'Storefront' }]
  const bodies: Record<string, unknown> = {}
  const uploads: Array<{ path: string; bytes: number }> = []
  /** Every request made over the socket, in order. */
  const calls: Array<{ tag: string; payload: Record<string, unknown> }> = []
  const handlers: Record<string, Handler> = {
    'orchestration.dispatchCommand': () => ({}),
    'orchestration.launchThread': () => ({ threadId: 'new-thread' }),
    'projects.ensureScratch': () => ({ projectId: 'scratch-id' }),
    'attachments.createUploadUrl': () => ({ attachmentId: 'att-1', relativeUrl: '/api/attachments/att-1' }),
    'server.getConfig': () => ({
      providers: [
        { instanceId: 'claude', displayName: 'Claude', models: [{ slug: 'big', name: 'Big model' }, { slug: 'small' }] },
        { instanceId: 'off', enabled: false, models: [{ slug: 'hidden' }] },
        { instanceId: 'missing', installed: false, models: [{ slug: 'hidden' }] },
      ],
      settings: { defaultModelSelection: { instanceId: 'claude', model: 'big' }, defaultRuntimeMode: 'full-access' },
    }),
  }
  const state = { unauthorized: false, offline: false, socketsBlocked: false }
  /** One-time pairing codes `/oauth/token` accepts, and what each exchange asked for. */
  const codes = new Set<string>()
  const exchanged: Array<{ code: string; scope: string }> = []
  const sockets = new Set<FakeSocket>()

  class FakeSocket {
    static OPEN = 1
    readyState = 0
    onopen?: () => void
    onclose?: () => void
    onerror?: () => void
    onmessage?: (event: { data: string }) => void
    /** Subscriptions on this socket, by RPC tag. */
    readonly streams = new Map<string, string>()
    readonly acks: string[] = []
    constructor(readonly url: string) {
      sockets.add(this)
      queueMicrotask(() => {
        if (state.socketsBlocked) return this.close()
        this.readyState = 1
        this.onopen?.()
      })
    }
    close() {
      if (this.readyState === 3) return
      this.readyState = 3
      sockets.delete(this)
      queueMicrotask(() => this.onclose?.())
    }
    receive(frame: unknown) { this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) }) }
    send(raw: string) {
      const frame = JSON.parse(raw) as Frame
      if (frame._tag === 'Ack') { this.acks.push(String(frame.requestId)); return }
      const tag = frame.tag!
      calls.push({ tag, payload: frame.payload as Record<string, unknown> })
      if (/subscribe/i.test(tag)) { this.streams.set(tag, frame.id!); return }
      queueMicrotask(() => {
        try {
          const handler = handlers[tag]
          if (!handler) throw new Error(`The fake server has no ${tag}`)
          const value = handler(frame.payload as never)
          if (value === NO_REPLY) return
          this.receive({ _tag: 'Exit', requestId: frame.id, exit: { _tag: 'Success', value } })
        } catch (error) {
          this.receive({ _tag: 'Exit', requestId: frame.id, exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: { message: (error as Error).message } }] } })
        }
      })
    }
  }

  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    if (state.offline) throw new Error('Network unreachable')
    const url = new URL(input)
    const reply = (body: unknown, status = 200) => Response.json(body, { status })
    if (url.pathname === '/.well-known/t3/environment') return reply({ environmentId, label })
    if (url.pathname.startsWith('/api/attachments/')) {
      uploads.push({ path: url.pathname, bytes: (init!.body as Uint8Array).byteLength })
      return reply({})
    }
    if (url.pathname === '/oauth/token') {
      const form = init!.body as URLSearchParams
      const code = form.get('subject_token')!
      if (!codes.has(code)) return reply({}, 400)
      codes.delete(code)
      exchanged.push({ code, scope: form.get('scope')! })
      session.scope = form.get('scope')!
      return reply({ access_token: session.accessToken, expires_in: 3600, scope: session.scope })
    }
    if (state.unauthorized || new Headers(init?.headers).get('authorization') !== `Bearer ${session.accessToken}`) return reply({}, 401)
    if (url.pathname === '/api/auth/websocket-ticket') return reply({ ticket: 'ticket' })
    if (url.pathname === '/api/auth/session') return reply({ authenticated: true })
    if (url.pathname === '/api/orchestration/shell') return reply({ snapshotSequence: 1, threads, projects })
    const thread = /^\/api\/orchestration\/threads\/([^/]+)\/bounded$/.exec(url.pathname)?.[1]
    if (thread) return bodies[thread] ? reply(bodies[thread]) : reply({}, 404)
    return reply({}, 404)
  })

  return {
    net: { fetch, WebSocket: FakeSocket, inEven: false } as unknown as Net,
    session, threads, projects, bodies, uploads, calls, handlers, state, sockets, fetch, codes, exchanged,
    /** The commands sent to threads, without their random ids. */
    commands: () => calls.filter(c => c.tag === 'orchestration.dispatchCommand').map(c => {
      const { commandId: _c, messageId: _m, ...rest } = c.payload
      return rest
    }),
    /** Pushes items to whoever subscribed to `tag`. */
    push(tag: string, ...values: unknown[]) {
      const open = [...sockets].filter(s => s.streams.has(tag))
      if (!open.length) throw new Error(`Nobody is subscribed to ${tag}`)
      for (const s of open) s.receive({ _tag: 'Chunk', requestId: s.streams.get(tag), values })
    },
    socketFor: (tag: string) => [...sockets].find(s => s.streams.has(tag)),
    dropSockets() { for (const s of [...sockets]) s.close() },
  }
}

/** One second of a loud tone as 16-bit PCM: audible speech as far as the app's checks go. */
export function speech(): Uint8Array {
  const pcm = new Uint8Array(32_000)
  const view = new DataView(pcm.buffer)
  for (let i = 0; i < pcm.length / 2; i++) view.setInt16(i * 2, Math.round(8000 * Math.sin(i / 8)), true)
  return pcm
}

/** One network holding several pretend servers, each answering at its own origin. */
export function network(...servers: Array<ReturnType<typeof t3Server>>): Net {
  const at = (url: string) => servers.find(s => new URL(url).host === new URL(s.session.origin).host)
  const fetch = async (input: string, init?: RequestInit) => {
    const server = at(input)
    if (!server) throw new TypeError('Failed to fetch')
    return server.net.fetch(input, init)
  }
  const first = servers[0].net.WebSocket
  // A constructor that returns the socket of whichever server the address names.
  const WebSocket = function (url: string) { return new (at(url.replace(/^ws/, 'http'))!.net.WebSocket)(url) } as unknown as typeof first
  Object.assign(WebSocket, { OPEN: first.OPEN })
  return { fetch, WebSocket, inEven: false } as unknown as Net
}
