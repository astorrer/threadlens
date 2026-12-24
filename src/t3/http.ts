import type { Net } from '../net'
import { pairingScopes, type PairPermissions, type PairingTarget } from './pairing'
import type { Session } from './session'
import type { ShellSnapshot, ThreadBounded } from './types'

const PROTOCOL = { 'x-t3-orchestration-protocol': '2' }

export class AuthError extends Error {
  constructor(message = 'Session expired. Pair again.') {
    super(message)
    this.name = 'AuthError'
  }
}

const headers = (session: Session, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${session.accessToken}`,
  ...PROTOCOL,
  ...extra,
})

async function json<T>(response: Response): Promise<T> {
  if (response.status === 401 || response.status === 403) throw new AuthError()
  if (!response.ok) throw new Error(`T3 server returned ${response.status}.`)
  return (await response.json()) as T
}

/** Exchange a one-time pairing credential for a long-lived bearer session. */
export async function exchangePairing(net: Net, target: PairingTarget, label: string, permissions?: PairPermissions): Promise<Session> {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: target.credential,
    subject_token_type: 'urn:t3:params:oauth:token-type:environment-bootstrap',
    requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    scope: pairingScopes(permissions).join(' '),
    client_label: label,
    client_device_type: 'mobile',
  })
  const response = await net.fetch(`${target.origin}/oauth/token`, { method: 'POST', body })
  if (response.status === 400 || response.status === 401) {
    throw new Error('Pairing code rejected. Codes are single-use and expire in minutes; make a new one.')
  }
  const result = await json<{ access_token: string; expires_in: number; scope: string }>(response)
  return {
    origin: target.origin,
    accessToken: result.access_token,
    expiresAt: Date.now() + result.expires_in * 1000,
    scope: result.scope,
  }
}

// The server identifies our own session but forbids revoking it with its own token.
export async function sessionIdForRemoval(net: Net, session: Session): Promise<string | undefined> {
  try {
    const response = await net.fetch(session.origin + '/api/auth/session', {
      headers: headers(session), signal: AbortSignal.timeout(5000), redirect: 'error',
    })
    if (!response.ok) return
    const { authenticated, sessionId } = await response.json()
    if (authenticated === true && typeof sessionId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(sessionId) && sessionId !== session.accessToken) return sessionId
  } catch { /* older servers and offline machines can use the session list */ }
}

export async function fetchShell(net: Net, session: Session): Promise<ShellSnapshot> {
  const response = await net.fetch(
    `${session.origin}/api/orchestration/shell?omitIdleSubagents=1&omitOlderSettled=1`,
    { headers: headers(session) },
  )
  return json<ShellSnapshot>(response)
}

/**
 * T3 tags each thread with an ETag. Inside the Even app, fetch goes through a native bridge that keeps
 * its own HTTP cache, sends If-None-Match, and hands the bare 304 to us instead of the cached body; an
 * unchanged thread then would not open. So ask for no cache, and if a 304 comes anyway, ask again at
 * an address the bridge has never cached.
 */
export async function fetchThread(net: Net, session: Session, threadId: string): Promise<ThreadBounded> {
  const url = `${session.origin}/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded?compactTurnItems=1&dedupeBodies=1&compactIds=1`
  const init: RequestInit = { headers: headers(session), cache: 'no-store' }
  let response = await net.fetch(url, init)
  if (response.status === 304) response = await net.fetch(`${url}&fresh=${Date.now()}`, init)
  return json<ThreadBounded>(response)
}

export async function mintSocketTicket(net: Net, session: Session): Promise<string> {
  const response = await net.fetch(`${session.origin}/api/auth/websocket-ticket`, {
    method: 'POST',
    headers: headers(session, { 'content-type': 'application/json' }),
    body: '{}',
  })
  return (await json<{ ticket: string }>(response)).ticket
}

/**
 * The upload target has to be a path on the paired origin. String-joining the origin and a
 * server-supplied URL would let `@other-host` send the recording somewhere else.
 */
export function uploadUrl(origin: string, relativeUrl: string): string {
  const base = new URL(origin)
  const pathOnly = relativeUrl.startsWith('/') && !relativeUrl.startsWith('//') && !/[\s\\@]/.test(relativeUrl) && !relativeUrl.includes('://')
  const target = pathOnly ? new URL(relativeUrl, base) : null
  if (!target || target.origin !== base.origin) throw new Error('Audio upload was rejected.')
  return target.toString()
}

export async function uploadAttachment(net: Net, session: Session, relativeUrl: string, bytes: Uint8Array): Promise<void> {
  const response = await net.fetch(uploadUrl(session.origin, relativeUrl), { method: 'POST', body: bytes as BodyInit })
  if (!response.ok) throw new Error(`Audio upload failed (${response.status}).`)
}

export interface Descriptor {
  environmentId: string
  label: string
  platform?: { os?: string }
}

/** Public identity of a server: lets re-pairing the same machine replace it instead of duplicating it. */
const PAIR_TIMEOUT_MS = 12_000

/** Why a server being paired did not answer, in terms of what to check. */
function unreachable(origin: string) {
  const { host } = new URL(origin)
  if (host.endsWith('.ts.net')) return `Can't reach ${host}. Check that Tailscale is on, on this phone and the machine.`
  if (host.endsWith('.t3coderelay.com')) return `Can't reach ${host}. Check that the machine is awake with T3 Connect on.`
  return `Can't reach ${host}. Check the address and that T3 is running.`
}

/** The descriptor of a server about to be paired. Always settles, with an error worth reading. */
export async function findServer(net: Net, origin: string): Promise<Descriptor> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // Even's native fetch bridge may ignore AbortSignal, so bound the wait here too.
    const response = await Promise.race([
      net.fetch(`${origin}/.well-known/t3/environment`, { signal: AbortSignal.timeout(PAIR_TIMEOUT_MS) }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), PAIR_TIMEOUT_MS) }),
    ]).catch(() => null)
    if (!response || response.status >= 500) throw new Error(unreachable(origin))
    return await readDescriptor(response, origin)
  } finally { clearTimeout(timer) }
}

/** The machine's T3 Connect address, when its tunnel is up and this session may ask. */
export async function fetchConnectOrigin(net: Net, session: Session): Promise<string | null> {
  if (!session.scope.split(/\s+/).includes('relay:read')) return null
  try {
    const response = await net.fetch(`${session.origin}/api/connect/link-state`, { headers: headers(session), signal: AbortSignal.timeout(5000), redirect: 'error' })
    if (!response.ok) return null
    const { linked, linkRevoked, managedTunnelActive, tunnelHostname: host } = await response.json()
    if (!linked || linkRevoked || managedTunnelActive === false) return null
    return typeof host === 'string' && /^[a-z0-9-]+\.t3coderelay\.com$/.test(host) ? ['https', host].join(':' + '//') : null
  } catch { return null }
}

export async function fetchDescriptor(net: Net, origin: string, timeoutMs = 0): Promise<Descriptor> {
  const response = await net.fetch(`${origin}/.well-known/t3/environment`, timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : undefined)
  return readDescriptor(response, origin)
}

async function readDescriptor(response: Response, origin: string): Promise<Descriptor> {
  if (!response.ok) throw new Error('That address does not look like a T3 server.')
  const body = (await response.json().catch(() => null)) as Partial<Descriptor> | null
  if (!body?.environmentId) throw new Error('That address does not look like a T3 server.')
  return { environmentId: body.environmentId, label: body.label || new URL(origin).host }
}
