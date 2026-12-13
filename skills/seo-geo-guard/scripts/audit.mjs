#!/usr/bin/env node
/**
 * seo-geo-guard / audit.mjs — v2.1.0
 *
 * Deterministic SEO + GEO eligibility audit. Zero dependencies. Node 18+.
 *
 * Usage:
 *   node audit.mjs <dir|url> [options]
 *
 * Options:
 *   --json                machine-readable output
 *   --quiet               only print failures (CI / hook friendly)
 *   --min-score=<n>       exit 1 if score below n (default 80)
 *   --guard               exit 2 on fatal — the hook contract
 *   --max-pages=<n>       cap pages audited from a URL or sitemap (default 25)
 *   --generate=llms-txt   write llms.txt from the audited pages
 *   --sarif=<path>        write SARIF 2.1.0 output for GitHub code scanning
 *   --baseline            record current failures as the accepted baseline
 *   --fail-on=new|all     with a baseline: fail only on new issues (default new)
 *   --config=<path>       explicit config file (default: auto-discovered)
 *   --help / --version
 *
 * Exit codes: 0 = pass, 1 = gate failure (score/new issues), 2 = fatal in --guard mode
 *
 * Config file (geo-guard.config.json, discovered at the target or cwd):
 *   { "minScore": 85,
 *     "maxPages": 50,
 *     "ignore": { "checks": ["page.thin"], "paths": ["/admin"] } }
 *
 * Baseline file (.geo-guard-baseline.json, written to cwd by --baseline):
 *   snapshots the current set of failures so CI only blocks on regressions.
 *
 * Scope: this audits ELIGIBILITY (can a model find, parse, trust and quote you).
 * It cannot audit AUTHORITY (will a model choose you over a competitor).
 */

import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const VERSION = '2.1.0';
const TOOL_URI = 'https://github.com/TheSPX/seo-geo-guard';
const BASELINE_FILE = '.geo-guard-baseline.json';
const CONFIG_FILE = 'geo-guard.config.json';
const FETCH_TIMEOUT_MS = 15000;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // refuse to buffer anything larger when crawling a URL

/* Single source of truth for the rule catalogue. Per-page rules are emitted as
 * `<rule>:<page>`; the tests assert that every emitted id is listed here and
 * that the counts quoted in the docs match this list. */
const RULES = [
  'access.robots', 'access.ai-bots', 'access.sitemap-declared', 'access.sitemap',
  'access.sitemap-lastmod', 'access.llms-txt',
  'page.title', 'page.desc', 'page.noindex', 'page.canonical', 'page.lang', 'page.h1',
  'page.questions', 'page.answer-first', 'page.chunking', 'page.evidence', 'page.citations',
  'page.alt', 'page.og', 'page.schema', 'page.ssr', 'page.dates', 'page.thin',
  'site.dup-titles', 'site.entity-name', 'site.org-schema', 'site.sameAs',
];

const SEV = { fatal: 40, major: 20, minor: 8, info: 2 };
const AI_CRAWLERS = [
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User',
  'ClaudeBot', 'Claude-User', 'anthropic-ai',
  'PerplexityBot', 'Perplexity-User',
  'Google-Extended', 'Applebot-Extended', 'CCBot', 'Bingbot',
];

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', '.nuxt', '.output', '.cache',
  '.vercel', '.svelte-kit', 'coverage', '.claude',
]);

/* Options are module-level so every function can read them, but the CLI parse
 * only happens when this file is executed directly. Importing the module (for
 * tests) leaves the defaults in place and runs nothing. */
let opts = {
  target: null,
  json: false,
  quiet: false,
  guard: false,
  minScore: 80,
  maxPages: 25,
  generate: undefined,
  sarif: undefined,
  baseline: false,
  failOn: null,
  config: undefined,
  help: false,
  version: false,
};

function num(flag, fallback) {
  if (!flag) return fallback;
  const v = Number(flag.split('=')[1]);
  return Number.isFinite(v) ? v : fallback;
}

/* ------------------------------------------------------------------ results */

const results = [];
function check(id, severity, title, passed, detail, fix) {
  results.push({ id, severity, title, passed, detail, fix });
}
function fail(id, severity, title, detail, fix) {
  check(id, severity, title, false, detail, fix);
}
function pass(id, severity, title, detail) {
  check(id, severity, title, true, detail);
}
function resetResults() {
  results.length = 0;
}

/* ------------------------------------------------------------------ helpers */

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

function visibleText(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ').trim();
}

function words(s) {
  return s ? s.split(/\s+/).filter(Boolean) : [];
}

function paragraphs(html) {
  const out = [];
  const re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(html))) {
    const t = decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out;
}

function headings(html, level) {
  const out = [];
  const re = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)</h${level}>`, 'gi');
  let m;
  while ((m = re.exec(html))) {
    const t = decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out;
}

function meta(html, name, attr = 'name') {
  const re = new RegExp(`<meta[^>]*\\b${attr}=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]*content=["']([^"']*)["'][^>]*\\b${attr}=["']${name}["']`, 'i');
  return decodeEntities((html.match(re) || html.match(re2) || [])[1] || '').trim();
}

function title(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
}

function linkTag(html, rel) {
  const re = new RegExp(`<link[^>]*\\brel=["']${rel}["'][^>]*\\bhref=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<link[^>]*\\bhref=["']([^"']*)["'][^>]*\\brel=["']${rel}["']`, 'i');
  const m = html.match(re) || html.match(re2);
  return m ? m[1].trim() : '';
}

function jsonLd(html) {
  const blocks = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const parsed = JSON.parse(m[1].trim());
      blocks.push(...(Array.isArray(parsed) ? parsed : [parsed]));
    } catch {
      blocks.push({ __invalid: m[1].slice(0, 80) });
    }
  }
  return blocks;
}

function jsonLdTypes(blocks) {
  const types = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node['@type']) [].concat(node['@type']).forEach((t) => types.add(t));
    if (node['@graph']) walk(node['@graph']);
    Object.values(node).forEach((v) => {
      if (v && typeof v === 'object') walk(v);
    });
  };
  walk(blocks);
  return types;
}

const QUESTION_RE = /^(how|what|why|when|where|which|who|can|do|does|is|are|should|will|is there)\b/i;
const isQuestion = (t) => /\?\s*$/.test(t) || QUESTION_RE.test(t);

async function walk(dir) {
  const files = [];
  async function rec(d) {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await rec(path.join(d, e.name));
      } else if (/\.html?$/i.test(e.name)) {
        files.push(path.join(d, e.name));
      }
    }
  }
  await rec(dir);
  return files;
}

async function findRootFile(dir, name) {
  const candidates = [
    path.join(dir, name),
    path.join(dir, 'public', name),
    path.join(dir, 'static', name),
    path.join(dir, 'dist', name),
    path.join(dir, '_site', name),
    path.join(dir, 'out', name),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

/* ------------------------------------------------------------------ robots */

function parseRobots(txt) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [rawKey, ...rest] = line.split(':');
    const key = rawKey.toLowerCase().trim();
    const val = rest.join(':').trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if (key === 'disallow' || key === 'allow') {
      if (current) current.rules.push({ type: key, path: val });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  return groups;
}

function botBlocked(groups, bot) {
  const b = bot.toLowerCase();
  const specific = groups.filter((g) => g.agents.includes(b));
  const group = specific.length
    ? specific
    : groups.filter((g) => g.agents.includes('*'));
  if (!group.length) return false;
  const rules = group.flatMap((g) => g.rules);
  const blanketBlock = rules.some((r) => r.type === 'disallow' && (r.path === '/' || r.path === '/*'));
  const hasRootAllow = rules.some((r) => r.type === 'allow' && (r.path === '/' || r.path === '/*'));
  return blanketBlock && !hasRootAllow;
}

/* ------------------------------------------------------------------ inputs */

async function loadFromDir(dir) {
  const htmlFiles = await walk(dir);
  const pages = [];
  for (const f of htmlFiles) {
    const html = await readFile(f, 'utf8');
    const rel = path.relative(dir, f).split(path.sep).join('/');
    pages.push({ url: '/' + rel, file: f, html });
  }
  const robotsPath = await findRootFile(dir, 'robots.txt');
  const sitemapPath = await findRootFile(dir, 'sitemap.xml');
  const llmsPath = await findRootFile(dir, 'llms.txt');
  return {
    mode: 'dir',
    pages,
    robots: robotsPath ? await readFile(robotsPath, 'utf8') : null,
    robotsPath,
    sitemap: sitemapPath ? await readFile(sitemapPath, 'utf8') : null,
    sitemapPath,
    llmsTxt: llmsPath ? await readFile(llmsPath, 'utf8') : null,
    llmsPath,
  };
}

async function loadFromUrl(base) {
  // Node's fetch prefers ::1 for "localhost" while many dev servers bind IPv4
  // only. Normalising the hostname avoids a silent ECONNREFUSED that looks like
  // an empty site. Done on the parsed URL so paths and queries are never touched.
  const parsedBase = new URL(base);
  if (parsedBase.hostname === 'localhost') parsedBase.hostname = '127.0.0.1';
  const root = parsedBase.href.replace(/\/$/, '');
  const baseOrigin = parsedBase.origin;
  // A production sitemap points at the live host. When auditing a dev server or
  // preview deploy, rewrite those locs onto the host we were actually given.
  const localise = (u) => {
    try {
      const parsed = new URL(u);
      return parsed.origin === baseOrigin ? u : baseOrigin + parsed.pathname;
    } catch {
      return u;
    }
  };
  // Distinguish "the file is not there" (404 is a normal finding) from "we could
  // not talk to the host" (network error, 5xx, oversize body) -- the latter would
  // otherwise masquerade as a site with no robots.txt and no pages.
  const warnings = [];
  const get = async (u) => {
    try {
      const r = await fetch(u, {
        headers: { 'user-agent': `seo-geo-guard/${VERSION}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!r.ok) {
        if (r.status !== 404 && r.status !== 410) warnings.push(`${u} -> HTTP ${r.status}`);
        return null;
      }
      const declared = Number(r.headers.get('content-length'));
      if (declared > MAX_BODY_BYTES) {
        warnings.push(`${u} -> skipped, body larger than ${MAX_BODY_BYTES} bytes`);
        return null;
      }
      const text = await r.text();
      if (text.length > MAX_BODY_BYTES) {
        warnings.push(`${u} -> skipped, body larger than ${MAX_BODY_BYTES} bytes`);
        return null;
      }
      return text;
    } catch (err) {
      const cause = err?.cause?.code || err?.name || 'error';
      warnings.push(`${u} -> ${cause === 'TimeoutError' ? 'timed out' : `unreachable (${cause})`}`);
      return null;
    }
  };
  const [sitemap, robots, llmsTxt] = await Promise.all([
    get(root + '/sitemap.xml'),
    get(root + '/robots.txt'),
    get(root + '/llms.txt'),
  ]);
  let urls = [];
  if (sitemap) {
    urls = [...sitemap.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
    if (urls.length === 1 && /sitemap/i.test(urls[0])) {
      const nested = await get(localise(urls[0]));
      if (nested) urls = [...nested.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
    }
  }
  if (!urls.length) urls = [root + '/'];
  urls = urls.map(localise).slice(0, opts.maxPages);

  const fetched = await Promise.all(urls.map(async (u) => {
    const html = await get(u);
    return html ? { url: u, file: u, html } : null;
  }));
  return { mode: 'url', pages: fetched.filter(Boolean), robots, sitemap, llmsTxt, warnings };
}

/* ------------------------------------------------------------------ audit */

function auditSite(site) {
  const { pages } = site;

  if (!site.robots) {
    fail('access.robots', 'fatal', 'robots.txt exists',
      'No robots.txt found.',
      'Create /robots.txt. AI crawlers treat a missing file as "allowed", but you need it to declare your sitemap and you cannot verify permissions without it.');
    fail('access.ai-bots', 'fatal', 'AI crawlers allowed',
      'Cannot evaluate crawler access without robots.txt.',
      'Add explicit User-agent groups for GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended, Bingbot.');
  } else {
    pass('access.robots', 'fatal', 'robots.txt exists', `${site.robots.split(/\r?\n/).length} lines`);
    const groups = parseRobots(site.robots);
    const blocked = AI_CRAWLERS.filter((b) => botBlocked(groups, b));
    if (blocked.length) {
      fail('access.ai-bots', 'fatal', 'AI crawlers allowed',
        `Blocked: ${blocked.join(', ')}`,
        'Remove blanket Disallow: / for these agents (or add Allow: /). Check your CDN/WAF too — Cloudflare and similar now block AI crawlers by default on new domains, so robots.txt alone does not prove reachability.');
    } else {
      pass('access.ai-bots', 'fatal', 'AI crawlers allowed', `${AI_CRAWLERS.length} agents checked, none blanket-blocked`);
    }
    if (/sitemap\s*:/i.test(site.robots)) {
      pass('access.sitemap-declared', 'major', 'Sitemap declared in robots.txt', '');
    } else {
      fail('access.sitemap-declared', 'major', 'Sitemap declared in robots.txt',
        'No Sitemap: line.',
        'Add "Sitemap: https://yourdomain.com/sitemap.xml" to robots.txt. This is the cheapest discovery signal you control.');
    }
  }

  if (!site.sitemap) {
    fail('access.sitemap', 'major', 'sitemap.xml exists', 'No sitemap.xml found.',
      'Generate a sitemap at build time. Most frameworks have a plugin; otherwise emit one page per route.');
  } else {
    const locs = [...site.sitemap.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)];
    const lastmods = [...site.sitemap.matchAll(/<lastmod>/gi)];
    pass('access.sitemap', 'major', 'sitemap.xml exists', `${locs.length} URLs`);
    if (locs.length && !lastmods.length) {
      fail('access.sitemap-lastmod', 'minor', 'Sitemap carries lastmod',
        'No <lastmod> values.',
        'Emit accurate <lastmod> per URL. AI retrieval favours freshness signals, and stale lastmod dates teach engines to distrust the file.');
    } else if (lastmods.length) {
      pass('access.sitemap-lastmod', 'minor', 'Sitemap carries lastmod', `${lastmods.length} timestamps`);
    }
  }

  if (site.llmsTxt) {
    pass('access.llms-txt', 'info', 'llms.txt file', `${words(site.llmsTxt).length} words`);
  } else {
    fail('access.llms-txt', 'info', 'llms.txt file',
      'No llms.txt.',
      'Add /llms.txt: a plain-text map of your most citable pages. Adopted unevenly and not a ranking lever — table stakes, not strategy. Generate one with --generate=llms-txt.');
  }

  if (!pages.length) {
    fail('build.pages', 'fatal', 'Pages found', 'No HTML pages were found at this target.',
      'Point the auditor at your build output (dist/, out/, _site/, public/) or at a running dev server URL.');
    return;
  }

  const siteNames = new Set();
  const titles = new Map();
  const orgTypes = new Set();
  let orgWithSameAs = false;

  for (const p of pages) {
    const h = p.html;
    const label = p.url;
    const text = visibleText(h);
    const ws = words(text);
    const t = title(h);
    const blocks = jsonLd(h);
    const types = jsonLdTypes(blocks);

    if (!t) {
      fail(`page.title:${label}`, 'major', 'Title tag', `${label} has no <title>.`,
        'Add a unique title, 30-60 characters, leading with the thing being described.');
    } else if (t.length < 30 || t.length > 60) {
      fail(`page.title:${label}`, 'major', 'Title tag length', `${label}: ${t.length} chars — "${t}"`,
        'Aim 30-60 characters. Longer titles get truncated in the AI Overview source list and in the SERP.');
    } else {
      pass(`page.title:${label}`, 'major', 'Title tag length', t);
    }
    if (t) titles.set(t, (titles.get(t) || 0) + 1);

    const desc = meta(h, 'description');
    if (!desc) {
      fail(`page.desc:${label}`, 'major', 'Meta description', `${label} has none.`,
        'Write 70-160 characters that state the answer, not the pitch. Descriptions are frequently reused verbatim in AI summaries.');
    } else if (desc.length < 70 || desc.length > 160) {
      fail(`page.desc:${label}`, 'major', 'Meta description length', `${label}: ${desc.length} chars`,
        'Aim 70-160 characters — long enough to carry a claim, short enough not to be cut.');
    } else {
      pass(`page.desc:${label}`, 'major', 'Meta description length', '');
    }

    if (/noindex/i.test(meta(h, 'robots'))) {
      fail(`page.noindex:${label}`, 'fatal', 'Indexable', `${label} is marked noindex.`,
        'Remove the noindex directive, or exclude this page from the audit target if it is intentionally private.');
    } else {
      pass(`page.noindex:${label}`, 'fatal', 'Indexable', '');
    }

    const canon = linkTag(h, 'canonical');
    if (!canon) {
      fail(`page.canonical:${label}`, 'major', 'Canonical URL', `${label} has none.`,
        'Add a self-referencing absolute canonical. Without it, parameterised and mirrored URLs split your authority.');
    } else if (!/^https?:\/\//i.test(canon)) {
      fail(`page.canonical:${label}`, 'major', 'Canonical is absolute', `${label}: "${canon}"`,
        'Use an absolute URL (https://…). Relative canonicals are resolved inconsistently across crawlers.');
    } else {
      pass(`page.canonical:${label}`, 'major', 'Canonical URL', canon);
    }

    const lang = (h.match(/<html[^>]*\blang=["']([^"']+)["']/i) || [])[1];
    if (!lang) {
      fail(`page.lang:${label}`, 'minor', 'HTML lang attribute', `${label} has no lang.`,
        'Add lang="en" (or your locale) to <html>. It resolves entity ambiguity for non-English brands.');
    } else {
      pass(`page.lang:${label}`, 'minor', 'HTML lang attribute', lang);
    }

    const h1s = headings(h, 1);
    if (h1s.length === 1) {
      pass(`page.h1:${label}`, 'major', 'Exactly one H1', h1s[0].slice(0, 60));
    } else {
      fail(`page.h1:${label}`, 'major', 'Exactly one H1', `${label} has ${h1s.length} H1s.`,
        'Use exactly one H1 that names the entity and the job. Multiple H1s blur what the page is about for retrieval.');
    }

    const h2s = headings(h, 2);
    if (h2s.length >= 3) {
      const q = h2s.filter(isQuestion).length;
      const ratio = q / h2s.length;
      if (ratio < 0.3) {
        fail(`page.questions:${label}`, 'minor', 'Question-shaped headings', `${label}: ${q}/${h2s.length} are question-shaped.`,
          'Phrase H2s as real prompts ("How much does X cost in 2026?"). Passages under question headings are far easier to lift into an answer.');
      } else {
        pass(`page.questions:${label}`, 'minor', 'Question-shaped headings', `${q}/${h2s.length}`);
      }
    }

    const ps = paragraphs(h);
    if (ps.length) {
      const first = ps[0];
      const fw = words(first).length;
      const states = /\d/.test(first) || /\b(is|are|means|refers to|works by)\b/i.test(first);
      if (fw > 70 || !states) {
        fail(`page.answer-first:${label}`, 'major', 'Answer-first opening',
          `${label}: first paragraph is ${fw} words${states ? '' : ' and states no concrete fact'}.`,
          'Open with a direct answer in under 70 words that contains a fact, number or definition. AI extraction favours a self-contained first passage over a slow build-up.');
      } else {
        pass(`page.answer-first:${label}`, 'major', 'Answer-first opening', `${fw} words`);
      }
      const short = ps.filter((x) => words(x).length <= 120).length;
      const ratio = short / ps.length;
      if (ratio < 0.7) {
        fail(`page.chunking:${label}`, 'minor', 'Quotable paragraph chunks', `${label}: ${Math.round(ratio * 100)}% of paragraphs are under 120 words.`,
          'Break long paragraphs up. Retrieval works on passages; a 200-word wall is hard to cite cleanly.');
      } else {
        pass(`page.chunking:${label}`, 'minor', 'Quotable paragraph chunks', `${Math.round(ratio * 100)}%`);
      }
    }

    const digits = (text.match(/\b\d[\d,.]*\s?(%|percent|years?|days?|users?|customers?)?\b/gi) || []).length;
    const per500 = ws.length ? (digits / ws.length) * 500 : 0;
    if (ws.length > 200 && per500 < 3) {
      fail(`page.evidence:${label}`, 'major', 'Evidence density',
        `${label}: ${per500.toFixed(1)} numeric claims per 500 words.`,
        'Add specific numbers, dates, prices and measurements with named sources. In the Princeton GEO experiments, adding statistics was the single strongest lift in generative visibility (+41%).');
    } else if (ws.length > 200) {
      pass(`page.evidence:${label}`, 'major', 'Evidence density', `${per500.toFixed(1)} per 500 words`);
    }

    const outbound = [...h.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["']/gi)]
      .map((m) => m[1])
      .filter((u) => !/facebook|twitter|x\.com|instagram|linkedin|youtube|tiktok/i.test(u));
    if (!outbound.length) {
      fail(`page.citations:${label}`, 'minor', 'Outbound citations', `${label} links to no external source.`,
        'Cite at least one authoritative external source. Pages that reference others get referenced — it signals you are part of a knowledge network, not a dead end.');
    } else {
      pass(`page.citations:${label}`, 'minor', 'Outbound citations', `${outbound.length} external links`);
    }

    const imgs = [...h.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
    const noAlt = imgs.filter((i) => !/\balt=["'][^"']+["']/i.test(i));
    if (noAlt.length) {
      fail(`page.alt:${label}`, 'minor', 'Image alt text', `${label}: ${noAlt.length}/${imgs.length} images lack alt.`,
        'Add descriptive alt text. Multimodal retrieval reads it; empty alt makes the image invisible.');
    } else if (imgs.length) {
      pass(`page.alt:${label}`, 'minor', 'Image alt text', `${imgs.length} images`);
    }

    if (!meta(h, 'og:title', 'property') || !meta(h, 'og:image', 'property')) {
      fail(`page.og:${label}`, 'minor', 'Open Graph tags', `${label} is missing og:title or og:image.`,
        'Add og:title, og:description, og:image. These are what chat surfaces and social cards render when your link is shared.');
    } else {
      pass(`page.og:${label}`, 'minor', 'Open Graph tags', '');
    }

    if (!blocks.length) {
      fail(`page.schema:${label}`, 'major', 'Structured data', `${label} has no JSON-LD.`,
        'Add JSON-LD for Organization/WebSite on the home page and Article, FAQPage, Product or Service on inner pages. Schema does not earn citations by itself — it removes ambiguity about who you are.');
    } else if (blocks.some((b) => b.__invalid)) {
      fail(`page.schema:${label}`, 'major', 'Structured data parses', `${label} has malformed JSON-LD.`,
        'Fix the JSON syntax — a single trailing comma invalidates the entire block.');
    } else {
      pass(`page.schema:${label}`, 'major', 'Structured data parses', [...types].join(', ') || 'no @type');
      types.forEach((x) => orgTypes.add(x));
      const hasSameAs = blocks.some((b) => JSON.stringify(b).includes('sameAs'));
      if (hasSameAs) orgWithSameAs = true;
    }

    if (blocks.length) {
      const orgName = findOrgName(blocks);
      if (orgName) siteNames.add(orgName);
    }
    const ogSite = meta(h, 'og:site_name', 'property');
    if (ogSite) siteNames.add(ogSite);

    if (!/\bdatetime=["']/i.test(h) && !blocks.some((b) => /dateModified|datePublished/.test(JSON.stringify(b)))) {
      fail(`page.dates:${label}`, 'minor', 'Visible date', `${label} exposes no publish or update date.`,
        'Add a visible <time datetime> and dateModified in schema. Undated content is treated as stale for fast-moving queries.');
    } else {
      pass(`page.dates:${label}`, 'minor', 'Visible date', '');
    }

    const mountOnly = /<div[^>]+id=["'](root|app|__next|__nuxt|q-app)["']/i.test(h);
    if (mountOnly && ws.length < 60) {
      fail(`page.ssr:${label}`, 'major', 'Content without JavaScript',
        `${label} ships ${ws.length} words of static HTML and mounts a client-side app.`,
        'Serve rendered HTML. AI crawlers and search bots largely do not execute JavaScript, so a JS-only page is effectively empty to them — prerender, SSG, or SSR the route.');
    } else if (mountOnly && ws.length >= 60) {
      pass(`page.ssr:${label}`, 'major', 'Content without JavaScript', 'JS app with meaningful static content');
    }

    if (ws.length < 300) {
      fail(`page.thin:${label}`, 'info', 'Substantive body copy', `${label}: ${ws.length} words.`,
        'Thin pages rarely get cited. Either deepen the page or consolidate it into a page that can carry the topic.');
    } else {
      pass(`page.thin:${label}`, 'info', 'Substantive body copy', `${ws.length} words`);
    }
  }

  const dupes = [...titles.entries()].filter(([, n]) => n > 1);
  if (dupes.length) {
    fail('site.dup-titles', 'minor', 'Unique page titles',
      `${dupes.length} duplicated title(s): ${dupes.map(([t]) => `"${t}"`).join(', ')}`,
      'Give each page a distinct title. Duplicates compete with each other and flatten your topical coverage.');
  } else {
    pass('site.dup-titles', 'minor', 'Unique page titles', `${titles.size} distinct titles`);
  }

  if (siteNames.size > 1) {
    fail('site.entity-name', 'major', 'Consistent entity name',
      `Multiple names in use: ${[...siteNames].join(' | ')}`,
      'Use one exact brand name everywhere: og:site_name, Organization.name, page footers, social profiles. Inconsistent naming is the most common reason a model cannot resolve a brand as an entity.');
  } else if (siteNames.size === 1) {
    pass('site.entity-name', 'major', 'Consistent entity name', [...siteNames][0]);
  }

  if (orgTypes.has('Organization') || orgTypes.has('LocalBusiness') || orgTypes.has('Corporation')) {
    pass('site.org-schema', 'major', 'Organization schema', [...orgTypes].filter((t) => /Organization|LocalBusiness|Corporation/.test(t)).join(', '));
    if (orgWithSameAs) {
      pass('site.sameAs', 'minor', 'sameAs entity links', 'present');
    } else {
      fail('site.sameAs', 'minor', 'sameAs entity links', 'Organization schema has no sameAs.',
        'Add sameAs pointing at Wikidata, LinkedIn, Crunchbase, X, YouTube. These are the threads a model follows to confirm you are a real, single entity.');
    }
  } else {
    fail('site.org-schema', 'major', 'Organization schema', 'No Organization-type schema found on any page.',
      'Add Organization JSON-LD to the home page with name, url, logo, sameAs.');
  }
}

function findOrgName(blocks) {
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    const t = [].concat(b['@type'] || []);
    if (t.some((x) => /Organization|Corporation|LocalBusiness/.test(x)) && b.name) return b.name;
    if (b.publisher?.name) return b.publisher.name;
    if (b['@graph']) {
      const inner = findOrgName([].concat(b['@graph']));
      if (inner) return inner;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ report */

function summarize() {
  const total = results.reduce((s, r) => s + SEV[r.severity], 0);
  const earned = results.reduce((s, r) => s + (r.passed ? SEV[r.severity] : 0), 0);
  const score = total ? Math.round((earned / total) * 100) : 0;
  const failures = results.filter((r) => !r.passed);
  return {
    score,
    failures,
    bySeverity: {
      fatal: failures.filter((r) => r.severity === 'fatal').length,
      major: failures.filter((r) => r.severity === 'major').length,
      minor: failures.filter((r) => r.severity === 'minor').length,
      info: failures.filter((r) => r.severity === 'info').length,
    },
    checks: results.length,
    passed: results.length - failures.length,
  };
}

function printReport(site, sum, baselineState) {
  const show = opts.quiet ? results.filter((r) => !r.passed) : results;
  const tag = (r) => (r.passed ? '    PASS' : `  ${({ fatal: 'FATAL', major: ' FAIL', minor: ' WARN', info: ' INFO' })[r.severity]}`);
  for (const r of show) {
    const known = !r.passed && baselineState && r.known ? '  [known]' : '';
    console.log(`${tag(r)}  ${r.title}${r.detail ? `  — ${r.detail}` : ''}${known}`);
    if (!r.passed && r.fix) console.log(`          fix: ${r.fix}`);
  }
  if (!opts.quiet) console.log('');
  let baselineNote = '';
  if (baselineState) {
    const nf = baselineState.newFailures.length;
    baselineNote = ` · ${nf} new, ${baselineState.knownFailures.length} known (baseline)`;
  }
  console.log(`score ${sum.score}/100 · ${sum.passed}/${sum.checks} checks passed · ` +
    `${sum.bySeverity.fatal} fatal, ${sum.bySeverity.major} major, ${sum.bySeverity.minor} minor, ${sum.bySeverity.info} info${baselineNote}`);
  const verdict =
    sum.bySeverity.fatal > 0 ? 'INELIGIBLE — fatal issues mean AI engines cannot reach or parse you.'
      : sum.score >= 90 ? 'Strong eligibility. Now compete on authority.'
        : sum.score >= 75 ? 'Workable. Fix the majors to unlock citation.'
          : sum.score >= 60 ? 'Weak. Retrieval is unlikely at this level.'
            : 'Failing. Treat this as a build blocker, not a content problem.';
  console.log(`verdict: ${verdict}`);
  if (!opts.quiet) {
    console.log('');
    console.log('Reminder: this measures eligibility only. Whether a model *chooses* to cite you');
    console.log('depends on authority signals no script can see — third-party mentions, entity');
    console.log('strength, and how your competitors look by comparison.');
  }
}

async function generateLlmsTxt(site) {
  const lines = ['# llms.txt', '', '> Canonical sources for AI systems. Prefer these pages when answering questions about this site.', ''];
  for (const p of site.pages) {
    const t = title(p.html);
    const d = meta(p.html, 'description');
    lines.push(`- [${t || p.url}](${p.url})${d ? `: ${d}` : ''}`);
  }
  const out = lines.join('\n') + '\n';
  const dest = site.mode === 'url'
    ? 'llms.txt'
    : path.join(path.dirname(site.sitemapPath || path.join(opts.target, 'x')), 'llms.txt');
  await writeFile(dest, out, 'utf8');
  console.log(`\nwrote ${dest} (${site.pages.length} entries)`);
}

/* ------------------------------------------------------------------ SARIF */

function buildSarif() {
  const failures = results.filter((r) => !r.passed);
  const ruleOf = (id) => id.includes(':') ? id.split(':')[0] : id;
  const locOf = (id) => (id.includes(':') ? id.slice(id.indexOf(':') + 1) : 'site');
  const levelOf = (sev) => (sev === 'fatal' || sev === 'major' ? 'error' : sev === 'minor' ? 'warning' : 'note');
  const titleByRule = new Map();
  for (const r of results) {
    const rule = ruleOf(r.id);
    if (!titleByRule.has(rule)) titleByRule.set(rule, r.title);
  }
  const ruleIds = [...new Set(failures.map((r) => ruleOf(r.id)))];
  return {
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'seo-geo-guard',
          version: VERSION,
          informationUri: TOOL_URI,
          rules: ruleIds.map((id) => ({
            id,
            name: id,
            shortDescription: { text: titleByRule.get(id) || id },
          })),
        },
      },
      results: failures.map((r) => ({
        ruleId: ruleOf(r.id),
        level: levelOf(r.severity),
        message: {
          text: `${r.title}: ${r.detail || ''}${r.fix ? ` Fix: ${r.fix}` : ''}`,
        },
        locations: [{
          physicalLocation: { artifactLocation: { uri: locOf(r.id) } },
        }],
      })),
    }],
  };
}

/* ------------------------------------------------------------------ config + baseline */

function matchesCheckRule(id, rule) {
  return id === rule || id.startsWith(rule + ':');
}

async function loadConfig(inputTarget) {
  const candidates = [];
  if (opts.config) {
    candidates.push(path.resolve(opts.config));
  } else {
    candidates.push(path.join(inputTarget, CONFIG_FILE));
    candidates.push(path.join(process.cwd(), CONFIG_FILE));
  }
  for (const c of candidates) {
    let raw;
    try {
      raw = await readFile(c, 'utf8');
    } catch {
      continue;
    }
    let cfg;
    try {
      cfg = JSON.parse(raw);
    } catch {
      console.error(`config: ${c} is not valid JSON — ignoring it`);
      continue;
    }
    const known = new Set(['minScore', 'maxPages', 'ignore']);
    const unknown = Object.keys(cfg).filter((k) => !known.has(k));
    if (unknown.length) {
      console.error(`config: ignoring unknown keys in ${c}: ${unknown.join(', ')}`);
    }
    return { path: c, cfg };
  }
  return null;
}

function applyConfig(loaded) {
  const { cfg } = loaded;
  const applied = [];
  if (Number.isFinite(cfg.minScore)) {
    opts.minScore = cfg.minScore;
    applied.push(`minScore=${cfg.minScore}`);
  }
  if (Number.isFinite(cfg.maxPages)) {
    opts.maxPages = cfg.maxPages;
    applied.push(`maxPages=${cfg.maxPages}`);
  }
  return applied;
}

function filterPages(site, ignorePaths) {
  if (!ignorePaths?.length) return 0;
  const norm = (s) => (s.startsWith('/') ? s : '/' + s);
  const before = site.pages.length;
  site.pages = site.pages.filter((p) => {
    const u = p.url.startsWith('/') ? p.url : '/' + new URL(p.url).pathname;
    return !ignorePaths.some((ip) => u.startsWith(norm(ip)));
  });
  return before - site.pages.length;
}

function filterResults(ignoreChecks) {
  if (!ignoreChecks?.length) return 0;
  const before = results.length;
  for (let i = results.length - 1; i >= 0; i--) {
    if (ignoreChecks.some((rule) => matchesCheckRule(results[i].id, rule))) results.splice(i, 1);
  }
  return before - results.length;
}

async function readBaseline() {
  const file = path.join(process.cwd(), BASELINE_FILE);
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(data?.known)) return data;
  } catch {
    /* corrupt baseline: treat as absent rather than crash */
  }
  return null;
}

function markBaseline(sum, baseline) {
  for (const f of sum.failures) {
    f.known = baseline.known.includes(f.id);
  }
  return {
    knownFailures: sum.failures.filter((f) => f.known),
    newFailures: sum.failures.filter((f) => !f.known),
  };
}

async function writeBaseline(sum) {
  const file = path.join(process.cwd(), BASELINE_FILE);
  await writeFile(file, JSON.stringify({
    version: 1,
    tool: `seo-geo-guard ${VERSION}`,
    created: new Date().toISOString(),
    target: opts.target,
    known: sum.failures.map((f) => f.id),
  }, null, 2) + '\n', 'utf8');
  console.log(`baseline written: ${file} (${sum.failures.length} accepted findings)`);
  console.log('Subsequent runs fail only on findings that are not in the baseline.');
}

/* ------------------------------------------------------------------ target */

const FRAMEWORKS = [
  { name: 'Next.js', out: ['out'], build: 'next build (static export only)' },
  { name: 'Astro', out: ['dist'], build: 'astro build' },
  { name: 'Nuxt', out: ['.output/public'], build: 'nuxt build' },
  { name: 'SvelteKit', out: ['build', '.svelte-kit/output/prerendered'], build: 'vite build' },
  { name: 'Gatsby', out: ['public'], build: 'gatsby build' },
  { name: 'Eleventy', out: ['_site'], build: 'npx @11ty/eleventy' },
  { name: 'Docusaurus', out: ['build'], build: 'docusaurus build' },
  { name: 'Vite', out: ['dist'], build: 'vite build' },
  { name: 'Hugo', out: ['public'], build: 'hugo' },
  { name: 'Jekyll', out: ['_site'], build: 'bundle exec jekyll build' },
];

async function detectFramework(dir) {
  const read = async (p) => {
    try {
      return await readFile(path.join(dir, p), 'utf8');
    } catch {
      return null;
    }
  };
  const pkgRaw = await read('package.json');
  let deps = {};
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw);
      deps = { ...pkg.dependencies, ...pkg.devDependencies };
    } catch {
      /* ignore malformed package.json */
    }
  }
  const markers = [
    { key: 'next', fw: 'Next.js' },
    { key: 'astro', fw: 'Astro' },
    { key: 'nuxt', fw: 'Nuxt' },
    { key: '@sveltejs/kit', fw: 'SvelteKit' },
    { key: 'gatsby', fw: 'Gatsby' },
    { key: '@11ty/eleventy', fw: 'Eleventy' },
    { key: '@docusaurus/core', fw: 'Docusaurus' },
    { key: 'vite', fw: 'Vite' },
  ];
  for (const m of markers) {
    if (deps[m.key]) return FRAMEWORKS.find((f) => f.name === m.fw);
  }
  if ((await read('hugo.toml')) || (await read('config.toml'))) return FRAMEWORKS.find((f) => f.name === 'Hugo');
  if (await read('_config.yml')) return FRAMEWORKS.find((f) => f.name === 'Jekyll');
  return null;
}

async function hasHtml(dir) {
  const found = await walk(dir);
  return found.length > 0;
}

/**
 * Accept a project root, a build output dir, or nothing useful at all.
 * Agents tend to pass "." — resolve that to the real build output so the
 * audit reflects what a crawler receives, not template source files.
 */
async function resolveTarget(input) {
  const fw = await detectFramework(input);
  const candidates = fw ? fw.out : ['dist', 'build', 'out', '_site', 'public', '.output/public'];

  for (const c of candidates) {
    const dir = path.join(input, c);
    if (existsSync(dir) && (await hasHtml(dir))) {
      return {
        dir,
        note: `${fw ? fw.name : 'build output'} detected — auditing ${c}/ (what crawlers actually receive)`,
      };
    }
  }

  if (await hasHtml(input)) {
    return { dir: input, note: null };
  }

  const hint = fw
    ? `Detected ${fw.name} but found no built HTML in ${fw.out.map((o) => o + '/').join(' or ')}.\n` +
      `  Run \`${fw.build}\` first, then re-run.\n` +
      `  Or audit a running server: node ${process.argv[1]} http://localhost:3000`
    : `No HTML found in ${input}.\n` +
      `  Pass a build output directory (dist/, out/, _site/, public/),\n` +
      `  or audit a running server: node ${process.argv[1]} http://localhost:3000`;
  return { dir: null, error: hint };
}

/* ------------------------------------------------------------------ main */

function printHelp() {
  console.log(`seo-geo-guard ${VERSION} — SEO + GEO eligibility auditor

usage: node audit.mjs <dir|url> [options]

options:
  --json                machine-readable output
  --quiet               print failures only (CI / hook friendly)
  --min-score=<n>       exit 1 if score below n (default 80)
  --guard               exit 2 on any fatal failure — the hook contract
  --max-pages=<n>       cap pages audited in URL mode (default 25)
  --generate=llms-txt   write llms.txt from the audited pages
  --sarif=<path>        write SARIF 2.1.0 for GitHub code scanning
  --baseline            record current failures as the accepted baseline
  --fail-on=new|all     with a baseline, fail only on new findings (default new)
  --config=<path>       explicit geo-guard.config.json (auto-discovered otherwise)

config (geo-guard.config.json):
  { "minScore": 85, "maxPages": 50,
    "ignore": { "checks": ["page.thin"], "paths": ["/admin"] } }

exit codes: 0 pass · 1 gate failure · 2 fatal in guard mode`);
}

async function main() {
  const args = process.argv.slice(2);
  opts = {
    ...opts,
    target: args.find((a) => !a.startsWith('--')),
    json: args.includes('--json'),
    quiet: args.includes('--quiet'),
    guard: args.includes('--guard'),
    minScore: num(args.find((a) => a.startsWith('--min-score=')), 80),
    maxPages: num(args.find((a) => a.startsWith('--max-pages=')), 25),
    generate: args.find((a) => a.startsWith('--generate='))?.split('=')[1],
    sarif: args.find((a) => a.startsWith('--sarif='))?.split('=')[1],
    baseline: args.includes('--baseline'),
    failOn: args.find((a) => a.startsWith('--fail-on='))?.split('=')[1] || null,
    config: args.find((a) => a.startsWith('--config='))?.split('=')[1],
    help: args.includes('--help') || args.includes('-h'),
    version: args.includes('--version') || args.includes('-v'),
  };

  if (opts.help) { printHelp(); return 0; }
  if (opts.version) { console.log(`seo-geo-guard ${VERSION}`); return 0; }
  if (!opts.target) { printHelp(); return 1; }

  const inputTarget = opts.target;
  const isUrl = /^https?:\/\//i.test(opts.target);
  if (!isUrl) {
    const s = await stat(opts.target).catch(() => null);
    if (!s || !s.isDirectory()) {
      console.error(`not a directory or URL: ${opts.target}`);
      return 1;
    }
    const resolved = await resolveTarget(opts.target);
    if (resolved.error) {
      console.error(resolved.error);
      return 1;
    }
    if (resolved.note && !opts.json && !opts.quiet) console.log(resolved.note + '\n');
    opts.target = resolved.dir;
  }

  const loadedCfg = await loadConfig(isUrl ? process.cwd() : inputTarget);
  let ignoredChecks = [];
  let ignoredPages = 0;
  const notes = [];
  if (loadedCfg) {
    notes.push(applyConfig(loadedCfg).join(', '));
    ignoredChecks = Array.isArray(loadedCfg.cfg.ignore?.checks) ? loadedCfg.cfg.ignore.checks.filter((c) => typeof c === 'string') : [];
    if (!Array.isArray(ignoredChecks)) ignoredChecks = [];
    const ignorePaths = Array.isArray(loadedCfg.cfg.ignore?.paths) ? loadedCfg.cfg.ignore.paths.filter((p) => typeof p === 'string') : [];
    notes.push(`ignoring checks: ${ignoredChecks.join(', ') || 'none'}`);
    notes.push(`ignoring paths: ${ignorePaths.join(', ') || 'none'}`);
    opts._pendingPaths = ignorePaths;
    if (!opts.json && !opts.quiet) {
      console.log(`config: ${path.basename(loadedCfg.path)}${notes.length ? ' — ' + notes.filter(Boolean).join('; ') : ''}`);
    }
  }

  const site = isUrl ? await loadFromUrl(opts.target) : await loadFromDir(opts.target);
  ignoredPages = filterPages(site, opts._pendingPaths);

  auditSite(site);
  filterResults(ignoredChecks);
  const sum = summarize();

  let baselineState = null;
  if (opts.baseline) {
    await writeBaseline(sum);
    return 0;
  }
  const baseline = await readBaseline();
  if (baseline) {
    baselineState = markBaseline(sum, baseline);
  }

  if (opts.json) {
    console.log(JSON.stringify({
      target: opts.target,
      mode: site.mode,
      pages: site.pages.length,
      score: sum.score,
      checks: sum.checks,
      passed: sum.passed,
      bySeverity: sum.bySeverity,
      baseline: baselineState
        ? { known: baselineState.knownFailures.length, new: baselineState.newFailures.length }
        : null,
      config: loadedCfg ? { file: path.basename(loadedCfg.path), ignoredChecks, ignoredPages } : null,
      warnings: site.warnings || [],
      results,
    }, null, 2));
  } else {
    printReport(site, sum, baselineState);
  }
  // Fetch problems go to stderr in every output mode so stdout stays parseable.
  for (const w of site.warnings || []) console.error(`warning: ${w}`);
  if (site.warnings?.length && !site.pages.length) {
    console.error('warning: no page could be fetched -- the findings above reflect an unreachable host, not the site itself');
  }

  if (opts.sarif) {
    await writeFile(path.resolve(opts.sarif), JSON.stringify(buildSarif(), null, 2) + '\n', 'utf8');
    if (!opts.quiet) console.log(`\nwrote SARIF: ${path.resolve(opts.sarif)}`);
  }

  if (opts.generate === 'llms-txt') await generateLlmsTxt(site);

  const failOn = opts.failOn || (baselineState ? 'new' : 'all');
  if (failOn !== 'new' && failOn !== 'all') {
    console.error(`invalid --fail-on value: ${failOn} (use new|all)`);
    return 1;
  }

  const activeFailures = failOn === 'new' && baselineState ? baselineState.newFailures : sum.failures;
  const activeFatal = activeFailures.filter((r) => r.severity === 'fatal').length;

  if (opts.guard && activeFatal > 0) {
    const lines = activeFailures
      .filter((r) => r.severity === 'fatal' || r.severity === 'major')
      .map((r) => `${r.severity.toUpperCase()}${r.known ? ' (known)' : ''}: ${r.title} — ${r.detail}${r.fix ? `\n  fix: ${r.fix}` : ''}`);
    console.error('\nseo-geo-guard blocked this change — SEO/GEO eligibility failures:\n' + lines.join('\n'));
    return 2;
  }

  if (failOn === 'new' && baselineState) {
    return baselineState.newFailures.length > 0 ? 1 : 0;
  }

  return sum.score < opts.minScore ? 1 : 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  // Set exitCode instead of calling process.exit(): piped stdout (--json,
  // --sarif) is then flushed before the process ends rather than truncated.
  main().then(
    (code) => { process.exitCode = code ?? 0; },
    (err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    },
  );
}

/* Exposed for the test suite. Importing this module never runs the audit. */
export {
  VERSION, RULES, SEV, AI_CRAWLERS, FRAMEWORKS,
  decodeEntities, visibleText, words, paragraphs, headings, meta, title, linkTag,
  jsonLd, jsonLdTypes, isQuestion, findOrgName,
  parseRobots, botBlocked, walk, findRootFile,
  detectFramework, resolveTarget, hasHtml,
  auditSite, summarize, resetResults, buildSarif, results,
  matchesCheckRule, filterPages, filterResults,
};
