'use strict';
// Real WhatsApp driver (Baileys, multi-device protocol). Up to 3 linked numbers.
const fs = require('fs'), path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = ({ dataDir, onIncoming, onReceipt }) => {
  const AUTH = path.join(dataDir, 'auth');
  fs.mkdirSync(AUTH, { recursive: true });
  const slots = [0, 1, 2].map(i => ({ i, status: 'idle', phone: null, qr: null, sock: null, want: false, gen: 0, qrAt: 0, fails: 0, err: '' }));
  let B, QR, pino;
  const P = n => B[n] ?? (B.default && B.default[n]);

  async function libs() {
    if (B) return;
    B = await import('@whiskeysockets/baileys');
    QR = require('qrcode');
    pino = require('pino');
  }
  const dir = i => path.join(AUTH, 'slot' + i);

  async function start(i) {
    const s = slots[i];
    await libs();
    const gen = ++s.gen;
    s.want = true; s.status = 'connecting'; s.qr = null; s.err = '';
    const { state, saveCreds } = await P('useMultiFileAuthState')(dir(i));
    // WhatsApp rejects outdated client versions (error 405, no QR). Ask for the live version first.
    let version;
    try { const f = P('fetchLatestWaWebVersion'); if (f) { const r = await f(); if (r && r.version) version = r.version; } } catch (e) { console.error('[slot ' + i + '] live version lookup failed:', e.message); }
    if (!version) { try { const r = await P('fetchLatestBaileysVersion')(); version = r && r.version; } catch (e) {} }
    console.log('[slot ' + i + '] starting, WhatsApp Web version', version ? version.join('.') : 'default');
    const make = B.makeWASocket || (B.default && B.default.default) || B.default;
    const sock = make({
      version, auth: state, logger: pino({ level: 'silent' }),
      browser: ['WhatsApp Marketing Pro', 'Chrome', '1.0'],
      markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false
    });
    s.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async u => {
      if (s.gen !== gen) return;
      const { connection, lastDisconnect, qr } = u;
      if (qr) {
        if (!s.qrAt) s.qrAt = Date.now();
        s.qr = await QR.toDataURL(qr, { margin: 1, width: 280 }); s.status = 'qr';
      }
      if (connection === 'open') {
        s.status = 'connected'; s.qr = null; s.qrAt = 0; s.fails = 0; s.err = '';
        s.phone = '+' + String(sock.user.id).split(':')[0].split('@')[0];
      }
      if (connection === 'close') {
        const e = lastDisconnect && lastDisconnect.error, code = e && e.output && e.output.statusCode;
        s.sock = null;
        console.error('[slot ' + i + '] connection closed. code=' + code + ' msg=' + (e && e.message));
        if (code === P('DisconnectReason').loggedOut) {
          s.status = 'idle'; s.phone = null; s.want = false; s.qrAt = 0;
          fs.rmSync(dir(i), { recursive: true, force: true });
        } else if (s.status === 'qr' && s.qrAt && Date.now() - s.qrAt > 180000) {
          s.status = 'idle'; s.want = false; s.qrAt = 0;   // nobody scanned for 3 minutes
        } else if (s.want) {
          if (s.status !== 'qr') s.fails++;                  // failed before a QR could even be shown
          if (s.fails >= 6) {
            s.want = false; s.status = 'error';
            s.err = code === 405 || code === 403 || code === 428
              ? 'WhatsApp rejected the connection (code ' + code + '). Update the app (npm install) and redeploy, or try again later.'
              : 'Could not reach WhatsApp (code ' + (code || 'n/a') + (e && e.message ? ': ' + e.message : '') + '). Check the server internet access and try again.';
          } else {
            s.status = s.status === 'qr' ? 'qr' : 'connecting';
            setTimeout(() => s.want && s.gen === gen && start(i).catch(console.error), code === P('DisconnectReason').restartRequired ? 0 : 2500 * Math.max(1, s.fails));
          }
        }
      }
    });
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (s.gen !== gen || type !== 'notify') return;
      for (const m of messages) {
        try {
          if (!m.message || m.key.fromMe) continue;
          const jid = m.key.remoteJid || '';
          if (jid.endsWith('@g.us') || jid.includes('broadcast') || jid.endsWith('@newsletter')) continue;
          const alt = m.key.remoteJidAlt || m.key.senderPn || '';
          const numJid = jid.endsWith('@s.whatsapp.net') ? jid : (alt || jid);
          const phone = numJid.split('@')[0].split(':')[0];
          const mm = m.message;
          const text = mm.conversation || (mm.extendedTextMessage && mm.extendedTextMessage.text) ||
            (mm.imageMessage && (mm.imageMessage.caption || '📷 Photo')) || (mm.videoMessage && (mm.videoMessage.caption || '🎬 Video')) ||
            (mm.documentMessage && '📄 Document') || (mm.audioMessage && '🎤 Voice message') ||
            (mm.buttonsResponseMessage && mm.buttonsResponseMessage.selectedDisplayText) || '[message]';
          onIncoming({ slot: i, jid, phone, name: m.pushName || '', text });
        } catch (e) { console.error('incoming error', e.message); }
      }
    });
    sock.ev.on('messages.update', ups => {
      if (s.gen !== gen) return;
      for (const u of ups) {
        const st = u.update && u.update.status;
        if (u.key && u.key.fromMe && st >= 3) onReceipt(u.key.id, st >= 4 ? 'read' : 'delivered');
      }
    });
  }

  return {
    init() { slots.forEach(s => { if (fs.existsSync(path.join(dir(s.i), 'creds.json'))) start(s.i).catch(e => console.error('restore failed', e.message)); }); },
    connect(i) { const s = slots[i]; if (!s || s.want) return; s.qrAt = 0; s.fails = 0; s.err = ''; start(i).catch(e => { s.status = 'error'; s.want = false; s.err = 'Startup failed: ' + e.message; console.error(e); }); },
    async cancel(i) { const s = slots[i]; if (s.status === 'connected') return; s.want = false; s.gen++; try { s.sock && s.sock.end(); } catch (e) {} s.sock = null; s.status = 'idle'; s.qr = null; },
    async logout(i) {
      const s = slots[i]; s.want = false; s.gen++;
      try { s.sock && await s.sock.logout(); } catch (e) { try { s.sock && s.sock.end(); } catch (x) {} }
      s.sock = null; s.status = 'idle'; s.phone = null; s.qr = null;
      fs.rmSync(dir(i), { recursive: true, force: true });
    },
    status() { return slots.map(s => ({ slot: s.i, status: s.status, phone: s.phone, err: s.err || '', qr: s.status === 'qr' ? s.qr : null })); },
    async send(i, phone, text, media) {
      const s = slots[i];
      if (!s || s.status !== 'connected' || !s.sock) throw new Error('Device not connected');
      const sock = s.sock;
      const r = await sock.onWhatsApp(phone + '@s.whatsapp.net');
      if (!r || !r[0] || !r[0].exists) { const e = new Error('Number is not on WhatsApp'); e.invalid = true; throw e; }
      const jid = r[0].jid;
      try { await sock.presenceSubscribe(jid); await sock.sendPresenceUpdate('composing', jid); await sleep(800 + Math.random() * 1700); await sock.sendPresenceUpdate('paused', jid); } catch (e) {}
      let content;
      if (media) {
        const buf = fs.readFileSync(media.path);
        content = media.kind === 'Image' ? { image: buf, caption: text }
          : media.kind === 'Video' ? { video: buf, caption: text }
          : { document: buf, mimetype: media.type || 'application/pdf', fileName: media.name, caption: text };
      } else content = { text };
      const res = await sock.sendMessage(jid, content);
      return res && res.key && res.key.id;
    },
    async reply(i, jid, text) {
      const s = slots[i];
      if (!s || s.status !== 'connected' || !s.sock) throw new Error('Device not connected');
      const res = await s.sock.sendMessage(jid, { text });
      return res && res.key && res.key.id;
    }
  };
};
