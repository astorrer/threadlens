import { describe, expect, it } from 'vitest'
import { loadingText, menuLabel } from './controller'

describe('menu labels', () => {
  it('stay below the firmware’s 32 bytes, cut on a character boundary', () => {
    expect(menuLabel('Jump to top')).toBe('Jump to top')
    const long = menuLabel('Open: Migrate billing to the v2 API and update every caller')
    expect(new TextEncoder().encode(long).length).toBeLessThan(32)
    expect(long.endsWith('...')).toBe(true)
    const wide = menuLabel('● ★ ▶ ■ □ ○ ● ★ ▶ ■ □ ○ ● ★ ▶')
    expect(new TextEncoder().encode(wide).length).toBeLessThan(32)
    // Cut to exactly 32 bytes before, which the glasses refused.
    expect(menuLabel('Send: yes, merge it and deploy to staging')).toBe('Send: yes, merge it and depl...')
    expect(menuLabel('   ')).toBe('·')
  })
})

describe('loadingText', () => {
  it('says why a thread has not loaded while it is tried again', () => {
    expect(loadingText(null)).toBe('Loading…')
    expect(loadingText('T3 server returned 502.')).toBe("Can't load this yet: T3 server returned 502.\nTrying again…")
  })
})
