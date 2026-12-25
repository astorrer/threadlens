#!/usr/bin/env node
// Tags a release commit as vX.Y.Z and records it as a GitHub Release, with its package when there is one.
// CI runs it for every version that reaches main; it is a pre-release until `npm run release:sync` sees the
// version public on Even Hub. Run by hand only to record a version from before this existed.
//
//   node scripts/release-record.mjs --sha <commit> [--dir <release artifact>] [--full] [--latest]
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changelogSection, releaseBody, sumFor } from './release-lib.mjs'

const args = process.argv.slice(2)
const flag = name => args.includes(name)
const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { encoding: 'utf8', ...opts })

const sha = run('git', ['rev-parse', `${value('--sha') ?? 'HEAD'}^{commit}`]).trim()
const dir = value('--dir')
const at = file => run('git', ['show', `${sha}:${file}`])
const version = JSON.parse(at('app.json')).version
const tag = `v${version}`

if (dir) {
  const built = JSON.parse(readFileSync(join(dir, 'app.json'), 'utf8')).version
  if (built !== version) throw new Error(`${dir} holds ${built}, but ${sha.slice(0, 7)} is ${version}`)
  run('sha256sum', ['-c', '--quiet', 'SHA256SUMS'], { cwd: dir, stdio: 'inherit' })
}

try {
  run('gh', ['release', 'view', tag, '--json', 'tagName'], { stdio: 'pipe' })
  console.log(`${tag} is already recorded`)
  process.exit(0)
} catch { /* not recorded yet */ }

const ehpk = dir && join(dir, 'thread-lens.ehpk')
const body = releaseBody({
  notes: changelogSection(at('CHANGELOG.md'), version),
  sha,
  ehpkSha256: dir ? sumFor(readFileSync(join(dir, 'SHA256SUMS'), 'utf8'), 'thread-lens.ehpk') : undefined,
})
const notes = join(mkdtempSync(join(tmpdir(), 'release-')), 'notes.md')
writeFileSync(notes, body)
const assets = dir ? [ehpk, join(dir, 'SHA256SUMS')].filter(f => existsSync(f)) : []
run('gh', [
  'release', 'create', tag, ...assets,
  '--target', sha, '--title', `Thread Lens ${version}`, '--notes-file', notes,
  ...(flag('--full') ? [] : ['--prerelease']), `--latest=${flag('--latest')}`,
], { stdio: 'inherit' })
console.log(`Recorded ${tag} at ${sha.slice(0, 7)}${flag('--full') ? '' : ' as a pre-release'}`)
