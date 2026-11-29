// Cliptic training server. No dependencies. Node 18+.
// Serves the app (./public) AND the training API from one service.
// Env: ADMIN_EMAIL, ADMIN_PASSWORD, SESSION_SECRET (required). GITHUB_REPO (e.g. you/cliptic-data, a PRIVATE repo) + GITHUB_TOKEN (permanent free storage; without them data is kept in ./data and is lost when Render restarts). PORT.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = +process.env.PORT || 8790, DATA = process.env.DATA_DIR || path.join(__dirname, 'data'), ORIGIN = process.env.ALLOW_ORIGIN || '*';
const AE = (process.env.ADMIN_EMAIL || '').trim().toLowerCase(), AP = process.env.ADMIN_PASSWORD || '', SECRET = process.env.SESSION_SECRET || '';
if (!AE || !AP || SECRET.length < 16) { console.error('Set ADMIN_EMAIL, ADMIN_PASSWORD and SESSION_SECRET (16+ chars).'); process.exit(1); }
const GHR = (process.env.GITHUB_REPO || '').trim(), GHT = process.env.GITHUB_TOKEN || '', GHB = process.env.GITHUB_BRANCH || 'main', GHAPI = process.env.GITHUB_API || 'https://api.github.com';
const SB = !!(GHR && GHT); // permanent storage = a private GitHub repo used as a data folder
async function gh(method, p, body, raw) { const r = await fetch(GHAPI + '/repos/' + GHR + '/contents/' + p + (method === 'GET' || method === 'DELETE' ? '' : ''), { method, headers: { Authorization: 'Bearer ' + GHT, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'User-Agent': 'cliptic', 'Content-Type': 'application/json' }, body: body ? JSON.stringify({ branch: GHB, ...body }) : undefined });
  if (r.status === 404) return null; if (!r.ok) { const e = new Error('gh ' + r.status); e.status = r.status; throw e; } return raw ? Buffer.from(await r.arrayBuffer()) : r.json(); }
const ghRef = p => gh('GET', p + '?ref=' + GHB);
async function ghPut(p, buf, msg) { const cur = await ghRef(p); return gh('PUT', p, { message: msg || 'data', content: buf.toString('base64'), ...(cur ? { sha: cur.sha } : {}) }); }
let IDX = null, Q = Promise.resolve();
async function idxLoad() { if (IDX) return IDX; const r = await gh('GET', 'index.json?ref=' + GHB, null, true); IDX = r ? JSON.parse(r.toString()) : []; return IDX; }
function idxEdit(fn) { const run = async () => { for (let t = 0; t < 4; t++) { try { IDX = null; const a = await idxLoad(); const n = fn(a.slice()); await ghPut('index.json', Buffer.from(JSON.stringify(n))); IDX = n; return; } catch (e) { IDX = null; if (t === 3 || (e.status !== 409 && e.status !== 422)) throw e; } } }; const p = Q.then(run); Q = p.catch(() => {}); return p; }
if (!SB) fs.mkdirSync(path.join(DATA, 'items'), { recursive: true });
const fsItem = id => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'items', id + '.json'), 'utf8')); } catch { return null; } };
const store = SB ? {
  async put(meta, jpeg, d) { await ghPut('blob/' + meta.id + '.jpg', jpeg); await ghPut('blob/' + meta.id + '.d', d); await idxEdit(a => [meta, ...a]); },
  async get(id) { return (await idxLoad()).find(x => x.id === id) || null; },
  async list() { return (await idxLoad()).slice().sort((a, b) => b.ts - a.ts); },
  async setMeta(meta) { await idxEdit(a => a.map(x => x.id === meta.id ? meta : x)); },
  async blob(id, kind) { return gh('GET', 'blob/' + id + (kind === 'img' ? '.jpg' : '.d') + '?ref=' + GHB, null, true); },
  async del(id) { await idxEdit(a => a.filter(x => x.id !== id)); for (const e of ['.jpg', '.d']) { const c = await ghRef('blob/' + id + e); if (c) await gh('DELETE', 'blob/' + id + e, { message: 'delete', sha: c.sha }); } },
  async getModel() { const r = await gh('GET', 'model.json?ref=' + GHB, null, true); return r ? JSON.parse(r.toString()) : {}; },
  async setModel(v) { await ghPut('model.json', Buffer.from(JSON.stringify(v))); },
} : {
  async put(meta, jpeg, d) { const b = path.join(DATA, 'items', meta.id); fs.writeFileSync(b + '.jpg', jpeg); fs.writeFileSync(b + '.d', d); fs.writeFileSync(b + '.json', JSON.stringify(meta)); },
  async get(id) { return fsItem(id); },
  async list() { return fs.readdirSync(path.join(DATA, 'items')).filter(f => f.endsWith('.json')).map(f => fsItem(f.slice(0, -5))).filter(Boolean).sort((a, b) => b.ts - a.ts); },
  async setMeta(meta) { fs.writeFileSync(path.join(DATA, 'items', meta.id + '.json'), JSON.stringify(meta)); },
  async blob(id, kind) { try { return fs.readFileSync(path.join(DATA, 'items', id + (kind === 'img' ? '.jpg' : '.d'))); } catch { return null; } },
  async del(id) { for (const e of ['.json', '.jpg', '.d']) try { fs.unlinkSync(path.join(DATA, 'items', id + e)); } catch {} },
  async getModel() { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'model.json'), 'utf8')); } catch { return {}; } },
  async setModel(v) { fs.writeFileSync(path.join(DATA, 'model.json'), JSON.stringify(v)); },
};
const PUB = fs.existsSync(path.join(__dirname, 'public', 'index.html')) ? path.join(__dirname, 'public') : __dirname, PRIV = /(^|[\\/])(server\.js|package(-lock)?\.json|README\.md|render\.yaml|\.[^\\/]*|node_modules|data)([\\/]|$)/i, MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.css': 'text/css', '.jpg': 'image/jpeg' };
function serveStatic(req, res, p) { let f = path.normalize(path.join(PUB, p === '/' ? 'index.html' : decodeURIComponent(p))); if (!f.startsWith(PUB + path.sep) || PRIV.test(path.relative(PUB, f))) return false; try { const b = fs.readFileSync(f); res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': /sw\.js$|\.html$/.test(f) ? 'no-cache' : 'public, max-age=3600' }); res.end(b); return true; } catch { return false; } }
const sha = s => crypto.createHash('sha256').update(s).digest();
const eq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const hits = new Map(); // simple in-memory rate limit
function limited(key, max, ms) { const n = Date.now(), a = (hits.get(key) || []).filter(t => n - t < ms); a.push(n); hits.set(key, a); return a.length > max; }
const ip = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
function sign(exp) { const p = Buffer.from(JSON.stringify({ exp })).toString('base64url'); return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); }
function verify(tok) { try { const [p, s] = String(tok || '').split('.'); const ok = crypto.timingSafeEqual(Buffer.from(s), Buffer.from(crypto.createHmac('sha256', SECRET).update(p).digest('base64url'))); return ok && JSON.parse(Buffer.from(p, 'base64url')).exp > Date.now(); } catch { return false; } }
const admin = req => verify((req.headers.authorization || '').replace(/^Bearer /, ''));
function send(res, code, body, type) { const h = { 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Headers': 'content-type, authorization', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS', 'Vary': 'Origin', 'Cache-Control': 'no-store' };
  if (Buffer.isBuffer(body)) { h['Content-Type'] = type || 'application/octet-stream'; res.writeHead(code, h); res.end(body); } else { h['Content-Type'] = 'application/json'; res.writeHead(code, h); res.end(JSON.stringify(body)); } }
function readBody(req, max) { return new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); }); }
const idOk = s => /^[a-z0-9]{8,32}$/.test(s || '');
const num = (v, lo, hi) => Number.isFinite(+v) && +v >= lo && +v <= hi ? +v : null;
const rectOk = r => r && ['x', 'y', 'w', 'h'].every(k => num(r[k], 0, 1) !== null) ? { x: +r.x, y: +r.y, w: +r.w, h: +r.h } : null;

http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, Buffer.alloc(0));
    const u = new URL(req.url, 'http://x'), p = u.pathname;
    if (p === '/health') return send(res, 200, { ok: true, storage: SB ? 'github' : 'local-temporary' });
    if (!p.startsWith('/api/') && req.method === 'GET' && serveStatic(req, res, p)) return;
    if (p === '/api/model' && req.method === 'GET') { try { return send(res, 200, await store.getModel()); } catch { return send(res, 200, {}); } }
    if (p === '/api/contrib' && req.method === 'POST') {
      if (limited('c' + ip(req), 40, 3600e3)) return send(res, 429, { error: 'slow down' });
      const b = JSON.parse((await readBody(req, 600e3)).toString());
      if (b.tos !== '1') return send(res, 400, { error: 'terms not accepted' });
      const jpeg = Buffer.from(String(b.jpeg || ''), 'base64'), d = Buffer.from(String(b.d || ''), 'base64'), dw = num(b.dw, 64, 1000), dh = num(b.dh, 64, 1000);
      if (jpeg.length < 500 || jpeg.length > 300e3 || jpeg[0] !== 0xFF || jpeg[1] !== 0xD8 || !dw || !dh || d.length !== Math.ceil(dw * dh / 8)) return send(res, 400, { error: 'bad data' });
      const id = crypto.randomBytes(8).toString('hex');
      const meta = { id, ts: Date.now(), vw: num(b.vw, 1, 20000), vh: num(b.vh, 1, 20000), dur: num(b.dur, 0, 1e6), dw, dh, auto: b.auto && rectOk(b.auto) ? { ...rectOk(b.auto), conf: num(b.auto.conf, 0, 1) } : null, label: null };
      await store.put(meta, jpeg, d);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/login' && req.method === 'POST') {
      if (limited('l' + ip(req), 6, 600e3)) return send(res, 429, { error: 'Too many attempts. Wait a few minutes.' });
      const b = JSON.parse((await readBody(req, 5e3)).toString());
      const ok = eq(String(b.email || '').trim().toLowerCase(), AE) & eq(String(b.password || ''), AP);
      if (!ok) { await new Promise(r => setTimeout(r, 700)); return send(res, 401, { error: 'Wrong email or password.' }); }
      return send(res, 200, { token: sign(Date.now() + 8 * 3600e3) });
    }
    if (p.startsWith('/api/admin/')) {
      if (!admin(req)) return send(res, 401, { error: 'unauthorized' });
      if (p === '/api/admin/list') { const all = await store.list(); return send(res, 200, { items: all.slice(0, 600), total: all.length, labeled: all.filter(i => i.label).length, withCam: all.filter(i => i.label && i.label.cam).length }); }
      let m;
      if ((m = p.match(/^\/api\/admin\/(img|d)\/([a-z0-9]+)$/)) && idOk(m[2])) { const bl = await store.blob(m[2], m[1]); return bl ? send(res, 200, bl, m[1] === 'img' ? 'image/jpeg' : 'application/octet-stream') : send(res, 404, { error: 'missing' }); }
      if (p === '/api/admin/label' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 5e3)).toString()); const it = idOk(b.id) && await store.get(b.id); if (!it) return send(res, 404, { error: 'missing' });
        it.label = { cam: b.cam ? rectOk(b.cam) : null, ts: Date.now() }; if (b.cam && !it.label.cam) return send(res, 400, { error: 'bad box' }); await store.setMeta(it); return send(res, 200, { ok: true }); }
      if ((m = p.match(/^\/api\/admin\/item\/([a-z0-9]+)$/)) && req.method === 'DELETE' && idOk(m[1])) { await store.del(m[1]); return send(res, 200, { ok: true }); }
      if (p === '/api/admin/model' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 20e3)).toString()); const mo = b.model; if (!mo || !Array.isArray(mo.w) || mo.w.length !== 15 || mo.w.some(x => !Number.isFinite(x))) return send(res, 400, { error: 'bad model' });
        await store.setModel({ w: mo.w, n: +mo.n || 0, base: +mo.base || 0, learned: +mo.learned || 0, total: +mo.total || 0, held: !!mo.held, ver: +mo.ver || 1, ts: Date.now(), use: !!mo.use }); return send(res, 200, { ok: true }); }
      if (p === '/api/admin/export') { const out = []; for (const i of await store.list()) { const bl = await store.blob(i.id, 'img'); out.push({ ...i, image: bl ? 'data:image/jpeg;base64,' + bl.toString('base64') : null }); } return send(res, 200, { exported: new Date().toISOString(), items: out }); }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 400, { error: 'bad request' }); }
}).listen(PORT, () => console.log('cliptic-server on', PORT));
