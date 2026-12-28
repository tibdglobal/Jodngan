// node tests/meetrec-ui.js — ทดสอบหน้าอัดและผลถอดเสียงด้วยไมค์และหลังบ้านจำลอง (ต้องมี playwright + Chrome) ข้อมูลสมมติทั้งหมด
const { chromium } = require('/opt/npm-tools/node_modules/playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const R = path.join(__dirname, '..'); let n = 0, bad = 0; const ok = (t, c, d) => { c ? n++ : (bad++, console.log('❌', t, d === undefined ? '' : JSON.stringify(d).slice(0, 400))); };
const srv = http.createServer((q, s) => { const f = path.join(R, decodeURI(q.url.split('?')[0])); fs.readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream' }); s.end(b); }); }).listen(8123);
const TX = 'ถอดเสียงจากไฟล์: ก.webm\nความยาวเสียง: 00:00:12 · x\n\n[00:00:00] เริ่มประชุม ' + 'วันนี้คุยเรื่องแผนเหรอ '.repeat(9) + '\n[00:00:02] ส่งตัวอย่างให้ วิสไบโอ้ ภายในศุกร์นี้\n[00:00:04] ต้นทุนอยู่ที่ 250 บาทต่อกิโล\n[00:00:06] วิสไบโอ้ ขอเวลาเจ็ดวัน\n[00:00:08] ตกลงเริ่มผลิตเดือนหน้า <b>x</b>\n[00:00:10] ปิดประชุม\n';
(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const S = { items: [], up: null, buf: [], tx: { state: 'wait' }, fixes: [], saved: null, calls: [], failSave: 0 };
  const mk = async (dark) => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: dark ? 'dark' : 'light', permissions: ['microphone'] }); const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('dialog', d => { p.dlg = d.message(); d.accept(); });
    await p.addInitScript(() => { localStorage.cfg = JSON.stringify({ key: 'k', url: 'https://x.test/exec' }); });
    await p.route('https://x.test/**', async r => { const q = JSON.parse(r.request().postData()); S.calls.push(q.action); let o = {};
      switch (q.action) { case 'inbox_list': o = { items: S.items }; break; case 'inbox_save': { const it = Object.assign({ created: '2026-12-28T10:00:00' }, q.item); S.items = S.items.filter(x => x.id !== it.id).concat(it); o = { item: it }; break; }
        case 'audio_start': S.buf = []; o = { session: 's' }; break; case 'audio_chunk': S.buf.push(Buffer.from(q.data || '', 'base64')); o = q.offset + Buffer.from(q.data, 'base64').length >= q.total ? { done: true, file: { id: 'F1', url: 'https://d/F1', size: q.total } } : { next: q.offset + 4194304 }; break;
        case 'audio_tibd': S.tibd = q; o = { copy: { id: 'C1', name: q.name } }; break; case 'audio_tx': S.txq = q; o = q.edit && S.saved ? { state: 'done', text: S.saved, edited: true } : S.tx; break;
        case 'audio_set': S.set = q; o = { name: q.name, at: '2026-12-28T04:00:00Z', files: q.files.map((f, i) => ({ id: 'C' + i, name: f.name })) }; break; case 'audio_part': { if (S.wav) { const B = S.wav[q.id]; o = { data: B.toString('base64'), next: B.length, total: B.length }; break; } const B = Buffer.concat(S.buf); o = { data: B.toString('base64'), next: B.length, total: B.length }; break; } case 'audio_tx_save': if (S.failSave-- > 0) return r.fulfill({ body: JSON.stringify({ ok: false, error: 'ล่ม' }) }); S.saved = q.text; o = { id: 'E1' }; break;
        case 'tx_fixes': if (q.add) S.fixes = S.fixes.filter(x => x.a !== q.add.a).concat(q.add); if (q.rm) S.fixes = S.fixes.filter(x => x.a !== q.rm); o = { fixes: S.fixes }; break; }
      r.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, ...o }) }); });
    await p.goto('http://localhost:8123/notes.html'); await p.waitForTimeout(600); return p; };
  let p = await mk(); const shot = k => p.screenshot({ path: `/tmp/jod-shots/${k}.png` });
  await p.evaluate(() => { openMeet(null, 'meet'); m.title = 'ทดสอบระบบประชุม'; m.place = 'ห้องประชุม'; m.people = ['ก']; mRenderAll(); mDirty(); });
  await p.click('#auStart'); await p.waitForTimeout(6500);
  ok('แถบเสียงขยับ', await p.$eval('#auLv i', e => parseFloat(e.style.width) >= 0 && e.style.width !== ''));
  await p.click('[data-mark=dec]'); await p.click('[data-mark=star]'); await p.$eval('#mAud', e => e.scrollIntoView()); await shot('1-rec');
  let mx = 0; for (let i = 0; i < 40; i++) { mx = Math.max(mx, await p.$eval('#auLv i', e => parseFloat(e.style.width) || 0)); await p.waitForTimeout(150); }
  ok('ได้ยินเสียงบี๊บ ไม่เตือนว่าไมค์เงียบ', mx > 20 && !/ไม่ส่งเสียง|เบามาก/.test(await p.textContent('#auWarn')), [mx, await p.textContent('#auWarn')]);
  await p.click('#auStop'); await p.waitForFunction(() => m.audio && m.audio[0] && m.audio[0].tibd, null, { timeout: 15000 });
  const a = await p.evaluate(() => m.audio[0]); ok('หมุดติดไปกับไฟล์', a.marks.length === 2 && a.marks[0].k === 'dec', a); ok('ชื่อส่งถอดมีเวลา', /\d\d\.\d\d/.test(S.tibd.name), S.tibd);
  await p.click('[data-au=tx]'); await p.waitForSelector('.tx-wait b'); ok('ยังไม่เริ่ม', /ยังไม่เริ่มถอด/.test(await p.textContent('.tx-wait'))); await shot('2-wait');
  S.tx = { state: 'run', pct: 40, seen: '2026-12-28T01:00:00' }; await p.click('[data-tx=again]'); await p.waitForTimeout(300); ok('กำลังถอด + เตือนคอมหลับ', /40%/.test(await p.textContent('.tx-wait')) && /หลับ/.test(await p.textContent('.tx-wait')));
  S.tx = { state: 'done', text: TX, file: 'T1', edited: false }; await p.click('[data-tx=again]'); await p.waitForSelector('.tx-l'); await p.waitForTimeout(200);
  const L = await p.$$eval('.tx-x', x => x.map(e => e.textContent)); ok('6 บรรทัด ยุบวน', L.length === 6 && L[0].length < 100, L); ok('ไม่แทรก HTML', !(await p.$('.tx-x b'))); await shot('3-tx');
  await p.click('.tx-l[data-i="4"] .tx-t'); await p.waitForTimeout(1200); const ct = await p.$eval('#txAu', e => [e.currentTime, e.paused, e.duration]); ok('แตะเวลาแล้วเล่นตรงจุด จากเครื่อง', ct[0] >= 7.9 && ct[0] < 11.5 && !ct[1] && !S.calls.includes('audio_part'), ct); ok('ไฮไลต์บรรทัด', await p.$('.tx-l.now'));
  await p.click('#txGo');
  await p.click('.tx-l[data-i="1"] .tx-x'); await p.fill('.tx-ed textarea', 'ส่งตัวอย่างให้ VisBio ภายในศุกร์นี้'); await shot('4-edit'); await p.click('[data-tx=pick][data-k=todos]'); await p.waitForSelector('#txAsk:not([hidden])');
  ok('เก็บเป็นงาน', (await p.evaluate(() => m.todos[0])).t === 'ส่งตัวอย่างให้ VisBio ภายในศุกร์นี้'); ok('ถามจำคำ', (await p.inputValue('#fxB')) === 'VisBio' && /อีก 1 บรรทัด/.test(await p.textContent('#txAsk')), await p.textContent('#txAsk')); await shot('5-ask');
  await p.click('[data-fx=ok]'); await p.waitForTimeout(300); ok('แก้ทั้งไฟล์', /VisBio/.test(await p.textContent('.tx-l[data-i="3"]')) && S.fixes.length === 1);
  await p.click('.tx-l[data-i="4"] .tx-x'); await p.click('[data-tx=pick][data-k=decs]');
  await p.click('[data-f=chk]'); await p.waitForTimeout(100); const c0 = await p.$$eval('.tx-l', x => x.length); await shot('8-chk'); await p.click('[data-tx=okay]'); ok('กด ✓ ทีเดียวหายจากรายการ', (await p.$$eval('.tx-l', x => x.length)) === c0 - 1, c0);
  await p.click('[data-f=all]'); await p.click('.tx-l[data-i="5"] .tx-x'); await p.fill('.tx-ed textarea', 'ปิดประชุมแล้ว'); S.failSave = 0; await p.click('#txBack'); await p.waitForFunction(() => !document.querySelector('#txDlg').open);
  ok('ออกทั้งที่ยังไม่กดเก็บ = บันทึกให้', /ปิดประชุมแล้ว/.test(S.saved), S.saved);
  await p.click('#mArcRule'); await p.waitForTimeout(300); const d = await p.evaluate(() => m.arc.minute); ok('ร่างไม่ใช้ AI', d.actions.length === 1 && /เริ่มผลิต/.test(d.agenda.at(-1).decision) && !S.calls.some(x => /^ai_|meet_draft/.test(x)), d); await shot('6-draft');
  await p.click('[data-au=tx]'); await p.waitForSelector('.tx-l'); ok('เปิดใหม่ได้ฉบับแก้ และป้ายเก็บแล้ว', S.txq.edit === 'E1' && (await p.$$('.tx-tag')).length === 2, (await p.$$('.tx-tag')).length);
  await p.click('#txFix'); ok('รายการคำที่จำ', /VisBio/.test(await p.textContent('#txAsk'))); await p.click('[data-fx=rm]'); await p.waitForTimeout(200); ok('เลิกจำ', S.fixes.length === 0);
  await p.click('#txBack'); await p.waitForTimeout(300); await p.click('#mBack'); await p.waitForTimeout(500); ok('ไม่มี error', !p.errs.length, p.errs);
  // เครื่องอื่น โหมดมืด: ไม่มีเสียงในเครื่อง ต้องโหลดจาก Drive
  p = await mk(true); await p.evaluate(() => openMeet(items[0])); await p.click('[data-au=tx]'); await p.waitForSelector('.tx-l'); await p.click('.tx-l[data-i="2"] .tx-t'); await p.waitForTimeout(1500); ok('เครื่องอื่นโหลดเสียงมาเล่นได้', S.calls.includes('audio_part') && (await p.$eval('#txAu', e => e.currentTime)) >= 3.9, await p.$eval('#txAu', e => e.currentTime)); await shot('7-dark');
  ok('ไม่ล้นขอบ', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#txDlg *')].every(e => e.closest('.tx-chips') || e.getBoundingClientRect().right <= innerWidth + 1)));
  S.failSave = 1; await p.click('.tx-l[data-i="2"] .tx-x'); await p.fill('.tx-ed textarea', 'ต้นทุน 255 บาท'); await p.click('[data-tx=save]'); await p.click('#txBack'); await p.waitForTimeout(600); ok('บันทึกล่มถามก่อนทิ้ง', /ยังบันทึกไม่ได้/.test(p.dlg || ''), p.dlg);
  ok('โหมดมืดไม่มี error', !p.errs.length, p.errs);
  // สองเครื่องวางคู่กัน: เครื่อง 1 ได้ 0–6 วิ เครื่อง 2 ได้ 4–12 วิ
  const wav = (sec, hz) => { const N = 8000 * sec, B = Buffer.alloc(44 + N * 2); B.write('RIFF', 0); B.writeUInt32LE(36 + N * 2, 4); B.write('WAVEfmt ', 8); B.writeUInt32LE(16, 16); B.writeUInt16LE(1, 20); B.writeUInt16LE(1, 22); B.writeUInt32LE(8000, 24); B.writeUInt32LE(16000, 28); B.writeUInt16LE(2, 32); B.writeUInt16LE(16, 34); B.write('data', 36); B.writeUInt32LE(N * 2, 40); for (let i = 0; i < N; i++) B.writeInt16LE(Math.sin(i * hz / 1273) * 9000, 44 + i * 2); return B; };
  p = await mk(); S.wav = { M1: wav(6, 300), M2: wav(8, 500) }; S.saved = null; S.fixes = [];
  await p.evaluate(() => { openMeet(null, 'meet'); m.title = 'สองเครื่อง'; m.audio = [{ id: 'M1', name: 'คอม.wav', dur: 6, mime: 'audio/wav', at: '2026-12-28T03:00:00Z', rec: 1, marks: [] }, { id: 'M2', name: 'ไอแพด.wav', dur: 8, mime: 'audio/wav', at: '2026-12-28T05:00:00Z', marks: [{ t: 7, k: 'todo' }] }]; mRenderAll(); mAudioRender(); mDirty(); });
  await p.waitForTimeout(700); await p.$eval('#mAud', e => e.scrollIntoView()); await p.waitForTimeout(200); await shot('10-set'); await p.click('[data-au=set]'); await p.waitForSelector('[data-au=settx]');
  ok('ส่งชุด: เวลาเริ่มเฉพาะที่อัดในแอป', S.set.files.length === 2 && S.set.files[0].start > 1e9 && S.set.files[1].start === null, S.set);
  S.tx = { state: 'done', edited: false, text: 'ถอด\nความยาวเสียง: 00:00:12 · x\n\n[00:00:00] เริ่ม\n[00:00:02] ราคา 1500 บาท\n[00:00:05] ลด 20 บาท\n[00:00:09] สรุปงาน\n', mics: { dur: 12, main: 0, tracks: [{ name: 'คอม.wav', segs: [[0, 0, 6]], matched: true }, { name: 'ไอแพด.wav', segs: [[4, 0, 8]], matched: true }], alts: [{ t: 5, src: 'เครื่อง 2', x: 'ลด 50 บาท <i>', same: false }, { t: 2, src: 'เครื่อง 2', x: 'ราคา 1,500 บาท', same: true }] } };
  await p.click('[data-au=settx]'); await p.waitForSelector('.tx-l'); await p.waitForTimeout(150); await shot('11-mics');
  ok('บอกว่าอีกเครื่องได้ยินไม่ตรง', /ได้ยินไม่ตรงกัน 1/.test(await p.textContent('#txChips')) && /ลด 50 บาท <i>/.test(await p.textContent('.tx-l[data-i="2"]')) && /ได้ตรงกัน/.test(await p.textContent('.tx-l[data-i="1"]')), await p.textContent('#txBody'));
  ok('หมุดเครื่อง 2 แปลงเป็นเวลากลาง', /☐/.test(await p.textContent('.tx-l[data-i="2"] .tx-t')), await p.$$eval('.tx-t', x => x.map(e => e.textContent)));
  const au = () => p.$eval('#txAu', e => [e.currentTime, e.paused, document.querySelector('#txMic').textContent, document.querySelector('#txTime').textContent]);
  await p.click('.tx-l[data-i="3"] .tx-t'); await p.waitForTimeout(500); let z = await au(); ok('ช่วงที่เครื่อง 1 ไม่ได้อัด ใช้เครื่อง 2 เอง', z[2] === 'เครื่อง 2' && z[0] >= 5 && z[0] < 6.5 && z[3] === '00:09', z);
  await p.click('#txGo'); await p.click('#txMic'); ok('สลับไม่ได้ ต้องบอก', /ไม่ได้อัดช่วงนี้/.test(await p.textContent('#txState')));
  await p.click('.tx-l[data-i="2"] .tx-t'); await p.waitForTimeout(250); await p.click('#txMic'); await p.waitForTimeout(500); z = await au(); ok('สลับเครื่อง เวลาเดิม', z[2] === 'เครื่อง 1' && z[0] > 4.9 && z[0] < 6.1 && !z[1], z);
  await p.waitForTimeout(1200); z = await au(); ok('เครื่อง 1 จบ เล่นต่อจากเครื่อง 2', z[2] === 'เครื่อง 2' && !z[1] && z[0] > 2, z); await p.click('#txGo');
  await p.click('[data-f=dif]'); await p.click('.tx-x'); await shot('12-alt'); await p.click('[data-tx=alt]'); ok('แตะใช้ข้อความอีกเครื่อง', /ลด 50/.test(await p.inputValue('.tx-ed textarea'))); await p.click('[data-tx=save]'); ok('ตรวจครบ', /ตรวจครบ/.test(await p.textContent('#txBody')), await p.textContent('#txBody'));
  await p.click('#txBack'); await p.waitForTimeout(700); ok('เก็บฉบับแก้ของชุด', /ลด 50 บาท/.test(S.saved) && (await p.evaluate(() => m.mics.tx)) === 'E1'); await p.evaluate(() => { m.audio.pop(); mAudioRender(); }); ok('รายการไฟล์เปลี่ยน ต้องบอก', /เปลี่ยนไปแล้ว/.test(await p.textContent('#auSet'))); ok('สองเครื่องไม่มี error', !p.errs.length, p.errs);
  // ประชุม 3 ชั่วโมง
  p = await mk(); S.saved = null; S.tx = { state: 'done', edited: false, text: 'x\n\n' + Array.from({ length: 3600 }, (_, i) => `[${String(Math.floor(i * 3 / 3600)).padStart(2, 0)}:${String(Math.floor(i * 3 % 3600 / 60)).padStart(2, 0)}:${String(i * 3 % 60).padStart(2, 0)}] บรรทัดที่พูดเรื่องแผนงานการผลิตและต้นทุน ข้อ ${String.fromCharCode(3585 + i % 40)}${i % 7 ? '' : ' ' + i + ' บาท'}`).join('\n') };
  await p.evaluate(() => { openMeet(null, 'meet'); m.title = 'ยาว'; m.audio = [{ id: 'F1', name: 'ยาว.webm', dur: 10800, tibd: { name: 'ยาว.webm', at: '' }, mime: 'audio/webm' }]; mRenderAll(); mAudioRender(); });
  const t0 = Date.now(); await p.click('[data-au=tx]'); await p.waitForSelector('.tx-l[data-i="3599"]', { state: 'attached' }); await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); const t1 = Date.now() - t0; const t2 = Date.now(); await p.click('[data-f=chk]'); await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); console.log('3 ชม. 3,600 บรรทัด เปิด', t1, 'ms · กรอง', Date.now() - t2, 'ms'); ok('ไฟล์ยาวเปิดเร็ว', t1 < 2500);
  await p.fill('#txFind', ' 700 บาท'); await p.waitForTimeout(500); ok('ค้นหา', (await p.$$('.tx-l')).length === 1, (await p.$$('.tx-l')).length); ok('ไฟล์ยาวไม่มี error', !p.errs.length, p.errs);
  await p.setViewportSize({ width: 1280, height: 800 }); await p.fill('#txFind', ''); await p.waitForTimeout(500); await shot('9-wide');
  console.log(`หน้าจอ: ผ่าน ${n} · ตก ${bad}`); await b.close(); srv.close();
})().catch(e => { console.log('พัง', e.message.slice(0, 900)); process.exit(1); });
