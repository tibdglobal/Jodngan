/* จดครบ — 📝 ผลถอดเสียงในบันทึกประชุม (โหลดหลัง iaudio.js · ใช้ MREC จาก mrec.js และ m, api, mRenderList, mDirty, toast, showStatus)
 * อ่านผลถอด + แตะเวลาเพื่อฟัง + แก้คำ + เก็บบรรทัดเป็นงาน/ข้อตกลง/คำถาม · ไม่ส่งข้อความหรือเสียงให้ AI */
(() => {
  const PICK = { todos: ['☐', 'งาน'], decs: ['✅', 'ตกลง'], asks: ['❓', 'คำถาม'] };
  document.body.insertAdjacentHTML('beforeend', `
<dialog id="txDlg" class="full" aria-labelledby="txName">
  <div class="m-wrap">
    <header class="m-top"><button type="button" id="txBack" class="m-back">‹ กลับ</button><span id="txState" class="m-state" role="status"></span><span class="spacer"></span><button type="button" id="txFix" class="mini">คำที่จำไว้</button></header>
    <div class="tx-head"><b id="txName"></b>
      <div class="tx-chips" id="txChips"></div>
      <input id="txFind" type="search" placeholder="ค้นในผลถอด" aria-label="ค้นในผลถอด" enterkeyhint="search"></div>
    <div class="m-body tx-body" id="txBody"></div>
    <div class="tx-ask" id="txAsk" hidden></div>
    <footer class="tx-play" id="txPlay">
      <audio id="txAu" preload="metadata"></audio>
      <button type="button" class="icon-btn" id="txGo" aria-label="เล่น">▶</button>
      <button type="button" class="mini" id="txRew" aria-label="ย้อน 5 วินาที">−5</button>
      <input type="range" id="txSeek" min="0" max="1" step="1" value="0" aria-label="ตำแหน่งเสียง">
      <small id="txTime">0:00</small>
      <button type="button" class="mini" id="txMic" hidden></button>
      <button type="button" class="mini" id="txRate" aria-label="ความเร็วเสียง">1x</button>
    </footer>
  </div>
</dialog>`);
  const au = $('#txAu');
  let T = [], mi = 0, urls = [], alts = {}, who = {}, tongue = {}, people = null, old = false, lastG = 0;   // T = เครื่องที่อัด [{a: ไฟล์, segs}] · mi = เครื่องที่ฟังอยู่ · เวลาในหน้านี้ทั้งหมดเป็นเวลากลาง
  let A = null, P = null, marks = {}, fixes = [], filter = 'all', cur = -1, edit = -1, url = '', loading = null, timer = 0, saving = null, dirty = false, ses = 0, poll = 0;

  const state = t => { $('#txState').textContent = t || ''; };
  const picked = l => ['todos', 'decs', 'asks'].filter(k => m[k].some(x => x.a === A.id && x.at === l.t && x.src === l.x));
  const soft = ['word', 'name'];   // ใบ้เฉยๆ ไม่นับเป็นจุดที่ต้องตรวจ
  const nameOf = k => ((A || {}).who || {})[k] || `คน ${+k + 1}`;
  const differ = l => (alts[l.t] || []).some(x => !x.same && soft.indexOf(x.kind) < 0) && !l.ok && !!MREC.flag(l);
  const match = (l, i) => (filter === 'all' || (filter === 'top' && tops.has(i)) || (filter === 'dif' && differ(l)) || (filter === 'chk' ? !!MREC.flag(l) : filter === 'mark' && !!marks[i])) && (!$('#txFind').value.trim() || l.x.toLowerCase().includes($('#txFind').value.trim().toLowerCase()));

  let tops = new Set();   // จุดสำคัญ 15 จุดแรกที่ต้องฟัง
  const held = l => ['todos', 'decs', 'asks'].some(k => m[k].some(x => x.a === A.id && x.at === l.t));   // เก็บเป็นงานหรือข้อตกลงแล้ว = สำคัญกว่า
  let heads = {};   // บรรทัดที่เริ่มเปลี่ยนคนพูด {ลำดับบรรทัด: หมายเลขคน}
  function setHeads() { heads = {}; let last = -1; P.lines.forEach((l, i) => { const k = who[l.t]; if (k >= 0 && k !== last) { heads[i] = k; last = k; } }); }
  function rowHtml(l, i) {
    const al = alts[l.t] || [], why = l => { const f = MREC.flag(l), d = al.filter(x => !x.same); if (!f) return ''; if (f === 'loop') return 'ถอดวนซ้ำ ควรฟังอีกครั้ง'; if (f === 'lang') return 'ไม่แน่ใจว่าพูดภาษาอะไร'; if (f === 'word') return 'สองโมเดลได้ยินบางคำไม่ตรงกัน'; if (f === 'fast') return 'ข้อความยาวเกินเวลาที่พูด อาจแต่งเพิ่ม'; if (f === 'odd') return 'มีคำที่โมเดลชอบแต่งเอง ฟังให้แน่ใจ'; if (f === 'diff') return 'สองโมเดลได้ยินไม่เหมือนกันเลย'; if (f === 'lost') return 'เครื่องฟังไม่ออก แตะเวลาเพื่อฟังเอง'; return d.length ? '' : al.length ? 'มีตัวเลข · ' + al.map(x => x.src).join(' และ ') + ' ได้ตรงกัน' : 'มีตัวเลข'; };
    const f = MREC.flag(l), mk = (marks[i] || []).map(k => MREC.MARK[k] ? MREC.MARK[k][0] : '').join(''), on = picked(l);
    const k = heads[i], hint = i === edit ? MREC.nameHints(l.x, (people || []).concat((m.people || []).map(p => p.name || p))) : [];
    return `<div class="tx-l${i === cur ? ' now' : ''}${f ? ' ' + f : ''}" data-i="${i}">
      ${k >= 0 ? `<button type="button" class="tx-who w${k % 6}" data-tx="who" data-k="${k}" aria-label="ตั้งชื่อ ${esc(nameOf(k))}">${esc(nameOf(k))}</button>` : ''}
      <button type="button" class="tx-t" data-tx="play" aria-label="ฟังที่ ${MREC.short(l.t)}">${MREC.short(l.t)}${mk ? `<i>${mk}</i>` : ''}</button>
      ${i === edit ? `<div class="tx-ed"><textarea rows="3" aria-label="แก้ข้อความ">${esc(l.x)}</textarea><div class="c-btns">
        ${al.filter(x => x.x !== l.x).map((x, n) => `<button type="button" class="tx-alt" data-tx="alt" data-n="${al.indexOf(x)}"><small>${esc(x.src)} ได้ยิน</small>${esc(x.x)}</button>`).join('')}
        ${hint.map(h => `<button type="button" class="mini" data-tx="hint" data-a="${esc(h.a)}" data-b="${esc(h.b)}">อาจเป็น “${esc(h.b)}”</button>`).join('')}
        <button type="button" class="mini tx-ok" data-tx="save">เก็บที่แก้</button><button type="button" class="mini" data-tx="cancel">ยกเลิก</button></div><div class="c-btns">
        ${Object.entries(PICK).map(([k, v]) => `<button type="button" class="mini${on.includes(k) ? ' on' : ''}" data-tx="pick" data-k="${k}"${on.includes(k) ? ' disabled' : ''}>${v[0]} ${on.includes(k) ? 'เก็บแล้ว' : v[1]}</button>`).join('')}</div></div>`
      : `<button type="button" class="tx-x" data-tx="edit">${esc(l.x)}${on.map(k => ` <span class="tx-tag">${PICK[k][0]}</span>`).join('')}${f && why(l) ? `<small>${esc(why(l))}</small>` : ''}${l.ok ? '' : al.filter(x => !x.same && (f ? x.kind !== 'name' : x.kind === 'word')).map(x => `<small class="tx-dif${x.kind === 'word' ? ' soft' : ''}">${esc(x.src)} ได้ยิน “${esc(x.x)}”</small>`).join('')}</button>${f ? `<button type="button" class="tx-okb" data-tx="okay" aria-label="ถูกแล้ว ${MREC.short(l.t)}" title="ถูกแล้ว">✓</button>` : ''}`}</div>`;
  }
  function renderAll() {
    if (!P) return;
    setHeads();
    const chk = P.lines.filter(l => MREC.flag(l)).length, mk = Object.keys(marks).length;
    const dif = P.lines.filter(differ).length; tops = new Set(MREC.top(P.lines, 15, held)); A.left = chk;
    $('#txChips').innerHTML = [['all', `ทั้งหมด ${P.lines.length}`], ...(chk > 15 || filter === 'top' ? [['top', `สำคัญ ${tops.size} จุดก่อน`]] : []), ['chk', `ต้องฟัง ${chk} จุด`], ...(dif || filter === 'dif' ? [['dif', `ได้ยินไม่ตรงกัน ${dif}`]] : []), ...(mk ? [['mark', `📌 ที่ปักไว้ ${mk}`]] : [])].map(([k, t]) => `<button type="button" class="chip${filter === k ? ' on' : ''}" data-f="${k}" aria-pressed="${filter === k}">${t}</button>`).join('');
    const h = P.lines.map((l, i) => match(l, i) ? rowHtml(l, i) : '').join('');
    const tip = LS.get('txTip', 0) ? '' : '<p class="tx-tip">แตะเวลาเพื่อฟังตรงนั้น · แตะข้อความเพื่อแก้หรือเก็บเป็นงาน <button type="button" class="mini" data-tx="tip">เข้าใจแล้ว</button></p>';
    const again = old && !A.redo ? '<p class="tx-tip">ผลนี้มาจากตัวถอดรุ่นก่อน รุ่นใหม่แยกไทยกับอังกฤษและบอกคนพูดได้ <button type="button" class="mini" data-tx="redo">ถอดใหม่</button></p>' : '';
    $('#txBody').innerHTML = h ? again + tip + h : rev() && !$('#txFind').value ? '<div class="tx-wait"><b>ตรวจครบทุกจุดแล้ว</b><p>กลับไปหน้าบันทึกเพื่อทำร่างรายงานได้เลย</p></div>' : '<div class="tx-wait"><p>ไม่เจอบรรทัดที่ตรง</p></div>';
  }
  const rev = () => filter === 'chk' || filter === 'dif' || filter === 'top';   // โหมดไล่ตรวจ
  const row = i => { const el = $('#txBody').querySelector(`.tx-l[data-i="${i}"]`); if (el) el.outerHTML = rowHtml(P.lines[i], i); };
  function setEdit(i) {
    const was = edit;
    if (was >= 0 && was !== i) { const ta = $('#txBody').querySelector('.tx-ed textarea'); if (ta) keep(was, ta.value); }   // ไปบรรทัดอื่นโดยไม่กดเก็บ = เก็บให้ ไม่ทิ้งที่พิมพ์
    edit = i; if (was >= 0) row(was);
    if (i >= 0) { row(i); const ta = $('#txBody').querySelector('.tx-ed textarea'); if (ta) { ta.focus({ preventScroll: true }); ta.closest('.tx-l').scrollIntoView({ block: 'nearest' }); } }
  }

  /* ---------- เปิด ---------- */
  function wait(html, again) { $('#txChips').innerHTML = ''; $('#txFind').hidden = true; $('#txPlay').hidden = true; $('#txBody').innerHTML = `<div class="tx-wait">${html}${again ? '<button type="button" class="mini" data-tx="again">⟳ ดูอีกครั้ง</button>' : ''}</div>`; }
  window.mTxOpen = a => {
    A = a; P = null; marks = {}; filter = 'all'; cur = edit = -1; dirty = false; ses++;
    $('#txName').textContent = a.name; $('#txFind').value = ''; $('#txAsk').hidden = true; $('#txFix').hidden = true;
    dropAudio(); if (!$('#txDlg').open) $('#txDlg').showModal();
    load();
  };
  async function load() {
    const my = ses, a = A, note = m; clearTimeout(poll); wait('<p>กำลังเปิดผลถอด…</p>');
    try {
      const [r, f] = await Promise.all([api('audio_tx', { name: a.tibd.name, at: a.tibd.at, edit: a.tx || '' }), api('tx_fixes', {}).catch(() => ({ fixes: [] }))]);
      if (my !== ses) return;
      if (r.state !== 'done') {
        const seen = r.seen ? new Date(r.seen) : null, ago = seen ? Math.round((Date.now() - seen) / 60000) : null;
        wait(r.state === 'run' ? `<b>กำลังถอดอยู่ ${r.pct}%</b><p>ปิดหน้านี้ได้ ถอดเสร็จแล้วค่อยกลับมาเปิด</p>${ago > 60 ? `<p>ความคืบหน้าล่าสุดเมื่อ ${ago >= 120 ? Math.round(ago / 60) + ' ชั่วโมง' : ago + ' นาที'}ก่อน คอมที่ถอดเสียงอาจหลับหรือปิดอยู่</p>` : ''}`
          : r.state === 'fail' ? `<b>ถอดไม่สำเร็จ</b><p>คอมลองครบแล้วยังไม่ได้ เสียงยังอยู่ครบ</p><p><small>${esc(r.msg)}</small></p><button type="button" class="mini tx-ok" data-tx="redo">ถอดใหม่</button>`
          : r.state === 'queue' ? `<b>รอคิวอยู่ ลำดับที่ ${r.n}</b><p>คอมที่ถอดเสียงกำลังทำไฟล์ก่อนหน้า</p>`
          : (r.lack || []).length ? `<b>คอมกำลังรอไฟล์เสียงมาให้ครบ</b><p>ยังขาด ${esc(r.lack.join(' และ '))}</p><p>ถ้ารอนานเกินครึ่งชั่วโมง ดูว่า Google Drive บนคอมยังซิงก์อยู่ไหม</p>`
          : `<b>ยังไม่เริ่มถอด</b><p>เปิดคอมที่ลงตัวถอดเสียงไว้ และเปิด Google Drive บนเครื่องนั้นด้วย</p>`, true);
        if (a.prev) $('#txBody').firstElementChild.insertAdjacentHTML('beforeend', '<button type="button" class="mini" data-tx="prev">ดูผลเดิมระหว่างรอ</button>');
        poll = setTimeout(() => { if (my === ses && $('#txDlg').open) load(); }, 60000);
        return;
      }
      const M = r.mics && Array.isArray(r.mics.tracks) ? r.mics : null, own = a.id === 'mics' ? a.ids.map(id => note.audio.find(x => x.id === id)) : [a];
      T = M && M.tracks.length === own.length ? M.tracks.map((t, i) => ({ a: own[i], segs: t.segs, matched: t.matched })) : [{ a: own[0], segs: [[0, 0, 1e7]], matched: true }];
      mi = M && T.length > 1 ? M.main || 0 : 0; if (!T[mi].a) mi = Math.max(0, T.findIndex(t => t.a));
      alts = {}; if (M) (M.alts || []).forEach(x => { (alts[x.t] = alts[x.t] || []).push(x); });
      old = !r.edited && !/อังกฤษ \d+%/.test(r.text.slice(0, 600)); who = {}; tongue = {}; if (M) { (M.spk || []).forEach(([t, k]) => { who[t] = k; }); (M.lang || []).forEach(([t, k]) => { tongue[t] = k; }); }
      if (new Set(Object.values(who).filter(k => k >= 0)).size < 2) who = {};   // คนเดียวพูด ไม่ต้องติดป้าย
      if (!people) { people = LS.get('txPeople', []); api('meet_names', {}).then(r => { people = r.people || []; LS.set('txPeople', people); }).catch(() => {}); }
      fixes = f.fixes || []; P = MREC.parse(r.text);
      if (!P.lines.length) { P = null; return wait('<b>ไม่มีข้อความในผลถอด</b><p>เสียงอาจเงียบหรือเบาเกินไป ลองเปิดฟังไฟล์ใน Drive</p>'); }
      if (!r.edited) P.lines = MREC.unloop(P.lines).map(l => Object.assign(l, { x: MREC.applyFixes(l.x, fixes) }));   // ฉบับแก้แล้วไม่แตะซ้ำ
      const ok = new Set(a.ok || []), hear = new Set((M || {}).hear || []), fast = new Set((M || {}).fast || []), NUM_ = l => /\d/.test(l.x) && !l.same, digits = x => (x.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(n => +n.replace(/,/g, '')).sort().join();   /* ผลรุ่นก่อนบอกว่าเลขตรงกันไว้หลวมไป เทียบใหม่ */ P.lines.forEach(l => { if (ok.has(l.t)) l.ok = 1; const al = alts[l.t] || [], nu = al.filter(x => !x.kind || x.kind === 'num'); l.q = al.some(x => x.kind === 'lang') ? 'lang' : al.some(x => x.kind === 'diff') ? 'diff' : ''; l.same = nu.length > 0 && nu.every(x => x.same && ((M || {}).ver >= 7 || digits(x.x) === digits(l.x))); if (!l.q && hear.has(l.t)) l.q = 'odd'; if (!l.q && fast.has(l.t)) l.q = 'fast'; if (!l.q && al.some(x => x.kind === 'word' && !x.same)) l.q = NUM_(l) ? '' : 'word'; });
      if (a.id === 'mics' || !a.dur) a.dur = P.dur;   // ไฟล์ที่อัปโหลดไม่มีความยาว ใช้จากผลถอด
      marks = MREC.markLines(P.lines, MREC.midMarks(T, T.map(t => (t.a || {}).marks || [])));
      const lost = T.filter(t => !t.matched).length; if (lost) state(`มี ${lost} ไฟล์ที่ไม่เจอช่วงซ้ำกัน วางต่อกันตามลำดับ`);
      $('#txFind').hidden = false; $('#txPlay').hidden = false; $('#txFix').hidden = false; state(''); micBtn();
      $('#txSeek').max = Math.max(1, T.length > 1 ? P.dur : a.dur || P.dur); $('#txTime').textContent = MREC.short(0);
      renderAll();
    } catch (e) { if (my === ses) wait(`<b>เปิดผลถอดไม่สำเร็จ</b><p>${esc(e.message)}</p>`, true); }
  }

  /* ---------- เสียง ---------- */
  function dropAudio() { au.pause(); au.removeAttribute('src'); au.load(); urls.forEach(u => u && URL.revokeObjectURL(u)); urls = []; url = ''; loading = null; lastG = 0; $('#txSeek').value = 0; }
  const covers = (i, g) => !!T[i].a && MREC.toFile(T[i].segs, g) !== null, midNow = () => MREC.toMid(T[mi].segs, au.currentTime);
  function micBtn() { $('#txMic').hidden = T.length < 2; $('#txMic').textContent = `เครื่อง ${mi + 1}`; $('#txMic').setAttribute('aria-label', `กำลังฟังเครื่อง ${mi + 1} จาก ${T.length} แตะเพื่อสลับ`); }
  function useMic(i) { if (i === mi) return; au.pause(); mi = i; url = ''; loading = null; micBtn(); }
  function ready() {
    if (url) return Promise.resolve(true);
    const my = ses;
    return loading || (loading = (async () => {
      const k = mi; if (!T[k].a) throw new Error('ไม่มีไฟล์เสียงนี้ในบันทึกแล้ว');
      if (!urls[k]) state('กำลังโหลดเสียง…');
      const b = urls[k] ? null : await mAudioBlob(T[k].a, p => { if (my === ses && k === mi) state(`กำลังโหลดเสียง ${p}%`); }, () => my === ses && k === mi);
      if (my !== ses || k !== mi || (!b && !urls[k])) return false;
      url = urls[k] = urls[k] || URL.createObjectURL(b); au.src = url; au.playbackRate = au.defaultPlaybackRate;
      await new Promise((ok, no) => { au.onloadedmetadata = ok; au.onerror = () => no(new Error('เครื่องนี้เล่นไฟล์เสียงแบบนี้ไม่ได้ เปิดฟังใน Drive แทน')); });
      // ไฟล์ที่อัดในเบราว์เซอร์ไม่มีความยาวในหัวไฟล์ ต้องเลื่อนไปท้ายหนึ่งครั้งถึงจะกระโดดได้
      if (!isFinite(au.duration)) await new Promise(ok => { const t = setTimeout(ok, 4000); au.ondurationchange = () => { if (isFinite(au.duration)) { clearTimeout(t); au.ondurationchange = null; ok(); } }; au.currentTime = 1e7; });
      if (my !== ses) return false;
      if (T.length < 2 && isFinite(au.duration)) $('#txSeek').max = Math.max(1, Math.ceil(au.duration));
      state(''); return true;
    })().catch(e => { if (my === ses) { state(''); showTx(e.message); if (url) URL.revokeObjectURL(url); urls[mi] = ''; url = ''; } return false; }).finally(() => { if (my === ses) loading = null; }));
  }
  const showTx = t => { state('⚠️ ' + t); };
  /** โหมดควรฟังซ้ำ: เล่นเฉพาะจุดนั้นแล้วหยุดเอง */
  let stopAt = 0;
  function playLine(i) { const n = P.lines[i + 1]; playAt(P.lines[i].t - (rev() ? 1 : 0)).then(() => { stopAt = rev() ? (n ? Math.min(n.t, P.lines[i].t + 20) + 1 : 0) : 0; }); }
  async function playAt(t) { stopAt = 0; if (!P) return;
    if (t != null) { t = Math.max(0, t); if (!covers(mi, t)) { const k = T.findIndex((x, i) => covers(i, t)); if (k >= 0) useMic(k); } }   // เครื่องนี้ไม่ได้อัดตอนนั้น = ใช้อีกเครื่อง
    const k = mi; if (!(await ready()) || k !== mi) return;
    if (t != null) { const f = MREC.toFile(T[mi].segs, t); au.currentTime = f === null ? Math.min(t, au.duration || t) : f; lastG = t; } try { await au.play(); } catch (e) { state('กด ▶ เพื่อเล่น'); } }
  au.addEventListener('play', () => { $('#txGo').textContent = '⏸'; $('#txGo').setAttribute('aria-label', 'หยุด'); });
  au.addEventListener('pause', () => { $('#txGo').textContent = '▶'; $('#txGo').setAttribute('aria-label', 'เล่น'); });
  // ไฟล์นี้จบก่อน แต่อีกเครื่องยังอัดต่อ = เล่นต่อจากอีกเครื่อง
  au.addEventListener('ended', () => { if (!P || T.length < 2 || stopAt) return; const g = lastG + 0.6, k = T.findIndex((x, i) => i !== mi && covers(i, g)); if (k >= 0) { useMic(k); playAt(g); } });
  au.addEventListener('timeupdate', () => {
    if (!P || !url) return;
    const g = midNow();
    if (!au.paused && T.length > 1 && g - lastG > 1.5) { const k = T.findIndex((x, i) => i !== mi && covers(i, lastG + 0.5)); if (k >= 0 && !covers(mi, lastG + 0.5)) { const to = lastG + 0.3; useMic(k); playAt(to); return; } }
    lastG = g;
    if (stopAt && g >= stopAt) { stopAt = 0; au.pause(); }
    if (document.activeElement !== $('#txSeek')) $('#txSeek').value = Math.floor(g);
    $('#txTime').textContent = MREC.short(g);
    const i = MREC.lineAt(P.lines, g); if (i === cur) return;
    const q = n => $('#txBody').querySelector(`.tx-l[data-i="${n}"]`), a = q(cur), b = q(i); cur = i;
    if (a) a.classList.remove('now');
    if (b) { b.classList.add('now'); if (!au.paused && edit < 0) b.scrollIntoView({ block: 'nearest' }); }
  });
  $('#txGo').addEventListener('click', () => { if (url && !au.paused) au.pause(); else playAt(url && au.src === url && au.readyState ? null : +$('#txSeek').value); });
  $('#txMic').addEventListener('click', () => {
    const g = url ? midNow() : +$('#txSeek').value, on = url && !au.paused, L = T.map((x, i) => (mi + 1 + i) % T.length).filter(i => i !== mi && covers(i, g));
    if (!L.length) return state('อีกเครื่องไม่ได้อัดช่วงนี้');
    useMic(L[0]); state(''); if (on) playAt(g); else $('#txSeek').value = Math.floor(g);
  });
  $('#txRew').addEventListener('click', () => playAt((url ? midNow() : +$('#txSeek').value) - 5));
  $('#txSeek').addEventListener('change', e => playAt(+e.target.value));
  $('#txRate').addEventListener('click', () => { const L = [1, 1.25, 1.5, 2, 0.75], r = L[(L.indexOf(au.playbackRate) + 1) % L.length]; au.defaultPlaybackRate = au.playbackRate = r; $('#txRate').textContent = r + 'x'; });

  /* ---------- แก้และเก็บ ---------- */
  function ok(l) { l.ok = 1; A.ok = [...new Set([...(A.ok || []), l.t])]; mDirty(); }
  function keep(i, v) {
    const l = P.lines[i], x = v.replace(/\s+/g, ' ').trim();
    if (!x) { state('ข้อความว่าง ไม่ได้เก็บ'); return false; }
    if (MREC.flag(l)) ok(l);                                  // กดเก็บ = ฟังแล้ว ไม่ต้องขึ้นเตือนอีก
    if (x === l.x) return true;
    const g = MREC.guessFix(l.x, x); Object.keys(PICK).forEach(k => m[k].forEach(p => { if (p.a === A.id && p.at === l.t && p.src === l.x) { if (p.t === l.x) p.t = x; p.src = x; mRenderList(k); } }));
    l.x = x; saveSoon(); if (g) ask(g); return true;
  }
  function pick(k, l, f) { m[k].push(Object.assign({ t: l.x, at: l.t, a: A.id, src: l.x }, f ? { f } : {})); mRenderList(k); mDirty(true); toast(`${PICK[k][0]} เก็บเป็น${PICK[k][1]}แล้ว`); state(`${PICK[k][0]} เก็บเป็น${PICK[k][1]}แล้ว`); }
  function ask(g) {
    const n = P.lines.filter(l => l.x.includes(g.a)).length, box = $('#txAsk');
    box.innerHTML = `<p>จำคำนี้ไว้ใช้ครั้งต่อไปไหม${n ? ` ในไฟล์นี้ยังมีอีก ${n} บรรทัด` : ''}</p><div class="tx-fx"><input id="fxA" value="${esc(g.a)}" aria-label="ได้ยินว่า"><span>เป็น</span><input id="fxB" value="${esc(g.b)}" aria-label="ที่ถูก"></div><div class="c-btns"><button type="button" class="mini tx-ok" data-fx="ok">${n ? 'จำและแก้ทั้งไฟล์' : 'จำไว้'}</button><button type="button" class="mini" data-fx="no">ไม่ต้อง</button></div>`;
    box.hidden = false;
  }
  function saveSoon() { dirty = true; state('ยังไม่ได้บันทึก'); clearTimeout(timer); timer = setTimeout(save, 2500); }
  async function save() {
    clearTimeout(timer); if (!dirty || !P) return; if (saving) { await saving; if (!dirty) return; }
    const a = A, my = ses, note = m; dirty = false; state('กำลังบันทึก…');
    saving = api('audio_tx_save', { id: a.tx || '', name: a.tibd.name, text: MREC.format(P) })
      .then(r => { if (a.tx !== r.id) { a.tx = r.id; if (m === note) mDirty(true); } if (my === ses && !dirty) state('✓ บันทึกแล้ว'); })
      .catch(e => { if (my === ses) { dirty = true; state('⚠️ บันทึกไม่สำเร็จ จะลองใหม่'); clearTimeout(timer); timer = setTimeout(save, 15000); } })
      .finally(() => { saving = null; });
    return saving;
  }
  $('#txBody').addEventListener('click', e => {
    const b = e.target.closest('[data-tx]'); if (!b) return;
    if (b.dataset.tx === 'again') return load();
    if (b.dataset.tx === 'redo') return redo(b);
    if (b.dataset.tx === 'prev') { const p = Object.assign({}, A, A.prev, { prev: null, redo: 1 }); return mTxOpen(p); }
    if (b.dataset.tx === 'tip') { LS.set('txTip', 1); b.closest('.tx-tip').remove(); return; }
    const i = +b.closest('.tx-l').dataset.i, l = P.lines[i], ta = $('#txBody').querySelector('.tx-ed textarea');
    if (b.dataset.tx === 'play') return playLine(i);
    if (b.dataset.tx === 'edit') return setEdit(i);
    if (b.dataset.tx === 'okay') { ok(l); return next(i); }
    if (b.dataset.tx === 'alt') { ta.value = alts[l.t][+b.dataset.n].x; ta.focus(); return; }
    if (b.dataset.tx === 'who') return askWho(+b.dataset.k);
    if (b.dataset.tx === 'hint') { ta.value = ta.value.replace(b.dataset.a, b.dataset.b); b.remove(); ta.focus(); return; }
    if (b.dataset.tx === 'cancel') { edit = -1; return row(i); }
    if (b.dataset.tx === 'pick') { const f0 = MREC.flag(l), x0 = l.x, had = l.ok; if (keep(i, ta.value)) { if (f0 && l.x === x0 && !had) { delete l.ok; A.ok = (A.ok || []).filter(t => t !== l.t); } pick(b.dataset.k, P.lines[i], l.x === x0 ? f0 : ''); edit = -1; row(i); } return; }
    if (b.dataset.tx === 'save' && keep(i, ta.value)) { edit = -1; next(i); }
  });
  /** ตรวจจุดนี้เสร็จ: โหมดควรฟังซ้ำ = เอาออกจากรายการ ถ้ากำลังฟังไล่อยู่ เล่นจุดถัดไปให้เลย */
  function next(i) {
    chips(); if (!rev()) return row(i);
    const el = $('#txBody').querySelector(`.tx-l[data-i="${i}"]`), nx = el && el.nextElementSibling;
    if (el) el.remove();
    if (!$('#txBody').querySelector('.tx-l')) { au.pause(); return renderAll(); }
    if (nx && nx.dataset.i && url) playLine(+nx.dataset.i);
  }
  function chips() { const q = k => $('#txChips').querySelector(`[data-f="${k}"]`); if (q('chk')) q('chk').textContent = `ต้องฟัง ${P.lines.filter(l => MREC.flag(l)).length} จุด`; if (q('dif')) q('dif').textContent = `ได้ยินไม่ตรงกัน ${P.lines.filter(differ).length}`; }
  $('#txChips').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; setEdit(-1); filter = b.dataset.f; renderAll(); $('#txBody').scrollTop = 0; if (rev()) { au.pause(); state(''); } });
  let ft = 0; $('#txFind').addEventListener('input', () => { clearTimeout(ft); ft = setTimeout(() => { if (P) { setEdit(-1); renderAll(); } }, 200); });
  $('#txAsk').addEventListener('click', async e => {
    const b = e.target.closest('[data-fx]'); if (!b) return;
    if (b.dataset.fx === 'no') { $('#txAsk').hidden = true; return; }
    if (b.dataset.fx === 'rm') { b.disabled = true; try { fixes = (await api('tx_fixes', { rm: b.dataset.a })).fixes; list(); } catch (err) { b.disabled = false; showTx(err.message); } return; }
    const a = $('#fxA').value.trim(), c = $('#fxB').value.trim();
    if (!MREC.okFix(a, c)) return showTx('จำได้เฉพาะคำยาว 3 ตัวขึ้นไป และไม่ใช่ตัวเลข');
    b.disabled = true;
    try {
      fixes = (await api('tx_fixes', { add: { a, b: c } })).fixes; let n = 0;
      setEdit(-1); P.lines.forEach(l => { const x = MREC.applyFixes(l.x, [{ a, b: c }]); if (x !== l.x) { l.x = x; n++; } });
      $('#txAsk').hidden = true; if (n) { renderAll(); saveSoon(); } state(n ? `จำแล้ว แก้เพิ่ม ${n} บรรทัด` : 'จำแล้ว');
    } catch (err) { b.disabled = false; showTx('จำคำไม่สำเร็จ: ' + err.message); }
  });
  /** ถอดไฟล์เดิมใหม่ด้วยตัวถอดรุ่นล่าสุด ผลเดิมยังอยู่ใน Drive */
  async function redo(b) {
    const a = A, note = m, my = ses, L = a.id === 'mics' ? a.ids.map(id => note.audio.find(x => x.id === id)).filter(Boolean) : [a];
    if (a.tx && !confirm('ถอดใหม่แล้วที่แก้ไว้ในผลเดิมจะไม่ตามมา ทำต่อไหม?')) return;
    b.disabled = true; b.textContent = 'กำลังส่ง…'; const was = JSON.parse(JSON.stringify({ tibd: a.tibd, tx: a.tx, ok: a.ok, who: a.who }));
    try {
      const r = await api('audio_set', { note: mId, title: note.title || a.name, old: a.tibd.name, name: String(a.tibd.name).replace(/( ถอดใหม่)?( \(\d+\))?(\.[a-z0-9]{2,5})?$/i, '') + ' ถอดใหม่', files: L.map(x => ({ id: x.id, name: x.name, copy: (x.tibd || {}).id || '', start: x.rec ? Date.parse(x.at) / 1000 : null })) });
      a.tibd = Object.assign({}, a.tibd, { name: r.name, at: r.at }); a.redo = 1; a.prev = was; delete a.tx; delete a.ok; delete a.who;
      if (m === note) mDirty(true); if (my === ses) load();
    } catch (e) { if (my === ses) { b.disabled = false; b.textContent = 'ถอดใหม่'; showTx('ส่งไม่สำเร็จ: ' + e.message); } }
  }
  /** ตั้งชื่อคนพูด: ระบบแยกได้แค่ว่าคนละคน ชื่อเจ้าของเป็นคนใส่ เก็บไว้กับบันทึกนี้เท่านั้น */
  function askWho(k) {
    const L = [...new Set((m.people || []).map(p => p.name || p).filter(x => typeof x === 'string' && x))].concat((people || []).filter(x => typeof x === 'string')).filter((x, i, a) => a.indexOf(x) === i).slice(0, 14), n = Object.values(who).filter(x => x === k).length;
    $('#txAsk').innerHTML = `<p><b>${esc(nameOf(k))}</b> พูด ${n} บรรทัด คนนี้คือใคร</p><input id="txWho" type="text" maxlength="40" value="${esc((A.who || {})[k] || '')}" placeholder="พิมพ์ชื่อ" aria-label="ชื่อคนพูด"><div class="c-btns">${L.map(x => `<button type="button" class="mini" data-who="${esc(x)}">${esc(x)}</button>`).join('')}</div><div class="c-btns"><button type="button" class="mini tx-ok" data-who="">เก็บชื่อ</button><button type="button" class="mini" data-fx="no">ปิด</button></div>`;
    $('#txAsk').hidden = false; $('#txAsk').dataset.k = k;
  }
  $('#txAsk').addEventListener('click', e => {
    const b = e.target.closest('[data-who]'); if (!b) return;
    const v = (b.dataset.who || $('#txWho').value).trim().slice(0, 40), k = $('#txAsk').dataset.k;
    const was = (A.who || {})[k]; A.who = Object.assign({}, A.who); if (v) A.who[k] = v; else delete A.who[k];
    // ชื่อที่ตั้งให้คนพูด = ผู้เข้าร่วม · แก้ชื่อ = แทนชื่อเดิม
    if (was && was !== v && !Object.values(A.who).includes(was) && (A.whoAdd || []).includes(was)) m.people = m.people.filter(p => p !== was);
    if (v && !m.people.includes(v)) { m.people.push(v); A.whoAdd = [...(A.whoAdd || []), v]; } mRenderPeople();
    $('#txAsk').hidden = true; const y = $('#txBody').scrollTop; setEdit(-1); renderAll(); $('#txBody').scrollTop = y; mDirty(true);
  });
  function list() { $('#txAsk').innerHTML = `<p>${fixes.length ? 'คำที่จำไว้ ใช้แก้ผลถอดครั้งต่อไปให้เอง' : 'ยังไม่มีคำที่จำไว้ แก้คำในผลถอดแล้วระบบจะถามให้จำ'}</p><div class="tx-fxl">${fixes.map(f => `<div><span>${esc(f.a)} → <b>${esc(f.b)}</b></span><button type="button" class="mini" data-fx="rm" data-a="${esc(f.a)}">เลิกจำ</button></div>`).join('')}</div><div class="c-btns"><button type="button" class="mini" data-fx="no">ปิด</button></div>`; $('#txAsk').hidden = false; }
  $('#txFix').addEventListener('click', () => { if ($('#txAsk').hidden) list(); else $('#txAsk').hidden = true; });

  // คอม: เว้นวรรค = เล่น/หยุด · ลูกศร = เลื่อน 5 วินาที
  $('#txDlg').addEventListener('keydown', e => {
    if (!P || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('#txGo').click(); }
    if (url && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); playAt(midNow() + (e.key === 'ArrowLeft' ? -5 : 5)); }
  });

  async function close() { if (P) setEdit(-1); au.pause(); if (dirty) await save(); if (dirty && !confirm('ที่แก้ยังบันทึกไม่ได้ (เน็ตอาจหลุด) ออกแล้วส่วนที่แก้ล่าสุดจะหาย ออกเลยไหม?')) return; dirty = false; ses++; clearTimeout(timer); clearTimeout(poll); dropAudio(); $('#txDlg').close(); }
  $('#txBack').addEventListener('click', close);
  $('#txDlg').addEventListener('cancel', e => { if (e.target !== $('#txDlg')) return; e.preventDefault(); e.stopPropagation(); if (edit >= 0) { const i = edit; edit = -1; row(i); } else close(); });

  /* ---------- ร่างรายงานโดยไม่ใช้ AI ---------- */
  $('#mArcGo').insertAdjacentHTML('beforebegin', '<button type="button" class="mini" id="mArcRule">📄 ร่างจากที่เก็บไว้ (ไม่ใช้ AI)</button>');
  /** วันเวลาเริ่ม: อัดในแอป = เวลาที่กดอัดจริง · ไฟล์อัปโหลด = ใช้ที่กรอกไว้แต่ให้ตรวจ */
  window.mRuleDraft = () => {
    const L = m.audio || [], rec = L.filter(x => x.rec && x.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0], used = [...m.todos, ...m.decs, ...m.asks].some(x => x.at != null);
    let n = m; if (rec) { const d = new Date(rec.at), p = x => String(x).padStart(2, '0'), day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; if (!m.when || m.when.slice(0, 10) === day) n = Object.assign({}, m, { when: `${day}T${p(d.getHours())}:${p(d.getMinutes())}` }); }
    m.arc = Object.assign({}, m.arc || {}, { rule: 1, minute: MREC.draft(n, { dur: m.mics && m.mics.dur ? m.mics.dur : L.length === 1 ? L[0].dur || 0 : 0, audio: used, guessStart: L.length > 0 && !rec }) });
  };
  /* ---------- ให้ Claude เขียนรายงานเต็ม (ข้อความถอดเสียงออกไปหา AI ภายนอก จึงต้องกดเองและยืนยันทุกครั้ง) ---------- */
  const done = () => (m.mics && m.mics.tibd ? [Object.assign({ id: 'mics' }, m.mics)] : (m.audio || []).filter(a => a.tibd));
  $('#mArcGo').insertAdjacentHTML('afterend', '<button type="button" class="mini" id="mArcAi" hidden>✍️ ให้ Claude เขียนรายงาน</button>');
  $('#mArcPrev').insertAdjacentHTML('beforebegin', '<div id="mArcHand" hidden></div>');
  const line = h => `อ่าน CLAUDE.md แล้วเขียนรายงานการประชุมจากไฟล์ ${h.name} ในโฟลเดอร์ "${h.folder}" ตามหัวข้อ "เขียนจากผลถอดที่ตรวจแล้ว"`;
  window.mArcExtra = () => {
    $('#mArcAi').hidden = !done().length; const h = (m.arc || {}).hand; $('#mArcAi').textContent = h ? '✍️ ส่งชุดข้อมูลใหม่' : '✍️ ให้ Claude เขียนรายงาน';
    $('#mArcHand').hidden = !h; if (h) $('#mArcHand').innerHTML = '<p class="hint">ชุดข้อมูลพร้อมแล้ว เปิด Claude ในโปรเจกต์รายงานการประชุมแล้ววางคำสั่งนี้ เขียนเสร็จจะไปรอที่หน้ายืนยันของคลัง</p><button type="button" class="mini" id="mHandCopy">คัดลอกคำสั่ง</button>';
  };
  $('#mArcHand').addEventListener('click', e => { if (e.target.id === 'mHandCopy') copyText(line(m.arc.hand), 'คัดลอกคำสั่งแล้ว วางใน Claude ได้เลย'); });
  $('#mArcAi').addEventListener('click', async () => {
    if (!String(m.title || '').trim()) { showStatus('ตั้งชื่อการประชุมก่อน'); $('#mTitle').focus(); return; }
    const L = done(), left = L.reduce((s, a) => s + (a.left || 0), 0), un = L.some(a => a.left === undefined);
    if (!confirm(`ข้อความถอดเสียงของประชุมนี้จะถูกส่งให้ Claude ซึ่งเป็น AI ภายนอก (ไม่ส่งไฟล์เสียง)\n${un ? 'ยังไม่ได้เปิดตรวจผลถอด' : left ? `ยังมีจุดที่ต้องฟังอีก ${left} จุด` : 'ตรวจครบทุกจุดแล้ว'}\n\nส่งไหม?`)) return;
    const b = $('#mArcAi'), note = m; b.disabled = true; b.textContent = 'กำลังเตรียม…';
    try {
      const cut = x => ({ text: x.t, at: x.at != null ? MREC.hms(x.at) : '', who: x.who || '', due: x.due || '', done: !!x.done, unsure: x.f || '' });
      const pack = { v: 1, made: new Date().toISOString(), title: m.title.trim(), when: m.when || '', place: m.place || '', type: m.type || 'meet', people: m.people, transcript: L.map(a => ({ name: a.tibd.name, at: a.tibd.at, tx: a.tx || '', speakers: a.who || {}, unresolved: a.left === undefined ? null : a.left, checked: (a.ok || []).map(t => MREC.hms(t)), dur: a.dur || 0 })),
        recordings: (m.audio || []).map(a => ({ name: a.name, start: a.rec ? a.at : '', dur: a.dur || 0 })), sections: m.sections.map(s => ({ name: s.name, at: s.at || '', end: s.end || '', who: s.who || '', rows: s.rows, notes: s.notes, brk: !!s.brk })),
        picks: { todos: m.todos.map(cut), decs: m.decs.map(cut), asks: m.asks.map(cut) }, app_draft: (m.arc || {}).fileId ? { fileId: m.arc.fileId, name: m.arc.name } : null };
      const r = await api('meet_handoff', { name: (m.when || '').slice(0, 10).replace(/-/g, '') + '-' + mId.slice(-6), pack });
      note.arc = Object.assign({}, note.arc || {}, { hand: { name: r.name, folder: r.folder, at: Date.now() } }); if (m === note) { mRenderArc(); mDirty(true); }
      toast('ชุดข้อมูลพร้อมแล้ว กดคัดลอกคำสั่งไปวางใน Claude');
    } catch (e) { showStatus('ส่งไม่สำเร็จ: ' + e.message); } finally { b.disabled = false; mArcExtra(); }
  });
  $('#mArcRule').addEventListener('click', () => {
    if (!m.todos.length && !m.decs.length && !m.sections.length && !m.asks.length) return toast('ยังไม่มีงาน ข้อตกลง หรือหัวข้อในบันทึกนี้');
    if ((m.arc || {}).minute && !confirm('ทำร่างใหม่ทับร่างเดิม?')) return;
    mRuleDraft();
    mRenderArc(); mDirty(true); $('#mArcPrev').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
})();
