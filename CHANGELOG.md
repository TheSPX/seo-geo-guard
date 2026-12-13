# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/).

## [2.1.0] — 2026-12-13

### Added

- **`RULES` catalogue** exported from `audit.mjs` as the single source of truth for
  the 27 rules. Tests assert that every emitted check id is registered, that every
  rule is documented in `references/checks.md`, and that every rule count quoted in
  the docs matches.
- **Fetch diagnostics in URL mode.** Network errors, timeouts, 5xx responses and
  oversize bodies are reported as `warnings` (stderr, and a `warnings` array in
  `--json`) instead of being indistinguishable from a missing file.
- **5 MB body cap** per fetched resource in URL mode.
- `npm run lint` (syntax check of every `.mjs`, parse check of every `.json`) and
  `npm run pack:check` (dry-run of the published tarball).
- Tests: version-drift guard, rule-count guard, packaging guard, robots.txt edge
  cases (shared groups, case-insensitivity, partial and empty `Disallow`),
  truncated JSON-LD, and URL-mode warning behaviour.
- Pixel-art animated README.
- Open-source readiness: `SECURITY.md`, `CONTRIBUTING.md`, issue and pull request
  templates, Dependabot for GitHub Actions, `bugs` URL, read-only workflow permissions.
- Removed an unsourced "roughly 40% of sites" statistic from the README; linked the
  Princeton GEO paper (arXiv:2311.09735) in the credits.

### Changed

- The CLI no longer calls `process.exit()`; `main()` returns the exit code, so piped
  `--json` / `--sarif` output is flushed before the process ends.
- The `localhost` to `127.0.0.1` normalisation now rewrites the parsed hostname, not
  any `//localhost` substring.
- `package.json` `files` now includes `.claude-plugin`, `hooks` and `commands`, so the
  published package contains the whole plugin.
- Rule count corrected to 27 everywhere (docs previously said 26 and 28).
- CI: syntax lint, version and packaging checks, plus the new test file.

### Removed

- `.tmp-test/` scratch files that had been committed by mistake (now git-ignored).

## [1.1.0] — 2026-11-12

### Added

- **Baseline mode for incremental adoption.** `--baseline` snapshots the current
  set of failures into `.geo-guard-baseline.json`; subsequent runs mark findings
  as `known` or `new` and only fail on regressions (`--fail-on=all` restores
  strict behaviour). This is what makes the guard deployable on a messy legacy
  site without a big-bang cleanup.
- **SARIF 2.1.0 output** (`--sarif=path`) for GitHub code scanning and any
  SARIF-aware CI dashboard.
- **Config file** (`geo-guard.config.json`, auto-discovered at the target or
  cwd): `minScore`, `maxPages`, `ignore.checks`, `ignore.paths`. Unknown keys
  are warned about, not silently accepted.
- **Test suite**: 37 tests — unit tests on the HTML/robots/JSON-LD parsers,
  integration tests through the CLI including a live HTTP server for URL mode
  and the full baseline lifecycle. CI runs them on every push.
- **Platform-safe hook wrapper** (`hooks/hook.mjs`): plain Node, no shell
  syntax, so the Stop hook works under any shell that can run `node`. It also
  exits silently on non-web projects so the hook never makes noise where it has
  nothing to say.
- **JS-only page detection** (`page.ssr`): flags pages that ship a mount point
  with almost no static HTML — invisible to crawlers that do not execute
  JavaScript.
- `--help` and `--version`; `npm`/`npx` distribution via `bin`.

### Changed

- URL mode fetches pages concurrently with a 15s timeout per request instead of
  sequentially with no timeout.
- `audit.mjs` is import-safe: the CLI entry is guarded, and the pure helpers are
  exported for reuse and testing.
- Exit codes are now documented and tested: `0` pass, `1` gate failure,
  `2` fatal in guard mode.

### Fixed

- `--generate=llms-txt` in URL mode now writes relative to the audited site
  instead of depending on an unset option.

## [1.0.0] — 2026-11-12

Initial release: 26 deterministic checks across access, page and site layers;
`/seo` slash command; Stop hook; framework auto-detection; example fixtures
scoring 24/100 (broken) and 99/100 (fixed).
