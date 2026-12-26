import { afterEach, describe, expect, it } from 'vitest'
import { t3Server } from '../../test/t3Server'
import { closeRpc } from './rpc'
import { linkDetails, linkOrigin, linkOrigins, linkProblem, linkWarning, listPeerLinks, unsupportedText } from './peerLinks'

const servers: Array<ReturnType<typeof t3Server>> = []
const server = (scope = 'orchestration:read') => {
  const s = t3Server()
  s.session.scope = scope
  servers.push(s)
  return s
}
afterEach(() => { for (const s of servers.splice(0)) closeRpc(s.session) })

describe('the address a linked machine is paired at', () => {
  it('takes Tailscale before T3 Connect, as T3 orders routes', () => {
    expect(linkOrigin(['https://prod-1.t3coderelay.com', 'https://dev.tail.ts.net/'])).toBe('https://dev.tail.ts.net')
    expect(linkOrigin(['https://prod-1.t3coderelay.com/x'])).toBe('https://prod-1.t3coderelay.com')
  })

  it('keeps one address per route, in route order, for a second pairing', () => {
    expect(linkOrigins(['https://prod-1.t3coderelay.com', 'https://a.tail.ts.net', 'https://b.tail.ts.net', 'http://x.local'])).toEqual([
      'https://a.tail.ts.net', 'https://prod-1.t3coderelay.com',
    ])
    expect(linkOrigins(['https://a.tail.ts.net'])).toEqual(['https://a.tail.ts.net'])
  })

  it('has none outside what Even Hub allows', () => {
    expect(linkOrigin(['http://dev.tail.ts.net', 'https://192.168.1.4:3773', 'https://dev.example.com', 'not a url'])).toBeUndefined()
    expect(linkOrigin([])).toBeUndefined()
  })
})

describe('why a linked machine cannot be added', () => {
  const via = { label: 'zen', scope: 'orchestration:read access:write' }

  it('needs the pairing to allow linked machines', () => {
    expect(linkProblem({ environmentId: 'dev', label: 'dev' }, { label: 'zen', scope: 'orchestration:read' })).toMatch(/Pair zen again with Linked machines on/)
  })

  it('says what T3 will refuse, before asking', () => {
    expect(linkProblem({ environmentId: 'dev', label: 'dev', access: 'read-only' }, via)).toMatch(/less than full access/)
    expect(linkProblem({ environmentId: 'dev', label: 'dev', status: 'expired' }, via)).toMatch(/expired/)
    expect(linkProblem({ environmentId: 'dev', label: 'dev', urls: ['https://10.0.0.2'] }, via)).toMatch(/Even Hub allows only those/)
  })

  it('lets the rest be tried', () => {
    expect(linkProblem({ environmentId: 'dev', label: 'dev' }, via)).toBeUndefined()
    expect(linkProblem({ environmentId: 'dev', label: 'dev', access: 'full-access', status: 'reachable', urls: ['https://dev.tail.ts.net'] }, via)).toBeUndefined()
  })

  it('explains each refusal from T3', () => {
    expect(unsupportedText('link_access', 'dev', 'zen')).toMatch(/full access/)
    expect(unsupportedText('version', 'dev', 'zen')).toMatch(/Update T3 there/)
    expect(unsupportedText('refused', 'dev', 'zen')).toMatch(/refused/)
    expect(unsupportedText('unreachable', 'dev', 'zen')).toMatch(/can't reach dev/)
    expect(unsupportedText('something new', 'dev', 'zen')).toMatch(/\(something new\)/)
  })
})

describe('listing linked machines', () => {
  it('asks for names only, which any pairing may read', async () => {
    const s = server()
    s.handlers['peerLinks.names'] = () => ({ links: [{ environmentId: 'dev', label: 'dev' }, { label: 'broken' }] })
    expect(await listPeerLinks(s.net, s.session)).toEqual([{ environmentId: 'dev', label: 'dev' }])
    expect(s.calls.map(c => c.tag)).toEqual(['peerLinks.names'])
  })

  it('asks for the full list when the pairing may read access', async () => {
    const s = server('orchestration:read access:read')
    const link = { environmentId: 'dev', label: 'dev', urls: ['https://dev.tail.ts.net'], access: 'full-access', status: 'reachable' }
    s.handlers['peerLinks.list'] = () => ({ links: [link] })
    expect(await listPeerLinks(s.net, s.session)).toEqual([link])
  })

  it('finds none on a server without links, quietly', async () => {
    const s = server()
    expect(await listPeerLinks(s.net, s.session)).toEqual([])
    s.handlers['peerLinks.names'] = () => ({})
    expect(await listPeerLinks(s.net, s.session)).toEqual([])
  })
})

describe('what the list says of a link', () => {
  it('names its access and whether it answers', () => {
    expect(linkDetails({ environmentId: 'd', label: 'd', access: 'full-access', status: 'reachable' })).toBe('Full access · Online')
    expect(linkDetails({ environmentId: 'd', label: 'd', access: 'approval-required', status: 'expired' })).toBe('Asks first · Expired')
    expect(linkDetails({ environmentId: 'd', label: 'd', access: 'something-new' })).toBe('something-new')
    expect(linkDetails({ environmentId: 'd', label: 'd' })).toBeUndefined()
  })

  it('warns of an offline machine, which can still be tried', () => {
    expect(linkWarning({ environmentId: 'd', label: 'dev', status: 'unreachable' }, { label: 'zen' })).toMatch(/asleep or offline/)
    expect(linkWarning({ environmentId: 'd', label: 'dev', status: 'reachable' }, { label: 'zen' })).toBeUndefined()
  })
})
