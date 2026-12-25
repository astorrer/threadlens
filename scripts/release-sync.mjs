#!/usr/bin/env node
// Brings the GitHub Releases in line with Even Hub: a version that is public there becomes a full release,
// and the one public now is marked latest. Needs your Even Hub login (`npx evenhub login`) and `gh`.
//
//   npm run release:sync            # change GitHub
//   npm run release:sync -- --dry-run
import { execFileSync } from 'node:child_process'
import { syncPlan } from './release-lib.mjs'

const PACKAGE_ID = 'io.github.astorrer.threadlens'
const dry = process.argv.includes('--dry-run')
const run = (cmd, argv) => execFileSync(cmd, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

const hub = JSON.parse(run('npx', ['evenhub', 'ls', PACKAGE_ID, '--json'])).versions
const github = JSON.parse(run('gh', ['release', 'list', '--limit', '200', '--json', 'tagName,isPrerelease,isLatest']))
const { actions, missing } = syncPlan(hub, github)

for (const tag of missing) console.warn(`${tag} is public on Even Hub but has no GitHub release. Record it with scripts/release-record.mjs.`)
if (!actions.length && !missing.length) console.log('GitHub releases already match Even Hub.')
for (const { tag, latest } of actions) {
  console.log(`${dry ? 'Would make' : 'Making'} ${tag} a full release${latest ? ', marked latest' : ''}`)
  if (!dry) run('gh', ['release', 'edit', tag, '--prerelease=false', `--latest=${latest}`])
}
if (missing.length) process.exitCode = 1
