'use strict';
// Offline test driver (MOCK=1): same interface as wa.js but no WhatsApp network. For demos/tests only.
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = ({ onReceipt }) => {
  const slots = [0, 1, 2].map(i => ({ i, status: 'idle', phone: null, qr: null, t: null }));
  const svg = i => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#fff"/><text x="120" y="110" text-anchor="middle" font-size="18" font-family="sans-serif">MOCK QR</text><text x="120" y="140" text-anchor="middle" font-size="13" font-family="sans-serif">slot ${i + 1} (test mode)</text></svg>`);
  return {
    init() {},
    connect(i) { const s = slots[i]; if (s.status !== 'idle') return; s.status = 'qr'; s.qr = svg(i); s.t = setTimeout(() => { s.status = 'connected'; s.qr = null; s.phone = '+91 90000 0000' + i; }, 1500); },
    async cancel(i) { const s = slots[i]; clearTimeout(s.t); if (s.status !== 'connected') { s.status = 'idle'; s.qr = null; } },
    async logout(i) { const s = slots[i]; clearTimeout(s.t); s.status = 'idle'; s.phone = null; s.qr = null; },
    status() { return slots.map(s => ({ slot: s.i, status: s.status, phone: s.phone, qr: s.qr })); },
    async send(i, phone, text, media) {
      if (slots[i].status !== 'connected') throw new Error('Device not connected');
      await sleep(50);
      if (phone.endsWith('0000')) { const e = new Error('Number is not on WhatsApp'); e.invalid = true; throw e; }
      const id = 'MOCK' + Math.random().toString(36).slice(2);
      setTimeout(() => onReceipt(id, 'delivered'), 300); setTimeout(() => onReceipt(id, 'read'), 700);
      console.log('[mock send]', phone, JSON.stringify(text).slice(0, 80), media ? '(+' + media.kind + ')' : '');
      return id;
    },
    async reply(i, jid, text) { console.log('[mock reply]', jid, text); return 'MOCKR' + Date.now(); }
  };
};
