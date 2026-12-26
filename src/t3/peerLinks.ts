import type { Net } from '../net'
import { routeName } from './routes'
import { rpc } from './rpc'
import type { Session } from './session'

/**
 * Machines linked to a paired one in T3 (`t3 environment link`). T3 can hand out a one-time pairing code
 * for each, and with that code Thread Lens pairs the linked machine directly, like one paired by hand.
 */
export interface PeerLink {
  environmentId: string
  label: string
  /** Only from `peerLinks.list`; `pairClient` gives them again with the code. */
  urls?: string[]
  /** What agents on the paired machine may do there. Only `full-access` links hand out pairing codes. */
  access?: string
  status?: 'reachable' | 'unreachable' | 'expired'
}

/** T3 checks this scope before it hands out a pairing code for a linked machine. */
export const LINK_SCOPE = 'access:write'
/** `peerLinks.list` (addresses, access, status) needs this; `peerLinks.names` needs nothing extra. */
export const LIST_SCOPE = 'access:read'

export type PairClientResult =
  | { type: 'credential'; environmentId: string; label: string; urls: string[]; credential: string; expiresAt: string }
  | { type: 'unsupported'; environmentId: string; label: string; urls: string[]; reason: UnsupportedReason }

export type UnsupportedReason = 'link_access' | 'version' | 'refused' | 'unreachable'

/**
 * The links of a paired machine; none from a server too old to have links, or one that will not say.
 * Names only, unless the session may read access: that is all pairing needs, as `pairClient` gives the addresses.
 */
export async function listPeerLinks(net: Net, session: Session): Promise<PeerLink[]> {
  const tag = session.scope.split(/\s+/).includes(LIST_SCOPE) ? 'peerLinks.list' : 'peerLinks.names'
  try {
    const { links } = await rpc<{ links?: unknown }>(net, session, tag, {})
    return Array.isArray(links) ? links.filter(isLink) : []
  } catch { return [] }
}

function isLink(value: unknown): value is PeerLink {
  const link = value as Partial<PeerLink> | null
  return typeof link?.environmentId === 'string' && typeof link.label === 'string' && (link.urls === undefined || Array.isArray(link.urls))
}

export function pairClient(net: Net, session: Session, environmentId: string): Promise<PairClientResult> {
  return rpc<PairClientResult>(net, session, 'peerLinks.pairClient', { environmentId })
}

/**
 * The addresses to pair a linked machine at: those Even Hub allows, at most one per route, in T3's route
 * order (Tailscale, then T3 Connect). The first is paired, the second becomes its other route.
 */
export function linkOrigins(urls: readonly string[]): string[] {
  const allowed = urls.flatMap(url => {
    try {
      const origin = new URL(url).origin
      return routeName(origin) ? [origin] : []
    } catch { return [] }
  })
  return (['Tailscale', 'T3 Connect'] as const).flatMap(route => allowed.filter(o => routeName(o) === route).slice(0, 1))
}

export const linkOrigin = (urls: readonly string[]): string | undefined => linkOrigins(urls)[0]

/** What `peerLinks.list` says of a link, for the phone: its access and whether it answers. */
export function linkDetails(link: PeerLink): string | undefined {
  const access = link.access && ({
    'full-access': 'Full access', 'auto': 'Auto', 'auto-accept-edits': 'Accepts edits', 'approval-required': 'Asks first', 'read-only': 'Read only',
  } as Record<string, string>)[link.access] || link.access
  const status = link.status && { reachable: 'Online', unreachable: 'Offline', expired: 'Expired' }[link.status]
  return [access, status].filter(Boolean).join(' · ') || undefined
}

/** A link that can still be tried, but probably won't work now. */
export function linkWarning(link: PeerLink, via: { label: string }): string | undefined {
  if (link.status === 'unreachable') return `${via.label} couldn't reach ${link.label} when it last tried. It may be asleep or offline.`
}

export function unsupportedText(reason: UnsupportedReason | string, label: string, via: string): string {
  switch (reason) {
    case 'link_access': return `${via} links to ${label} with less than full access, so T3 will not pair it from there. Link it again with full access, or pair it by hand.`
    case 'version': return `${label} runs a T3 too old to be paired from ${via}. Update T3 there, or pair it by hand.`
    case 'refused': return `${label} refused to make a pairing code. Pair it by hand.`
    case 'unreachable': return `${via} can't reach ${label} now. Check that it is on, then try again.`
    default: return `T3 can't pair ${label} from ${via} (${reason}). Pair it by hand.`
  }
}

/** Why a link can't be added before asking, or undefined when it can be tried. */
export function linkProblem(link: PeerLink, via: { label: string; scope: string }): string | undefined {
  if (!via.scope.split(/\s+/).includes(LINK_SCOPE)) return `Pair ${via.label} again with Linked machines on, to add it from there.`
  if (link.access && link.access !== 'full-access') return unsupportedText('link_access', link.label, via.label)
  if (link.status === 'expired') return `The link from ${via.label} to ${link.label} expired. Link it again in T3.`
  if (link.urls && !linkOrigin(link.urls)) return `${link.label} has no Tailscale (.ts.net) or T3 Connect address, and Even Hub allows only those.`
}
