import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeAudio } from '../../test/fakeAudio'
import { Speaker } from './speaker'

beforeEach(() => { vi.stubGlobal('Audio', FakeAudio) })
afterEach(() => { vi.unstubAllGlobals() })

const source = async () => ({ url: 'http://t3/speech.mp3', rate: 1 })

describe('Speaker pause', () => {
  it('a tap pauses the reading, the next tap resumes it', async () => {
    const s = new Speaker()
    await s.speak('reply', 'hello there', source)
    expect(s.state).toBe('playing')
    await s.togglePause()
    expect(s.state).toBe('paused')
    expect(s.paused).toBe(true)
    expect(s.busy).toBe(true)
    await s.togglePause()
    expect(s.state).toBe('playing')
  })

  it('paused while the voice is being made: it starts paused', async () => {
    const s = new Speaker()
    let release!: () => void
    const slow = () => new Promise<{ url: string; rate: number }>(resolve => { release = () => resolve({ url: 'http://t3/a.mp3', rate: 1 }) })
    const reading = s.speak('reply', 'hello', slow)
    await Promise.resolve()
    s.pause()
    expect(s.paused).toBe(true)
    release()
    await reading
    expect(s.state).toBe('paused')
    await s.resume()
    expect(s.state).toBe('playing')
  })

  it('a pause from the headphones is seen, and stop still ends it', async () => {
    const s = new Speaker()
    await s.speak('reply', 'hello', source)
    ;(s as unknown as { audio: FakeAudio }).audio.pause()
    expect(s.state).toBe('paused')
    s.stop()
    expect(s.state).toBe('idle')
    expect(s.lastEnd).toBe('stopped')
  })
})

describe('Speaker and kept audio', () => {
  it('played to the end: hands back the word timings so the audio can be kept', async () => {
    const s = new Speaker()
    const onEnded = vi.fn()
    const timings = async () => ({ words: [{ start: 0, end: 5, startSeconds: 0, endSeconds: 0.4 }], done: true })
    await s.speak('reply', 'hello', async () => ({ url: 'http://t3/a.mp3', rate: 1, timings, onEnded }))
    await new Promise(resolve => setTimeout(resolve, 0))
    const audio = (s as unknown as { audio: FakeAudio }).audio
    audio.ended = true
    audio.dispatchEvent(new Event('ended'))
    expect(onEnded).toHaveBeenCalledWith([{ start: 0, end: 5, startSeconds: 0, endSeconds: 0.4 }], undefined)
    expect(s.state).toBe('idle')
    expect(s.lastEnd).toBe('ended')
  })

  it('a kept copy (blob URL) plays like the stream, and is freed when stopped', async () => {
    const s = new Speaker()
    const release = vi.fn()
    await s.speak('reply', 'hello', async () => ({ url: 'blob:kept', rate: 1, release }))
    expect(s.state).toBe('playing')
    s.stop()
    expect(release).toHaveBeenCalledOnce()
  })

  it('stopped before the end: nothing is kept', async () => {
    const s = new Speaker()
    const onEnded = vi.fn()
    await s.speak('reply', 'hello', async () => ({ url: 'http://t3/a.mp3', rate: 1, onEnded }))
    s.stop()
    expect(onEnded).not.toHaveBeenCalled()
  })
})

describe('Speaker per machine', () => {
  it('stops for the machine it reads for, and not for another', async () => {
    const s = new Speaker()
    await s.speak('reply', 'hello', source, 'desk')
    expect(s.machineId).toBe('desk')
    s.stopFor('laptop')
    expect(s.busy).toBe(true)
    s.stopFor('desk')
    expect(s.busy).toBe(false)
    expect(s.lastEnd).toBe('off')
    expect(s.machineId).toBe('')
  })
})

describe('Speaker start', () => {
  it('starts part way in when the audio holds more than was asked for', async () => {
    const s = new Speaker()
    await s.speak('reply', 'world', async () => ({ url: 'blob:kept', rate: 1, from: 4 }))
    const audio = (s as unknown as { audio: FakeAudio }).audio
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(4)
  })
})

describe('Speaker stopped while the voice is made', () => {
  it('ends quietly when the source then fails, so no stale error is shown', async () => {
    const s = new Speaker()
    let fail!: () => void
    const slow = () => new Promise<never>((_, reject) => { fail = () => reject(new Error('Cannot reach T3')) })
    const reading = s.speak('reply', 'hello', slow)
    await Promise.resolve()
    s.stop()
    fail()
    await expect(reading).resolves.toBeUndefined()
    expect(s.lastEnd).toBe('stopped')
  })

  it('still fails loudly when nothing stopped it', async () => {
    const s = new Speaker()
    await expect(s.speak('reply', 'hello', async () => { throw new Error('Cannot reach T3') })).rejects.toThrow('Cannot reach T3')
    expect(s.state).toBe('idle')
    expect(s.lastEnd).toBe('failed')
  })
})

describe('Speaker rate', () => {
  it('is set again when a source resets it, with one listener however many replies are read', async () => {
    const listen = vi.spyOn(FakeAudio.prototype, 'addEventListener')
    const s = new Speaker()
    for (const rate of [1, 1.5, 2]) {
      await s.speak('reply', 'hello', async () => ({ url: 'http://t3/a.mp3', rate }))
      const audio = (s as unknown as { audio: FakeAudio }).audio
      audio.playbackRate = 1
      audio.dispatchEvent(new Event('loadedmetadata'))
      expect(audio.playbackRate).toBe(rate)
    }
    expect(listen.mock.calls.filter(([type]) => type === 'loadedmetadata')).toHaveLength(1)
    listen.mockRestore()
  })
})

describe('Speaker unlock', () => {
  it('counts as on from the tap, before the phone has started the sound', async () => {
    const s = new Speaker()
    let start!: () => void
    vi.spyOn(FakeAudio.prototype, 'play').mockImplementation(() => new Promise<void>(resolve => { start = resolve }))
    const seen: boolean[] = []
    s.onChange(() => seen.push(s.ready))
    const unlocked = s.unlock()
    expect(s.ready).toBe(true)
    expect(seen).toEqual([true])
    start()
    expect(await unlocked).toBe(true)
    expect(seen).toEqual([true, true])
  })

  it('asks again when the phone refuses the sound', async () => {
    const s = new Speaker()
    vi.spyOn(FakeAudio.prototype, 'play').mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    const seen: boolean[] = []
    s.onChange(() => seen.push(s.ready))
    expect(await s.unlock()).toBe(false)
    expect(s.ready).toBe(false)
    expect(seen).toEqual([true, false])
  })
})
