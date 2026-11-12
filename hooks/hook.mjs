#!/usr/bin/env node
/**
 * seo-geo-guard / hooks/hook.mjs — platform-safe Stop hook wrapper.
 *
 * The previous hook command was a bash one-liner, which breaks under cmd.exe
 * or PowerShell. This wrapper is plain Node: no shell syntax, no ${VAR:-}
 * expansions, no [ ] tests. Any shell that can run `node` can run this.
 *
 * Behaviour:
 *   - Resolves the project from CLAUDE_PROJECT_DIR, falling back to cwd.
 *   - Silently exits 0 when the project has no auditable HTML, so the hook
 *     never makes noise in non-web repos.
 *   - Runs the audit with --guard --quiet, cwd set to the project so config
 *     and baseline files are discovered correctly.
 *   - Exits 2 only when the audit exits 2 (a genuine fatal finding). A crash,
 *     a missing path, or "nothing to audit" all exit 0 so a broken hook can
 *     never trap the session.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(here, '..');
const auditScript = path.join(pluginRoot, 'skills', 'seo-geo-guard', 'scripts', 'audit.mjs');
const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();

const BUILD_DIRS = ['dist', 'build', 'out', '_site', 'public', '.output/public'];

function hasHtmlShallow(dir, depthLeft) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const e of entries) {
    if (e.isFile() && /\.html?$/i.test(e.name)) return true;
    if (e.isDirectory() && depthLeft > 0 && e.name !== 'node_modules' && e.name !== '.git') {
      if (hasHtmlShallow(path.join(dir, e.name), depthLeft - 1)) return true;
    }
  }
  return false;
}

function looksAuditable(root) {
  if (!existsSync(root)) return false;
  for (const d of BUILD_DIRS) {
    const full = path.join(root, d);
    if (existsSync(full) && statSync(full).isDirectory() && hasHtmlShallow(full, 2)) return true;
  }
  return hasHtmlShallow(root, 1);
}

if (!existsSync(auditScript) || !looksAuditable(project)) {
  process.exit(0);
}

const run = spawnSync(process.execPath, [auditScript, project, '--guard', '--quiet'], {
  cwd: project,
  stdio: ['ignore', 'ignore', 'inherit'], // stderr carries the failure detail to Claude
  timeout: 60000,
});

process.exit(run.status === 2 ? 2 : 0);
