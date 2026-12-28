/* จดครบ — 🎙 เสียงประชุมในบันทึกประชุม/ดูงาน (โหลดหลัง inote.js · ใช้ m, mId, mDirty, api, items, upsert, drafts, LS, esc, toast, showStatus, pickFiles)
 * อัดเสียงในแอป (MediaRecorder) หรืออัปไฟล์เสียง → เก็บใน Drive "จดครบ - กล่องฝาก/เสียงประชุม"
 * ระหว่างอัด เก็บท่อนลง IndexedDB ทุก 10 วิ: แอปปิด/เน็ตหลุด เสียงไม่หาย เปิดบันทึกอีกครั้งจะอัปต่อให้เอง
 * อัปทีละ 4 MB (resumable upload ของ Drive ผ่าน Apps Script) · 🎧 ส่งสำเนาให้ระบบถอดเสียง TIBD ได้ */
(() => {
  const CHUNK = 4 * 1024 * 1024;           // ต้องเป็นทวีคูณของ 256 KB
  const KEEP_MS = 7 * 864e5;               // อัปเสร็จแล้วเก็บเสียงไว้ในเครื่องอีก 7 วัน ให้ฟังคู่กับผลถอดได้ทันที
  const AUDIO_ACCEPT = 'audio/*,video/mp4,video/webm,.m4a,.mp3,.wav,.aac,.ogg,.opus,.amr,.3gp,.wma,.flac';

  /* ---------- IndexedDB: recs {id, mid, name, mime, dur, at, status:'rec'|'ready', session, offset, size} + parts [rid, n] → blob ---------- */
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open('jodkrob-audio', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('recs', { keyPath: 'id' }); r.result.createObjectStore('parts', { keyPath: ['rid', 'n'] }); };
    r.onsuccess = () => { const d = r.result; d.onclose = () => { dbp = null; }; d.onversionchange = () => { d.close(); dbp = null; }; ok(d); }; r.onerror = () => { dbp = null; no(r.error); };
  }));
  /** Safari ชอบตัดการเชื่อมต่อที่เก็บหลังสลับแอป: ล้มครั้งแรก = เปิดใหม่แล้วลองอีกครั้ง */
  const tx1 = async (store, mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction(store, mode); const out = fn(t.objectStore(store)); t.oncomplete = () => ok(out && 'result' in out ? out.result : out); t.onerror = t.onabort = () => no(t.error || new Error('ที่เก็บในเครื่องเขียนไม่ได้')); }); };
  const tx = (store, mode, fn) => tx1(store, mode, fn).catch(() => { dbp = null; return tx1(store, mode, fn); });
  const putRec = r => tx('recs', 'readwrite', s => s.put(r));
  const getRecs = () => tx('recs', 'readonly', s => s.getAll());
  const putPart = (rid, n, blob) => tx('parts', 'readwrite', s => s.put({ rid, n, blob }));
  const getParts = rid => tx('parts', 'readonly', s => s.getAll(IDBKeyRange.bound([rid, 0], [rid, Infinity])));
  const delRec = async rid => { await tx('parts', 'readwrite', s => s.delete(IDBKeyRange.bound([rid, 0], [rid, Infinity]))); await tx('recs', 'readwrite', s => s.delete(rid)); };

  const fmtDur = s => { s = Math.round(s || 0); const h = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60; return (h ? h + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0'); };
  const fmtSize = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
  const extOf = mime => /mp4|m4a|aac/.test(mime) ? '.m4a' : /ogg/.test(mime) ? '.ogg' : /mpeg|mp3/.test(mime) ? '.mp3' : /wav/.test(mime) ? '.wav' : '.webm';
  const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  const baseName = () => [(m.when || '').slice(0, 10), m.title || (MTYPE[m.type] || MTYPE.meet)[1]].filter(Boolean).join(' ');

  /* ---------- ส่วนในหน้าบันทึก ---------- */
  $('#mBody').querySelector('.m-box[data-list="todos"]').insertAdjacentHTML('beforebegin', `
    <section class="m-box m-aud" id="mAud">
      <h3>🎙 เสียงประชุม</h3>
      <div class="au-rec" id="auRec" hidden>
        <span class="au-dot"></span><b id="auTime">0:00</b><small id="auNote">กำลังอัด</small>
        <span class="spacer"></span>
        <button type="button" class="mini" id="auPause">⏸ พัก</button>
        <button type="button" class="mini au-stop" id="auStop">⏹ หยุด</button>
        <i class="au-lv" id="auLv" aria-hidden="true"><i></i></i>
        <p class="au-warn" id="auWarn" role="status" hidden></p>
        <div class="au-marks">${Object.entries(MREC.MARK).map(([k, v]) => `<button type="button" class="mini" data-mark="${k}">${v[0]} ${v[1]}</button>`).join('')}<small id="auMarkN">กดตอนมีเรื่องสำคัญ จะได้หาเจอเร็ว</small></div>
      </div>
      <div id="auList" class="au-list"></div>
      <div id="auSet" class="au-set" hidden></div>
      <div class="c-btns" id="auBtns">
        <button type="button" class="mini" id="auStart">🔴 อัดเสียง</button>
        <button type="button" class="mini" id="auFile">📁 เพิ่มไฟล์เสียง</button>
      </div>
      <div class="au-opt" id="auOpt">
        <label class="au-sel" id="auMicL" hidden>ไมค์ <select id="auMic"></select></label>
        <label id="auTabL" hidden><input type="checkbox" id="auTab"> รวมเสียงคนในแท็บ Meet</label>
        <label><input type="checkbox" id="auAuto"> อัปเสร็จแล้วส่งถอดเสียงเอง</label>
      </div>
      <p class="hint" id="auHint">อัดในแอปหรืออัปไฟล์ที่อัดไว้ (m4a mp3 wav …) เก็บใน Drive · ระหว่างอัดเก็บในเครื่องทุก 10 วิ เน็ตหลุดเสียงไม่หาย · iPhone ต้องเปิดจอค้างไว้ระหว่างอัด</p>
    </section>`);
  $('#mCam').insertAdjacentHTML('afterend', '<button type="button" id="mMic" class="icon-btn" aria-label="อัดเสียงประชุม">🎙</button>');

  let pend = [];            // ไฟล์ที่ยังอัปไม่เสร็จของบันทึกนี้ [{id, name, size, dur, status, offset, err, busy, file?}]
  const files = {};         // id → File (อัปจากเครื่อง ไม่เก็บลง IndexedDB)
  const busy = {};          // id → true ระหว่างอัป
  const mem = {};           // id → [{n, blob}] ท่อนที่ยังเขียนลงเครื่องไม่ได้ ถือไว้ในหน่วยความจำ
  let rec = null;           // { mr, stream, id, mid, t0, acc, paused, n, timer, wake }

  function render() {
    if (!m) return;
    const list = Array.isArray(m.audio) ? m.audio : [];
    const mine = pend.filter(p => p.mid === mId);
    $('#auList').innerHTML = list.map((a, i) => `<div class="au-it">
        <a class="au-play" href="${esc(a.url)}" target="_blank" rel="noopener" title="เปิดฟังใน Drive">▶</a>
        <div class="au-tx"><b>${esc(a.name)}</b><small>${[a.dur ? '⏱ ' + fmtDur(a.dur) : '', a.size ? fmtSize(a.size) : '', (a.marks || []).length ? '📌 ปักไว้ ' + a.marks.length : '', a.tibd ? '🎧 ส่งถอดเสียงแล้ว' : ''].filter(Boolean).join(' · ')}</small></div>
        ${a.tibd && a.tibd.set ? '' : a.tibd ? `<button type="button" class="mini" data-au="tx" data-i="${i}">📝 ผลถอด</button>` : `<button type="button" class="mini" data-au="tibd" data-i="${i}" title="ส่งสำเนาให้ระบบถอดเสียง TIBD">🎧 ถอดเสียง</button>`}
        <button type="button" class="mini au-x" data-au="rm" data-i="${i}" aria-label="เอาเสียงออก">✕</button>
      </div>`).join('') + mine.map(p => {
        const pct = p.size ? Math.floor((p.offset || 0) / p.size * 100) : 0;
        return `<div class="au-it pend">
        <span class="au-play">${p.status === 'rec' ? '🔴' : '⏳'}</span>
        <div class="au-tx"><b>${esc(p.name)}</b><small>${p.status === 'rec' ? 'กำลังอัด…' : busy[p.id] ? `กำลังอัปขึ้น ${pct}%` : p.err ? '⚠️ ' + esc(p.err) : 'รออัปขึ้น'}${p.size ? ' · ' + fmtSize(p.size) : ''}${p.dur ? ' · ⏱ ' + fmtDur(p.dur) : ''}</small>
          ${busy[p.id] ? `<i class="au-bar"><i style="width:${pct}%"></i></i>` : ''}</div>
        ${p.status !== 'rec' && !busy[p.id] ? `<button type="button" class="mini" data-au="up" data-id="${p.id}">⟳ อัปต่อ</button><button type="button" class="mini au-x" data-au="drop" data-id="${p.id}" aria-label="ทิ้งไฟล์นี้">✕</button>` : ''}
      </div>`;
      }).join('');
    // หลายไฟล์ในบันทึกเดียว: ให้เลือกรวมเป็นประชุมเดียว เริ่มไม่พร้อมกันหรือยาวไม่เท่ากันก็ได้
    const S = m.mics, now = list.map(a => a.id).join(), stale = S && S.ids.join() !== now;
    $('#auSet').hidden = list.length < 2 && !S;
    $('#auSet').innerHTML = S ? `<p><b>รวมเป็นประชุมเดียวแล้ว ${S.ids.length} ไฟล์</b><small>${stale ? 'รายการไฟล์เปลี่ยนไปแล้ว กดรวมใหม่เพื่อใช้ไฟล์ล่าสุด' : 'ระบบจะจับคู่เวลาให้เอง และใช้ทุกไฟล์ช่วยกันฟัง'}</small></p>
        <div class="c-btns"><button type="button" class="mini tx-ok" data-au="settx">📝 ผลถอดรวม</button>${stale && list.length > 1 ? `<button type="button" class="mini" data-au="set">รวมใหม่ ${list.length} ไฟล์</button>` : ''}</div>`
      : `<p><b>มีเสียง ${list.length} ไฟล์</b><small>ถ้าเป็นประชุมเดียวกัน รวมให้ระบบเทียบกันได้ เริ่มไม่พร้อมกันหรืออัดไม่ครบก็ได้</small></p>
        <div class="c-btns"><button type="button" class="mini tx-ok" data-au="set">รวมและเทียบ ${list.length} ไฟล์</button></div>`;
    $('#auHint').hidden = !!(list.length || mine.length || rec);
    $('#auStart').hidden = !!rec;
    $('#mMic').classList.toggle('on', !!rec);
  }

  /** เปิดบันทึก → โหลดไฟล์ค้างของบันทึกนี้จาก IndexedDB แล้วอัปต่อ */
  window.mAudioOpen = async () => {
    if (!Array.isArray(m.audio)) m.audio = [];
    render();
    try {
      const all = await getRecs();
      all.filter(r => r.status === 'kept' && Date.now() - (r.keptAt || 0) > KEEP_MS).forEach(r => delRec(r.id).catch(() => {}));
      adopt(all);
      render();
      pend.filter(p => p.mid === mId && p.status === 'ready').forEach(p => upload(p));
    } catch (e) { console.warn(e); }
  };
  /** ไฟล์ค้างในเครื่อง → เข้าคิวอัป · status rec ที่ยังเต้นอยู่ = อีกแท็บกำลังอัด ไม่แตะ */
  let again = 0;
  function adopt(all) {
    if (!again && all.some(r => r.status === 'rec' && !(rec && rec.id === r.id) && Date.now() - (r.beat || 0) < 60000)) again = setTimeout(() => { again = 0; mAudioResume(); }, 65000);   // เพิ่งปิดไปไม่ถึงนาที: ดูอีกทีว่ายังอัดอยู่ในแท็บอื่นไหม
    const L = all.filter(r => r.status !== 'kept' && !pend.some(p => p.id === r.id) && !(r.status === 'rec' && Date.now() - (r.beat || 0) < 60000));
    L.forEach(r => pend.push(Object.assign(r, rec && rec.id === r.id ? {} : { status: 'ready' }))); return L;
  }
  /** เปิดแอปมา มีเสียงค้างของบันทึกไหนก็อัปต่อให้เลย ไม่ต้องรอเปิดบันทึกนั้น */
  window.mAudioResume = async () => {
    try { const L = adopt(await getRecs()); if (L.length) { toast(`🎙 มีเสียงค้าง ${L.length} ไฟล์ กำลังอัปต่อ อย่าเพิ่งปิดแอป`); L.forEach(p => upload(p)); } } catch (e) { console.warn(e); }
  };
  window.mAudioBusy = () => !!rec;
  /** เสียงเตือนสั้นๆ ตอนไมค์หลุดหรือเก็บเสียงไม่ได้ (คนมักไม่ได้มองจอ) */
  function beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain(); g.gain.value = .15; o.frequency.value = 880; o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + .5); o.onended = () => c.close(); } catch (e) {} if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }

  /* ---------- อัดเสียง ---------- */
  async function start() {
    if (rec) return;
    if (!navigator.mediaDevices || !window.MediaRecorder) return showStatus('เครื่องนี้อัดเสียงในแอปไม่ได้ ใช้ 📁 เพิ่มไฟล์เสียงแทน');
    let stream, tab = null, ac = null, out;
    // ปิด autoGainControl: ระบบเร่งเสียงเองตอนห้องเงียบ ทำให้เสียงพัดลม/เสียงห้องดังขึ้นมาและเสียงพูดดังจนแตก ไม่เหมาะกับการถอดเสียง
    const want = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
    const micId = LS.get('auMic', '');
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: micId ? Object.assign({ deviceId: { exact: micId } }, want) : want }); }
    catch (e) {
      if (micId && e.name === 'OverconstrainedError') { LS.set('auMic', ''); try { stream = await navigator.mediaDevices.getUserMedia({ audio: want }); } catch (e2) { e = e2; } }
      if (!stream) return showStatus('เปิดไมค์ไม่ได้: ' + (e.name === 'NotAllowedError' ? 'ยังไม่ได้อนุญาตให้ใช้ไมค์' : e.message));
    }
    listMics();
    out = stream;
    // คอม: รวมเสียงคนที่เข้าประชุมออนไลน์จากแท็บ Meet (เลือกแท็บแล้วติ๊ก "แชร์เสียงในแท็บ") ผสมกับไมค์
    if ($('#auTab').checked && !$('#auTabL').hidden) {
      try {
        tab = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include' });
        tab.getVideoTracks().forEach(t => t.stop());
        if (!tab.getAudioTracks().length) { tab = null; showStatus('ไม่ได้เสียงจากแท็บ (ตอนเลือกแท็บต้องติ๊ก "แชร์เสียงในแท็บ") อัดเฉพาะไมค์ต่อ'); }
      } catch (e) { tab = null; showStatus('ไม่ได้เลือกแท็บ อัดเฉพาะไมค์'); }
      if (tab) {
        ac = new (window.AudioContext || window.webkitAudioContext)();
        const dst = ac.createMediaStreamDestination();
        ac.createMediaStreamSource(stream).connect(dst);
        ac.createMediaStreamSource(tab).connect(dst);
        out = dst.stream;
      }
    }
    const safari = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1) || /^((?!chrome|chromium|android|crios|edg).)*safari/i.test(navigator.userAgent), kinds = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
    const mime = (safari ? ['audio/mp4', ...kinds] : kinds).find(t => MediaRecorder.isTypeSupported(t)) || '';
    const off = () => { stream.getTracks().forEach(t => t.stop()); if (tab) tab.getTracks().forEach(t => t.stop()); if (ac) ac.close().catch(() => {}); };
    let mr;
    try { mr = new MediaRecorder(out, mime ? { mimeType: mime, audioBitsPerSecond: 96000 } : undefined); } catch (e) { off(); return showStatus('เริ่มอัดไม่ได้: ' + e.message); }
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}   // ขอไม่ให้เบราว์เซอร์ลบเสียงที่ยังไม่ได้อัป
    const type = mr.mimeType || mime || 'audio/webm';
    const now = new Date();
    const r = { id: 'au' + now.getTime().toString(36), mid: mId, mime: type, at: now.toISOString(), status: 'rec', size: 0, dur: 0, marks: [],
      name: baseName() + ' ' + now.toTimeString().slice(0, 5).replace(':', '.') + extOf(type) };
    rec = { mr, stream, tab, ac, id: r.id, mid: mId, t0: Date.now(), acc: 0, paused: false, n: 0, r, saved: Date.now(), got: Date.now() };
    const me = rec; mem[r.id] = []; r.beat = Date.now();
    putRec(r).catch(() => {});   // เขียนไม่ได้ก็อัดต่อ เสียงอยู่ในหน่วยความจำ แล้วเตือน
    pend.push(r);
    if (!m.audio) m.audio = [];
    mr.ondataavailable = async e => {
      if (!e.data || !e.data.size) return;
      r.size += e.data.size; me.got = Date.now();
      mem[r.id].push({ n: me.n++, blob: e.data }); await flush(me);
    };
    mr.onstop = async () => {
      setTimeout(async () => {   // รอท่อนสุดท้ายลง IndexedDB
        r.dur = elapsed(true); r.status = 'ready';
        await putRec(r).catch(() => {});
        off();
        clearInterval(rec && rec.timer);
        try { rec && rec.wake && rec.wake.release(); } catch (e) {}
        try { rec && rec.lv && rec.lv.close(); } catch (e) {}
        await flush(me);
        rec = null;
        $('#auRec').hidden = true;
        render();
        toast('🎙 อัดเสร็จ ' + fmtDur(r.dur) + ' กำลังอัปขึ้น Drive');
        upload(r);
      }, 400);
    };
    try { mr.start(10000); } catch (e) { off(); rec = null; delete mem[r.id]; pend = pend.filter(x => x.id !== r.id); delRec(r.id).catch(() => {}); render(); return showStatus('เริ่มอัดไม่ได้: ' + e.message); }
    mDirty(true);   // มีบันทึกรองรับเสียงเสมอ แม้แอปล้มก่อนกดหยุด
    watch(out, stream);
    try { rec.wake = await navigator.wakeLock.request('screen'); } catch (e) { me.dim = true; }
    $('#auRec').hidden = false; $('#auPause').textContent = '⏸ พัก'; $('#auNote').textContent = 'กำลังอัด';
    rec.timer = setInterval(tick, 500); tick();
    render();
    $('#mAud').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  /** วัดระดับเสียงระหว่างอัด: เบาไป แตก หรือไมค์ไม่ส่งเสียง = เตือนทันที ไม่ต้องรอมารู้ตอนถอด */
  /** เขียนท่อนที่ค้างลงเครื่อง สำเร็จแล้วค่อยปล่อยจากหน่วยความจำ */
  async function flush(me) {
    const run = async () => {   // ทีละรอบเสมอ และเอาออกเฉพาะท่อนที่เขียนสำเร็จจริง
      const L = mem[me.id] || [];
      try { while (L.length) { const x = L[0]; await putPart(me.id, x.n, x.blob); if (L[0] === x) L.shift(); } me.r.beat = Date.now(); await putRec(Object.assign({}, me.r, rec === me ? { dur: elapsed() } : {})); me.saved = Date.now(); }
      catch (err) { console.warn(err); }
    };
    const p = me.flushing = (me.flushing || Promise.resolve()).then(run); await p; if (me.flushing === p) me.flushing = null;
  }
  /** ทุกครึ่งวินาที: เก็บลงเครื่องไม่ได้ หรือไม่มีเสียงใหม่เข้ามา = เตือนแดงค้างไว้ */
  function guard() {
    const me = rec, now = Date.now(); if (!me) return;
    if (me.paused) { me.got = me.saved = now; return; }
    if ((mem[me.id] || []).length && !me.flushing && now - (me.retry || 0) > 5000) { me.retry = now; flush(me); }
    const bad = now - me.got > 25000 ? 'ไม่มีเสียงใหม่เข้ามา กดหยุดแล้วอัดใหม่' : now - me.saved > 25000 ? 'เก็บเสียงลงเครื่องไม่ได้ ห้ามปิดแอป กดหยุดเพื่ออัปขึ้น Drive ตอนนี้' : '';
    if (bad && me.bad !== bad) beep();
    me.bad = bad; $('#auRec').classList.toggle('bad', !!bad); if (bad) warn('', bad);
    $('#auNote').textContent = bad ? '⚠️ เสียงอาจไม่ถูกเก็บ' : 'กำลังอัด' + (me.n && !(mem[me.id] || []).length ? ' · เก็บแล้ว' : '') + (me.dim ? ' · จออาจดับเอง แตะจอเป็นระยะ' : '');
  }
  const WARN = { dead: 'ไมค์ไม่ส่งเสียงเลย ตรวจไมค์หรือหยุดแล้วอัดใหม่', quiet: 'เสียงเบามาก ขยับเครื่องเข้าใกล้คนพูด', clip: 'เสียงดังจนแตก ขยับเครื่องออกห่างอีกนิด' };
  function warn(k, msg) {
    const el = $('#auWarn'); msg = msg || WARN[k] || '';
    if (el.textContent === msg && el.hidden === !msg) return;
    if (rec && rec.bad && msg !== rec.bad) return;   // เตือนเรื่องเสียงไม่ถูกเก็บสำคัญกว่า
    el.textContent = msg; el.hidden = !msg;
    if (msg && navigator.vibrate) navigator.vibrate(200);
  }
  function watch(out, stream) {
    warn(''); $('#auMarkN').textContent = 'กดตอนมีเรื่องสำคัญ จะได้หาเจอเร็ว';
    stream.getAudioTracks().forEach(t => { t.onmute = () => { beep(); warn('', 'ไมค์ถูกโปรแกรมอื่นหรือสายเรียกเข้าดึงไปใช้ ช่วงนี้ไม่มีเสียง'); }; t.onunmute = () => warn(''); t.onended = () => { if (rec) { stop(); beep(); showStatus('ไมค์ถูกตัด เก็บเสียงที่อัดได้แล้ว กด 🔴 อัดเสียง เพื่ออัดต่อเป็นไฟล์ใหม่'); } }; });
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(), an = ctx.createAnalyser(), mt = MREC.meter();
      an.fftSize = 2048; ctx.createMediaStreamSource(out).connect(an);
      const buf = new Float32Array(an.fftSize); rec.lv = ctx;
      const me = rec, iv = setInterval(() => {   // ถี่พอให้หน้าต่าง 2048 จุดไม่ข้ามเสียงสั้นๆ
        if (rec !== me) return clearInterval(iv);
        if (rec.paused || ctx.state !== 'running') { mt.reset(); $('#auLv').firstElementChild.style.width = '0'; if (ctx.state !== 'running' && ctx.state !== 'closed') { ctx.resume().catch(() => {}); me.deaf = me.deaf || Date.now(); if (!me.paused && Date.now() - me.deaf > 5000) warn('', 'วัดระดับเสียงไม่ได้ แต่ยังอัดอยู่ แตะจอหนึ่งครั้งเพื่อลองใหม่'); } return; }
        me.deaf = 0;
        an.getFloatTimeDomainData(buf);
        let sum = 0, pk = 0; for (const v of buf) { sum += v * v; if (Math.abs(v) > pk) pk = Math.abs(v); }
        const rms = Math.sqrt(sum / buf.length);
        $('#auLv').firstElementChild.style.width = Math.round(Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 60) / 50)) * 100) + '%';
        if (!stream.getAudioTracks().some(t => t.muted)) warn(mt.push(rms, pk, Date.now()));
      }, 60);
    } catch (e) { $('#auLv').hidden = true; }   // วัดไม่ได้ = อัดต่อได้ตามปกติ
  }
  $('#auRec').addEventListener('click', e => {
    const b = e.target.closest('[data-mark]'); if (!b || !rec) return;
    const k = b.dataset.mark, t = elapsed();
    rec.r.marks.push({ t, k }); putRec(Object.assign({}, rec.r, { dur: t })).catch(() => {});
    $('#auMarkN').textContent = `${MREC.MARK[k][0]} ปักที่ ${MREC.short(t)} แล้ว (รวม ${rec.r.marks.length})`;
    if (navigator.vibrate) navigator.vibrate(30);
  });

  /** รายชื่อไมค์ (ชื่อจะขึ้นหลังอนุญาตไมค์แล้ว) · มีไมค์เดียว = ซ่อนช่องเลือก */
  async function listMics() {
    try {
      const mics = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications');
      const cur = LS.get('auMic', '');
      $('#auMic').innerHTML = '<option value="">ไมค์หลักของเครื่อง</option>' + mics.filter(d => d.deviceId !== 'default').map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === cur ? ' selected' : ''}>${esc(d.label || 'ไมค์ ' + (i + 1))}</option>`).join('');
      $('#auMicL').hidden = mics.filter(d => d.deviceId !== 'default').length < 2;
    } catch (e) {}
  }
  function elapsed(final) {
    if (!rec) return 0;
    const s = (rec.acc + (rec.paused ? 0 : Date.now() - rec.t0)) / 1000;
    if (final) rec.acc += rec.paused ? 0 : Date.now() - rec.t0, rec.t0 = Date.now();
    return Math.round(s);
  }
  function tick() { if (rec) { $('#auTime').textContent = fmtDur(elapsed()); guard(); } }
  function pause() {
    if (!rec) return;
    if (rec.paused) { rec.mr.resume(); rec.t0 = Date.now(); rec.paused = false; }
    else { rec.mr.pause(); rec.acc += Date.now() - rec.t0; rec.paused = true; }
    $('#auPause').textContent = rec.paused ? '▶ อัดต่อ' : '⏸ พัก';
    $('#auNote').textContent = rec.paused ? 'พักอยู่' : 'กำลังอัด';
    $('#auRec').classList.toggle('paused', rec.paused);
  }
  function stop() { if (rec && rec.mr.state !== 'inactive') { $('#auNote').textContent = 'กำลังเก็บ…'; rec.mr.stop(); } }
  window.mAudioStop = stop;
  // กลับมาที่แอปแล้วไมค์ถูกตัด (เช่น iPhone ล็อกจอ) → เก็บที่อัดได้ไว้ก่อน
  document.addEventListener('visibilitychange', async () => {
    if (!rec) return;
    if (document.visibilityState === 'visible') {
      if (rec.stream.getAudioTracks().some(t => t.readyState === 'ended')) { stop(); beep(); showStatus('ไมค์ถูกปิดตอนออกจากแอป เก็บเสียงที่อัดได้แล้ว กด 🔴 อัดเสียง เพื่ออัดต่อเป็นไฟล์ใหม่'); }
      else if (!rec.wake || rec.wake.released) { try { rec.wake = await navigator.wakeLock.request('screen'); rec.dim = false; } catch (e) { rec.dim = true; } }
    }
  });
  window.addEventListener('beforeunload', e => { if (rec) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- อัปขึ้น Drive ทีละท่อน ---------- */
  const note = p => putRec(stripFile(p)).catch(() => {});   // จดความคืบหน้าไม่ได้ ต้องไม่ทำให้การอัปล้ม
  async function upload(p) {
    if (busy[p.id] || p.status === 'rec') return;
    busy[p.id] = true; p.err = ''; render();
    try {
      let blob;
      if (files[p.id]) blob = files[p.id];
      else {
        const have = await getParts(p.id).catch(() => []), extra = (mem[p.id] || []).filter(x => !have.some(y => y.n === x.n)), parts = have.concat(extra);
        if (!parts.length) throw new Error('ไม่พบเสียงในเครื่องแล้ว');
        blob = new Blob(parts.sort((a, b) => a.n - b.n).map(x => x.blob), { type: p.mime });
      }
      p.size = blob.size;
      if (!p.session) { p.session = (await api('audio_start', { name: p.name, mime: p.mime, size: p.size })).session; p.offset = 0; if (!files[p.id]) await note(p); }
      let file = null, fails = 0, restarts = 0;
      while (!file) {
        try {
          const part = blob.slice(p.offset || 0, Math.min(p.size, (p.offset || 0) + CHUNK));
          const r = await api('audio_chunk', { session: p.session, offset: p.offset || 0, total: p.size, mime: p.mime, data: await b64(part) });
          if (r.done) file = r.file; else p.offset = r.next;
          fails = 0;
          if (!files[p.id]) await note(p);
          render();
        } catch (err) {
          if (/หมดอายุ/.test(err.message)) {
            // ลิงก์อัปของ Drive หมดอายุ (เช่น ปิดเครื่อง/ปิดแอปค้างไว้นาน) → ขอลิงก์ใหม่แล้วอัปตั้งแต่ต้องเอง เสียงยังอยู่ในเครื่อง
            if (++restarts > 2) { p.session = ''; p.offset = 0; throw err; }
            p.session = (await api('audio_start', { name: p.name, mime: p.mime, size: p.size })).session; p.offset = 0; fails = 0;
            if (!files[p.id]) await note(p);
            render(); continue;
          }
          if (++fails > 3) throw err;
          await new Promise(ok => setTimeout(ok, 1500 * fails));
          try { const q = await api('audio_chunk', { session: p.session, total: p.size, probe: 1 }); if (q.done) file = q.file; else p.offset = q.next; } catch (e) {}
        }
      }
      attach(p.mid, { id: file.id, name: p.name, url: file.url, mime: p.mime, size: file.size || p.size, dur: p.dur || 0, at: p.at, rec: p.id.startsWith('au') ? 1 : 0, marks: p.marks || [] });
      if (files[p.id]) await delRec(p.id).catch(() => {});
      else if ((mem[p.id] || []).length) await delRec(p.id).catch(() => {});   // ในเครื่องมีไม่ครบ ไม่เก็บไว้ฟัง ใช้จาก Drive
      else await putRec(Object.assign(stripFile(p), { status: 'kept', drive: file.id, keptAt: Date.now(), session: '' })).catch(() => {});
      delete files[p.id]; delete mem[p.id];
      pend = pend.filter(x => x.id !== p.id);
      toast('🎙 อัปเสียงขึ้น Drive แล้ว');
    } catch (err) {
      p.err = 'อัปไม่สำเร็จ: ' + err.message + (navigator.onLine ? '' : ' (ไม่มีเน็ต)');
      if (!files[p.id]) await note(p);
      setTimeout(() => { if (pend.includes(p) && !busy[p.id]) upload(p); }, 60000);   // ลองใหม่เองทุกนาที
    } finally { delete busy[p.id]; render(); }
  }
  const stripFile = p => { const o = Object.assign({}, p); delete o.err; return o; };

  /** ใส่ไฟล์ที่อัปเสร็จเข้าบันทึก (บันทึกที่เปิดอยู่ หรือบันทึกอื่นถ้าปิดไปแล้ว) */
  function attach(mid, a) {
    if (m && mId === mid) {
      if (!Array.isArray(m.audio)) m.audio = [];
      m.audio.push(a); render(); mDirty(true);
      if (m.audio.length > 1) return toast('มีเสียงหลายไฟล์แล้ว ถ้าเป็นประชุมเดียวกัน กด "รวมและเทียบ"');
      if ($('#auAuto').checked) sendTibd(a, true).catch(err => showStatus('ส่งถอดเสียงไม่สำเร็จ: ' + err.message + ' · กด 🎧 ถอดเสียง ได้'));
      return;
    }
    const d = drafts()[mid];
    if (d) { d.data.audio = (d.data.audio || []).concat(a); const all = drafts(); all[mid] = d; LS.set('meetDrafts', all); }
    const o = items.find(x => x.id === mid);
    const data = d ? d.data : o ? Object.assign({}, o.data || {}, { audio: ((o.data || {}).audio || []).concat(a) })
      : { type: 'meet', title: a.name.replace(/\.[a-z0-9]+$/i, ''), when: '', place: '', people: [], sections: [], todos: [], asks: [], decs: [], audio: [a] };   // บันทึกหายไปแล้ว: สร้างให้ เสียงต้องหาเจอ
    upsert(Object.assign({}, o || { id: mid, kind: 'meet', created: new Date().toISOString().slice(0, 19), title: data.title }, { data }));
    if ($('#auAuto').checked && data.audio.length === 1) order([a], { note: mid, title: data.title || a.name }).then(() => api('inbox_save', { item: { id: mid, kind: 'meet', data, text: meetText(data) } })).then(r => upsert(r.item)).catch(e => console.warn(e));
    api('inbox_save', { item: { id: mid, kind: 'meet', data, text: meetText(data) } }).then(r => { upsert(Object.assign(r.item, { _pending: false })); if (d) dropDraft(mid); }).catch(() => {});
  }

  async function addFile() {
    for (const f of await pickFiles(true, AUDIO_ACCEPT)) addOne(f);
  }
  let seq = 0;
  function addOne(f) {
    if (!/^(audio|video)\//.test(f.type) && !/\.(m4a|mp3|wav|aac|ogg|opus|amr|3gp|wma|flac|webm|mp4)$/i.test(f.name)) return showStatus('ไฟล์นี้ไม่ใช่ไฟล์เสียง');
    const id = 'af' + Date.now().toString(36) + (seq++).toString(36);
    const mime = f.type || ({ m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', amr: 'audio/amr', flac: 'audio/flac' }[(f.name.split('.').pop() || '').toLowerCase()] || 'audio/mpeg');
    const p = { id, mid: mId, name: f.name, mime, size: f.size, dur: 0, at: new Date().toISOString(), status: 'ready', offset: 0 };
    files[id] = f; pend.push(p); render();
    // ความยาวเสียง (ถ้าเบราว์เซอร์อ่านได้)
    try { const el = new Audio(); el.preload = 'metadata'; el.src = URL.createObjectURL(f); el.onloadedmetadata = () => { if (isFinite(el.duration)) { p.dur = Math.round(el.duration); render(); } URL.revokeObjectURL(el.src); }; } catch (e) {}
    upload(p);
  }

  /* ---------- ปุ่ม ---------- */
  $('#auStart').addEventListener('click', start);
  $('#auPause').addEventListener('click', pause);
  $('#auStop').addEventListener('click', stop);
  $('#auFile').addEventListener('click', addFile);
  $('#mMic').addEventListener('click', () => rec ? stop() : start());
  $('#auSet').addEventListener('click', async e => {
    const b = e.target.closest('[data-au]'); if (!b) return;
    if (b.dataset.au === 'settx') return window.mTxOpen && mTxOpen(Object.assign(m.mics, { id: 'mics', dur: 0 }));
    if (pend.some(p => p.mid === mId)) return toast('รอไฟล์เสียงอัปขึ้นให้ครบก่อน');
    if (m.mics && m.mics.tx && !confirm('รวมใหม่แล้วที่แก้ไว้ในผลถอดรวมชุดเดิมจะไม่ตามมา ทำต่อไหม?')) return;
    const L = m.audio.slice(0, 6), note = m;
    if (m.audio.length > 6) toast('รวมได้ครั้งละไม่เกิน 6 ไฟล์ ใช้ 6 ไฟล์แรก');
    b.disabled = true; b.textContent = 'กำลังส่ง…';
    try {
      // เวลาเริ่มเชื่อได้เฉพาะไฟล์ที่อัดในแอป ไฟล์ที่อัปมารู้แค่เวลาอัป
      const r = await api('audio_set', { note: mId, title: m.title || baseName(), old: L.map(a => (a.tibd || {}).name || ''), name: baseName(), files: L.map(a => ({ id: a.id, name: a.name, copy: (a.tibd || {}).id || '', start: a.rec ? Date.parse(a.at) / 1000 : null })) });
      note.mics = { ids: L.map(a => a.id), name: r.name, tibd: { name: r.name, at: r.at } };
      L.forEach((a, i) => { a.tibd = Object.assign({}, a.tibd || { id: r.files[i].id, name: r.files[i].name, at: r.at }, { set: 1 }); });
      if (m === note) { render(); mDirty(true); toast('ส่งแล้ว ถอดเสร็จกด 📝 ผลถอดรวม'); }
    } catch (err) { showStatus('รวมไฟล์ไม่สำเร็จ: ' + err.message); render(); }
  });
  $('#auList').addEventListener('click', async e => {
    const b = e.target.closest('[data-au]');
    if (!b) return;
    const act = b.dataset.au;
    if (act === 'up') { const p = pend.find(x => x.id === b.dataset.id); if (p) upload(p); return; }
    if (act === 'drop') {
      const p = pend.find(x => x.id === b.dataset.id);
      if (!p || !confirm('ทิ้งเสียง "' + p.name + '" ที่ยังไม่ได้อัป? ทิ้งแล้วเอาคืนไม่ได้')) return;
      delete files[p.id]; pend = pend.filter(x => x.id !== p.id); await delRec(p.id).catch(() => {}); render(); return;
    }
    const i = +b.dataset.i, a = m.audio[i];
    if (!a) return;
    if (act === 'tx') return window.mTxOpen && mTxOpen(a);
    if (act === 'rm') {
      if (!confirm('เอาเสียง "' + a.name + '" ออกจากบันทึก? ไฟล์ใน Drive จะย้ายไปถังขยะ (กู้คืนได้ใน 30 วัน)' + (a.tibd ? '\nสำเนาและผลถอดในโฟลเดอร์ของระบบถอดเสียงยังอยู่ ลบเองใน Drive ถ้าไม่ต้องการ' : ''))) return;
      m.gone = [...new Set([...(m.gone || []), a.id])].slice(-50); m.audio.splice(i, 1); render(); mDirty(true);
      api('audio_rm', { id: a.id }).catch(err => showStatus('ย้ายไฟล์ไปถังขยะไม่สำเร็จ: ' + err.message));
    }
    if (act === 'tibd') {
      if (!confirm('ส่งสำเนา "' + a.name + '" เข้าโฟลเดอร์ไฟล์เสียงประชุมของระบบถอดเสียง TIBD?\nคอมที่เปิดระบบถอดเสียงอัตโนมัติไว้จะถอดให้เอง (ข้อมูลไม่ออกนอกระบบ ถอดด้วยโมเดลในเครื่อง)')) return;
      b.disabled = true; b.textContent = '🎧 กำลังส่ง…';
      try { await sendTibd(a); }
      catch (err) { b.disabled = false; b.textContent = '🎧 ถอดเสียง'; showStatus('ส่งไม่สำเร็จ: ' + err.message); }
    }
  });
  /** ใบสั่งถอดหนึ่งไฟล์: ชื่อผลไม่ซ้ำใคร แอปกับคอมใช้ชื่อเดียวกันเสมอ */
  async function order(L, o) {
    const a = L[0], r = await api('audio_set', Object.assign({ name: a.name.replace(/\.[a-z0-9]{2,5}$/i, ''), files: [{ id: a.id, name: a.name, copy: (a.tibd || {}).id || '', start: null }] }, o));
    a.tibd = { id: r.files[0].id, name: r.name, at: r.at }; return r;
  }
  /** ส่งสำเนาเข้าโฟลเดอร์ไฟล์เสียงของระบบถอดเสียง TIBD → คอมที่รัน tibd-autotx ถอดให้เองแล้ววาง transcript ข้างกัน */
  async function sendTibd(a, quiet) {
    const r = await order([a], { note: mId, title: m.title || a.name });
    render(); mDirty(true);
    if (quiet) toast('🎧 ส่งถอดเสียงแล้ว · ถอดเสร็จแล้วกด 📝 ผลถอด อ่านได้ในแอป');
    else copyText('ถอดเสียงไฟล์ "' + r.files[0].name + '" ในโฟลเดอร์ไฟล์เสียงประชุม แล้วทำรายงานเข้า "1 รอยืนยัน"', '🎧 ส่งแล้ว · ถ้าคอมถอดเสียงไม่ได้เปิดอยู่ วางข้อความที่คัดลอกไว้สั่ง Claude ได้');
  }

  /** เสียงของไฟล์นี้ไว้ฟังคู่กับผลถอด: เครื่องที่อัดเองมีอยู่แล้ว · เครื่องอื่นโหลดจาก Drive ทีละท่อนแล้วจำไว้ 7 วัน */
  window.mAudioBlob = async (a, onPct, alive = () => true) => {
    const hit = (await getRecs().catch(() => [])).find(r => r.status === 'kept' && r.drive === a.id);
    if (hit) { const L = await getParts(hit.id); if (L.length) return new Blob(L.sort((x, y) => x.n - y.n).map(x => x.blob), { type: a.mime || hit.mime }); }
    // โหลดพร้อมกันทีละ 4 ท่อน (Apps Script ตอบท่อนละหลายวินาที โหลดทีละท่อนไฟล์ 40 นาทีใช้เกินนาที)
    const out = [], STEP = 4 * 1024 * 1024, get = async k => {
      for (let n = 0; ; n++) try {
        const r = await api('audio_part', { id: a.id, offset: k * STEP });
        const bin = atob(r.data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        out[k] = new Blob([u]); return r.total;
      } catch (e) { if (n >= 2 || !alive()) throw e; await new Promise(ok => setTimeout(ok, 1500)); }
    };
    let next = 0, done = 0, count = 1;
    if (a.size) count = Math.ceil(a.size / STEP); else { count = Math.ceil(await get(0) / STEP); next = done = 1; }
    let total = a.size || 0;
    await Promise.all(Array.from({ length: Math.min(4, count) }, async () => { while (next < count && alive()) { const k = next++; total = await get(k); done++; onPct && onPct(Math.round(done / count * 100)); } }));
    if (!alive() || done < count) return null;
    const id = 'dl' + a.id;
    try { for (let n = 0; n < out.length; n++) await putPart(id, n, out[n]); await putRec({ id, mid: '', status: 'kept', drive: a.id, keptAt: Date.now(), mime: a.mime, size: total }); } catch (e) { delRec(id).catch(() => {}); }
    return new Blob(out, { type: a.mime });
  };
  window.mAudioRender = () => { render(); mRenderSum(); mRenderArc(); };

  /* ---------- ตัวเลือกการอัด (จำไว้ในเครื่อง) ---------- */
  const desktop = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && matchMedia('(pointer: fine)').matches;
  $('#auTabL').hidden = !desktop;
  $('#auTab').checked = LS.get('auTab', false);
  $('#auAuto').checked = LS.get('auAuto', true);
  $('#auTab').addEventListener('change', e => LS.set('auTab', e.target.checked));
  $('#auAuto').addEventListener('change', e => LS.set('auAuto', e.target.checked));
  $('#auMic').addEventListener('change', e => LS.set('auMic', e.target.value));
  // อนุญาตไมค์ไว้แล้ว = โชว์รายชื่อไมค์ได้เลยโดยไม่ต้องเปิดไมค์
  if (navigator.permissions) navigator.permissions.query({ name: 'microphone' }).then(s => { if (s.state === 'granted') listMics(); }).catch(() => {});
  window.addEventListener('online', () => pend.filter(p => p.status === 'ready' && !busy[p.id] && p.err).forEach(upload));
  // เปิดแอปกลับมา (เช่น เปิดเครื่องใหม่) → อัปที่ค้าง/ไม่สำเร็จต่อเอง
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine) pend.filter(p => p.status === 'ready' && !busy[p.id] && p.err).forEach(upload); });
})();
