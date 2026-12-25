import { describe, expect, it } from 'vitest'
import { changelogSection, compareVersions, releaseBody, sumFor, syncPlan } from './release-lib.mjs'

it('compares versions by number, not text', () => {
  expect(compareVersions('1.2.10', '1.2.9')).toBe(1)
  expect(compareVersions('1.2.0', '1.2')).toBe(0)
  expect(compareVersions('0.9.0', '1.0.0')).toBe(-1)
})

describe('changelog sections', () => {
  const log = '# Changelog\n\nIntro.\n\n## 1.2.1\n\n- **Fix.** One.\n\n## 1.2.0\n\nTwo.\n'
  it('takes the text under one version, up to the next', () => {
    expect(changelogSection(log, '1.2.1')).toBe('- **Fix.** One.')
    expect(changelogSection(log, '1.2.0')).toBe('Two.')
  })
  it('refuses a version it does not have', () => {
    expect(() => changelogSection(log, '1.2')).toThrow('no "## 1.2" section')
  })
})

it('names the commit and the package checksum, or says the package is gone', () => {
  expect(releaseBody({ notes: 'N', sha: 'abc', ehpkSha256: 'f00' })).toBe('N\n\n---\n\nCommit: abc\nthread-lens.ehpk SHA-256: f00\n')
  expect(releaseBody({ notes: 'N', sha: 'abc' })).toContain('was not kept')
})

it('finds a file in SHA256SUMS', () => {
  const sums = 'aaa  app.json\nbbb  thread-lens.ehpk\nccc *screenshots/1.png\n'
  expect(sumFor(sums, 'thread-lens.ehpk')).toBe('bbb')
  expect(sumFor(sums, 'screenshots/1.png')).toBe('ccc')
  expect(sumFor(sums, 'nope')).toBeNull()
})

describe('syncing with Even Hub', () => {
  const hub = [
    { version: '1.2.2', status: 'Approved' },
    { version: '1.2.1', status: 'Private' },
    { version: '1.2.0', status: 'Published' },
    { version: '1.1.7', status: 'Approved' },
    { version: '1.0.0', status: 'Approved' },
  ]
  const rel = (tagName, isPrerelease, isLatest = false) => ({ tagName, isPrerelease, isLatest })

  it('makes public versions full releases, the current one latest, and leaves waiting ones alone', () => {
    const github = [rel('v1.2.2', true), rel('v1.2.1', true), rel('v1.2.0', true), rel('v1.1.7', false), rel('v1.0.0', true)]
    expect(syncPlan(hub, github)).toEqual({ actions: [{ tag: 'v1.0.0', latest: false }, { tag: 'v1.2.0', latest: true }], missing: [] })
  })

  it('marks the public one latest even when it is already a full release', () => {
    const github = [rel('v1.2.0', false), rel('v1.1.7', false, true), rel('v1.0.0', false)]
    expect(syncPlan(hub, github).actions).toEqual([{ tag: 'v1.2.0', latest: true }])
  })

  it('has nothing to do once they match', () => {
    expect(syncPlan(hub, [rel('v1.2.0', false, true), rel('v1.1.7', false), rel('v1.0.0', false)])).toEqual({ actions: [], missing: [] })
  })

  it('reports public versions with no GitHub release', () => {
    expect(syncPlan(hub, [rel('v1.2.0', false, true)]).missing).toEqual(['v1.0.0', 'v1.1.7'])
  })

  it('makes nothing a full release before anything is public', () => {
    expect(syncPlan([{ version: '1.0.0', status: 'Approved' }], [rel('v1.0.0', true)])).toEqual({ actions: [], missing: [] })
  })
})
