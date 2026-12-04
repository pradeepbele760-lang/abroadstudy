'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
try { fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; }); } catch (e) {}

const PORT = +process.env.PORT || 3000, TOKEN = process.env.APP_TOKEN || '', MOCK = process.env.MOCK === '1';
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const CC = process.env.DEFAULT_COUNTRY_CODE || '91', MIN_DELAY = Math.max(1, +process.env.MIN_DELAY_SEC || 3), DAILY = +process.env.DAILY_LIMIT || 1000;
fs.mkdirSync(path.join(DATA, 'uploads'), { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const digits = s => String(s || '').replace(/\D/g, '');
const key = p => digits(p).slice(-10);
const norm = p => { let d = digits(p); if (d.startsWith('00')) d = d.slice(2); if (d.length === 10) d = CC + d; else if (d.length === 11 && d[0] === '0') d = CC + d.slice(1); return d; };
const fill = (t, c) => String(t || '').replace(/\{name\}/gi, c.n || 'there').replace(/\{phone\}/gi, c.p || '').replace(/\{date\}/gi, new Date().toLocaleDateString('en-GB')).replace(/\{company\}/gi, process.env.COMPANY_NAME || '');
const btnText = b => (b || []).filter(x => x && x.t).map(x => x.k === 'url' && x.u ? `🔗 ${x.t}: ${x.u}` : x.k === 'call' && x.u ? `📞 ${x.t}: ${x.u}` : `▪️ ${x.t}`).join('\n');

/* ---------- persistent state ---------- */
const STATE = path.join(DATA, 'state.json');
let ST = { chats: {}, runs: [], auto: { on: 0, stop: 1, rules: [] }, block: [], optout: [], uploads: {}, sentDay: {} };
try { Object.assign(ST, JSON.parse(fs.readFileSync(STATE, 'utf8'))); } catch (e) {}
let st; const save = () => { clearTimeout(st); st = setTimeout(() => fs.writeFile(STATE, JSON.stringify(ST), () => {}), 300); };

const msgMap = new Map();      // whatsapp message id -> {rid,d,r}
const wa = require(MOCK ? './wa-mock' : './wa')({ dataDir: DATA, onIncoming, onReceipt });

function onReceipt(id, level) {
  const m = msgMap.get(id); if (!m) return;
  const run = ST.runs.find(r => r.id === m.rid); if (!run) return;
  if (level === 'delivered' && !m.d) { m.d = 1; run.delivered++; }
  if (level === 'read') { if (!m.d) { m.d = 1; run.delivered++; } if (!m.r) { m.r = 1; run.read++; } }
  save();
}

/* ---------- inbox + auto reply ---------- */
const lastAuto = {};
async function onIncoming({ slot, jid, phone, name, text }) {
  const p = digits(phone); if (!p) return;
  const c = ST.chats[p] || (ST.chats[p] = { p, n: '', jid, slot, u: 0, ts: 0, h: [] });
  if (name) c.n = name; c.jid = jid; c.slot = slot; c.ts = Date.now(); c.u++;
  c.h.push(['in', text, c.ts]); if (c.h.length > 200) c.h.shift();
  const keys = Object.keys(ST.chats); if (keys.length > 500) delete ST.chats[keys.sort((a, b) => ST.chats[a].ts - ST.chats[b].ts)[0]];
  save();
  const say = async t => { try { await sleep(1500 + Math.random() * 2000); await wa.reply(slot, jid, t); c.h.push(['me', t, Date.now()]); save(); } catch (e) { console.error('auto reply failed:', e.message); } };
  if (ST.auto.stop && /^\s*(stop|unsubscribe|opt[\s-]?out)\s*[.!]?\s*$/i.test(text)) {
    const k = key(p); if (!ST.block.includes(k)) ST.block.push(k); if (!ST.optout.includes(k)) ST.optout.push(k); save();
    return say('You have been unsubscribed and will not receive further messages.');
  }
  if (!ST.auto.on || Date.now() - (lastAuto[p] || 0) < 20000) return;
  const low = String(text).toLowerCase();
  const rule = (ST.auto.rules || []).find(r => r.on && r.k && low.includes(String(r.k).toLowerCase()));
  if (rule) { lastAuto[p] = Date.now(); say(fill(rule.r, { n: c.n, p })); }
}

/* ---------- campaign engine ---------- */
const active = new Set();
const today = () => new Date().toISOString().slice(0, 10);
const pub = r => ({ id: r.id, name: r.name, slot: r.slot, status: r.status, total: r.items.length || r.total, sent: r.sent, failed: r.failed, skipped: r.skipped, delivered: r.delivered, read: r.read, note: r.note, at: r.at, started: r.started, finished: r.finished });

function startRun(r) {
  if (active.has(r.id)) return;
  active.add(r.id); r.status = 'running'; r.started = r.started || Date.now();
  loop(r).catch(e => { console.error(e); r.status = 'paused'; r.note = 'Error: ' + e.message; }).finally(() => { active.delete(r.id); save(); });
}
async function loop(r) {
  const media = r.mid && ST.uploads[r.mid] ? { path: path.join(DATA, 'uploads', r.mid), kind: ST.uploads[r.mid].kind, type: ST.uploads[r.mid].type, name: ST.uploads[r.mid].name } : null;
  const body = [r.text, btnText(r.btns)].filter(Boolean).join('\n\n');
  while (r.idx < r.items.length) {
    if (r.status === 'stopped') break;
    if (r.status === 'paused') { await sleep(500); continue; }
    const dev = wa.status()[r.slot];
    if (!dev || dev.status !== 'connected') { r.note = 'Device disconnected - waiting to reconnect'; await sleep(2000); continue; }
    const day = today(), dk = day + ':' + r.slot;
    if ((ST.sentDay[dk] || 0) >= DAILY) { r.status = 'paused'; r.note = 'Daily safety limit reached (' + DAILY + ')'; continue; }
    r.note = '';
    const it = r.items[r.idx], n = norm(it.p);
    if (ST.block.includes(key(it.p))) { r.skipped++; r.idx++; continue; }
    try {
      if (n.length < 8 || n.length > 15) { const e = new Error('Invalid number'); e.invalid = true; throw e; }
      const id = await wa.send(r.slot, n, fill(body, it), media);
      r.sent++; r.consec = 0; ST.sentDay[dk] = (ST.sentDay[dk] || 0) + 1;
      if (id) { msgMap.set(id, { rid: r.id }); if (msgMap.size > 20000) msgMap.delete(msgMap.keys().next().value); }
    } catch (e) {
      r.failed++; r.errors.push((it.p || '') + ': ' + e.message); if (r.errors.length > 50) r.errors.shift();
      if (e.invalid) r.consec = 0; else { r.consec++; if (r.pause && r.consec >= 5) { r.status = 'paused'; r.note = 'Paused: 5 errors in a row. Check the device, then press Resume'; r.consec = 0; } }
    }
    r.idx++; save();
    if (r.idx < r.items.length) {
      let left = (r.min + Math.random() * (r.max - r.min)) * 1000;
      while (left > 0 && r.status !== 'stopped') { await sleep(Math.min(500, left)); left -= 500; }
    }
  }
  if (r.status !== 'stopped') r.status = 'done';
  r.finished = Date.now(); r.note = '';
  Object.keys(ST.sentDay).forEach(k => { if (!k.startsWith(today())) delete ST.sentDay[k]; });
}
setInterval(() => { // scheduler
  ST.runs.forEach(r => { if (r.status === 'scheduled' && r.at && Date.parse(r.at) <= Date.now()) startRun(r); });
}, 5000);
ST.runs.forEach(r => { if (r.status === 'running') { r.status = 'paused'; r.note = 'Server restarted - press Resume to continue'; } });

/* ---------- API ---------- */
const json = (res, code, o) => { const b = JSON.stringify(o); res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(b); };
const readBody = (req, max) => new Promise((ok, no) => { const a = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(new Error('Too large')); req.destroy(); } else a.push(d); }); req.on('end', () => ok(Buffer.concat(a))); req.on('error', no); });
const firstConnected = () => wa.status().findIndex(d => d.status === 'connected');

const api = {
  'GET /api/state': () => ({
    devices: wa.status(),
    chats: Object.values(ST.chats).sort((a, b) => b.ts - a.ts),
    runs: ST.runs.slice(-50).map(pub), optout: ST.optout,
    srv: { minDelay: MIN_DELAY, daily: DAILY, mock: MOCK, cc: CC }
  }),
  'POST /api/connect': b => { const i = +b.slot; if (!(i >= 0 && i < 3)) throw new Error('Bad slot'); wa.connect(i); return { ok: 1 }; },
  'POST /api/cancel': async b => { await wa.cancel(+b.slot); return { ok: 1 }; },
  'POST /api/logout': async b => { await wa.logout(+b.slot); return { ok: 1 }; },
  'POST /api/auto': b => { ST.auto = { on: b.on ? 1 : 0, stop: b.stop ? 1 : 0, rules: (b.rules || []).slice(0, 100) }; ST.block = (b.block || []).map(String); save(); return { ok: 1 }; },
  'POST /api/campaign': b => {
    const slot = +b.slot, dev = wa.status()[slot];
    if (!dev || dev.status !== 'connected') throw new Error('Selected device is not connected');
    const items = (b.items || []).filter(x => x && x.p).slice(0, 5000);
    if (!items.length) throw new Error('No recipients');
    if (!String(b.text || '').trim() && !b.mid) throw new Error('Message is empty');
    const min = Math.max(MIN_DELAY, +b.min || 10), max = Math.max(min, +b.max || min);
    const at = b.at && Date.parse(b.at) > Date.now() + 5000 ? new Date(b.at).toISOString() : '';
    const r = { id: crypto.randomBytes(6).toString('hex'), name: String(b.name || 'Campaign').slice(0, 80), slot, items, text: String(b.text || ''), mid: b.mid || '', btns: b.btns || [], min, max, pause: b.pause ? 1 : 0, at, status: at ? 'scheduled' : 'running', idx: 0, sent: 0, failed: 0, skipped: 0, delivered: 0, read: 0, errors: [], consec: 0, note: '', total: items.length };
    ST.runs.push(r); if (ST.runs.length > 100) ST.runs.shift();
    if (!at) startRun(r); save();
    return pub(r);
  },
  'POST /api/campaign/ctl': b => {
    const r = ST.runs.find(x => x.id === b.id); if (!r) throw new Error('Campaign not found');
    if (b.op === 'pause' && r.status === 'running') r.status = 'paused';
    else if (b.op === 'resume' && r.status === 'paused') { r.status = 'running'; r.note = ''; startRun(r); }
    else if (b.op === 'stop' && ['running', 'paused', 'scheduled'].includes(r.status)) { r.status = 'stopped'; r.finished = Date.now(); r.note = ''; }
    else if (b.op === 'now' && r.status === 'scheduled') startRun(r);
    save(); return pub(r);
  },
  'POST /api/reply': async b => {
    const c = ST.chats[digits(b.p)]; if (!c) throw new Error('Chat not found');
    let slot = wa.status()[c.slot] && wa.status()[c.slot].status === 'connected' ? c.slot : firstConnected();
    if (slot < 0) throw new Error('No device connected');
    await wa.reply(slot, c.jid, String(b.text || '')); c.h.push(['me', String(b.text), Date.now()]); c.ts = Date.now(); save(); return { ok: 1 };
  },
  'POST /api/read': b => { const c = ST.chats[digits(b.p)]; if (c) { c.u = 0; save(); } return { ok: 1 }; },
  'POST /api/mock/incoming': b => { if (!MOCK) throw new Error('Mock only'); onIncoming({ slot: 0, jid: digits(b.p) + '@s.whatsapp.net', phone: b.p, name: b.name || '', text: b.text || 'hi' }); return { ok: 1 }; }
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), p = u.pathname;
    if (p === '/healthz') return json(res, 200, { ok: 1 });
    if (p.startsWith('/api/')) {
      if (TOKEN && req.headers['x-token'] !== TOKEN) return json(res, 401, { error: 'Unauthorized' });
      if (req.method === 'POST' && p === '/api/upload') {
        const buf = await readBody(req, 17 * 1024 * 1024), type = u.searchParams.get('type') || 'application/octet-stream', name = (u.searchParams.get('name') || 'file').replace(/[^\w.\- ]/g, '_').slice(0, 80);
        const id = crypto.randomBytes(8).toString('hex'); fs.writeFileSync(path.join(DATA, 'uploads', id), buf);
        ST.uploads[id] = { name, type, kind: type.startsWith('image/') ? 'Image' : type.startsWith('video/') ? 'Video' : 'PDF' }; save();
        return json(res, 200, { id });
      }
      const fn = api[req.method + ' ' + p];
      if (!fn) return json(res, 404, { error: 'Not found' });
      let body = {}; if (req.method === 'POST') { const raw = await readBody(req, 2 * 1024 * 1024); if (raw.length) body = JSON.parse(raw.toString()); }
      return json(res, 200, await fn(body));
    }
    let f = path.normalize(path.join(__dirname, 'public', p === '/' ? 'index.html' : p));
    if (!f.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('Not found'); } res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d); });
  } catch (e) { json(res, 400, { error: e.message }); }
}).listen(PORT, () => { console.log(`WhatsApp Marketing Pro on http://localhost:${PORT}` + (MOCK ? '  [MOCK MODE - no real WhatsApp]' : '') + (TOKEN ? '' : '  (no APP_TOKEN set: open access!)')); wa.init(); });
process.on('unhandledRejection', e => console.error('unhandled', e && e.message));
