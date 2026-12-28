/* ===================== 📝 ผลถอดเสียงประชุม → กลับมาอ่าน ฟัง แก้ ในแอป =====================
 * ทุกคำสั่งทำนอกล็อก ไม่แตะชีต ไม่ส่งข้อความหรือเสียงให้ AI
 * audio_tx {name, copy, at, edit}  → {state:'done', text, file, edited} | {state:'run', pct} | {state:'queue', n} | {state:'wait', on}
 * audio_set {name, files:[{id, name, copy, start}]} → {name, at, files} หลายเครื่องอัดประชุมเดียวกัน ให้ตัวถอดจับคู่เวลาและรวมเป็นผลเดียว
 * audio_part {id, offset}    → {data, next, total} เสียงทีละ 4 MB สำหรับเครื่องที่ไม่ได้อัดเอง
 * audio_tx_save {name, id, text} → {id} ฉบับแก้เก็บเป็นไฟล์ใหม่ ไม่ทับไฟล์จากตัวถอด
 * tx_fixes {} / {add:{a,b}} / {rm:a} → {fixes}
 * โฟลเดอร์ผลถอด = Script Property MEET_TX_ID (ตั้งด้วย meet_setup {tx}) */
const TX_STATUS = 'สถานะถอดเสียง.json', TX_FIXES = 'คำที่แก้จากการถอดเสียง.json', TX_PART = 4 * 1024 * 1024;

function txFolder_() {
  const id = props.getProperty('MEET_TX_ID');
  if (!id) throw new Error('ยังไม่ได้ตั้งโฟลเดอร์ผลถอดเสียง');
  return DriveApp.getFolderById(id);
}
function txStem_(name) { return String(name || '').replace(/\.(webm|m4a|mp3|wav|ogg|opus|aac|flac|mp4|mov|mkv|amr|3gp|wma)$/i, '').trim(); }
function txRead_(f) { return f.getBlob().getDataAsString('UTF-8'); }
/** ไฟล์นี้อยู่ในโฟลเดอร์นั้นจริงไหม (กันใช้คำสั่งนี้อ่านไฟล์อื่นในไดรฟ์) */
function txIn_(f, folderId) { const it = f.getParents(); while (it.hasNext()) if (it.next().getId() === folderId) return true; return false; }

function txNewest_(name, since) {
  const it = txFolder_().getFilesByName(name); let best = null;
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed() && f.getDateCreated().getTime() >= since - 60000 && (!best || f.getDateCreated() > best.getDateCreated())) best = f; }
  return best;
}
/** ข้อมูลจับคู่เวลาของแต่ละเครื่อง + ข้อความที่ฟังซ้ำ · ไม่มีหรืออ่านไม่ได้ = null ยังอ่านผลถอดได้ */
function txMics_(p, since) { try { const f = txNewest_('ถอดเสียง ' + txStem_(p.name) + '.mics.json', since); return f ? JSON.parse(txRead_(f)) : null; } catch (e) { return null; } }

function audioSet_(p) {
  const L = (Array.isArray(p.files) ? p.files : []).slice(0, 6), destId = props.getProperty('MEET_AUDIO_ID');
  if (!L.length) throw new Error('ไม่มีไฟล์เสียง');   // ไฟล์เดียว = สั่งถอดไฟล์เดิมใหม่
  if (!destId) throw new Error('ยังไม่ได้ตั้งโฟลเดอร์ไฟล์เสียงของระบบถอดเสียง');
  const dir = DriveApp.getFolderById(destId), stem = audioName_(p.name);
  const files = L.map(f => {
    let c = null;   // เคยส่งไปแล้วและยังอยู่ = ใช้ตัวเดิม ไม่คัดลอกซ้ำ
    if (f.copy) try { const o = DriveApp.getFileById(String(f.copy)); if (!o.isTrashed() && txIn_(o, destId)) c = { id: o.getId(), name: o.getName() }; } catch (e) {}
    if (!c) c = audioToTibd_({ id: f.id, name: f.name });
    const twin = dir.getFilesByName(c.name); twin.next();
    if (twin.hasNext()) {   // ชื่อซ้ำในโฟลเดอร์ คอมแยกไม่ออก = เปลี่ยนชื่อสำเนานี้ให้ไม่ซ้ำ (ไม่ใช่ของเรา เปลี่ยนไม่ได้ = คัดลอกใหม่)
      const ext = (c.name.match(/\.[a-z0-9]{2,5}$/i) || [''])[0], st = c.name.slice(0, c.name.length - ext.length); let k = 2;
      while (k < 50 && dir.getFilesByName(st + ' (' + k + ')' + ext).hasNext()) k++;
      try { DriveApp.getFileById(c.id).setName(st + ' (' + k + ')' + ext); c.name = st + ' (' + k + ')' + ext; } catch (e) { c = audioToTibd_({ id: f.id, name: f.name }); }
    }
    return { id: c.id, name: c.name, size: DriveApp.getFileById(c.id).getSize(), start: Number(f.start) || null };
  });
  let name = stem;
  for (let i = 2; i < 50 && (dir.getFilesByName('ชุดเสียง ' + name + '.json').hasNext() || txFolder_().getFilesByName('ถอดเสียง ' + name + '.txt').hasNext()); i++) name = stem + ' (' + i + ')';
  dir.createFile(Utilities.newBlob(JSON.stringify({ name: name, files: files.map(f => ({ name: f.name, size: f.size, start: f.start })) }), 'application/json', 'ชุดเสียง ' + name + '.json'));
  return { name: name, at: new Date().toISOString(), files: files };
}

function audioTx_(p) {
  const mine = audioFolder_().getId(), since = Date.parse(p.at || '') || 0;
  if (p.edit) {   // มีฉบับแก้แล้ว = เปิดฉบับแก้ · ถูกลบไปแล้ว = กลับไปใช้ฉบับจากตัวถอด
    try { const f = DriveApp.getFileById(String(p.edit)); if (!f.isTrashed() && txIn_(f, mine)) return { state: 'done', text: txRead_(f), file: f.getId(), edited: true, mics: txMics_(p, since) }; } catch (e) {}
  }
  const stem = txStem_(p.name), dir = txFolder_();
  if (!stem) throw new Error('ไม่รู้ชื่อไฟล์เสียง');
  // ชื่อซ้ำ: เอาเฉพาะไฟล์ผลที่เกิดหลังส่งเสียงไปถอด กันหยิบผลของการประชุมอื่นที่ชื่อเดียวกัน
  const best = txNewest_('ถอดเสียง ' + stem + '.txt', since);
  if (best) return { state: 'done', text: txRead_(best), file: best.getId(), edited: false, mics: txMics_(p, since) };
  let st = null;
  try { const s = dir.getFilesByName(TX_STATUS); if (s.hasNext()) st = JSON.parse(txRead_(s.next())); } catch (e) {}
  const bad = st && Array.isArray(st.failed) ? st.failed.filter(f => txStem_(f.name) === stem && Date.parse(f.at) > since)[0] : null;
  if (bad) return { state: 'fail', msg: String(bad.msg || '').slice(0, 160) };
  if (st && txStem_(st.file) === stem) return { state: 'run', pct: Number(st.pct) || 0, seen: st.at || '' };
  const q = st && Array.isArray(st.queue) ? st.queue.map(txStem_).indexOf(stem) : -1;
  if (q >= 0) return { state: 'queue', n: q + 1 + (st.file ? 1 : 0), seen: st.at || '' };
  const lack = st && Array.isArray(st.lack) ? st.lack.filter(f => txStem_(f.name) === stem)[0] : null;   // คอมรับใบสั่งแล้ว แต่ไฟล์ยังซิงก์มาไม่ครบ
  return { state: 'wait', seen: st ? st.at || '' : '', lack: lack ? (lack.files || []).slice(0, 6) : [] };
}

function audioPart_(p) {
  const f = DriveApp.getFileById(String(p.id || ''));
  const tibd = props.getProperty('MEET_AUDIO_ID');   // ฟังได้ทั้งไฟล์ในกล่องฝากและในโฟลเดอร์ไฟล์เสียงประชุม
  if (!txIn_(f, audioFolder_().getId()) && !(tibd && txIn_(f, tibd))) throw new Error('ไม่ใช่ไฟล์เสียงประชุม');
  const total = f.getSize(), from = Math.max(0, Math.floor(Number(p.offset) || 0));
  if (from >= total) return { data: '', next: total, total: total };
  const to = Math.min(total, from + TX_PART) - 1;
  const r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + f.getId() + '?alt=media', { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + from + '-' + to } });
  const code = r.getResponseCode();
  if (code !== 206 && !(code === 200 && from === 0 && to === total - 1)) throw new Error('โหลดเสียงไม่สำเร็จ (' + code + ')');
  return { data: Utilities.base64Encode(r.getContent()), next: to + 1, total: total };
}

function audioTxSave_(p) {
  const text = String(p.text || ''), dir = audioFolder_();
  if (!/^\[\d{1,2}:\d{2}:\d{2}\]/m.test(text) || text.length > 3e6) throw new Error('ข้อความผลถอดไม่ถูกต้อง');
  if (p.id) {
    let f = null;
    try { f = DriveApp.getFileById(String(p.id)); } catch (e) {}
    if (f && !f.isTrashed() && txIn_(f, dir.getId())) { f.setContent(text); return { id: f.getId() }; }
  }
  return { id: dir.createFile(Utilities.newBlob(text, 'text/plain', 'ถอดเสียง ' + audioName_(txStem_(p.name)) + ' (แก้แล้ว).txt')).getId() };
}

/** คำที่เจ้าของเคยแก้ เก็บเป็นไฟล์เดียวในโฟลเดอร์เสียง ใช้กับผลถอดครั้งต่อไป */
function txFixes_(p) {
  const write = p.add || p.rm, lock = write ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const dir = audioFolder_(), it = dir.getFilesByName(TX_FIXES), f = it.hasNext() ? it.next() : null;
    let L = [];
    if (f) { L = JSON.parse(txRead_(f)); if (!Array.isArray(L)) throw new Error('ไฟล์คำที่แก้เสีย ตรวจใน Drive ก่อน'); }   // อ่านไม่ได้ = หยุด ไม่เขียนทับของเดิม
    if (p.add) { const a = String(p.add.a || '').trim(), b = String(p.add.b || '').trim(); if (a.length < 3 || a.length > 60 || !b || b.length > 60 || a === b || /\d/.test(a)) throw new Error('จำคำนี้ไม่ได้'); L = L.filter(x => x.a !== a).concat({ a: a, b: b }).slice(-500); }
    if (p.rm) L = L.filter(x => x.a !== String(p.rm));
    if (write) { const s = JSON.stringify(L); if (f) f.setContent(s); else dir.createFile(Utilities.newBlob(s, 'application/json', TX_FIXES)); }
    return { fixes: L };
  } finally { if (lock) lock.releaseLock(); }
}

/* ---------- แจ้ง LINE เมื่อถอดเสร็จหรือสะดุด (เข้าแชทส่วนตัวของเจ้าของเท่านั้น) ----------
 * รายการที่รออยู่ใน Script Property TX_WATCH [{s: ชื่อผล, at, title, note, w: เตือนไปแล้ว}] ไม่เกิน 20 รายการ */
function txList_(fn) {
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try { let L = []; try { L = JSON.parse(props.getProperty('TX_WATCH') || '[]'); } catch (e) {} L = fn(L) || L; props.setProperty('TX_WATCH', JSON.stringify(L.slice(-20))); return L; } finally { lock.releaseLock(); }
}
function txWatch_(name, p) {
  try { const s = txStem_(name); txList_(L => L.filter(x => x.s !== s && [].concat(p.old || []).map(txStem_).indexOf(x.s) < 0).concat({ s: s, at: Date.now(), title: String(p.title || s).slice(0, 80), note: String(p.note || '').slice(0, 60) })); } catch (e) { console.warn('txWatch: ' + e); }   // แจ้งเตือนพลาดได้ แต่การส่งเสียงต้องไม่ล้ม
}
/** สรุปว่าต้องแจ้งอะไร (แยกไว้ให้ทดสอบได้) done = มีผลแล้ว · st = สถานะจากคอมที่ถอด */
function txSay_(x, done, st, now) {
  if (done) return { drop: 1, msg: '📝 ถอดเสียงเสร็จแล้ว\n' + x.title };
  const bad = st && Array.isArray(st.failed) ? st.failed.filter(f => txStem_(f.name) === x.s && Date.parse(f.at) > x.at)[0] : null;
  if (bad) return { drop: 1, msg: '❌ ถอดเสียงไม่สำเร็จ\n' + x.title + '\nเปิดผลถอดในแอปแล้วกดถอดใหม่ เสียงยังอยู่ครบ' };
  if (now - x.at > 14 * 864e5) return { drop: 1 };
  if (x.w) return {};
  const old = st && st.at ? now - Date.parse(st.at) : 1e15, mine = st && txStem_(st.file) === x.s;
  if (mine && old > 90 * 60000) return { warn: 1, msg: '⚠️ ถอดเสียงค้างที่ ' + (Number(st.pct) || 0) + '%\n' + x.title + '\nคอมที่ถอดอาจปิดหรือหลับอยู่ เปิดเครื่องแล้วจะทำต่อเอง' };
  if (!mine && !(st && st.file && old < 90 * 60000) && now - x.at > 3 * 36e5) return { warn: 1, msg: '⚠️ ยังไม่เริ่มถอดเสียง\n' + x.title + '\nเปิดคอมที่ลงตัวถอดเสียงและ Google Drive ไว้ แล้วจะเริ่มเอง' };
  return {};
}
function txTick_() {
  if ((props.getProperty('TX_WATCH') || '[]') === '[]') return;
  const h = Number(Utilities.formatDate(new Date(), TZ, 'H')); if (h < 7 || h >= 22) return;   // ไม่ปลุกกลางคืน เช้าค่อยแจ้ง
  const L = JSON.parse(props.getProperty('TX_WATCH')), now = Date.now(); let st = null;
  try { const it = txFolder_().getFilesByName(TX_STATUS); if (it.hasNext()) st = JSON.parse(txRead_(it.next())); } catch (e) {}
  const out = L.map(x => ({ x: x, r: txSay_(x, !!txNewest_('ถอดเสียง ' + x.s + '.txt', x.at), st, now) })).filter(o => o.r.msg || o.r.drop);
  if (!out.length) return;
  const by = {}; out.forEach(o => { by[o.x.s + '|' + o.x.at] = o.r; });
  txList_(M => M.filter(x => !(by[x.s + '|' + x.at] || {}).drop).map(x => (by[x.s + '|' + x.at] || {}).warn ? Object.assign(x, { w: 1 }) : x));   // จดก่อนส่ง กันส่งซ้ำ
  const msg = out.filter(o => o.r.msg).map(o => o.r.msg + (o.r.drop && o.x.note ? '\n' + APP_URL + 'notes.html?open=' + encodeURIComponent(o.x.note) + '&tx=' + encodeURIComponent(o.x.s) : ''));
  if (msg.length) push_(msg.join('\n\n'));
}
