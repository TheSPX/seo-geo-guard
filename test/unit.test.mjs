import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as audit from '../skills/seo-geo-guard/scripts/audit.mjs';

const {
  decodeEntities, visibleText, words, paragraphs, headings, meta, title, linkTag,
  jsonLd, jsonLdTypes, isQuestion, findOrgName,
  parseRobots, botBlocked, matchesCheckRule,
  detectFramework, resolveTarget, resetResults, auditSite, buildSarif, results,
} = audit;

/* ---------------------------------------------------------------- text */

test('decodeEntities handles named and numeric entities', () => {
  assert.equal(decodeEntities('a&nbsp;b'), 'a b');
  assert.equal(decodeEntities('&lt;tag&gt;'), '<tag>');
  assert.equal(decodeEntities('&#65;'), 'A');
});

test('visibleText strips script, style, svg and tags', () => {
  const html = '<style>.x{}</style><script>var x = "<p>fake"</script><p>real text</p><svg><path/></svg>';
  assert.equal(visibleText(html), 'real text');
});

test('words splits and filters empties', () => {
  assert.deepEqual(words('  a  b   c '), ['a', 'b', 'c']);
});

/* ---------------------------------------------------------------- head parsing */

test('meta reads name attribute in both orders', () => {
  const a = '<meta name="description" content="hello world">';
  const b = '<meta content="hello world" name="description">';
  assert.equal(meta(a, 'description'), 'hello world');
  assert.equal(meta(b, 'description'), 'hello world');
  assert.equal(meta('<meta name="robots" content="noindex">', 'robots'), 'noindex');
});

test('meta reads property attribute for Open Graph', () => {
  const html = '<meta property="og:title" content="The Title">';
  assert.equal(meta(html, 'og:title', 'property'), 'The Title');
});

test('title extracts and normalises whitespace', () => {
  assert.equal(title('<html><head><title>  A\n  B </title></head></html>'), 'A B');
  assert.equal(title('<html></html>'), '');
});

test('linkTag reads canonical in both attribute orders', () => {
  assert.equal(linkTag('<link rel="canonical" href="https://x.com/">', 'canonical'), 'https://x.com/');
  assert.equal(linkTag('<link href="https://x.com/" rel="canonical">', 'canonical'), 'https://x.com/');
  assert.equal(linkTag('<html></html>', 'canonical'), '');
});

test('headings and paragraphs decode nested markup', () => {
  const html = '<h1>Top <em>level</em></h1><p>one &amp; two</p>';
  assert.deepEqual(headings(html, 1), ['Top level']);
  assert.deepEqual(paragraphs(html), ['one & two']);
});

/* ---------------------------------------------------------------- json-ld */

test('jsonLd parses single, array and @graph forms, and flags invalid', () => {
  const single = '<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>';
  const arr = '<script type="application/ld+json">[{"@type":"WebSite"},{"@type":"Article"}]</script>';
  const graph = '<script type="application/ld+json">{"@graph":[{"@type":"Organization"}]}</script>';
  const bad = '<script type="application/ld+json">{"a":1,}</script>';
  assert.equal(jsonLd(single).length, 1);
  assert.equal(jsonLd(arr).length, 2);
  assert.equal(jsonLd(graph).length, 1);
  assert.ok(jsonLd(bad)[0].__invalid);
});

test('jsonLdTypes finds nested types through @graph and arrays', () => {
  const blocks = [{ '@graph': [{ '@type': ['Organization', 'Thing'] }, { '@type': 'Article' }] }];
  const types = jsonLdTypes(blocks);
  assert.ok(types.has('Organization') && types.has('Article') && types.has('Thing'));
});

test('findOrgName resolves org directly, via publisher, and via @graph', () => {
  assert.equal(findOrgName([{ '@type': 'Organization', name: 'Direct' }]), 'Direct');
  assert.equal(findOrgName([{ '@type': 'Article', publisher: { name: 'Publisher' } }]), 'Publisher');
  assert.equal(findOrgName([{ '@graph': [{ '@type': 'LocalBusiness', name: 'Graphed' }] }]), 'Graphed');
  assert.equal(findOrgName([{ '@type': 'Article' }]), null);
});

/* ---------------------------------------------------------------- questions */

test('isQuestion matches interrogatives and question marks', () => {
  assert.ok(isQuestion('How much does it cost?'));
  assert.ok(isQuestion('What is GEO'));
  assert.ok(isQuestion('it works?'));
  assert.ok(!isQuestion('Our approach to pricing'));
  assert.ok(!isQuestion('Benefits and features'));
});

/* ---------------------------------------------------------------- robots */

test('parseRobots groups consecutive user-agents into one group', () => {
  const txt = [
    '# comment',
    'User-agent: GPTBot',
    'User-agent: ClaudeBot',
    'Disallow: /private',
    '',
    'User-agent: *',
    'Disallow:',
    'Sitemap: https://x.com/sitemap.xml',
  ].join('\n');
  const groups = parseRobots(txt);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].agents, ['gptbot', 'claudebot']);
  assert.equal(groups[0].rules.length, 1);
  assert.equal(groups[1].rules.length, 1);
});

test('botBlocked: blanket * block, specific override, and permissive defaults', () => {
  const blocked = parseRobots('User-agent: *\nDisallow: /');
  assert.ok(botBlocked(blocked, 'GPTBot'));

  const allowed = parseRobots('User-agent: *\nAllow: /\nDisallow: /private');
  assert.ok(!botBlocked(allowed, 'GPTBot'));

  // A specific allow group must beat a blanket * block.
  const override = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /');
  assert.ok(!botBlocked(override, 'GPTBot'));
  assert.ok(botBlocked(override, 'PerplexityBot'));

  // No matching group and no * group: not blocked.
  assert.ok(!botBlocked(parseRobots('User-agent: BiduBot\nDisallow: /'), 'GPTBot'));

  // Disallow: /private is not a blanket block.
  assert.ok(!botBlocked(parseRobots('User-agent: *\nDisallow: /private'), 'GPTBot'));
});

/* ---------------------------------------------------------------- check-rule matching */

test('matchesCheckRule matches exact ids and page-scoped ids', () => {
  assert.ok(matchesCheckRule('page.thin:/a.html', 'page.thin'));
  assert.ok(matchesCheckRule('page.thin', 'page.thin'));
  assert.ok(!matchesCheckRule('page.thin:/a.html', 'page.title'));
  // prefix alone must not match a different rule that shares a prefix
  assert.ok(!matchesCheckRule('page.thin:/a.html', 'page.th'));
});

/* ---------------------------------------------------------------- target resolution */

function tmp() {
  return mkdtempSync(path.join(tmpdir(), 'gg-unit-'));
}

test('resolveTarget audits the framework build dir when present', async () => {
  const dir = tmp();
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { next: '15' } }));
  mkdirSync(path.join(dir, 'out'));
  writeFileSync(path.join(dir, 'out', 'index.html'), '<html><body>hi</body></html>');
  const r = await resolveTarget(dir);
  assert.equal(r.dir, path.join(dir, 'out'));
  assert.ok(r.note.includes('Next.js'));
  rmSync(dir, { recursive: true, force: true });
});

test('resolveTarget asks for a build instead of scoring templates', async () => {
  const dir = tmp();
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { next: '15' } }));
  const r = await resolveTarget(dir);
  assert.equal(r.dir, null);
  assert.ok(r.error.includes('next build'));
  rmSync(dir, { recursive: true, force: true });
});

test('resolveTarget falls back to the directory itself when it has html', async () => {
  const dir = tmp();
  writeFileSync(path.join(dir, 'index.html'), '<html><body>hi</body></html>');
  const r = await resolveTarget(dir);
  assert.equal(r.dir, dir);
  assert.equal(r.note, null);
  rmSync(dir, { recursive: true, force: true });
});

test('detectFramework recognises hugo and jekyll markers', async () => {
  const hugo = tmp();
  writeFileSync(path.join(hugo, 'hugo.toml'), 'baseURL = "x"');
  assert.equal((await detectFramework(hugo)).name, 'Hugo');
  rmSync(hugo, { recursive: true, force: true });

  const jekyll = tmp();
  writeFileSync(path.join(jekyll, '_config.yml'), 'url: x');
  assert.equal((await detectFramework(jekyll)).name, 'Jekyll');
  rmSync(jekyll, { recursive: true, force: true });
});

/* ---------------------------------------------------------------- auditSite + SARIF */

const HEALTHY_SITE = {
  mode: 'dir',
  pages: [],
  robots: 'User-agent: *\nAllow: /',
  sitemap: '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
  llmsTxt: '# llms.txt',
};

test('auditSite flags a JS-only page as failing the SSR check', () => {
  resetResults();
  auditSite({
    ...HEALTHY_SITE,
    pages: [{
      url: '/spa.html',
      html: '<html><body><div id="root"></div><script src="/app.js"></script></body></html>',
    }],
  });
  const ssr = results.find((r) => r.id.startsWith('page.ssr:'));
  assert.ok(ssr, 'SSR check should exist for a mount-point page');
  assert.equal(ssr.passed, false);
});

test('auditSite passes SSR check when a mount point has real static content', () => {
  resetResults();
  const body = Array.from({ length: 70 }, (_, i) => `word${i}`).join(' ');
  auditSite({
    ...HEALTHY_SITE,
    pages: [{ url: '/ssr.html', html: `<html><body><div id="root"><p>${body}</p></div></body></html>` }],
  });
  const ssr = results.find((r) => r.id.startsWith('page.ssr:'));
  assert.ok(ssr);
  assert.equal(ssr.passed, true);
});

test('buildSarif produces valid structure from audit results', () => {
  resetResults();
  auditSite({ ...HEALTHY_SITE, pages: [] }); // no pages -> build.pages fatal
  const sarif = buildSarif();
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].tool.driver.name, 'seo-geo-guard');
  assert.ok(sarif.runs[0].tool.driver.version);
  assert.ok(sarif.runs[0].results.length >= 1);
  const fatal = sarif.runs[0].results.find((r) => r.level === 'error');
  assert.ok(fatal, 'fatal findings must map to error level');
  assert.ok(fatal.ruleId);
  assert.ok(fatal.locations[0].physicalLocation.artifactLocation.uri);
  resetResults();
});

/* ---------------------------------------------------------------- parser edge cases */

test('botBlocked: several agents sharing one group are all blocked', () => {
  const g = parseRobots('User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nAllow: /');
  assert.equal(botBlocked(g, 'GPTBot'), true);
  assert.equal(botBlocked(g, 'ClaudeBot'), true);
  assert.equal(botBlocked(g, 'PerplexityBot'), false);
});

test('botBlocked: agent names and directives are case-insensitive, comments ignored', () => {
  const g = parseRobots('# note\nUSER-AGENT: gptbot # inline\nDISALLOW: /*');
  assert.equal(botBlocked(g, 'GPTBot'), true);
});

test('botBlocked: a partial Disallow does not count as a blanket block', () => {
  const g = parseRobots('User-agent: *\nDisallow: /admin/\nDisallow: /tmp');
  assert.equal(botBlocked(g, 'GPTBot'), false);
});

test('botBlocked: an empty Disallow allows everything', () => {
  const g = parseRobots('User-agent: *\nDisallow:');
  assert.equal(botBlocked(g, 'Bingbot'), false);
});

test('jsonLd survives truncated and empty blocks without throwing', () => {
  const html = '<script type="application/ld+json">{"@type": "Organ</script>' +
    '<script type="application/ld+json"></script>' +
    '<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>';
  const blocks = jsonLd(html);
  assert.equal(blocks.filter((b) => b.__invalid !== undefined).length, 2);
  assert.ok(blocks.some((b) => b['@type'] === 'Organization'));
});
