const MP3 = 'audio/mpeg'
/** How long to wait before giving the player more, when its buffer is full. */
const FULL_RETRY_MS = 5000
/** A download that sends nothing for this long (as long as fetchAudio waits) has stalled: it ends as broken, so it is not joined for ever. */
export const STALL_MS = 60_000

/** Audio that plays while it downloads. Stopping the player leaves the download going. */
export interface OneDownload {
  /** All of the audio once it has come, or null when it broke off. */
  whole: Promise<Blob | null>
  /** Plays it from the start, with what has come so far; `release` once that player is done with it. */
  play: () => { url: string; release: () => void }
  /** Ends the download. */
  abort: () => void
}

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff
  return bytes
}

/**
 * Downloads an MP3 stream once, handing it to the player as it arrives, so the audio played is also
 * the copy that is kept. Null where the web view cannot do that (iPhone): play the URL itself then.
 */
export function oneDownload(source: string): OneDownload | null {
  if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported(MP3)) return null
  // XMLHttpRequest, not net.fetch: inside the Even app that is a native bridge that may not carry
  // binary bodies. As text in this charset, each character is one byte and can be read as it arrives.
  const xhr = new XMLHttpRequest()
  const parts: Uint8Array<ArrayBuffer>[] = []
  /** Each player's way to take what is new. */
  const players = new Set<() => void>()
  let read = 0
  let state: 'coming' | 'whole' | 'broken' = 'coming'
  let arrived!: (audio: Blob | null) => void
  const whole = new Promise<Blob | null>(resolve => { arrived = resolve })

  const feedAll = () => { for (const feed of players) feed() }
  let stall: ReturnType<typeof setTimeout> | undefined
  const watch = () => {
    clearTimeout(stall)
    stall = setTimeout(() => { xhr.abort(); finish('broken') }, STALL_MS)
  }
  const take = () => {
    watch()
    if (xhr.status !== 200 || xhr.responseText.length <= read) return
    parts.push(bytesOf(xhr.responseText.slice(read)))
    read = xhr.responseText.length
    feedAll()
  }
  const finish = (how: 'whole' | 'broken') => {
    if (state !== 'coming') return
    clearTimeout(stall)
    state = how
    arrived(how === 'whole' ? new Blob(parts, { type: MP3 }) : null)
    feedAll()
  }
  xhr.open('GET', source)
  xhr.overrideMimeType('text/plain; charset=x-user-defined')
  xhr.onprogress = take
  xhr.onload = () => { take(); finish(read ? 'whole' : 'broken') }
  xhr.onerror = () => finish('broken')
  xhr.send()
  watch()

  const play = () => {
    const media = new MediaSource()
    const url = URL.createObjectURL(media)
    let given = 0
    let buffer: SourceBuffer | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    const feed = () => {
      clearTimeout(retry)
      if (!players.has(feed) || !buffer || buffer.updating || media.readyState !== 'open') return
      // A broken stream must fail the player, not end as if it were complete.
      if (state === 'broken') return media.endOfStream('network')
      if (given < parts.length) {
        try {
          buffer.appendBuffer(parts[given])
          given++
        } catch {
          // Full: what has been played is dropped to make room as it plays on.
          retry = setTimeout(feed, FULL_RETRY_MS)
        }
      } else if (state === 'whole') media.endOfStream()
    }
    players.add(feed)
    media.addEventListener('sourceopen', () => {
      if (buffer || !players.has(feed)) return
      buffer = media.addSourceBuffer(MP3)
      buffer.addEventListener('updateend', feed)
      feed()
    })
    const release = () => {
      if (!players.delete(feed)) return
      clearTimeout(retry)
      URL.revokeObjectURL(url)
    }
    return { url, release }
  }
  return { whole, play, abort: () => { if (state === 'coming') xhr.abort(); finish('broken') } }
}
