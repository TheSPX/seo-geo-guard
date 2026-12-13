# Contributing

Thanks for helping. The project is deliberately small: zero runtime dependencies, one auditor
script, Node 18+.

## Setup

```bash
git clone https://github.com/TheSPX/seo-geo-guard.git
cd seo-geo-guard
npm test          # no install step needed
npm run lint
```

## Ground rules

- **No dependencies.** Use Node built-ins only. A rule that needs a parser library is probably
  out of scope.
- **Every rule is deterministic and explainable.** A check needs a stable id, a severity, a
  one-line reason it matters, and a fix message. If a rule depends on a published finding, name
  the source in `references/checks.md`.
- **Eligibility, not authority.** The tool checks what a build can enforce. Do not add checks that
  claim to predict whether a model will cite a site.

## Adding or changing a rule

1. Implement it in `skills/seo-geo-guard/scripts/audit.mjs` and add its id to the `RULES` list.
2. Document it in `skills/seo-geo-guard/references/checks.md` (id, severity, rule, why).
3. Add a unit or integration test that fails without your change.
4. Update the rule count wherever the docs quote it. `npm test` fails if any count is wrong, if a
   rule is undocumented, or if versions drift between files.
5. Add a line under an `Unreleased` heading in `CHANGELOG.md`.

If the broken or fixed example scores change, update the numbers in `README.md`.

## README art

The pixel-art SVGs in `assets/` are generated. Edit `scripts/build-readme-assets.py` and run
`python scripts/build-readme-assets.py`. Do not hand-edit the SVGs.

## Pull requests

- Keep them focused, one concern each.
- `npm test` and `npm run lint` must pass; CI runs them on Ubuntu and Windows across Node 18, 20
  and 22.
- Use LF line endings (`.gitattributes` enforces this).
