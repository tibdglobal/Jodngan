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
      <button type="button" class="mini" id="txRate" aria-label="ความเร็วเสียง">1x</button>
    </footer>
  </div>
</dialog>`);
  const au = $('#txAu');
  let A = null, P = null, marks = {}, fixes = [], filter = 'all', cur = -1, edit = -1, url = '', loading = null, timer = 0, saving = null, dirty = false, ses = 0, poll = 0;

  const state = t => { $('#txState').textContent = t || ''; };
  const picked = l => ['todos', 'decs', 'asks'].filter(k => m[k].some(x => x.a === A.id && x.at === l.t && x.src === l.x));
  const match = (l, i) => (filter === 'all' || (filter === 'chk' ? !!MREC.flag(l) : !!marks[i])) && (!$('#txFind').value.trim() || l.x.toLowerCase().includes($('#txFind').value.trim().toLowerCase()));

  function rowHtml(l, i) {
    const f = MREC.flag(l), mk = (marks[i] || []).map(k => MREC.MARK[k] ? MREC.MARK[k][0] : '').join(''), on = picked(l);
    return `<div class="tx-l${i === cur ? ' now' : ''}${f ? ' ' + f : ''}" data-i="${i}">
      <button type="button" class="tx-t" data-tx="play" aria-label="ฟังที่ ${MREC.short(l.t)}">${MREC.short(l.t)}${mk ? `<i>${mk}</i>` : ''}</button>
      ${i === edit ? `<div class="tx-ed"><textarea rows="3" aria-label="แก้ข้อความ">${esc(l.x)}</textarea><div class="c-btns">
        <button type="button" class="mini tx-ok" data-tx="save">เก็บที่แก้</button><button type="button" class="mini" data-tx="cancel">ยกเลิก</button></div><div class="c-btns">
        ${Object.entries(PICK).map(([k, v]) => `<button type="button" class="mini${on.includes(k) ? ' on' : ''}" data-tx="pick" data-k="${k}"${on.includes(k) ? ' disabled' : ''}>${v[0]} ${on.includes(k) ? 'เก็บแล้ว' : v[1]}</button>`).join('')}</div></div>`
      : `<button type="button" class="tx-x" data-tx="edit">${esc(l.x)}${on.map(k => ` <span class="tx-tag">${PICK[k][0]}</span>`).join('')}${f ? `<small>${f === 'loop' ? 'ถอดวนซ้ำ ควรฟังอีกครั้ง' : 'มีตัวเลข'}</small>` : ''}</button>${f ? `<button type="button" class="tx-okb" data-tx="okay" aria-label="ถูกแล้ว ${MREC.short(l.t)}" title="ถูกแล้ว">✓</button>` : ''}`}</div>`;
  }
  function renderAll() {
    if (!P) return;
    const chk = P.lines.filter(l => MREC.flag(l)).length, mk = Object.keys(marks).length;
    $('#txChips').innerHTML = [['all', `ทั้งหมด ${P.lines.length}`], ['chk', `ควรฟังซ้ำ ${chk}`], ...(mk ? [['mark', `📌 ที่ปักไว้ ${mk}`]] : [])].map(([k, t]) => `<button type="button" class="chip${filter === k ? ' on' : ''}" data-f="${k}" aria-pressed="${filter === k}">${t}</button>`).join('');
    const h = P.lines.map((l, i) => match(l, i) ? rowHtml(l, i) : '').join('');
    const tip = LS.get('txTip', 0) ? '' : '<p class="tx-tip">แตะเวลาเพื่อฟังตรงนั้น · แตะข้อความเพื่อแก้หรือเก็บเป็นงาน <button type="button" class="mini" data-tx="tip">เข้าใจแล้ว</button></p>';
    $('#txBody').innerHTML = h ? tip + h : filter === 'chk' && !$('#txFind').value ? '<div class="tx-wait"><b>ตรวจครบทุกจุดแล้ว</b><p>กลับไปหน้าบันทึกเพื่อทำร่างรายงานได้เลย</p></div>' : '<div class="tx-wait"><p>ไม่เจอบรรทัดที่ตรง</p></div>';
  }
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
    const my = ses, a = A; clearTimeout(poll); wait('<p>กำลังเปิดผลถอด…</p>');
    try {
      const [r, f] = await Promise.all([api('audio_tx', { name: a.tibd.name, at: a.tibd.at, edit: a.tx || '' }), api('tx_fixes', {}).catch(() => ({ fixes: [] }))]);
      if (my !== ses) return;
      if (r.state !== 'done') {
        const seen = r.seen ? new Date(r.seen) : null, ago = seen ? Math.round((Date.now() - seen) / 60000) : null;
        wait(r.state === 'run' ? `<b>กำลังถอดอยู่ ${r.pct}%</b><p>ปิดหน้านี้ได้ ถอดเสร็จแล้วค่อยกลับมาเปิด</p>${ago > 60 ? `<p>ความคืบหน้าล่าสุดเมื่อ ${ago >= 120 ? Math.round(ago / 60) + ' ชั่วโมง' : ago + ' นาที'}ก่อน คอมที่ถอดเสียงอาจหลับหรือปิดอยู่</p>` : ''}`
          : r.state === 'queue' ? `<b>รอคิวอยู่ ลำดับที่ ${r.n}</b><p>คอมที่ถอดเสียงกำลังทำไฟล์ก่อนหน้า</p>`
          : `<b>ยังไม่เริ่มถอด</b><p>เปิดคอมที่ลงตัวถอดเสียงไว้ และเปิด Google Drive บนเครื่องนั้นด้วย</p>`, true);
        poll = setTimeout(() => { if (my === ses && $('#txDlg').open) load(); }, 60000);
        return;
      }
      fixes = f.fixes || []; P = MREC.parse(r.text);
      if (!P.lines.length) { P = null; return wait('<b>ไม่มีข้อความในผลถอด</b><p>เสียงอาจเงียบหรือเบาเกินไป ลองเปิดฟังไฟล์ใน Drive</p>'); }
      if (!r.edited) P.lines = MREC.unloop(P.lines).map(l => Object.assign(l, { x: MREC.applyFixes(l.x, fixes) }));   // ฉบับแก้แล้วไม่แตะซ้ำ
      const ok = new Set(a.ok || []); P.lines.forEach(l => { if (ok.has(l.t)) l.ok = 1; });
      marks = MREC.markLines(P.lines, a.marks);
      $('#txFind').hidden = false; $('#txPlay').hidden = false; $('#txFix').hidden = false; state('');
      $('#txSeek').max = Math.max(1, a.dur || P.dur); $('#txTime').textContent = MREC.short(0);
      renderAll();
    } catch (e) { if (my === ses) wait(`<b>เปิดผลถอดไม่สำเร็จ</b><p>${esc(e.message)}</p>`, true); }
  }

  /* ---------- เสียง ---------- */
  function dropAudio() { au.pause(); au.removeAttribute('src'); au.load(); if (url) URL.revokeObjectURL(url); url = ''; loading = null; $('#txSeek').value = 0; }
  function ready() {
    if (url) return Promise.resolve(true);
    const my = ses;
    return loading || (loading = (async () => {
      state('กำลังโหลดเสียง…');
      const b = await mAudioBlob(A, p => { if (my === ses) state(`กำลังโหลดเสียง ${p}%`); }, () => my === ses);
      if (!b || my !== ses) return false;
      url = URL.createObjectURL(b); au.src = url;
      await new Promise((ok, no) => { au.onloadedmetadata = ok; au.onerror = () => no(new Error('เครื่องนี้เล่นไฟล์เสียงแบบนี้ไม่ได้ เปิดฟังใน Drive แทน')); });
      // ไฟล์ที่อัดในเบราว์เซอร์ไม่มีความยาวในหัวไฟล์ ต้องเลื่อนไปท้ายหนึ่งครั้งถึงจะกระโดดได้
      if (!isFinite(au.duration)) await new Promise(ok => { const t = setTimeout(ok, 4000); au.ondurationchange = () => { if (isFinite(au.duration)) { clearTimeout(t); au.ondurationchange = null; ok(); } }; au.currentTime = 1e7; });
      if (my !== ses) return false;
      if (isFinite(au.duration)) $('#txSeek').max = Math.max(1, Math.ceil(au.duration));
      state(''); return true;
    })().catch(e => { if (my === ses) { state(''); showTx(e.message); if (url) URL.revokeObjectURL(url); url = ''; } return false; }).finally(() => { if (my === ses) loading = null; }));
  }
  const showTx = t => { state('⚠️ ' + t); };
  /** โหมดควรฟังซ้ำ: เล่นเฉพาะจุดนั้นแล้วหยุดเอง */
  let stopAt = 0;
  function playLine(i) { const n = P.lines[i + 1]; playAt(P.lines[i].t - (filter === 'chk' ? 1 : 0)).then(() => { stopAt = filter === 'chk' ? (n ? Math.min(n.t, P.lines[i].t + 20) + 1 : 0) : 0; }); }
  async function playAt(t) { stopAt = 0; if (!(await ready())) return; if (t != null) au.currentTime = Math.max(0, t); try { await au.play(); } catch (e) { state('กด ▶ เพื่อเล่น'); } }
  au.addEventListener('play', () => { $('#txGo').textContent = '⏸'; $('#txGo').setAttribute('aria-label', 'หยุด'); });
  au.addEventListener('pause', () => { $('#txGo').textContent = '▶'; $('#txGo').setAttribute('aria-label', 'เล่น'); });
  au.addEventListener('timeupdate', () => {
    if (!P || !url) return;
    if (stopAt && au.currentTime >= stopAt) { stopAt = 0; au.pause(); }
    if (document.activeElement !== $('#txSeek')) $('#txSeek').value = Math.floor(au.currentTime);
    $('#txTime').textContent = MREC.short(au.currentTime);
    const i = MREC.lineAt(P.lines, au.currentTime); if (i === cur) return;
    const q = n => $('#txBody').querySelector(`.tx-l[data-i="${n}"]`), a = q(cur), b = q(i); cur = i;
    if (a) a.classList.remove('now');
    if (b) { b.classList.add('now'); if (!au.paused && edit < 0) b.scrollIntoView({ block: 'nearest' }); }
  });
  $('#txGo').addEventListener('click', () => { if (url && !au.paused) au.pause(); else playAt(url ? null : +$('#txSeek').value); });
  $('#txRew').addEventListener('click', () => playAt((url ? au.currentTime : +$('#txSeek').value) - 5));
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
  function pick(k, l) { m[k].push({ t: l.x, at: l.t, a: A.id, src: l.x }); mRenderList(k); mDirty(true); toast(`${PICK[k][0]} เก็บเป็น${PICK[k][1]}แล้ว`); state(`${PICK[k][0]} เก็บเป็น${PICK[k][1]}แล้ว`); }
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
    if (b.dataset.tx === 'tip') { LS.set('txTip', 1); b.closest('.tx-tip').remove(); return; }
    const i = +b.closest('.tx-l').dataset.i, l = P.lines[i], ta = $('#txBody').querySelector('.tx-ed textarea');
    if (b.dataset.tx === 'play') return playLine(i);
    if (b.dataset.tx === 'edit') return setEdit(i);
    if (b.dataset.tx === 'okay') { ok(l); return next(i); }
    if (b.dataset.tx === 'cancel') { edit = -1; return row(i); }
    if (b.dataset.tx === 'pick') { if (keep(i, ta.value)) { pick(b.dataset.k, P.lines[i]); edit = -1; row(i); } return; }
    if (b.dataset.tx === 'save' && keep(i, ta.value)) { edit = -1; next(i); }
  });
  /** ตรวจจุดนี้เสร็จ: โหมดควรฟังซ้ำ = เอาออกจากรายการ ถ้ากำลังฟังไล่อยู่ เล่นจุดถัดไปให้เลย */
  function next(i) {
    chips(); if (filter !== 'chk') return row(i);
    const el = $('#txBody').querySelector(`.tx-l[data-i="${i}"]`), nx = el && el.nextElementSibling;
    if (el) el.remove();
    if (!$('#txBody').querySelector('.tx-l')) { au.pause(); return renderAll(); }
    if (nx && nx.dataset.i && url) playLine(+nx.dataset.i);
  }
  function chips() { const c = $('#txChips').querySelector('[data-f="chk"]'); if (c) c.textContent = `ควรฟังซ้ำ ${P.lines.filter(l => MREC.flag(l)).length}`; }
  $('#txChips').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; setEdit(-1); filter = b.dataset.f; renderAll(); $('#txBody').scrollTop = 0; if (filter === 'chk') { au.pause(); state(''); } });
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
  function list() { $('#txAsk').innerHTML = `<p>${fixes.length ? 'คำที่จำไว้ ใช้แก้ผลถอดครั้งต่อไปให้เอง' : 'ยังไม่มีคำที่จำไว้ แก้คำในผลถอดแล้วระบบจะถามให้จำ'}</p><div class="tx-fxl">${fixes.map(f => `<div><span>${esc(f.a)} → <b>${esc(f.b)}</b></span><button type="button" class="mini" data-fx="rm" data-a="${esc(f.a)}">เลิกจำ</button></div>`).join('')}</div><div class="c-btns"><button type="button" class="mini" data-fx="no">ปิด</button></div>`; $('#txAsk').hidden = false; }
  $('#txFix').addEventListener('click', () => { if ($('#txAsk').hidden) list(); else $('#txAsk').hidden = true; });

  // คอม: เว้นวรรค = เล่น/หยุด · ลูกศร = เลื่อน 5 วินาที
  $('#txDlg').addEventListener('keydown', e => {
    if (!P || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('#txGo').click(); }
    if (url && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); au.currentTime = Math.max(0, au.currentTime + (e.key === 'ArrowLeft' ? -5 : 5)); }
  });

  async function close() { if (P) setEdit(-1); au.pause(); if (dirty) await save(); if (dirty && !confirm('ที่แก้ยังบันทึกไม่ได้ (เน็ตอาจหลุด) ออกแล้วส่วนที่แก้ล่าสุดจะหาย ออกเลยไหม?')) return; dirty = false; ses++; clearTimeout(timer); clearTimeout(poll); dropAudio(); $('#txDlg').close(); }
  $('#txBack').addEventListener('click', close);
  $('#txDlg').addEventListener('cancel', e => { if (e.target !== $('#txDlg')) return; e.preventDefault(); e.stopPropagation(); if (edit >= 0) { const i = edit; edit = -1; row(i); } else close(); });

  /* ---------- ร่างรายงานโดยไม่ใช้ AI ---------- */
  $('#mArcGo').insertAdjacentHTML('beforebegin', '<button type="button" class="mini" id="mArcRule">📄 ร่างจากที่เก็บไว้ (ไม่ใช้ AI)</button>');
  $('#mArcRule').addEventListener('click', () => {
    if (!m.todos.length && !m.decs.length && !m.sections.length && !m.asks.length) return toast('ยังไม่มีงาน ข้อตกลง หรือหัวข้อในบันทึกนี้');
    if ((m.arc || {}).minute && !confirm('ทำร่างใหม่ทับร่างเดิม?')) return;
    const L = m.audio || [], used = [...m.todos, ...m.decs].some(x => x.at != null);
    m.arc = Object.assign({}, m.arc || {}, { minute: MREC.draft(m, { dur: L.length === 1 ? L[0].dur : 0, audio: used }) });
    mRenderArc(); mDirty(true); $('#mArcPrev').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
})();
