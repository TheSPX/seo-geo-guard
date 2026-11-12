import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const FIXED = 'skills/seo-geo-guard/examples/fixed';
const pages = new Map();
for (const f of ['index.html', 'pricing.html', 'robots.txt', 'sitemap.xml', 'llms.txt']) {
  pages.set('/' + f, readFileSync(path.join(FIXED, f)));
}
const server = createServer((req, res) => {
  const body = pages.get(req.url.split('?')[0]);
  if (body) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(body); }
  else { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const get = async (u) => {
  try {
    const r = await fetch(u, { headers: { 'user-agent': 'dbg' }, signal: AbortSignal.timeout(5000) });
    const text = r.ok ? await r.text() : null;
    console.log(u, '-> status', r.status, 'ok', r.ok, 'len', text ? text.length : 0);
    return text;
  } catch (e) {
    console.log(u, '-> THREW', e.name, e.message);
    return null;
  }
};
const root = await get(base + '/');
const pricing = await get(base + '/pricing.html');
console.log('root starts with:', JSON.stringify((root || '').slice(0, 40)));
console.log('pricing starts with:', JSON.stringify((pricing || '').slice(0, 40)));
server.close();
