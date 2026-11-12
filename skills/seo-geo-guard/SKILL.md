---
name: seo-geo-guard
description: Enforce SEO and GEO (generative engine optimization) requirements while building or auditing a website. Use when scaffolding pages, writing marketing or editorial content, adding metadata, structured data, robots.txt, sitemap or llms.txt, or when the user asks about SEO, GEO, AI search visibility, getting cited by ChatGPT or Perplexity, AI Overviews, schema markup, or why AI does not mention their brand. Runs a deterministic eligibility audit and separates what tooling can enforce from what only authority can earn.
allowed-tools: Bash, Read, Write, Edit, Glob, Grep
---

# SEO + GEO build guard

A website can rank #1 on Google and be invisible to ChatGPT. The failure is almost never
content quality — it is crawlability, extractability, entity ambiguity, or missing evidence.
Those are mechanically checkable, so they should be enforced by the build, not discovered
six months later in a traffic report.

## The boundary you must state honestly

This skill audits **eligibility**: can an AI system reach you, parse you, resolve you as an
entity, and extract a quotable passage.

It cannot audit **authority**: whether a model *chooses* you over a competitor. That depends
on third-party mentions, entity strength in training data, and comparative context — none of
which a script can see. Never tell a user a green score means they will be cited. It means
they are no longer disqualified.

## When to use

- Scaffolding a new site or a batch of pages → run after the first page renders.
- Any change to `<head>`, metadata, JSON-LD, `robots.txt`, `sitemap.xml`, or prose on a
  marketing/content page.
- User asks "why doesn't ChatGPT recommend us", "are we SEO-ready", "audit this site".
- Adding the GEO layer to a site that already does classic SEO.

## Workflow

1. **Find the target.** Prefer built HTML (`dist/`, `out/`, `_site/`, `public/`, `build/`)
   because it reflects what crawlers actually receive. If the build is not available, start
   the dev server and audit the URL — that also catches client-render problems.
2. **Run the audit.**
   ```bash
   node scripts/audit.mjs <dir|url>
   ```
   Add `--json` when you need to parse results programmatically.
3. **Fix by severity, not by count.** `FATAL` items make the site unreachable — fix every one
   before touching anything else. Then `FAIL` (major), then `WARN` (minor). Ignore `INFO`
   unless the user asked for content depth work.
4. **Re-run until `--min-score=85` passes** with zero fatal. Do not stop at "mostly fixed".
5. **Report using the output contract below.** Never present a score without the caveat.

## Adopting on a legacy site

When the user cannot fix everything now — an inherited site, a big migration, an org that
resists big-bang changes — do not disable the gate. Snapshot it:

```bash
node scripts/audit.mjs <dir> --baseline     # accepts current findings
node scripts/audit.mjs <dir> --guard        # now fails only on regressions
```

The score and verdict still tell the truth; only what *blocks* changes. Commit the
`.geo-guard-baseline.json` file, then work the known list down over time. If the user asks for
strictness back, `--fail-on=all`.

A `geo-guard.config.json` at the project root can also scope the audit: `ignore.paths` for
admin or internal pages, `ignore.checks` for rules that do not apply. Prefer config over
arguing with the tool.

## Severity policy

| Severity | Meaning | Action |
|---|---|---|
| `fatal` | Unreachable or unparseable (bot blocked, noindex, no pages) | Block the change. Fix now. |
| `major` | Eligible but unlikely to be selected or extracted | Fix in the same session. |
| `minor` | Degrades signal quality | Fix if cheap, otherwise queue. |
| `info` | Content depth, not correctness | Report only. |

## What to generate when asked

- `--generate=llms-txt` writes an `llms.txt` from the audited pages. Treat it as table
  stakes, never as a strategy — tell the user that plainly.
- `--sarif=path` writes SARIF 2.1.0 for GitHub code scanning.
- Schema skeletons and before/after copy patterns: `references/geo-patterns.md`.
- Full check catalogue with the reasoning behind each rule: `references/checks.md`.

## Guard mode (build-time enforcement)

`--guard` exits `2` when any fatal remains, and prints the blocking issues to stderr. That is the
contract the `Stop` hook in `hooks/hooks.json` expects: the session cannot end while a fatal issue
is outstanding. The hook command is a single `node hooks/hook.mjs` call — plain Node, no shell
syntax, so it works under cmd.exe and PowerShell too. The wrapper exits `0` on crashes, missing
paths, and non-web projects so it can never trap a session, and runs the audit with cwd set to the
project so config and baseline files resolve correctly.

For CI, prefer `--quiet --min-score=85` with exit `1` — a score gate is friendlier than a hard
block on team pipelines — or `--sarif` with `github/codeql-action/upload-sarif` for inline
annotations.

## Anti-patterns to refuse

- **Do not add** `llms.txt`, schema, or FAQ blocks and call the job done. They remove
  ambiguity; they do not create authority.
- **Do not generate bulk AI content** to "cover more queries". It dilutes the signal and gets
  filtered at the semantic stage. One page with original data beats ten paraphrases.
- **Do not report traffic forecasts** for informational pages. Those clicks are largely gone;
  the win is being named, not visited.
- **Do not claim guarantees.** "Guaranteed AI citations" is not a thing anyone can sell
  honestly. Position it as eligibility, not outcome.
- **Do not rewrite copy to hit keyword density.** Models score semantic coherence; stuffing
  measurably reduces generative visibility.

## Output contract

When reporting an audit, always include:

1. Page count and target mode (built HTML vs live URL).
2. Score, and the fatal/major counts.
3. For each failure: what is broken, why it matters for retrieval or citation, and the fix.
4. A closing line separating eligibility from authority, with the concrete next authority
   action (usually: get one independent third-party mention, and fix the entity record).
