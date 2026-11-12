---
description: Audit this project for SEO + GEO eligibility and fix what is broken
argument-hint: [path or URL — defaults to the current project]
allowed-tools: Bash, Read, Edit, Write, Glob, Grep
---

Run the SEO/GEO eligibility audit on `$ARGUMENTS` (default: the current project root) and fix
what is broken.

Script: `$CLAUDE_PLUGIN_ROOT/skills/seo-geo-guard/scripts/audit.mjs`
When installed as a standalone skill instead of a plugin, the same file lives at
`~/.claude/skills/seo-geo-guard/scripts/audit.mjs`.

## Steps

1. Run:
   ```bash
   node "$CLAUDE_PLUGIN_ROOT/skills/seo-geo-guard/scripts/audit.mjs" ${ARGUMENTS:-.}
   ```
   It auto-detects the framework and audits the build output. If it reports no built HTML,
   run the project's build first, then re-run.

2. Fix in severity order, and do not skip ahead:
   - `FATAL` — the site is unreachable or unparseable. Fix every one first.
   - `FAIL` — eligible but unlikely to be selected or quoted. Fix in this session.
   - `WARN` — fix when the change is small and safe.
   - `INFO` — report only, do not pad word counts.

3. Re-run until zero fatal and score ≥ 85. Do not report success on a partial fix.

4. Report: score, fatal/major counts, and for each remaining failure one line on why it
   matters for retrieval or citation. End by naming the one authority action that matters more
   than any remaining code change (usually: a single independent third-party mention, or fixing
   the entity record).

## Rules

- Read `references/geo-patterns.md` in the skill before rewriting any copy.
- If the project cannot be fixed in this session (legacy site, too many findings), offer
  `--baseline` instead of leaving the gate broken: snapshot the current state, then fix the
  NEW findings only. Explain that the score still reports the truth.
- Never claim this will get the site cited. It makes the site eligible; authority decides
  selection. Say that plainly in the report.
- Do not add `llms.txt` or schema and call the job done — they remove ambiguity, they do not
  create authority.
- Do not keyword-stuff, and do not generate bulk pages to cover more queries.
- Do not modify `robots.txt` to block a bot the user has not asked you to block.
