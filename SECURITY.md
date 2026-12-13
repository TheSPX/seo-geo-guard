# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use GitHub's private reporting instead: **Security tab > Report a vulnerability** on
https://github.com/TheSPX/seo-geo-guard. Include what you found, how to reproduce it, and the
version (`seo-geo-guard --version`). You can expect an acknowledgement within a few days.

## Scope

seo-geo-guard is a local, read-only auditor with zero runtime dependencies. What it touches:

- **Files:** reads HTML, `robots.txt`, `sitemap.xml` and `llms.txt` under the directory you give
  it. It writes only when you ask: `--baseline`, `--sarif=<path>`, `--generate=llms-txt`.
- **Network:** only in URL mode, and only to the host you pass. It sends `GET` requests with a
  `seo-geo-guard/<version>` user agent, a 15 second timeout and a 5 MB body cap. It sends no
  telemetry and contacts no other host.
- **Hook:** `hooks/hook.mjs` runs the bundled auditor on your project when a Claude Code turn ends.
  It never executes anything from the audited site.

URL mode will request whatever URL you pass, including private addresses. Do not point it at
untrusted input in an environment where that matters (for example a shared CI runner that can
reach internal services).

## Supported versions

Only the latest release receives fixes.
