// node tests/meetrec-fault.js — จำลองเหตุที่ทำให้เสียงประชุมหาย: ที่เก็บเต็ม ที่เก็บหลุด ไมค์หลุด แอปล้ม สองเครื่องแก้บันทึกเดียวกัน (ไมค์และหลังบ้านจำลอง)
const { chromium } = require('/opt/npm-tools/node_modules/playwright'), http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm'), R = path.join(__dirname, '..');
let n = 0, bad = 0; const ok = (t, c, d) => { c ? n++ : (bad++, console.log('❌', t, JSON.stringify(d === undefined ? '' : d).slice(0, 500))); };
const gs = fs.readFileSync(R + '/apps-script/Inbox.gs', 'utf8'), G = {}; vm.createContext(G); vm.runInContext(gs.slice(gs.indexOf('function meetMerge_'), gs.indexOf('/** บันทึก/แก้ (ส่ง')), G);
const srv = http.createServer((q, s) => { const f = path.join(R, decodeURI(q.url.split('?')[0])); fs.readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream' }); s.end(b); }); }).listen(8124);
(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const DB = {}; let tick = 0, up = 0, calls = [];
  const mk = async ctx => { const c = ctx || await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'], serviceWorkers: 'block' }), p = await c.newPage(); p.c = c; await p.addInitScript(() => { localStorage.cfg = JSON.stringify({ key: 'k', url: 'https://x.test/exec' }); });
    await p.route('https://x.test/**', async r => { const q = JSON.parse(r.request().postData()); calls.push(q.action); let o = {};
      if (q.action === 'inbox_list') o = { items: Object.values(DB) };
      if (q.action === 'inbox_save') { const cur = DB[q.item.id], it = Object.assign({ created: '2026-12-28T10:00:00' }, q.item), g = cur && G.meetMerge_(it.data, cur.data, !!it.base && it.base !== cur.updated); it.updated = 'u' + (++tick); DB[it.id] = JSON.parse(JSON.stringify(it)); o = { item: Object.assign({}, DB[it.id], g ? { merged: true } : {}) }; }
      if (q.action === 'audio_start') o = { session: 's' }; if (q.action === 'audio_chunk') o = { done: true, file: { id: 'F' + (++up), url: 'https://d/F', size: q.total } };
      if (q.action === 'audio_set') o = { name: q.name, at: '2026-12-28T04:00:00Z', files: q.files.map(f => ({ id: 'C', name: f.name })) };
      r.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, ...o }) }); });
    await p.goto('http://localhost:8124/notes.html'); await p.waitForTimeout(600); return p; };
  const open = p => p.evaluate(() => { openMeet(null, 'meet'); m.title = 'ทดสอบ'; mRenderAll(); mDirty(); return mId; }), note = p => p.textContent('#auNote');
  const seen = (p, k) => p.evaluate(k => { const e = document.querySelector(k); if (!e || e.hidden) return ''; const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return t && (e === t || e.contains(t)) ? e.textContent : ''; }, k);
  // ที่เก็บในเครื่องเต็มทั้งแต่ต้น
  let p = await mk(), id = await open(p); await p.evaluate(() => { IDBObjectStore.prototype.put = function () { throw new DOMException('full', 'QuotaExceededError'); }; });
  await p.click('#auStart'); await p.waitForTimeout(12000); ok('ที่เก็บเต็ม: ยังอัด ไม่หลอกว่าเก็บแล้ว', !/เก็บแล้ว/.test(await note(p)), await note(p));
  await p.waitForTimeout(16000); ok('เตือนแดงว่าเก็บไม่ได้', /ห้ามปิดแอป/.test(await p.textContent('#auWarn')), await p.textContent('#auWarn')); await p.screenshot({ path: '/tmp/jod-shots/f1.png' });
  await p.click('#auStop'); await p.waitForTimeout(3500); ok('หยุดแล้วเสียงขึ้น Drive ครบ', DB[id].data.audio && DB[id].data.audio[0].size > 200000, DB[id]);
  // ไมค์หลุด
  p = await mk(); await p.evaluate(() => { const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async c => window.S = await g(c); }); id = await open(p); await p.click('#auStart'); await p.waitForTimeout(2500);
  await p.evaluate(() => { const t = S.getAudioTracks()[0]; t.stop(); t.dispatchEvent(new Event('ended')); }); await p.waitForTimeout(2500); ok('ไมค์หลุด: เห็นคำเตือนเหนือหน้าบันทึก', /ไมค์ถูกตัด/.test(await seen(p, '#status')), await seen(p, '#status')); await p.screenshot({ path: '/tmp/jod-shots/f2.png' });
  // แอปล้มกลางการอัด เปิดแอปใหม่โดยไม่เปิดบันทึก
  p = await mk(); id = await open(p); await p.click('#auStart'); await p.waitForTimeout(12000); await p.close({ runBeforeUnload: false }); calls = []; p = await mk(p.c); await p.waitForTimeout(3500); ok('เพิ่งล้ม: รอดูก่อนว่าอีกแท็บอัดอยู่ไหม', !calls.includes('audio_start'), calls);
  await p.waitForTimeout(66000); ok('แอปล้ม: อัปเสียงค้างให้เอง', DB[id] && (DB[id].data.audio || []).length === 1, [calls, DB[id]]);
  // สองเครื่อง บันทึกเดียวกัน
  p = await mk(); id = await open(p); await p.waitForTimeout(4000); const q = await mk(); await q.evaluate(id => openMeet(items.find(x => x.id === id)), id);
  for (const x of [p, q]) { await x.click('#auStart'); await x.waitForTimeout(2500); } for (const x of [p, q]) { await x.click('#auStop'); await x.waitForTimeout(4500); }
  ok('สองเครื่องอัดพร้อมกัน เสียงครบสองไฟล์', DB[id].data.audio.length === 2, DB[id].data);
  await p.evaluate(() => { m.todos.push({ t: 'งานจากเครื่องหนึ่ง' }); mDirty(true); }); await q.evaluate(() => { m.todos.push({ t: 'งานจากเครื่องสอง' }); mDirty(true); }); await p.waitForTimeout(5000); ok('งานของทั้งสองเครื่องอยู่ครบ', DB[id].data.todos.length === 2, DB[id].data.todos);
  p.on('dialog', d => d.accept()); await p.click('[data-au=rm]'); await p.waitForTimeout(3500); await q.evaluate(() => { m.place = 'ห้องใหญ่'; mDirty(true); }); await q.waitForTimeout(3500); ok('เอาเสียงออกแล้วไม่กลับมา', DB[id].data.audio.length === 1 && DB[id].data.place === 'ห้องใหญ่', DB[id].data);
  console.log(`เหตุขัดข้อง: ผ่าน ${n} · ตก ${bad}`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('พัง', e.message.slice(0, 900)); process.exit(1); });
