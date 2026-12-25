# Thread Lens for Claude

Thread Lens is a T3 Code client for Even Realities G2 glasses. Run `npm ci`, then `npm run check` before any PR. `npm run coverage:diff` must cover at least 80% of changed lines. Remove agent worktrees under `.claude/worktrees` before running lint: they break it.

## Releases

Follow [docs/RELEASING.md](docs/RELEASING.md).

- Never upload a version to Even Hub that was uploaded before. A fix after an upload gets a new patch version.
- After a release PR merges, the checks on main build the package, and [Record release](.github/workflows/release.yml) records it as the GitHub pre-release `vX.Y.Z`.
- **Every time you cut or upload a release, remind the maintainer:** once Even Hub publishes a version, run `npm run release:sync`, which makes it a full GitHub release and marks it latest. Offer to run it; it needs their Even Hub login on this machine. Also run it, or offer to, when they say a version was published or approved.
- Credit contributors in NOTICE and the README yourself after their PR merges. Don't ask them in reviews.
