#!/usr/bin/env node
/**
 * scripts/check-syntax.mjs -- zero-dependency lint.
 *
 * Runs `node --check` over every .mjs file in the repo and JSON.parse over
 * every .json file, so a syntax slip or a malformed manifest fails fast
 * without pulling in a linter.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git']);

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(full);
    else yield full;
  }
}

let bad = 0;
let count = 0;
for (const f of files(ROOT)) {
  const rel = path.relative(ROOT, f);
  if (f.endsWith('.mjs')) {
    count++;
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) { bad++; console.error(`syntax error: ${rel}\n${r.stderr}`); }
  } else if (f.endsWith('.json') && !rel.includes('examples')) {
    count++;
    try { JSON.parse(readFileSync(f, 'utf8')); } catch (e) { bad++; console.error(`invalid JSON: ${rel}: ${e.message}`); }
  }
}
console.log(`checked ${count} files, ${bad} problem(s)`);
process.exit(bad ? 1 : 0);
