import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as audit from '../skills/seo-geo-guard/scripts/audit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(path.join(ROOT, ...p), 'utf8');

/* ------------------------------------------------------- version drift */

test('package.json, plugin.json, audit.mjs and CHANGELOG agree on the version', () => {
  const pkg = JSON.parse(read('package.json')).version;
  const plugin = JSON.parse(read('.claude-plugin', 'plugin.json')).version;
  const changelog = read('CHANGELOG.md').match(/^## \[(\d+\.\d+\.\d+)\]/m)?.[1];
  assert.equal(plugin, pkg, 'plugin.json version differs from package.json');
  assert.equal(audit.VERSION, pkg, 'audit.mjs VERSION differs from package.json');
  assert.equal(changelog, pkg, 'newest CHANGELOG entry differs from package.json');
});

/* ------------------------------------------------------- rule catalogue */

test('RULES has no duplicates and every layer is populated', () => {
  assert.equal(new Set(audit.RULES).size, audit.RULES.length);
  for (const layer of ['access.', 'page.', 'site.']) {
    assert.ok(audit.RULES.some((r) => r.startsWith(layer)), `no rules in ${layer}`);
  }
});

test('every rule id emitted by the auditor is registered in RULES', () => {
  for (const ex of ['broken', 'fixed']) {
    const out = path.join(ROOT, 'skills', 'seo-geo-guard', 'examples', ex);
    const emitted = new Set();
    // Re-run the audit in-process through the CLI JSON so we see real ids.
    const r = spawnJson(out);
    for (const res of r.results) emitted.add(res.id.split(':')[0]);
    for (const id of emitted) assert.ok(audit.RULES.includes(id), `${id} is emitted but not in RULES`);
  }
});

test('every registered rule is documented in references/checks.md', () => {
  const doc = read('skills', 'seo-geo-guard', 'references', 'checks.md');
  for (const id of audit.RULES) assert.ok(doc.includes(id), `${id} missing from checks.md`);
});

test('rule counts quoted in the docs match RULES.length', () => {
  const n = audit.RULES.length;
  const files = [
    ['README.md', read('README.md')],
    ['package.json', read('package.json')],
    ['.claude-plugin/plugin.json', read('.claude-plugin', 'plugin.json')],
    ['skills/seo-geo-guard/SKILL.md', read('skills', 'seo-geo-guard', 'SKILL.md')],
    ['commands/seo.md', read('commands', 'seo.md')],
  ];
  for (const [name, text] of files) {
    for (const m of text.matchAll(/\b(\d+)\s+(?:deterministic\s+)?(?:checks|rules)\b/gi)) {
      assert.equal(Number(m[1]), n, `${name} says "${m[0]}" but RULES has ${n}`);
    }
  }
});

/* ------------------------------------------------------- packaging */

test('package.json ships every runtime piece of the plugin', () => {
  const files = JSON.parse(read('package.json')).files;
  for (const f of ['skills', '.claude-plugin', 'hooks', 'commands']) {
    assert.ok(files.includes(f), `"${f}" missing from package.json files`);
  }
  for (const f of readdirSync(path.join(ROOT, 'hooks'))) assert.ok(f.length);
});

/* ------------------------------------------------------- helpers */

function spawnJson(dir) {
  const r = spawnSync(process.execPath, [
    path.join(ROOT, 'skills', 'seo-geo-guard', 'scripts', 'audit.mjs'), dir, '--json',
  ], { encoding: 'utf8' });
  return JSON.parse(r.stdout);
}
