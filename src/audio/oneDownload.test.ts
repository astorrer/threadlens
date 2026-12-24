import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { oneDownload, STALL_MS } from './oneDownload'

class FakeBuffer extends EventTarget {
  updating = false
  full = false
  got: number[] = []
  appendBuffer(bytes: Uint8Array) {
    if (this.full) throw new DOMException('full', 'QuotaExceededError')
    this.got.push(...bytes)
    this.updating = true
  }
  /** The player took what it was given. */
  taken() { this.updating = false; this.dispatchEvent(new Event('updateend')) }
}

class FakeMedia extends EventTarget {
  static supported = true
  static last: FakeMedia
  static isTypeSupported() { return FakeMedia.supported }
  readyState = 'closed'
  buffer = new FakeBuffer()
  end: string[] = []
  constructor() { super(); FakeMedia.last = this }
  addSourceBuffer() { return this.buffer }
  endOfStream(error = 'complete') { this.readyState = 'ended'; this.end.push(error) }
  open() { this.readyState = 'open'; this.dispatchEvent(new Event('sourceopen')) }
}

class FakeXhr {
  static last: FakeXhr
  status = 200
  responseText = ''
  onprogress = () => {}
  onload = () => {}
  onerror = () => {}
  abort = vi.fn()
  constructor() { FakeXhr.last = this }
  open() {}
  overrideMimeType() {}
  send() {}
  /** More bytes arrive, as this charset gives them: 0x80 and up sit in U+F780. */
  arrive(...bytes: number[]) {
    this.responseText += bytes.map(b => String.fromCharCode(b < 0x80 ? b : 0xf700 + b)).join('')
    this.onprogress()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeMedia.supported = true
  vi.stubGlobal('MediaSource', FakeMedia)
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:live')
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const start = () => {
  const download = oneDownload('http://t3/a.mp3')!
  const player = download.play()
  return { download, player, media: FakeMedia.last, xhr: FakeXhr.last }
}

describe('oneDownload', () => {
  it('is not there on a phone that cannot play audio as it arrives', () => {
    FakeMedia.supported = false
    expect(oneDownload('http://t3/a.mp3')).toBeNull()
    vi.stubGlobal('MediaSource', undefined)
    expect(oneDownload('http://t3/a.mp3')).toBeNull()
  })

  it('gives the player each part as it arrives, and has the whole audio at the end', async () => {
    const { download, player, media, xhr } = start()
    expect(player.url).toBe('blob:live')
    xhr.arrive(1, 0xff)
    media.open()
    expect(media.buffer.got).toEqual([1, 0xff])
    xhr.arrive(3)
    expect(media.buffer.got).toEqual([1, 0xff])
    media.buffer.taken()
    expect(media.buffer.got).toEqual([1, 0xff, 3])
    xhr.onload()
    expect(media.end).toEqual([])
    media.buffer.taken()
    expect(media.end).toEqual(['complete'])
    const audio = (await download.whole)!
    expect(audio.type).toBe('audio/mpeg')
    expect(audio.size).toBe(3)
  })

  it('a stream that breaks off, or is gone, fails the player and keeps nothing', async () => {
    const cut = start()
    cut.media.open()
    cut.xhr.arrive(1)
    cut.xhr.onerror()
    cut.media.buffer.taken()
    expect(cut.media.end).toEqual(['network'])
    expect(await cut.download.whole).toBeNull()

    const gone = start()
    gone.media.open()
    gone.xhr.status = 404
    gone.xhr.arrive(1)
    gone.xhr.onload()
    expect(gone.media.end).toEqual(['network'])
    expect(await gone.download.whole).toBeNull()
  })

  it('waits when the player is full, and goes on once there is room', () => {
    const { media, xhr } = start()
    media.open()
    media.buffer.full = true
    xhr.arrive(1)
    expect(media.buffer.got).toEqual([])
    media.buffer.full = false
    vi.advanceTimersByTime(5000)
    expect(media.buffer.got).toEqual([1])
  })

  it('no longer played: frees the URL once, and the rest still comes', async () => {
    const { download, player, media, xhr } = start()
    xhr.arrive(1)
    player.release()
    player.release()
    media.open()
    xhr.arrive(2)
    xhr.onload()
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
    expect(media.buffer.got).toEqual([])
    expect(xhr.abort).not.toHaveBeenCalled()
    expect((await download.whole)?.size).toBe(2)
  })

  it('played again while it is still coming: that player gets it from the start', () => {
    const { download, player, media, xhr } = start()
    media.open()
    xhr.arrive(1)
    player.release()
    download.play()
    const again = FakeMedia.last
    again.open()
    expect(again.buffer.got).toEqual([1])
    again.buffer.taken()
    xhr.arrive(2)
    expect(again.buffer.got).toEqual([1, 2])
    expect(FakeXhr.last).toBe(xhr)
  })

  it('aborted: the download ends and nothing is kept', async () => {
    const { download, xhr } = start()
    xhr.arrive(1)
    download.abort()
    expect(xhr.abort).toHaveBeenCalledOnce()
    expect(await download.whole).toBeNull()
  })

  it('a download that stops arriving ends as broken, so asking again makes it anew', async () => {
    const { download, media, xhr } = start()
    media.open()
    xhr.arrive(1)
    media.buffer.taken()
    vi.advanceTimersByTime(STALL_MS - 1)
    xhr.arrive(2)
    vi.advanceTimersByTime(STALL_MS - 1)
    expect(xhr.abort).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(xhr.abort).toHaveBeenCalledOnce()
    media.buffer.taken()
    expect(media.end).toEqual(['network'])
    expect(await download.whole).toBeNull()
  })
})
