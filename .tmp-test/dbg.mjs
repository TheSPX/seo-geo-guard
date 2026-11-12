import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
const FIXED = 'skills/seo-geo-guard/examples/fixed';
const AUDIT = 'skills/seo-geo-guard/scripts/audit.mjs';
const pages = new Map();
for (const f of ['index.html', 'pricing.html', 'robots.txt', 'sitemap.xml', 'llms.txt']) {
  pages.set('/' + f, readFileSync(path.join(FIXED, f)));
}
const server = createServer((req, res) => {
  console.log('REQ', req.url);
  const body = pages.get(req.url.split('?')[0]);
  if (body) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(body); }
  else { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const child = spawn(process.execPath, [AUDIT, `http://localhost:${port}`, '--json'], { stdio: ['ignore','pipe','inherit'] });
let out = '';
child.stdout.on('data', c => out += c);
child.on('close', async (code) => {
  const j = JSON.parse(out);
  console.log('status', code, '| pages', j.pages, '| page urls:', j.results.map(r => r.id).filter(i => i.includes('title')));
  server.close();
});
