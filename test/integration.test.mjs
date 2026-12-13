import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUDIT = path.join(ROOT, 'skills', 'seo-geo-guard', 'scripts', 'audit.mjs');
const BROKEN = path.join(ROOT, 'skills', 'seo-geo-guard', 'examples', 'broken');
const FIXED = path.join(ROOT, 'skills', 'seo-geo-guard', 'examples', 'fixed');

function run(args, opts = {}) {
  return spawnSync(process.execPath, [AUDIT, ...args], {
    encoding: 'utf8',
    cwd: opts.cwd || ROOT,
    timeout: 60000,
  });
}

/* Async variant for tests that hold a live server in this process:
 * spawnSync would block the event loop and the server could never answer. */
function runAsync(args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [AUDIT, ...args], {
      cwd: opts.cwd || ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
    setTimeout(() => child.kill(), 60000).unref();
  });
}

function tmpCopy(src) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gg-int-'));
  const site = path.join(dir, 'site');
  cpSync(src, site, { recursive: true });
  return { dir, site };
}

/* ------------------------------------------------------- fixed / broken fixtures */

test('fixed example passes with a strong score', () => {
  const r = run([FIXED]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /score 99\/100/);
});

test('broken example fails with fatal findings', () => {
  const r = run([BROKEN]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /score 24\/100/);
  assert.match(r.stdout, /2 fatal/);
});

test('guard mode exits 2 on fatal, 0 on clean', () => {
  assert.equal(run([BROKEN, '--guard', '--quiet']).status, 2);
  assert.equal(run([FIXED, '--guard', '--quiet']).status, 0);
});

/* ------------------------------------------------------- CLI surface */

test('--version and --help work, no target exits 1', () => {
  assert.match(run(['--version']).stdout, /seo-geo-guard \d+\.\d+\.\d+/);
  const help = run(['--help']).stdout;
  assert.match(help, /--baseline/);
  assert.match(help, /--sarif/);
  assert.equal(run([]).status, 1);
});

test('--json emits a complete machine-readable report', () => {
  const r = run([BROKEN, '--json']);
  const j = JSON.parse(r.stdout);
  assert.equal(j.mode, 'dir');
  assert.equal(j.pages, 2);
  assert.equal(j.bySeverity.fatal, 2);
  assert.ok(Array.isArray(j.results) && j.results.length > 0);
  assert.ok(j.results.every((x) => 'id' in x && 'severity' in x && 'passed' in x));
});

test('invalid --fail-on value is rejected', () => {
  const r = run([FIXED, '--fail-on=maybe']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /invalid --fail-on/);
});

/* ------------------------------------------------------- SARIF */

test('--sarif writes a valid SARIF 2.1.0 report', () => {
  const { dir } = tmpCopy(FIXED);
  const out = path.join(dir, 'out.sarif');
  const r = run([path.join(dir, 'site'), '--quiet', `--sarif=${out}`]);
  assert.equal(r.status, 0);
  const s = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(s.version, '2.1.0');
  assert.equal(s.runs[0].tool.driver.name, 'seo-geo-guard');
  assert.ok(s.runs[0].tool.driver.rules.length >= 1);
  assert.ok(s.runs[0].results.length >= 1);
  assert.ok(s.runs[0].results.every((x) => x.ruleId && x.level && x.message?.text && x.locations?.[0]));
  rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------- baseline lifecycle */

test('baseline: block, snapshot, pass on known, block on new regression', () => {
  const { dir, site } = tmpCopy(BROKEN);

  // 1. Before a baseline, the guard blocks on the fatals.
  assert.equal(run([site, '--guard', '--quiet'], { cwd: dir }).status, 2);

  // 2. Writing the baseline accepts the current state.
  const b = run([site, '--baseline'], { cwd: dir });
  assert.equal(b.status, 0);
  const baselinePath = path.join(dir, '.geo-guard-baseline.json');
  assert.ok(existsSync(baselinePath));
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  assert.ok(Array.isArray(baseline.known) && baseline.known.length > 0);

  // 3. With a baseline, the same failures are known and the guard passes.
  const g = run([site, '--guard', '--quiet'], { cwd: dir });
  assert.equal(g.status, 0);

  // 4. A NEW fatal (delete robots.txt) blocks again.
  rmSync(path.join(site, 'robots.txt'));
  assert.equal(run([site, '--guard', '--quiet'], { cwd: dir }).status, 2);

  // 5. JSON reports the new/known split.
  const j = JSON.parse(run([site, '--json'], { cwd: dir }).stdout);
  assert.equal(j.baseline.new, 1);
  assert.ok(j.baseline.known >= 20);

  // 6. --fail-on=all restores strict behaviour even with a baseline.
  assert.equal(run([site, '--guard', '--quiet', '--fail-on=all'], { cwd: dir }).status, 2);

  rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------- config */

test('config file ignores checks and paths, and adjusts the gate', () => {
  const { dir, site } = tmpCopy(FIXED);
  writeFileSync(path.join(site, 'geo-guard.config.json'), JSON.stringify({
    minScore: 95,
    ignore: { checks: ['page.thin'], paths: ['/pricing.html'] },
  }));
  const j = JSON.parse(run([site, '--json'], { cwd: dir }).stdout);
  assert.equal(j.pages, 1); // pricing.html excluded
  assert.ok(!j.results.some((r) => r.id.startsWith('page.thin')));
  assert.deepEqual(j.config.ignoredChecks, ['page.thin']);
  assert.equal(j.config.ignoredPages, 1);
  assert.equal(j.score, 100);
  rmSync(dir, { recursive: true, force: true });
});

test('malformed config is reported and ignored, not fatal', () => {
  const { dir, site } = tmpCopy(FIXED);
  writeFileSync(path.join(site, 'geo-guard.config.json'), '{ not json');
  const r = run([site, '--quiet'], { cwd: dir });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /not valid JSON/);
  rmSync(dir, { recursive: true, force: true });
});

test('unknown config keys produce a warning', () => {
  const { dir, site } = tmpCopy(FIXED);
  writeFileSync(path.join(site, 'geo-guard.config.json'), '{"bananas": 1}');
  const r = run([site, '--quiet'], { cwd: dir });
  assert.match(r.stderr, /unknown keys/);
  rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------- llms.txt generation */

test('--generate=llms-txt writes a file with one entry per page', () => {
  const { dir, site } = tmpCopy(FIXED);
  run([site, '--quiet', '--generate=llms-txt'], { cwd: dir });
  const txt = readFileSync(path.join(site, 'llms.txt'), 'utf8');
  assert.match(txt, /^# llms.txt/);
  assert.match(txt, /\[.*\]\(\/index\.html\)/);
  assert.match(txt, /\[.*\]\(\/pricing\.html\)/);
  rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------- URL mode */

test('URL mode audits a live server and rewrites sitemap locs to the given host', async () => {
  const pages = new Map();
  for (const f of ['index.html', 'pricing.html', 'robots.txt', 'sitemap.xml', 'llms.txt']) {
    pages.set('/' + f, readFileSync(path.join(FIXED, f)));
  }
  // Raw node servers, unlike python http.server, do not serve directory
  // indexes: map "/" explicitly so the audit's root request resolves.
  pages.set('/', pages.get('/index.html'));
  const server = createServer((req, res) => {
    const body = pages.get(req.url.split('?')[0]);
    if (body) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(body);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // Note the deliberate use of "localhost": exercises the ::1 -> 127.0.0.1
    // normalisation, and the sitemap in the fixture points at a different
    // host, exercising loc rewriting.
    const r = await runAsync([`http://localhost:${port}`, '--json']);
    const j = JSON.parse(r.stdout);
    assert.equal(r.status, 0, 'fixed site over HTTP must pass');
    assert.equal(j.mode, 'url');
    assert.equal(j.pages, 2, 'sitemap locs must be rewritten onto this host');
    assert.equal(j.score, 99);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('URL mode on a dead server fails cleanly without crashing', async () => {
  const r = await runAsync(['http://127.0.0.1:1/', '--json']);
  const j = JSON.parse(r.stdout);
  assert.equal(j.pages, 0);
  assert.ok(j.bySeverity.fatal >= 1, 'no reachable pages must be a fatal finding');
});

test('URL mode reports why a host failed instead of looking like an empty site', async () => {
  const r = await runAsync(['http://127.0.0.1:1/', '--json']);
  assert.match(r.stderr, /unreachable|timed out/);
  assert.match(r.stderr, /no page could be fetched/);
  assert.ok(JSON.parse(r.stdout).warnings.length >= 1);
});

test('URL mode surfaces a 5xx on robots.txt as a warning, not a missing file', async () => {
  const fixedIndex = readFileSync(path.join(FIXED, 'index.html'));
  const server = createServer((req, res) => {
    if (req.url === '/robots.txt') { res.writeHead(503); res.end(); return; }
    if (req.url === '/' || req.url === '/index.html') { res.writeHead(200); res.end(fixedIndex); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const r = await runAsync([`http://127.0.0.1:${server.address().port}`, '--json']);
    assert.match(r.stderr, /robots.txt -> HTTP 503/);
    assert.doesNotMatch(r.stderr, /sitemap.xml -> HTTP/, '404 is a finding, not a warning');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('large --json output is not truncated when piped', () => {
  const r = run([BROKEN, '--json']);
  assert.doesNotThrow(() => JSON.parse(r.stdout));
  assert.equal(r.status, 1);
});

/* ------------------------------------------------------- hook wrapper */

test('hook wrapper exits 0 on a non-web project and 2 on a fatal site', () => {
  const hook = path.join(ROOT, 'hooks', 'hook.mjs');

  const empty = mkdtempSync(path.join(tmpdir(), 'gg-empty-'));
  const quiet = spawnSync(process.execPath, [hook], {
    env: { ...process.env, CLAUDE_PROJECT_DIR: empty },
    encoding: 'utf8',
  });
  assert.equal(quiet.status, 0);
  assert.equal(quiet.stdout, '', 'non-web projects must produce no output');
  rmSync(empty, { recursive: true, force: true });

  const { dir } = tmpCopy(BROKEN);
  const blocked = spawnSync(process.execPath, [hook], {
    env: { ...process.env, CLAUDE_PROJECT_DIR: path.join(dir, 'site') },
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /blocked this change/);
  rmSync(dir, { recursive: true, force: true });
});
