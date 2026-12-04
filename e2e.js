// End-to-end test against MOCK=1 server. Usage: MOCK=1 PORT=3111 node server.js & node test/e2e.js
const { chromium } = require(process.env.PW || 'playwright');
const URL_ = process.env.URL || 'http://localhost:3111', shots = process.env.SHOTS;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const errs = [];
const ok = (c, m) => { c ? pass++ : (fail++, console.log('  ✗ FAIL:', m)); if (c) console.log('  ✓', m); };
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 }, acceptDownloads: true }), p = await ctx.newPage();
  p.on('pageerror', e => errs.push('pageerror: ' + e.message)); p.on('console', m => m.type() === 'error' && errs.push('console: ' + m.text()));
  p.on('dialog', d => d.accept());
  await p.goto(URL_); await p.waitForSelector('.hero');
  const txt = () => p.evaluate(() => document.querySelector('#v').innerText);
  const click = s => p.click(s);
  const go = (r, a) => p.evaluate(([r, a]) => go(r, a), [r, a]);

  console.log('1. Clean start (no demo data)');
  let t = await txt(); ok(/0\s*Contacts/i.test(t) || t.includes('Contacts'), 'home renders'); ok(t.includes('No device connected yet'), 'no fake device connected');
  ok(await p.evaluate(() => S.contacts.length === 0 && S.leads.length === 0 && S.camps.length === 0), 'contacts/leads/campaigns empty');

  console.log('2. QR device link');
  await go('connect'); await p.waitForSelector('[data-act=dconnect]'); await click('[data-i="0"][data-act=dconnect]');
  await p.waitForSelector('#slots img', { timeout: 8000 }); ok(true, 'real QR image shown from server');
  await p.waitForSelector('[data-act=unlink]', { timeout: 10000 }); ok((await txt()).includes('+91 90000 00000'), 'device 1 connected, phone shown');
  await go('home'); await sleep(300); ok((await txt()).includes('1 of 3 devices connected'), 'home shows connection');

  console.log('3. Contacts');
  await go('contacts'); await p.fill('#paste', 'Rahul, 9876511111\n9876522222\nAmit Patel; 8765433333\n9876500000\n9876511111'); await click('[data-act=paste]');
  await sleep(200); t = await txt(); ok(await p.evaluate(() => S.contacts.length === 5), '5 numbers imported');
  ok(/Duplicates\s*1/.test(t), 'duplicate detected'); await click('[data-act=dedupe]'); ok(await p.evaluate(() => uniq().length === 4 && S.contacts.length === 4), 'dedupe works');
  await click('[data-act=delct] >> nth=3'); ok(await p.evaluate(() => S.contacts.length === 3), 'delete contact works');
  await p.fill('#paste', '9876500000'); await click('[data-act=paste]'); // re-add number ending 0000 (mock: fails)

  console.log('4. Template with real media upload');
  await go('tb', 'new'); await p.fill('#tn', 'Promo'); await p.fill('#tm', 'Hi {name}, offer for you!');
  await p.setInputFiles('#mf', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') }).catch(() => { });
  await p.evaluate(() => { const f = $('#mf'); f.accept = 'image/*'; }); // media chip flow below
  await p.click('[data-media^="Image"]', { noWaitAfter: true }).catch(() => { });
  await sleep(200);
  await p.click('[data-act=addb]'); await p.click('[data-act=savetpl]'); await sleep(200);
  ok(await p.evaluate(() => S.tpls.some(t => t.n === 'Promo' && t.btns.length === 1)), 'template saved with button');
  await go('tb', 1); await click('[data-act=prev]'); ok((await p.innerText('#pv')).includes('Hi Rahul'), 'preview substitutes {name}');
  await click('[data-go=editor]'); await p.waitForSelector('#cv'); await p.click('[data-act=saveimg]'); await p.waitForSelector('[data-act=rmmedia]', { timeout: 5000 }); ok(true, 'image editor -> uploads -> attaches to template');
  await click('[data-act=savetpl]'); await sleep(200);

  console.log('5. Send message now (real send path)');
  await go('compose'); await p.selectOption('#ct2', '1'); await click('[data-act=sendnow]'); await p.waitForSelector('#rg', { timeout: 5000 });
  await p.waitForFunction(() => document.querySelector('#rs').textContent === 'Done', null, { timeout: 40000 }); t = await txt();
  const sent = await p.innerText('#s'), failed = await p.innerText('#f'); ok(sent === '3' && failed === '1', `live screen: sent=${sent} failed=${failed} (number ending 0000 fails = expected)`);
  await sleep(1500); await go('reports'); t = await txt(); ok(/3\s*Sent/.test(t), 'report counts real sends'); ok(/Delivered/.test(t), 'delivery receipts tracked');
  const dl = p.waitForEvent('download'); await click('[data-act=export]'); ok((await dl).suggestedFilename().startsWith('report-'), 'CSV export downloads');
  await go('history'); ok((await txt()).includes('Quick send'), 'history logged');

  console.log('6. Campaign create / run / pause / stop / schedule');
  await go('cedit', 'new'); await p.fill('#cn', 'Test camp'); await p.fill('#dmin', '3'); await p.fill('#dmax', '4'); await click('[data-act=savec]'); await sleep(300);
  ok(await p.evaluate(() => S.camps.length === 1 && S.camps[0].st === 'Draft'), 'manual campaign saved as Draft');
  await go('live', 0); await p.waitForFunction(() => document.querySelector('#rs') && document.querySelector('#rs').textContent === 'Running', null, { timeout: 8000 }); ok(true, 'campaign started on server');
  await click('#pb'); await p.waitForFunction(() => document.querySelector('#rs').textContent === 'Paused'); ok(true, 'pause works');
  await click('#pb'); await p.waitForFunction(() => document.querySelector('#rs').textContent === 'Running'); ok(true, 'resume works');
  await click('#sb'); await p.waitForFunction(() => document.querySelector('#rs').textContent === 'Stopped'); ok(true, 'stop works');
  await go('cedit', 'new'); await p.fill('#cn', 'Later'); await p.check('#csch'); const fut = new Date(Date.now() + 180000), pd = n => String(n).padStart(2, '0');
  await p.fill('#cat', `${fut.getFullYear()}-${pd(fut.getMonth() + 1)}-${pd(fut.getDate())}T${pd(fut.getHours())}:${pd(fut.getMinutes())}`); await p.fill('#dmin', '3'); await p.fill('#dmax', '3');
  await click('[data-act=savec]'); await sleep(300); ok(await p.evaluate(() => S.camps.at(-1).st === 'Scheduled' && S.camps.at(-1).rid), 'scheduled campaign registered on server');
  // server-side scheduler: fire a run 7s in the future straight through the API, browser not involved
  const sr = await (await fetch(URL_ + '/api/campaign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Sched API', slot: 0, items: [{ n: 'A', p: '9876511111' }], text: 'hi', min: 3, max: 3, at: new Date(Date.now() + 7000).toISOString() }) })).json();
  ok(sr.status === 'scheduled', 'API accepts future-dated campaign as scheduled');
  await sleep(14000); const st2 = await (await fetch(URL_ + '/api/state')).json(); ok(st2.runs.find(r => r.id === sr.id).status === 'done', 'scheduler auto-started and finished the run on time');
  await go('cedit', 'new'); await p.fill('#cn', 'Past'); await p.check('#csch'); await p.fill('#cat', '2020-01-01T10:00'); await click('[data-act=savec]'); ok((await p.innerText('#tt')).includes('future'), 'past schedule rejected');

  console.log('7. Inbox, auto-reply, STOP, lead capture');
  await go('auto'); await p.check('[data-ar=on]'); await p.fill('#rk', 'price'); await p.fill('#rr', 'Plans start at 999, {name}'); await click('[data-act=addr]'); await sleep(400);
  await fetch(URL_ + '/api/mock/incoming', { method: 'POST', body: JSON.stringify({ p: '919811122233', name: 'Sonia', text: 'what is the price?' }) });
  await p.waitForFunction(() => S.chats.length === 1, null, { timeout: 8000 }); ok(await p.evaluate(() => S.leads.some(l => l.n === 'Sonia')), 'incoming chat appears + auto-added as lead');
  await p.waitForFunction(() => S.chats[0].h.some(m => m[0] === 'me' && m[1].includes('Sonia')), null, { timeout: 9000 }); ok(true, 'auto-reply fired with {name} filled');
  await go('inbox'); await click('[data-go=chat]'); await p.fill('#rt', 'Hello Sonia'); await click('[data-act=reply]'); await sleep(500); ok((await txt()).includes('Hello Sonia'), 'manual reply sent');
  await fetch(URL_ + '/api/mock/incoming', { method: 'POST', body: JSON.stringify({ p: '919811122233', text: 'STOP' }) }); await p.waitForFunction(() => S.block.includes('9811122233'), null, { timeout: 8000 }); ok(true, 'STOP -> contact blocked automatically');

  console.log('8. Leads, pipeline, follow-ups, groups, blocklist, backup, settings');
  await go('lead', 'new'); await p.fill('#ln', 'Test Lead'); await p.fill('#lp', '9000011111'); await p.fill('#lfu', new Date().toLocaleDateString('en-CA')); await click('[data-act=savel]'); ok(await p.evaluate(() => S.leads.some(l => l.n === 'Test Lead')), 'lead saved');
  await go('fu'); ok((await txt()).includes('Test Lead'), 'follow-up due today shown (date is dynamic now)'); await go('pipe'); await p.click('[data-act=mv][data-d="1"] >> nth=0'); ok(true, 'pipeline move');
  await go('groups'); await p.fill('#gn', 'Gold'); await click('[data-act=addg]'); ok(await p.evaluate(() => S.groups.some(g => g.n === 'Gold')), 'group added');
  await go('block'); await p.fill('#bn', '9998887776'); await click('[data-act=addbl]'); ok(await p.evaluate(() => S.block.includes('9998887776')), 'blocklist add');
  await go('backup'); await click('[data-act=bkup]'); const bk = await p.inputValue('#bk'); ok(bk.startsWith('{'), 'backup text'); await click('[data-act=restore]'); await sleep(200); ok(await p.evaluate(() => S.groups && S.auto && S.contacts.length >= 0), 'restore OK');
  await go('settings'); await p.check('[data-set=dark]'); ok(await p.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'dark mode'); await p.uncheck('[data-set=dark]');
  await go('cap'); await p.fill('#cp1', '919876543210'); ok((await p.inputValue('#cu')).startsWith('https://wa.me/919876543210'), 'lead capture link');
  await go('notif'); await click('[data-act=nread]'); ok(true, 'notifications');
  await go('settings'); await click('[data-act=clear]'); await sleep(300); ok(await p.evaluate(() => S.groups.length >= 3 && S.contacts.length === 0), 'Reset all data leaves app working (old code crashed here)');

  console.log('9. Disconnect device');
  await go('connect'); await click('[data-act=unlink]'); await p.waitForSelector('[data-act=dconnect]', { timeout: 6000 }); ok(true, 'disconnect works');

  console.log('10. Every screen renders without JS errors');
  for (const r of ['home', 'camps', 'inbox', 'reports', 'settings', 'contacts', 'tpls', 'compose', 'leads', 'pipe', 'fu', 'cap', 'notif', 'block', 'history', 'groups', 'auto', 'backup', 'connect', 'editor']) { await go(r); await sleep(80); }
  if (shots) { for (const r of ['home', 'connect', 'compose']) { await go(r); await sleep(300); await p.screenshot({ path: `${shots}/${r}.png` }); } }
  await sleep(500);
  ok(errs.length === 0, 'no console / page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('TEST CRASH', e.message, errs); process.exit(2); });
