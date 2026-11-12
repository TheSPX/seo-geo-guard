# seo-geo-guard

A Claude Code plugin that enforces SEO and GEO eligibility while a website is being built —  
instead of discovering the problems in a traffic report six months later.

Ranking #1 on Google no longer guarantees you are visible. A page can hold position one and  
still lose most of its clicks to an AI Overview; a site can be technically perfect and still be  
absent from every ChatGPT answer in its category. The causes are usually unglamorous: a blocked  
crawler, content that only exists after JavaScript runs, five different spellings of the brand  
name, paragraphs too long to quote.

Those are mechanically checkable. So they should be checked by the build.

## What it can and cannot do

The honest split matters more than the tool

| Enforceable by a build check                         | Not enforceable by any tooling                       |
| ---------------------------------------------------- | ---------------------------------------------------- |
| Crawler access (robots.txt, WAF, render path)        | Whether a model *chooses* to cite you                |
| Metadata, canonicals, headings, lang                 | Your entity strength in training data                |
| JSON-LD validity and entity consistency              | Third-party mentions and reviews                     |
| Answer-first structure, chunk size, evidence density | How you compare to the competitor in the same answer |
| Sitemap freshness, `llms.txt`                        | Share of voice across engines over time              |

So: **eligibility can be enforced. Citations cannot be guaranteed.** Anyone selling guaranteed  
AI citations is selling something that does not exist. What you *can* guarantee is that you are  
no longer disqualified — and roughly 40% of sites currently are, usually by accident.

## Install

### As a plugin (recommended)

The plugin ships the skill, the `/seo` command, and the guard hook together.

```bash
# from a local clone
claude --plugin-dir ./seo-geo-guard

# or add the repo as a marketplace entry and install it from /plugin
```

### As a standalone skill

If you only want the skill, without the hook or the command:

```bash
cp -r skills/seo-geo-guard ~/.claude/skills/
```

Or project-scoped:

```bash
mkdir -p .claude/skills && cp -r skills/seo-geo-guard .claude/skills/
```

The folder is a standard Agent Skill (`SKILL.md` plus `scripts/` and `references/`), so it works  
in any harness that reads the SKILL.md convention.

### As a plain CLI (no Claude Code required)

```bash
npm install -g .        # from a clone: installs the `seo-geo-guard` binary
seo-geo-guard ./dist --sarif=out.sarif
```

## Use

### Slash command

```
/seo
/seo ./marketing-site
/seo http://localhost:3000
```

Audits, fixes by severity, re-runs, then reports. It refuses to report success on a partial fix.

### CLI

```bash
node skills/seo-geo-guard/scripts/audit.mjs <dir|url> [options]
```

| Flag                  | Effect                                                        |
| --------------------- | ------------------------------------------------------------- |
| `--json`              | Machine-readable output, for parsing or dashboards            |
| `--quiet`             | Print failures only (CI logs)                                 |
| `--guard`             | Exit `2` on any fatal, failures to stderr — the hook contract |
| `--min-score=85`      | Exit `1` below threshold — the CI gate                        |
| `--max-pages=25`      | Cap pages crawled in URL mode                                 |
| `--generate=llms-txt` | Write `llms.txt` from the audited pages                       |
| `--sarif=path`        | Write SARIF 2.1.0 for GitHub code scanning                    |
| `--baseline`          | Snapshot current failures as the accepted baseline            |
| `--fail-on=new\|all`  | With a baseline, fail only on new findings (default `new`)    |
| `--config=path`       | Explicit `geo-guard.config.json` (auto-discovered otherwise)  |

Point it at build output (`dist/`, `out/`, `_site/`, `public/`) rather than source — that is what  
crawlers actually receive. If you pass a project root, it detects the framework (Next.js, Astro,  
Nuxt, SvelteKit, Gatsby, Eleventy, Docusaurus, Vite, Hugo, Jekyll), finds the right output  
directory, and audits that. If the build is missing it says so instead of scoring your template  
files:

```bash
cd my-site && node path/to/audit.mjs .
```

URL mode rewrites sitemap `<loc>` entries onto the host you passed, so auditing a localhost build  
works even when the sitemap contains production URLs.

## For teams and CI

These are the pieces that make the guard deployable on a real codebase rather than a demo.

### Adopting on a messy legacy site: the baseline

A site scoring 24/100 cannot be fixed in one PR, and a gate that always fails just gets disabled.
`--baseline` accepts the current state and enforces no-regression from there:

```bash
node skills/seo-geo-guard/scripts/audit.mjs ./legacy-site --baseline   # snapshot: N accepted findings
node skills/seo-geo-guard/scripts/audit.mjs ./legacy-site --guard      # passes: 0 new, N known
# someone deletes robots.txt the next day:
node skills/seo-geo-guard/scripts/audit.mjs ./legacy-site --guard      # exit 2 — new fatal blocks
```

The score and verdict still report the true state — the baseline changes what *blocks*, not what
is *reported*. `--fail-on=all` restores strict mode. The baseline file is `.geo-guard-baseline.json`
in the working directory; commit it.

### Per-project configuration

`geo-guard.config.json`, auto-discovered at the audit target or the cwd:

```json
{
  "minScore": 85,
  "maxPages": 50,
  "ignore": {
    "checks": ["page.thin"],
    "paths": ["/admin", "/internal/"]
  }
}
```

Unknown keys produce a warning instead of being silently accepted, and a malformed config file is
reported and skipped rather than crashing the run.

### Code scanning: SARIF

```bash
node skills/seo-geo-guard/scripts/audit.mjs ./dist --sarif=seo-geo-guard.sarif
```

Upload with `github/codeql-action/upload-sarif` and findings appear as inline annotations, with
fatal and major mapped to `error`, minor to `warning`, info to `note`.

### Test suite

```bash
npm test   # node --test test/unit.test.mjs test/integration.test.mjs
```

37 tests: parser units (robots group semantics, meta attribute order, JSON-LD `@graph`/array/invalid
forms, check-rule matching), target resolution, SARIF structure, the full baseline lifecycle, config
behaviour, llms.txt generation, a live HTTP server exercising URL mode end to end, and the hook
wrapper. CI runs the matrix on ubuntu and windows across Node 18/20/22.

## Verified behaviour

Two example sites ship with the plugin, so the discrimination is inspectable:

```
skills/seo-geo-guard/examples/broken   24/100   2 fatal, 13 major   INELIGIBLE
skills/seo-geo-guard/examples/fixed    99/100   0 fatal,  0 major   Strong eligibility
```

```bash
node skills/seo-geo-guard/scripts/audit.mjs skills/seo-geo-guard/examples/broken   # 24/100, exit 1
node skills/seo-geo-guard/scripts/audit.mjs skills/seo-geo-guard/examples/fixed    # 99/100, exit 0
```

Same content, same structure — the delta is entirely crawlability, extractability and entity  
clarity. That delta is what the build can enforce.

## Three enforcement points

1. **Scaffold time (skill).** The agent reads `SKILL.md` before writing the first page, so pages  
   come out answer-first, question-headed and schema-complete by default rather than patched  
   afterwards.
2. **Turn end (hook).** `hooks/hooks.json` registers a `Stop` hook that runs the audit and exits  
   `2` if a fatal issue remains. The session cannot end on a broken build, and the failure is fed  
   back into context.
3. **Merge time (CI).** `--quiet --min-score=85` as a pipeline step, so a regression blocks the PR  
   rather than the launch.

The hook is a `Stop` hook, not a per-edit hook, on purpose. Auditing build output after every  
single edit produces false blocks against a stale `dist/`, and the audit only means something once  
the build is fresh. Blocking at the end of the turn is the enforcement point that does not get in  
the way.

The hook command is a single line — `node "$CLAUDE_PLUGIN_ROOT/hooks/hook.mjs"` — because the  
logic lives in `hooks/hook.mjs`, plain Node with no shell syntax. It works under any shell that  
can run `node`, including `cmd.exe` and PowerShell. The wrapper resolves the project from  
`CLAUDE_PROJECT_DIR`, runs the audit with `--guard --quiet` (cwd set to the project so config and  
baseline files are discovered), and exits `2` only on a genuine fatal finding — a crash, a missing  
path, or a non-web project all exit `0` so a broken hook can never trap a session. Non-web  
projects produce no output at all.

To enforce on every edit instead (only sensible with a fast static build), swap `Stop` for  
`PostToolUse` with `"matcher": "Edit|Write|MultiEdit"` in `hooks/hooks.json`.

## What it checks

28 rules across three layers. Full catalogue with the reasoning behind each rule:  
[`skills/seo-geo-guard/references/checks.md`](skills/seo-geo-guard/references/checks.md).

- **Access** — robots.txt exists, no blanket block for GPTBot / OAI-SearchBot / ChatGPT-User /  
  ClaudeBot / PerplexityBot / Google-Extended / Applebot-Extended / CCBot / Bingbot, sitemap  
  declared and present, `lastmod` accuracy, `llms.txt`.
- **Page** — indexability, title and description length, absolute canonical, `lang`, single H1,  
  question-shaped headings, answer-first opening, quotable paragraph chunks, evidence density,  
  outbound citations, alt text, Open Graph, valid JSON-LD, JS-only page detection, visible dates,  
  thin-content warning.
- **Site** — duplicate titles, one consistent entity name, Organization schema, `sameAs` links.

## Files

```
.claude-plugin/plugin.json                     plugin manifest
commands/seo.md                                the /seo slash command
hooks/hooks.json                               Stop hook registration
hooks/hook.mjs                                 platform-safe hook wrapper (plain Node)
skills/seo-geo-guard/SKILL.md                  when to invoke, workflow, severity policy
skills/seo-geo-guard/scripts/audit.mjs         the auditor — zero dependencies, Node 18+
skills/seo-geo-guard/references/checks.md      every rule, severity, reason
skills/seo-geo-guard/references/geo-patterns.md before/after rewrites, schema skeletons
skills/seo-geo-guard/examples/broken           a site that fails badly
skills/seo-geo-guard/examples/fixed            the same site done right
test/unit.test.mjs                             parser + resolution units
test/integration.test.mjs                      CLI, baseline, config, SARIF, URL mode, hook
package.json                                   npm bin + test script
CHANGELOG.md                                   release history
```

## Limits

28 rules covering the mechanical layer. It does not sample AI answers, does not measure share of  
voice, and does not know your competitors. Those need a prompt set and repeated manual sampling  
per engine — the part of the job that remains a programme, not a script.

## Credits

Built and maintained by **[TheSPX](https://github.com/TheSPX)**.

The rules encode published findings on how retrieval and citation actually work, including the  
Princeton GEO study on statistics density, field-experiment data on AI Overview click loss, and  
the observed drift of citation selection away from pure ranking position. Sources are named inline  
in `references/checks.md` where a rule depends on one.

## License

MIT — see [LICENSE](LICENSE).
