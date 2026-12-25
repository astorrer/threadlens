// Shared by the GitHub release record (CI) and the local sync with Even Hub. No I/O here, so it is tested.

/** -1, 0 or 1, comparing dotted numeric versions like 1.2.10 and 1.2.9. */
export function compareVersions(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return Math.sign(d)
  }
  return 0
}

/** The text under `## <version>` in the changelog, up to the next version heading. */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n')
  const start = lines.findIndex(line => line.trim() === `## ${version}`)
  if (start < 0) throw new Error(`CHANGELOG.md has no "## ${version}" section`)
  const end = lines.findIndex((line, i) => i > start && /^## /.test(line))
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim()
}

/** The GitHub Release text: the changes, then what identifies the build. */
export function releaseBody({ notes, sha, ehpkSha256 }) {
  const build = [`Commit: ${sha}`]
  build.push(ehpkSha256 ? `thread-lens.ehpk SHA-256: ${ehpkSha256}` : 'The package for this version was not kept.')
  return `${notes}\n\n---\n\n${build.join('\n')}\n`
}

/** The SHA-256 of a file named in a SHA256SUMS listing, or null. */
export function sumFor(sums, file) {
  for (const line of sums.split('\n')) {
    const [hash, name] = line.trim().split(/\s+\*?/)
    if (name === file) return hash
  }
  return null
}

/**
 * What to change on GitHub so its releases match Even Hub. A version that is public now, or was before a
 * newer one replaced it, becomes a full release; the one public now is marked latest. Approved versions
 * newer than the public one are waiting to be published, so they stay pre-releases.
 * `hub` is `evenhub ls --json`'s versions; `github` is `gh release list --json tagName,isPrerelease,isLatest`.
 */
export function syncPlan(hub, github) {
  const byTag = new Map(github.map(r => [r.tagName, r]))
  const current = hub.filter(v => v.status === 'Published').sort((a, b) => compareVersions(b.version, a.version))[0]
  const wasPublic = v => v.status === 'Published' || (v.status === 'Approved' && !!current && compareVersions(v.version, current.version) < 0)
  const actions = []
  const missing = []
  for (const v of [...hub].sort((a, b) => compareVersions(a.version, b.version))) {
    if (!wasPublic(v)) continue
    const tag = `v${v.version}`
    const release = byTag.get(tag)
    if (!release) { missing.push(tag); continue }
    const latest = v === current
    if (release.isPrerelease || (latest && !release.isLatest)) actions.push({ tag, latest })
  }
  return { actions, missing }
}
