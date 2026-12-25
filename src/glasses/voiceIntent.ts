/** Without accents and in lower case: "Café" and "cafe" are the same word. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Lower case, letters and digits only (any script), single spaces; "bob's" stays one word. */
const normalize = (text: string) => plain(text).replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Ways a project's name may come out of speech to text: "web-app" as "web app" or "webapp". */
function spoken(title: string): string[] {
  const words = normalize(title)
  return [...new Set([words, words.replace(/ /g, '')])].filter(Boolean)
}

const LEAD = /^(?:(?:please )?(?:start |make |open |create )?(?:a )?new (?:task|thread|chat) )?(?:in|for|on|inside) (the )?(project )?/

/** A pause the transcript marks: a comma, colon, full stop or dash, then a space ("Next.js" is not one). */
const PAUSE = /[,.:;!?\u2013\u2014]\s/

/**
 * "In web app, add dark mode" → the web-app project and "add dark mode". The project must come first,
 * after "in", "for" or "on" (optionally "new task in ..."), and end at a pause or with the word "project";
 * the longest matching name wins. Null when no project is named, so the words are sent as they are.
 */
export function projectFromWords<P extends { id: string; title: string }>(text: string, projects: P[]): { project: P; rest: string } | null {
  // Each word with where it starts and ends in the original text, so the rest keeps its case and punctuation.
  // Letters of any script, with their accents, so "Café" is one word and nothing of it is left in the rest.
  const tokens = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map(m => ({ word: plain(m[0]), start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))
  const lead = LEAD.exec(tokens.map(t => t.word).join(' '))
  if (!lead) return null
  const full = lead[0].trim().split(' ').length
  /** Whether the speaker paused after word `i`. */
  const paused = (i: number) => PAUSE.test(text.slice(tokens[i].end, tokens[i + 1]?.start ?? text.length))
  // "the" and "project" may be part of the name ("Project X", "The Tests"): also try with them put back.
  const consumed = [lead[1] && 'the', lead[2] && 'project'].filter(Boolean)
  let best: { project: P; used: number; end: number } | null = null
  for (let back = 0; back <= consumed.length; back++) {
    const kept = consumed.slice(0, consumed.length - back)
    const skip = full - back
    for (let n = 1; n <= Math.min(tokens.length - skip, 6); n++) {
      const last = skip + n - 1
      // A name stops at a pause: "In shop, admin page is broken" is shop, not Shop admin.
      if (n > 1 && paused(last - 1)) break
      // "project" right after the name, with no pause between, is the keyword: "In shop, project X is late" is not.
      const keyword = !paused(last) && tokens[last + 1]?.word === 'project'
      // "For tests to pass, …" names nothing, and "the" needs "project": "In the tests, fix it" is a sentence.
      const sayProject = kept.includes('project') || keyword
      if (!sayProject && (kept.includes('the') || !paused(last))) continue
      // Word by word, so "web app" also matches when spoken as "webapp", and the reverse.
      const head = tokens.slice(skip, last + 1).map(t => t.word)
      const project = projects.find(p => spoken(p.title).some(name => head.join(' ') === name || head.join('') === name))
      // The longest name wins, counting any "the" or "project" put back.
      if (project && (!best || n + back > best.used)) best = { project, used: n + back, end: tokens[keyword ? last + 1 : last].end }
    }
  }
  if (!best) return null
  const rest = trimLead(text.slice(best.end))
  return rest ? { project: best.project, rest } : null
}

/** ", add dark mode" → "add dark mode": drop the joining punctuation. */
function trimLead(text: string) {
  return text.replace(/^[\s,.:;\u2013\u2014-]*/, '').trim()
}
