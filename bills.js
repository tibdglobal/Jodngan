/* จดครบ — จดบิล / เบิกเงิน */
const $ = s => document.querySelector(s);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbwaM09cNIMYY1_HMRTEL0Sm-3qg5rSvxd93k6jLU2EgoaHNZvMUvhgoQ_jRnELgY0FAbA/exec';
const cfg = LS.get('cfg', { url: '', key: '' });
if (!cfg.url) cfg.url = DEFAULT_URL;

const KIND = {
  taxinv: { icon: '🧾', name: 'ใบกำกับภาษี' },
  receipt: { icon: '🧾', name: 'ใบเสร็จ' },
  cert: { icon: '✍️', name: 'ใบรับรองแทนใบเสร็จ' },
  slip: { icon: '📷', name: 'สลิป/รูปแคป' },
  other: { icon: '📄', name: 'อื่นๆ' },
};
const ST = {
  draft: '📝 ขาดหลักฐาน', ready: '📎 พร้อมเบิก', submitted: '📤 รอเงินคืน', paid: '✅ ได้เงินคืนแล้ว',
};

let bills = LS.get('bills', []);
let tab = 'all';        // สถานะในหน้าย่อย (all = ทั้งหมด)
let view = 'home';      // home = หน้าหลักเบิกเงิน | list = รายการ | summary = สรุป
let snapNew = false;    // กด 📷 = สร้างบิลใหม่จากรูป
let editing = null;      // บิลที่เปิดอยู่
let attachFor = null;    // บิลที่กำลังแนบหลักฐาน
let attachKind = '';
let sumMonth = '';       // เดือนที่ดูในหน้าสรุป (yyyy-mm)
let fKind = 'all';       // ชนิดหลักฐานที่กรองในคลัง
const folderUrl = {};    // ลิงก์โฟลเดอร์ Drive ของแต่ละเดือน
const thumbAsked = {};   // เดือนที่ขอรูปย่อแล้ว

/* ---------- ช่วยเหลือ ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const short = s => { if (!s) return ''; const [, m, d] = s.split('-'); return `${+d}/${+m}`; };
// ยอดเงิน: จำนวนเต็มไม่มีทศนิยม · มีเศษแสดง 2 ตำแหน่ง (฿89.50)
const baht = n => { const v = Number(n || 0); return '฿' + v.toLocaleString('th-TH', Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const sum = list => list.reduce((s, b) => s + Number(b.amount || 0), 0);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/[-.]/g, '');
const vatOf = b => (b.vat === 'yes' || (b.files || []).some(f => f.kind === 'taxinv')) ? 'yes' : (b.vat === 'no' ? 'no' : '');
const vatAmtOf = b => vatOf(b) === 'yes' ? (Number(b.vatAmt) || Math.round(Number(b.amount || 0) * 7 / 107 * 100) / 100) : 0;
const r2 = n => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hasProof = b => (b.files || []).length > 0;
// มีเอกสารตัวจริงไหม: รูปถ่ายใบเสร็จ/ใบกำกับ = มีตัวจริง (ไม่ต้องแนบภาพท้ายใบเบิก) · PDF/สลิป/รูปแคป = ไม่มีตัวจริง
const isOrig = f => f.orig !== undefined && f.orig !== '' ? !!f.orig : (/^image\/jpe?g$/.test(f.mime || '') && ['receipt', 'taxinv', 'cert'].includes(f.kind));   // แนบไฟล์อะไรก็ได้ (รวมสลิป) = มีหลักฐานแล้ว

/** รายการว่างบอกได้ต่อเมื่อโหลดสำเร็จแล้วเท่านั้น ไม่งั้นเหมือนข้อมูลหาย */
let got = 0;
const emptyOr = html => got === 1 ? html : !cfg.key ? '<p class="empty">ยังไม่ได้เชื่อมเครื่องนี้ พิมพ์ "ลิงก์" ใน LINE แล้วเปิดลิงก์ที่ได้</p>' : got < 0 ? '<p class="empty">โหลดไม่ได้ ข้อมูลยังอยู่ครบ<br><button type="button" class="mini" onclick="document.getElementById(\'btnSync\').click()">ลองใหม่</button></p>' : '<p class="empty">กำลังโหลด…</p>';
async function api(action, payload = {}) {
  const res = await fetch(cfg.url, { method: 'POST', body: JSON.stringify({ action, key: cfg.key, ...payload }), redirect: 'follow' });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'เกิดข้อผิดพลาด');
  return data;
}
function showStatus(msg, ok) {
  const el = $('#status');
  el.textContent = msg || '';
  el.hidden = !msg;
  el.classList.toggle('ok', !!ok);
}
function upsert(b) {
  const i = bills.findIndex(x => x.id === b.id);
  if (i > -1) bills[i] = b; else bills.push(b);
  LS.set('bills', bills);
}

async function sync() {
  if (!cfg.key) { showStatus('ยังไม่ได้เชื่อมเครื่องนี้ กลับไปหน้าหลักแล้วเปิดลิงก์จาก LINE ก่อน'); return; }
  $('#btnSync').classList.add('spin');
  try {
    const { bills: remote } = await api('bills_list');
    bills = remote; got = 1;
    LS.set('bills', bills);
    showStatus('');
    render();
    // รายชื่อที่เบิก (บริษัท/โครงการ) ต้องมีตั้งแต่เปิดหน้า ไม่งั้นเครื่องที่ยังไม่เคยเปิดใบเบิกจะนับทุกบิลเป็น TIBD
    api('claim_cfg').then(({ cfg: c }) => { if (c && Object.keys(c).length) { claimCfg = withOrgs({ ...CFG_DEFAULT, ...c }); LS.set('claimCfg', claimCfg); render(); } }).catch(() => {});
  } catch (e) {
    showStatus('ดึงข้อมูลไม่สำเร็จ: ' + e.message); if (got !== 1) { got = -1; if (!bills.length) render(); }
  } finally {
    $('#btnSync').classList.remove('spin');
  }
}

/* ---------- แสดงผล ---------- */
const monthName = m => new Date(m + '-01T00:00:00').toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
const monthShort = m => new Date(m + '-01T00:00:00').toLocaleDateString('th-TH', { month: 'short' });
const addMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const inMonth = (b, m) => (b.date || '').slice(0, 7) === m;

function render() {
  if (!sumMonth) sumMonth = today().slice(0, 7);
  const cur = today().slice(0, 7);
  const mb = bills.filter(b => inMonth(b, sumMonth));

  // แถบเดือน
  $('#mLabel').textContent = monthName(sumMonth) + (sumMonth === cur ? ' · เดือนนี้' : '');
  $('#mNext').disabled = sumMonth >= cur;
  const paidM = mb.filter(b => b.status === 'paid');
  $('#mTotal').textContent = mb.length
    ? `จ่ายไป ${baht(sum(mb))} · ${mb.length} รายการ` + (paidM.length ? ` · ได้เงินคืนแล้ว ${baht(sum(paidM))}` : '')
    : got === 1 || bills.length ? 'ยังไม่มีบิลในเดือนนี้' : got < 0 ? 'โหลดไม่ได้' : 'กำลังโหลด…';

  // เดือนอื่นที่ยังขาดหลักฐาน
  const older = bills.filter(b => b.status === 'draft' && !inMonth(b, sumMonth));
  const ob = $('#mOlder');
  ob.innerHTML = '';
  ob.hidden = !older.length;
  if (older.length) {
    const by = {};
    older.forEach(b => { const m = (b.date || '').slice(0, 7); by[m] = (by[m] || 0) + 1; });
    const t = document.createElement('span');
    t.textContent = `📝 เดือนอื่นยังขาดหลักฐาน ${older.length} รายการ:`;
    ob.appendChild(t);
    Object.keys(by).sort().reverse().forEach(m => {
      const b = document.createElement('button');
      b.className = 'mini';
      b.textContent = `${monthShort(m)} ${by[m]}`;
      b.onclick = () => { sumMonth = m; go('list/draft'); };
      ob.appendChild(b);
    });
  }

  // หน้าไหน
  $('#vHome').hidden = view !== 'home';
  $('#vList').hidden = view !== 'list';
  $('#vSum').hidden = view !== 'summary';
  $('#vFiles').hidden = view !== 'files';
  $('#vBack').hidden = view === 'home';
  $('#vToApp').hidden = view !== 'home';
  $('#vSub').hidden = view !== 'home';
  {   // 💰 ยอดที่ยังไม่ได้เงินคืน (ทุกเดือน) ที่หัวหน้า
    const owe = bills.filter(b => b.status === 'draft' || b.status === 'ready' || b.status === 'submitted');
    const sub = bills.filter(b => b.status === 'submitted');
    const byOrg = {};
    owe.forEach(b => { const n = orgName(orgOf(b)); byOrg[n] = (byOrg[n] || 0) + Number(b.amount || 0); });
    const split = Object.keys(byOrg).length > 1 ? ' · ' + Object.entries(byOrg).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n} ${baht(v)}`).join(' · ') : '';
    $('#vSub').textContent = owe.length ? `ยังไม่ได้เงินคืน ${baht(sum(owe))} · ${owe.length} บิล` + (split || (sub.length ? ` (ยื่นแล้ว ${baht(sum(sub))})` : '')) : 'จดไว้ก่อน หลักฐานค่อยตามมา';
  }
  $('#vTitle').textContent = view === 'home' ? 'เบิกเงิน' : view === 'summary' ? 'สรุปและย้อนหลัง' : view === 'files' ? 'คลังหลักฐาน'
    : tab === 'all' ? 'บิลทั้งหมด' : ST[tab].replace(/^\S+\s/, '');

  // ช่องสรุป (ของเดือนที่เลือก)
  document.querySelectorAll('.b-tile').forEach(t => {
    const list = mb.filter(b => b.status === t.dataset.st);
    t.querySelector('.amt').textContent = baht(sum(list));
    t.querySelector('.cnt').textContent = `${list.length} รายการ`;
    t.classList.toggle('has', t.dataset.st === 'draft' && list.length > 0);
  });
  document.querySelectorAll('#bTabs .chip').forEach(c => {
    c.classList.toggle('on', c.dataset.st === tab);
    c.dataset.n = c.dataset.st === 'all' ? mb.length : mb.filter(b => b.status === c.dataset.st).length;
  });
  // ตัวเลือกโปรเจ็ค
  const projs = [...new Set(bills.map(b => b.project).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
  $('#bProjList').innerHTML = '';
  projs.forEach(p => { const o = document.createElement('option'); o.value = p; $('#bProjList').appendChild(o); });

  const ready = bills.filter(b => b.status === 'ready');
  $('#bBar').hidden = view !== 'list' || tab !== 'ready' || !ready.length;
  $('#btnClaim').textContent = `สร้างใบเบิก (${ready.length} รายการ ${baht(sum(ready))})`;
  $('#goClaim').hidden = !ready.length;
  $('#goClaimN').textContent = `${ready.length} รายการพร้อมเบิก · ${baht(sum(ready))}`;

  const nf = mb.reduce((n, b) => n + (b.files || []).length, 0);
  $('#goFilesN').textContent = nf ? `${nf} ไฟล์ในเดือนนี้ · รูปใบเสร็จ ใบกำกับภาษี สลิป` : 'ยังไม่มีไฟล์ในเดือนนี้';
  if (view === 'summary') { const sb = $('#vSum'); sb.innerHTML = ''; renderSummary(sb); return; }
  if (view === 'files') { renderFilesView(mb); return; }
  if (view === 'home') { renderHome(mb); return; }

  const box = $('#bList');
  box.innerHTML = '';
  const list = mb.filter(b => tab === 'all' || b.status === tab)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || '').localeCompare(a.created || ''));
  if (!list.length) {
    const msg = { draft: 'ไม่มีบิลที่ขาดหลักฐานในเดือนนี้ 👍', ready: 'ยังไม่มีบิลที่พร้อมเบิกในเดือนนี้', submitted: 'ไม่มีบิลที่รอเงินคืนในเดือนนี้', paid: 'ยังไม่มีบิลที่ได้เงินคืนในเดือนนี้' }[tab] || 'ยังไม่มีบิลในเดือนนี้ จดด้านบนได้เลย';
    box.innerHTML = `<p class="empty">${msg}</p>`;
    return;
  }

  if (tab === 'submitted' || tab === 'paid') {
    // จัดกลุ่มตามใบเบิก (กด "ได้เงินแล้ว" = ทั้งใบ รวมรายการจากเดือนอื่นในใบเดียวกัน) · มีปุ่มย้อนกลับทั้งใบ เผื่อกดผิด
    const groups = {};
    list.forEach(b => { (groups[b.claim || 'ไม่ระบุใบเบิก'] = groups[b.claim || 'ไม่ระบุใบเบิก'] || []).push(b); });
    Object.entries(groups).forEach(([claim, items]) => {
      const whole = bills.filter(b => b.status === tab && (b.claim || 'ไม่ระบุใบเบิก') === claim);
      if (tab === 'paid') {
        const sec = section(`${claim} · ${baht(sum(whole))}` + (whole.length > items.length ? ` (รวมเดือนอื่น ${whole.length - items.length})` : ''));
        const back = document.createElement('button');
        back.className = 'mini paid-btn undo-btn';
        back.textContent = '↩ ยังไม่ได้เงิน';
        back.onclick = () => { if (confirm(`ย้อน ${claim} (${whole.length} รายการ) กลับเป็น "รอเงินคืน"?`)) quickMark(whole, 'submitted'); };
        sec.querySelector('h3').appendChild(back);
        items.forEach(b => sec.querySelector('.items').appendChild(row(b)));
        box.appendChild(sec);
        return;
      }
      const sec = section(`${claim} · ${baht(sum(whole))}` + (whole.length > items.length ? ` (รวมเดือนอื่น ${whole.length - items.length})` : ''));
      const since = whole.map(b => b.submitted).filter(Boolean).sort()[0];
      if (since) {
        const days = Math.round((Date.parse(today()) - Date.parse(since)) / 864e5);
        const ag = document.createElement('small');
        ag.className = 'claim-age' + (days >= 30 ? ' late' : '');
        ag.textContent = days >= 30 ? `⚠️ ยื่นมา ${days} วัน ยังไม่ได้เงิน` : `ยื่นมา ${days} วัน`;
        sec.querySelector('h3').appendChild(ag);
      }
      const btn = document.createElement('button');
      btn.className = 'mini paid-btn';
      btn.textContent = '✅ ได้เงินแล้ว';
      btn.onclick = () => quickMark(whole, 'paid');
      sec.querySelector('h3').appendChild(btn);
      const back = document.createElement('button');
      back.className = 'mini paid-btn undo-btn';
      back.textContent = '↩ ยังไม่ได้ส่ง';
      back.onclick = () => { if (confirm(`ย้อน ${claim} (${whole.length} รายการ) กลับเป็น "พร้อมเบิก"?\nทำใบเบิกใหม่ได้ตามปกติ`)) quickMark(whole, 'ready'); };
      sec.querySelector('h3').appendChild(back);
      items.forEach(b => sec.querySelector('.items').appendChild(row(b)));
      box.appendChild(sec);
    });
    return;
  }
  const sec = section(`${tab === 'all' ? 'ทั้งหมด' : ST[tab]} · ${baht(sum(list))}`);
  list.forEach(b => sec.querySelector('.items').appendChild(row(b)));
  box.appendChild(sec);
}

/* หน้าหลักเบิกเงิน: รายการล่าสุดของเดือน */
function renderHome(mb) {
  const box = $('#hRecent');
  box.innerHTML = '';
  const list = [...mb].sort((a, b) => (b.created || b.date || '').localeCompare(a.created || a.date || '')).slice(0, 5);
  $('#goAll').textContent = mb.length > list.length ? `ดูทั้งหมด (${mb.length}) ›` : 'ดูทั้งหมด ›';
  if (!list.length) { box.innerHTML = bills.length ? '<p class="empty small">ยังไม่มีบิลในเดือนนี้</p>' : emptyOr('<p class="empty small">ยังไม่มีบิลในเดือนนี้</p>'); return; }
  const wrap = document.createElement('div');
  wrap.className = 'items';
  list.forEach(b => wrap.appendChild(row(b)));
  box.appendChild(wrap);
}

/* ---------- คลังหลักฐาน: ไฟล์ทั้งหมดของเดือน ---------- */
function renderFilesView(mb) {
  const items = [];
  mb.forEach(b => (b.files || []).forEach(f => items.push({ b, f })));
  items.sort((x, y) => (y.b.date || '').localeCompare(x.b.date || ''));
  // ปุ่มกรองตามชนิด
  const nav = $('#fTabs');
  nav.innerHTML = '';
  const kinds = [['all', 'ทั้งหมด']].concat(Object.entries(KIND).map(([k, v]) => [k, v.name]));
  kinds.forEach(([k, name]) => {
    const n = k === 'all' ? items.length : items.filter(x => x.f.kind === k).length;
    if (k !== 'all' && !n) return;
    const c = document.createElement('button');
    c.className = 'chip' + (fKind === k ? ' on' : '');
    c.textContent = name;
    c.dataset.n = n;
    c.onclick = () => { fKind = k; render(); };
    nav.appendChild(c);
  });
  if (fKind !== 'all' && !items.some(x => x.f.kind === fKind)) fKind = 'all';
  // ตารางรูป
  const grid = $('#fGrid');
  grid.innerHTML = '';
  const shown = items.filter(x => fKind === 'all' || x.f.kind === fKind);
  if (!shown.length) grid.innerHTML = '<p class="empty">ยังไม่มีหลักฐานในเดือนนี้</p>';
  shown.forEach(({ b, f }) => {
    const card = document.createElement('div');
    card.className = 'f-card';
    const a = document.createElement('a');
    a.href = f.url; a.target = '_blank'; a.rel = 'noopener'; a.className = 'f-img';
    const ico = () => { const i = document.createElement('span'); i.className = 'f-ico'; i.textContent = f.mime === 'application/pdf' ? 'PDF' : '📄'; return i; };
    // รูปย่อ: ถ้ายังไม่มี (เช่น PDF) ระบบจะขอรูปย่อจาก Google Drive ให้ด้านล่าง
    const src = f.thumb || '';
    if (src) {
      const img = document.createElement('img');
      img.src = src; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
      img.onerror = () => img.replaceWith(ico());
      a.appendChild(img);
    } else a.appendChild(ico());
    const k = document.createElement('span');
    k.className = 'f-kind';
    k.textContent = (KIND[f.kind] || KIND.other).name;
    a.appendChild(k);
    const cap = document.createElement('button');
    cap.type = 'button'; cap.className = 'f-cap';
    cap.innerHTML = '<b></b><span></span>';
    cap.querySelector('b').textContent = `${short(b.date)} · ${baht(b.amount)}`;
    cap.querySelector('span').textContent = b.desc || '';
    cap.onclick = () => openDlg(b);
    card.append(a, cap);
    grid.appendChild(card);
  });
  // บิลที่ยังไม่มีหลักฐาน
  const miss = mb.filter(b => !hasProof(b));
  const mbox = $('#fMissing');
  mbox.innerHTML = '';
  if (miss.length) {
    const sec = section(`📝 ยังไม่มีหลักฐาน · ${miss.length} รายการ`);
    miss.forEach(b => sec.querySelector('.items').appendChild(row(b)));
    mbox.appendChild(sec);
  }
  // ไฟล์ที่ยังไม่มีรูปย่อ (PDF / ส่งจาก LINE) → ให้ระบบทำรูปย่อจาก Drive (ครั้งเดียวต่อเดือน)
  if (cfg.key && !thumbAsked[sumMonth] && items.some(x => !x.f.thumb)) {
    const mm = sumMonth;
    thumbAsked[mm] = true;
    api('bill_thumbs', { month: mm }).then(r => { (r.bills || []).forEach(upsert); if ((r.bills || []).length) render(); }).catch(() => {});
  }
  // ลิงก์โฟลเดอร์ Drive (ดึงครั้งเดียวต่อเดือน)
  const m = sumMonth, link = $('#fDrive');
  link.hidden = !folderUrl[m];
  if (folderUrl[m]) link.href = folderUrl[m];
  else if (items.length && cfg.key) {
    api('bill_folder', { month: m }).then(r => { folderUrl[m] = r.url; if (view === 'files' && sumMonth === m) { link.href = r.url; link.hidden = false; } }).catch(() => {});
  }
}

/* ---------- เปลี่ยนหน้า (ใช้ # เพื่อให้ปุ่มย้อนกลับของมือถือใช้ได้) ---------- */
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('list/')) { view = 'list'; tab = ['draft', 'ready', 'submitted', 'paid', 'all'].includes(h.slice(5)) ? h.slice(5) : 'all'; }
  else if (h === 'summary') view = 'summary';
  else if (h === 'files') view = 'files';
  else view = 'home';
  render();
  window.scrollTo(0, 0);
}
function go(h) { if (location.hash.slice(1) === h) route(); else location.hash = h; }
window.addEventListener('hashchange', route);

/* ---------- สรุป: ยอดรวมทั้งหมด + ย้อนหลัง 12 เดือน + แยกหมวด/บริษัทของเดือนที่เลือก ---------- */
function renderSummary(box) {
  const by = st => bills.filter(b => b.status === st);
  const pending = [...by('draft'), ...by('ready'), ...by('submitted')];
  const all = document.createElement('section');
  all.className = 's-card';
  all.innerHTML = '<h3>ยอดรวมทั้งหมด</h3><div class="s-grid"></div>';
  [['จ่ายไปทั้งหมด', sum(bills), bills.length], ['ได้เงินคืนแล้ว', sum(by('paid')), by('paid').length], ['ยังไม่ได้เงินคืน', sum(pending), pending.length]].forEach(([l, v, n], i) => {
    const d = document.createElement('div');
    d.className = 's-num' + (i === 2 ? ' warn' : '');
    d.innerHTML = '<span></span><b></b><small></small>';
    d.children[0].textContent = l; d.children[1].textContent = baht(v); d.children[2].textContent = `${n} รายการ`;
    all.querySelector('.s-grid').appendChild(d);
  });
  box.appendChild(all);

  // 12 เดือนล่าสุด
  const cur = today().slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => addMonth(cur, i - 11));
  const vals = months.map(m => sum(bills.filter(b => inMonth(b, m))));
  const max = Math.max(...vals, 1);
  const chart = document.createElement('section');
  chart.className = 's-card';
  chart.innerHTML = '<h3>ย้อนหลัง 12 เดือน <small>(กดเพื่อดูเดือนนั้น)</small></h3><div class="s-bars"></div>';
  months.forEach((m, i) => {
    const b = document.createElement('button');
    b.className = 's-bar' + (m === sumMonth ? ' on' : '');
    b.title = `${monthName(m)} ${baht(vals[i])}`;
    b.innerHTML = '<span class="v"></span><i></i><span class="m"></span>';
    b.querySelector('.v').textContent = vals[i] ? (vals[i] >= 1000 ? (vals[i] / 1000).toFixed(vals[i] >= 10000 ? 0 : 1) + 'k' : Math.round(vals[i])) : '';
    b.querySelector('i').style.height = Math.max(vals[i] ? 4 : 0, Math.round(vals[i] / max * 100)) + '%';
    b.querySelector('.m').textContent = monthShort(m);
    b.onclick = () => { sumMonth = m; render(); };
    chart.querySelector('.s-bars').appendChild(b);
  });
  box.appendChild(chart);

  // แยกหมวด / บริษัท ของเดือนที่เลือก
  const mb = bills.filter(b => inMonth(b, sumMonth));
  [['แยกตามที่เบิก', 'org', ''], ['แยกตามหมวด', 'cat', 'ไม่ระบุหมวด'], ['แยกตามโปรเจ็ค', 'project', 'ไม่ระบุ']].forEach(([title, key, none]) => {
    if (key === 'org' && orgList().length < 2) return;
    const g = {};
    mb.forEach(b => { const k = key === 'org' ? orgName(orgOf(b)) : b[key] || none; g[k] = (g[k] || 0) + Number(b.amount || 0); });
    const rows = Object.entries(g).sort((a, b) => b[1] - a[1]);
    const sec = document.createElement('section');
    sec.className = 's-card';
    sec.innerHTML = '<h3></h3>';
    sec.querySelector('h3').textContent = `${title} · ${monthName(sumMonth)}`;
    if (!rows.length) { sec.insertAdjacentHTML('beforeend', '<p class="hint">ยังไม่มีบิลในเดือนนี้</p>'); box.appendChild(sec); return; }
    const top = rows[0][1] || 1;
    rows.forEach(([k, v]) => {
      const r = document.createElement('div');
      r.className = 's-row';
      r.innerHTML = '<span class="k"></span><span class="track"><i></i></span><b></b>';
      r.querySelector('.k').textContent = k;
      r.querySelector('i').style.width = Math.round(v / top * 100) + '%';
      r.querySelector('b').textContent = baht(v);
      sec.appendChild(r);
    });
    box.appendChild(sec);
  });
}

function section(title) {
  const sec = document.createElement('section');
  sec.className = 'group';
  sec.innerHTML = '<h3></h3><div class="items"></div>';
  sec.querySelector('h3').textContent = title;
  return sec;
}

/* 🔁 บิลที่อาจซ้ำ: วันเดียวกัน ยอดเท่ากัน (ยอด > 0) */
const dupsOf = b => Number(b.amount) > 0 ? bills.filter(x => x.id !== b.id && x.date === b.date && Math.abs(Number(x.amount) - Number(b.amount)) < 0.01) : [];
function dupWarn(b) {
  const d = dupsOf(b);
  if (!d.length) return true;
  return confirm(`⚠️ อาจเป็นบิลซ้ำ\nมีบิลวันที่ ${short(b.date)} ยอด ${baht(b.amount)} อยู่แล้ว:\n${d.slice(0, 3).map(x => '• ' + x.desc + ' (' + ST[x.status] + ')').join('\n')}\n\nบันทึกต่อไหม?`);
}
function row(b) {
  const el = document.createElement('div');
  el.className = 'item b-item';
  const body = document.createElement('button');
  body.className = 'body';
  body.innerHTML = '<span class="title"></span><span class="meta"></span><span class="b-proofs"></span>';
  const t = body.querySelector('.title');
  if (b.org && orgList().length > 1) { const tag = document.createElement('span'); tag.className = 'tag org'; tag.textContent = '🏢 ' + orgName(orgOf(b)); t.appendChild(tag); }   // ที่อื่นที่ไม่ใช่ TIBD
  if (b.project) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = b.project; t.appendChild(tag); }
  t.append(b.desc);
  body.querySelector('.meta').textContent = [short(b.date), b.cat, vatOf(b) === 'yes' ? '🧾 VAT' : '', b.pay, view === 'list' && tab !== 'all' ? '' : ST[b.status]].filter(Boolean).join(' · ');
  if (dupsOf(b).length) { const w = document.createElement('span'); w.className = 'dup-tag'; w.textContent = '⚠️ อาจซ้ำ'; w.title = 'มีบิลวันเดียวกัน ยอดเท่ากัน: ' + dupsOf(b).map(x => x.desc).join(', '); t.appendChild(w); }
  const pf = body.querySelector('.b-proofs');
  if (!(b.files || []).length) pf.innerHTML = '<span class="missing">ยังไม่มีหลักฐาน</span>';
  else (b.files || []).forEach(f => { const s = document.createElement('span'); s.className = 'pf ' + f.kind; s.textContent = KIND[f.kind].icon + ' ' + KIND[f.kind].name; pf.appendChild(s); });
  body.onclick = () => openDlg(b);

  const right = document.createElement('div');
  right.className = 'b-right';
  const amt = document.createElement('b');
  amt.className = 'b-amt';
  amt.textContent = baht(b.amount);
  right.appendChild(amt);
  // ปุ่มขั้นถัดไป: ขาดหลักฐาน → แนบ | พร้อมเบิก → ส่งเบิกแล้ว | ส่งเบิกแล้ว → ได้เงินแล้ว
  const next = { draft: ['📎 แนบ', () => askKind(b)],
    ready: ['📤 ส่งเบิกแล้ว', () => quickMark([b], 'submitted')],
    submitted: ['✅ ได้เงินแล้ว', () => quickMark([b], 'paid')] }[b.status];
  if (next) {
    const at = document.createElement('button');
    at.className = 'edit-btn strong step-' + b.status;
    at.type = 'button';
    at.textContent = next[0];
    at.onclick = next[1];
    right.appendChild(at);
  }
  el.append(body, right);
  return el;
}

/* ---------- จดเร็ว ---------- */
function parseQuick(text) {
  let s = text.trim(), project = '', amount = null, date = '', m;
  s = s.replace(/(^|\s)#(\S+)/, (a, sp, name) => { project = name; return sp; }).trim();
  // @ชื่อย่อ = เบิกจากบริษัท/โครงการนั้น (เช่น "@บพท. ค่ารถ 350")
  let org = '';
  s = s.replace(/(^|\s)@(\S+)/, (a, sp, name) => { const o = orgList().find(x => [x.short, x.company].some(n => n && n.toLowerCase() === name.toLowerCase())); if (!o) return a; org = isMainOrg(o) ? '' : o.id; return sp; }).trim();
  // วันที่นำหน้า: วันนี้ / เมื่อวาน / เมื่อวานซืน / 28/10
  if ((m = s.match(/^(วันนี้|เมื่อวานซืน|เมื่อวาน)\s+/))) {
    const back = { 'วันนี้': 0, 'เมื่อวาน': 1, 'เมื่อวานซืน': 2 }[m[1]];
    const d = new Date(); d.setDate(d.getDate() - back); date = ymd(d);
    s = s.slice(m[0].length);
  } else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s+/))) {
    const dd = +m[1], mm = +m[2];
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
      let y = m[3] ? +m[3] : new Date().getFullYear();
      if (y > 2400) y -= 543; else if (y < 100) y = y >= 50 ? 2500 + y - 543 : 2000 + y;
      let c = `${y}-${pad(mm)}-${pad(dd)}`;
      if (!m[3] && c > today()) c = `${y - 1}-${pad(mm)}-${pad(dd)}`;   // ไม่ใส่ปี + อยู่ในอนาคต = ปีที่แล้ว
      date = c;
      s = s.slice(m[0].length);
    }
  }
  if ((m = s.match(/^([\d,]+(?:\.\d{1,2})?)\s*(?:บาท|บ\.?)?\s+/))) { amount = m[1]; s = s.slice(m[0].length); }
  else if ((m = s.match(/\s+([\d,]+(?:\.\d{1,2})?)\s*(?:บาท|บ\.?)?$/))) { amount = m[1]; s = s.slice(0, m.index); }
  return { amount: amount ? Number(amount.replace(/,/g, '')) : null, desc: s.trim(), project, date, org };
}

$('#bQuick').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('#bInput');
  const p = parseQuick(input.value);
  if (!p.desc) return;
  const now = new Date().toISOString();
  const b = { id: uid(), date: p.date || today(), amount: p.amount ?? 0, desc: p.desc, project: p.project, org: p.org || '', cat: '', pay: '', vendor: '', status: 'draft', files: [], note: '', created: now };
  if (!dupWarn(b)) return;
  input.value = '';
  upsert(b);
  if (p.date && p.date.slice(0, 7) !== today().slice(0, 7)) sumMonth = p.date.slice(0, 7);
  render();
  if (p.amount === null) openDlg(b);   // ไม่ได้ใส่จำนวนเงิน = เปิดให้กรอก
  try { upsert((await api('bill_save', { bill: b })).bill); render(); }
  catch (err) { showStatus('บันทึกไม่สำเร็จ: ' + err.message); }
});

/* ---------- ไปหน้าย่อย ---------- */
document.querySelectorAll('.b-tile').forEach(c => c.onclick = () => go('list/' + c.dataset.st));
document.querySelectorAll('#bTabs .chip').forEach(c => c.onclick = () => {
  history.replaceState(null, '', '#list/' + c.dataset.st);   // สลับแท็บไม่ต้องเก็บประวัติ
  route();
});
$('#goAll').onclick = () => go('list/all');
$('#goSum').onclick = () => go('summary');
$('#goFiles').onclick = () => go('files');
$('#goClaim').onclick = () => $('#btnClaim').onclick();
$('#vBack').onclick = () => go('');

/* ---------- แก้ไข ---------- */
const dlg = $('#bDlg'), form = $('#bForm');
function openDlg(b) {
  editing = b;
  const f = form.elements;
  ['date', 'amount', 'desc', 'project', 'cat', 'pay', 'vendor', 'note', 'status', 'vat', 'vatAmt'].forEach(k => { f[k].value = b[k] ?? ''; });
  orgOptions(f.org, b.org, true);
  if (!f.vat.value && vatOf(b)) f.vat.value = vatOf(b);
  if (!Number(b.amount)) f.amount.value = '';
  $('#bSuggest').hidden = true;
  renderFiles();
  renderCats();
  renderSteps();
  renderVat();
  if (!dlg.open) dlg.showModal();
  if (!Number(b.amount)) setTimeout(() => f.amount.focus(), 50);
}
/* หมวด: แตะเลือก หรือพิมพ์เอง (หมวดที่พิมพ์เองจะขึ้นเป็นปุ่มให้ครั้งต่อไป) */
const BASE_CATS = ['เดินทาง', 'อาหาร/รับรอง', 'ค่าห้องประชุม', 'ที่พัก', 'อุปกรณ์/วัสดุ', 'ค่าบริการ', 'อื่นๆ'];
function syncCats() {
  const v = form.elements.cat.value.trim();
  $('#bCats').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === v));
}
function renderCats() {
  const box = $('#bCats'), inp = form.elements.cat;
  const used = [...new Set(bills.map(b => String(b.cat || '').trim()).filter(Boolean))];
  const all = BASE_CATS.concat(used.filter(c => !BASE_CATS.includes(c)));
  const cur = inp.value.trim();
  if (cur && !all.includes(cur)) all.push(cur);
  box.innerHTML = '';
  all.forEach(c => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = c;
    b.onclick = () => { inp.value = inp.value.trim() === c ? '' : c; syncCats(); };
    box.appendChild(b);
  });
  syncCats();
}
form.elements.cat.addEventListener('input', syncCats);

function renderFiles() {
  const box = $('#bFiles');
  box.innerHTML = '';
  const files = (editing && editing.files) || [];
  $('#bFilesLbl').textContent = files.length ? `หลักฐาน · ${files.length} ไฟล์` : 'หลักฐาน';
  $('#btnAttach').innerHTML = files.length ? '＋ เพิ่มหลักฐานอีก <small>(แนบได้หลายไฟล์)</small>' : '📎 แนบหลักฐาน <small>(แนบได้หลายไฟล์)</small>';
  if (!files.length) { box.innerHTML = '<p class="hint">ยังไม่มี แนบได้ทีหลัง</p>'; return; }
  files.forEach(f => {
    const a = document.createElement('div');
    a.className = 'b-file';
    const link = document.createElement('a');
    link.href = f.url; link.target = '_blank'; link.rel = 'noopener'; link.className = 'bf-thumb';
    if (f.thumb) { const img = document.createElement('img'); img.src = f.thumb; img.alt = ''; link.appendChild(img); }
    else { const i = document.createElement('span'); i.className = 'ficon'; i.textContent = f.mime === 'application/pdf' ? 'PDF' : '📄'; link.appendChild(i); }
    // ชนิดหลักฐาน: เปลี่ยนได้ทีละไฟล์
    const sel = document.createElement('select');
    sel.className = 'bf-kind';
    sel.setAttribute('aria-label', 'ชนิดหลักฐาน');
    Object.entries(KIND).forEach(([k, v]) => sel.add(new Option(v.icon + ' ' + v.name, k)));
    sel.value = KIND[f.kind] ? f.kind : 'other';
    sel.onchange = async () => {
      const id = editing.id;
      f.kind = sel.value;
      try {
        const { bill } = await api('bill_filekind', { id, fileId: f.id, kind: sel.value });
        upsert(bill);
        if (editing && editing.id === id) { editing = bill; form.elements.status.value = bill.status; renderSteps(); renderFiles(); }
        render();
      } catch (e) { showStatus('เปลี่ยนชนิดไม่สำเร็จ: ' + e.message); }
    };
    const open = document.createElement('a');
    open.href = f.url; open.target = '_blank'; open.rel = 'noopener'; open.className = 'bf-open'; open.textContent = 'เปิดดู';
    const og = document.createElement('button');
    og.type = 'button';
    const paintOg = () => { og.className = 'bf-orig' + (isOrig(f) ? ' on' : ''); og.textContent = isOrig(f) ? '📄 มีตัวจริง · ไม่แนบท้ายใบเบิก' : '🖨 แนบภาพท้ายใบเบิก'; };
    paintOg();
    og.onclick = async () => {
      const id = editing.id, v = !isOrig(f);
      f.orig = v; paintOg();
      try { const { bill } = await api('bill_fileorig', { id, fileId: f.id, orig: v }); upsert(bill); if (editing && editing.id === id) editing = { ...editing, files: bill.files }; }
      catch (e) { showStatus('บันทึกไม่สำเร็จ: ' + e.message); }
    };
    const line = document.createElement('div');
    line.className = 'bf-line';
    line.append(open, og);
    const info = document.createElement('div');
    info.className = 'bf-info';
    info.append(sel, line);
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'b-x'; x.textContent = '×'; x.setAttribute('aria-label', 'เอาหลักฐานนี้ออก');
    x.onclick = async () => {
      if (!confirm('เอาหลักฐานนี้ออก? (ไฟล์จะไปอยู่ถังขยะของ Google Drive)')) return;
      try {
        const { bill } = await api('bill_unfile', { id: editing.id, fileId: f.id });
        editing = bill; upsert(bill); renderFiles(); form.elements.status.value = bill.status; renderSteps(); render();
      } catch (e) { showStatus('เอาออกไม่สำเร็จ: ' + e.message); }
    };
    a.append(link, info, x);
    box.appendChild(a);
  });
}

/* VAT: มี / ไม่มี + ยอด VAT (เว้นว่าง = คิดจากยอด 7/107) */
function renderVat() {
  const f = form.elements;
  $('#bVat').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === f.vat.value));
  $('#bVatAmtWrap').hidden = f.vat.value !== 'yes';
  const amt = Number(String(f.amount.value).replace(/,/g, '')) || 0;
  f.vatAmt.placeholder = amt ? 'คิดให้ ≈ ' + r2(amt * 7 / 107) : 'ยอด VAT';
}
$('#bVat').querySelectorAll('button').forEach(x => x.onclick = () => {
  const f = form.elements;
  f.vat.value = f.vat.value === x.dataset.v ? '' : x.dataset.v;
  renderVat();
});
form.elements.amount.addEventListener('input', () => renderVat());

/* สถานะในหน้ารายละเอียด: แตะขั้นที่ต้องการ (มีผลทันที) */
const STEPS = [['draft', '📝', 'ขาดหลักฐาน'], ['ready', '📎', 'พร้อมเบิก'], ['submitted', '📤', 'รอเงินคืน'], ['paid', '✅', 'ได้เงินคืนแล้ว']];
function renderSteps() {
  const box = $('#bSteps');
  box.innerHTML = '';
  if (!editing) return;
  const cur = form.elements.status.value || editing.status;
  const idx = STEPS.findIndex(x => x[0] === cur);
  STEPS.forEach(([st, ic, name], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'b-step' + (i < idx ? ' done' : '') + (i === idx ? ' on' : '');
    const when = st === 'submitted' ? editing.submitted : st === 'paid' ? editing.paid : '';
    b.innerHTML = '<span class="ic"></span><span class="nm"></span><small></small>';
    b.querySelector('.ic').textContent = ic;
    b.querySelector('.nm').textContent = name;
    b.querySelector('small').textContent = i <= idx && when ? short(when) : (st === 'submitted' && i === idx && editing.claim ? editing.claim : '');
    b.onclick = async () => {
      if (st === cur) return;
      if (st === 'ready' && !hasProof(editing)) { alert('ต้องแนบหลักฐานก่อน (ใบเสร็จ ใบกำกับภาษี หรือสลิปก็ได้) ถึงจะพร้อมเบิก'); return; }
      const id = editing.id;
      form.elements.status.value = st;
      editing = { ...editing, status: st };
      renderSteps();
      await quickMark([bills.find(x => x.id === id) || editing], st, true);
      const nb = bills.find(x => x.id === id);
      if (nb && editing && editing.id === id) { editing = { ...editing, status: nb.status, submitted: nb.submitted, paid: nb.paid, claim: nb.claim }; form.elements.status.value = nb.status; renderSteps(); }
    };
    box.appendChild(b);
  });
}

form.elements.org.addEventListener('change', () => {
  const sel = form.elements.org;
  if (sel.value !== '__new') return;
  const o = addOrg();
  orgOptions(sel, o ? o.id : '', true);
  if (o) showStatus(`เพิ่ม ${orgName(o)} แล้ว · ใส่ที่อยู่/ผู้อนุมัติได้ที่ "ทำใบเบิก" → ข้อมูลใบเบิก`);
});
form.addEventListener('submit', async () => {
  if (!editing) return;
  const f = form.elements;
  const b = { ...editing };
  ['date', 'desc', 'project', 'cat', 'pay', 'vendor', 'note', 'vat'].forEach(k => { b[k] = f[k].value.trim(); });
  b.org = f.org.value === orgList()[0].id || f.org.value === '__new' ? '' : f.org.value;   // ที่แรก (TIBD) เก็บเป็นค่าว่าง
  b.vatAmt = b.vat === 'yes' ? String(f.vatAmt.value).replace(/,/g, '').trim() : '';
  b.amount = Number(String(f.amount.value).replace(/,/g, '')) || 0;
  if ((b.date !== editing.date || b.amount !== Number(editing.amount)) && !dupWarn(b)) { dlg.showModal(); return; }
  const statusChanged = f.status.value !== editing.status;
  b.status = f.status.value;
  editing = null;
  upsert(b);
  render();
  try {
    const payload = { ...b };
    if (!statusChanged) delete payload.status;   // ให้ระบบเลื่อนสถานะตามหลักฐานเอง
    upsert((await api('bill_save', { bill: payload })).bill);
    render();
  } catch (e) { showStatus('บันทึกไม่สำเร็จ: ' + e.message); }
});
$('#btnBCancel').onclick = () => { editing = null; dlg.close(); };
$('#btnBDelete').onclick = async () => {
  if (!editing || !confirm('ลบบิลนี้? (ไฟล์หลักฐานจะไปอยู่ถังขยะของ Google Drive)')) return;
  const id = editing.id;
  bills = bills.filter(b => b.id !== id);
  LS.set('bills', bills);
  editing = null;
  dlg.close();
  render();
  try { await api('bill_delete', { id }); } catch (e) { showStatus('ลบไม่สำเร็จ: ' + e.message); }
};
$('#btnAttach').onclick = () => askKind(editing);

/* ---------- แนบหลักฐาน ---------- */
const kDlg = $('#kDlg');
function askKind(b) {
  attachFor = b;
  $('#kFor').textContent = `${short(b.date)} · ${b.desc} · ${baht(b.amount)}`;
  kDlg.showModal();
}
$('#btnKCancel').onclick = () => kDlg.close();

/* 📷 ถ่าย/เลือกรูปใบเสร็จ → สร้างบิลใหม่ เติมวันที่ ยอด ร้าน จากรูป */
$('#btnSnap').onclick = () => {
  snapNew = true;
  attachFor = null;
  attachKind = 'auto';
  $('#bFile').value = '';
  $('#bFile').click();
};
kDlg.querySelectorAll('[data-kind]').forEach(btn => btn.onclick = () => {
  attachKind = btn.dataset.kind;
  kDlg.close();
  $('#bFile').value = '';
  $('#bFile').click();
});

$('#bFile').addEventListener('change', async e => {
  const files = [...e.target.files];
  const isSnap = snapNew;
  snapNew = false;
  if (!files.length) return;
  if (isSnap) {
    if (files.length > 1) { const how = await askMany(files.length); if (how === 'split') snapMany(files); else if (how === 'one') snapBill(files); return; }
    snapBill(files); return;
  }
  if (!attachFor) return;
  let found = null, filled = {}, prev = {};   // สิ่งที่อ่านได้ / ที่ระบบเติมให้ / ค่าเดิม
  const before = { ...attachFor };
  const reads = [];
  for (let i = 0; i < files.length; i++) {
    try {
      const prep = await prepare(files[i]);
      busyStart(prep.thumb, files.length > 1 ? `ไฟล์ ${i + 1}/${files.length}` : '');
      const res = await api('bill_upload', { id: attachFor.id, kind: attachKind, ...prep });
      attachFor = res.bill;
      upsert(res.bill);
      if (res.ocr && (res.ocr.date || res.ocr.amount || res.ocr.vendor) && !found) found = res.ocr;
      if (res.ocr) reads.push(res.ocr);
      Object.entries(res.filled || {}).forEach(([k, v]) => { if (!(k in filled)) { filled[k] = v; prev[k] = (res.prev || {})[k] ?? before[k] ?? ''; } });
      render();
    } catch (err) {
      busyEnd();
      showStatus('อัปโหลดไม่สำเร็จ: ' + err.message);
      return;
    }
  }
  busyEnd();
  // แนบหลายใบพร้อมกันและบิลยังไม่มียอด → รวมยอดทุกใบ (สลิปที่ยอดเท่าใบเสร็จไม่นับซ้ำ)
  if (files.length > 1 && !(Number(before.amount) > 0)) {
    const total = sumReads(reads);
    if (total > 0 && Math.abs(total - Number(attachFor.amount || 0)) > 0.009) {
      try {
        const r = await api('bill_save', { bill: { ...attachFor, amount: total } });
        attachFor = r.bill; upsert(r.bill); render();
        filled.amount = String(total); prev.amount = before.amount || '';
      } catch (err) { showStatus('รวมยอดไม่สำเร็จ: ' + err.message); }
    }
  }
  const b = attachFor;
  const inDlg = editing && editing.id === b.id && dlg.open;
  if (inDlg) {
    // กำลังแก้อยู่: ใส่เฉพาะช่องที่ระบบเติม (ช่องอื่นที่พิมพ์ค้างไว้ไม่หาย)
    const f = form.elements;
    Object.entries(filled).forEach(([k, v]) => { if (f[k]) f[k].value = v; });
    editing = { ...b };
    f.status.value = b.status;
    renderFiles(); renderSteps(); renderCats(); renderVat();
  } else {
    openDlg(b);
  }
  showRead(found, filled, prev, b);
});

/* แสดงว่าอ่านอะไรได้ และเติมอะไรให้แล้ว (กดใช้ค่าเดิมได้) */
function showRead(ocr, filled, prev, b) {
  const box = $('#bSuggest');
  box.innerHTML = '';
  const f = form.elements;
  const NAME = { date: 'วันที่', amount: 'ยอด', vendor: 'ร้าน', cat: 'หมวด', desc: 'รายละเอียด', vat: 'VAT', vatAmt: 'ยอด VAT' };
  const show = (k, v) => k === 'date' ? short(v) : (k === 'amount' || k === 'vatAmt') ? baht(v) : k === 'vat' ? (v === 'yes' ? 'มี' : v === 'no' ? 'ไม่มี' : '-') : v;
  const head = document.createElement('p');
  if (!ocr) {
    head.textContent = '📎 แนบแล้ว · อ่านวันที่/ยอดจากไฟล์นี้ไม่ได้ กรอกเองได้เลย';
    box.appendChild(head);
    box.hidden = false;
    return;
  }
  const keys = Object.keys(filled);
  head.textContent = keys.length
    ? '🔎 อ่านจากหลักฐานแล้วเติมให้: ' + keys.map(k => `${NAME[k]} ${show(k, filled[k])}`).join(' · ')
    : '🔎 อ่านจากหลักฐานได้: ' + [ocr.date && 'วันที่ ' + short(ocr.date), ocr.amount && 'ยอด ' + baht(ocr.amount), ocr.vendor && 'ร้าน ' + ocr.vendor].filter(Boolean).join(' · ');
  box.appendChild(head);
  const btns = document.createElement('div');
  btns.className = 'b-sg-btns';
  const add = (label, fn) => {
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'mini';
    x.textContent = label;
    x.onclick = () => { fn(); x.disabled = true; x.textContent = '✓ ' + label; syncCats(); renderVat(); };
    btns.appendChild(x);
  };
  // ย้อนค่าที่เติม (เฉพาะที่เดิมมีค่า)
  keys.filter(k => k !== 'vat' && k !== 'vatAmt' && (k === 'date' || (prev[k] && Number(prev[k]) !== 0))).forEach(k =>
    add(`↩ ใช้${NAME[k]}เดิม ${show(k, prev[k])}`, () => { f[k].value = prev[k]; }));
  // ที่อ่านได้แต่ไม่ได้เติม เพราะไม่อยากทับของเดิม
  if (ocr.date && !('date' in filled) && ocr.date !== f.date.value)
    add(`ใช้วันที่ ${short(ocr.date)}/${String(+ocr.date.slice(0, 4) + 543).slice(2)}`, () => { f.date.value = ocr.date; });
  if (ocr.amount && !('amount' in filled) && Number(ocr.amount) !== Number(f.amount.value)) {
    add(`ใช้ยอด ${baht(ocr.amount)}`, () => { f.amount.value = ocr.amount; });
    if ((b.files || []).length > 1 && Number(f.amount.value))
      add(`รวมยอด = ${baht(Number(f.amount.value) + Number(ocr.amount))}`, () => { f.amount.value = Math.round((Number(f.amount.value) + Number(ocr.amount)) * 100) / 100; });
  }
  if (btns.children.length) box.appendChild(btns);
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = keys.length ? 'บันทึกให้แล้ว · ตรวจอีกครั้ง ถ้าแก้อะไรกด บันทึก' : 'กดปุ่มเพื่อใช้ค่าที่อ่านได้ แล้วกด บันทึก';
  box.appendChild(note);
  box.hidden = false;
}

/* ---------- หน้าจอ "กำลังอ่านใบเสร็จ" ---------- */
let busyTick = null;
function busyStart(img, extra) {
  const t0 = Date.now();
  $('#busyImg').hidden = !img;
  if (img) $('#busyImg').src = img;
  const steps = [[0, 'กำลังส่งรูป…'], [2, 'กำลังอ่านใบเสร็จ…'], [6, 'กำลังหายอดเงิน วันที่ ชื่อร้าน…'], [14, 'ใกล้เสร็จแล้ว…']];
  const tick = () => {
    const sec = Math.floor((Date.now() - t0) / 1000);
    $('#busyMsg').textContent = steps.filter(x => sec >= x[0]).pop()[1];
    $('#busySub').textContent = [extra, sec + ' วินาที · ปกติใช้ราว 5–10 วินาที'].filter(Boolean).join(' · ');
  };
  clearInterval(busyTick);
  tick();
  busyTick = setInterval(tick, 500);
  $('#busy').hidden = false;
}
function busyEnd() { clearInterval(busyTick); busyTick = null; $('#busy').hidden = true; }

/* รวมยอดหลายเอกสาร: สลิปที่ยอดเท่ากับใบเสร็จในชุดเดียวกัน = จ่ายบิลเดียวกัน ไม่นับซ้ำ */
function sumReads(os) {
  const left = os.filter(o => o.kind !== 'slip' && Number(o.amount) > 0).map(o => Number(o.amount));
  let total = left.reduce((s, x) => s + x, 0);
  os.filter(o => o.kind === 'slip' && Number(o.amount) > 0).forEach(o => {
    const i = left.findIndex(x => Math.abs(x - Number(o.amount)) < 0.01);
    if (i > -1) left.splice(i, 1); else total += Number(o.amount);
  });
  return Math.round(total * 100) / 100;
}

/* 📷 บิลใหม่จากรูป (เลือกได้หลายรูป = รวมเป็นบิลเดียว ยอดรวมทุกใบ): ระบบสร้างบิล เก็บไฟล์ อ่านข้อมูล แล้วเปิดให้ตรวจ */
async function snapBill(fileList) {
  const list = Array.isArray(fileList) ? fileList.slice(0, 10) : [fileList];
  const p = parseQuick($('#bInput').value);
  let preps;
  try { preps = await Promise.all(list.map(prepare)); } catch (err) { showStatus(err.message); return; }
  const prep = preps.length === 1 ? preps[0] : { files: preps, thumb: preps[0].thumb };
  busyStart(preps[0].thumb, preps.length > 1 ? `${preps.length} ไฟล์ · รวมเป็นบิลเดียว` : '');
  const t = { id: uid(), project: p.project };
  if (p.desc) t.desc = p.desc;
  if (p.amount !== null) t.amount = p.amount;
  if (p.date) t.date = p.date;
  let res;
  try { res = await api('bill_snap', { bill: t, ...prep }); }
  catch (err) { busyEnd(); showStatus('อ่านใบเสร็จไม่สำเร็จ: ' + err.message); return; }
  busyEnd();
  $('#bInput').value = '';
  const b = res.bill, ocr = res.ocr || {};
  upsert(b); render();
  openDlg(b);
  const box = $('#bSuggest');
  box.innerHTML = '';
  const got = [ocr.date && 'วันที่', ocr.amount && 'ยอดเงิน', ocr.vendor && 'ชื่อร้าน', ocr.cat && 'หมวด'].filter(Boolean);
  const p1 = document.createElement('p');
  p1.textContent = got.length ? '🔎 อ่านได้: ' + got.join(' · ') : '📷 แนบรูปแล้ว แต่อ่านข้อมูลไม่ได้ กรอกเองได้เลย';
  if ((res.parts || []).length > 1) {
    const pp = document.createElement('p');
    pp.textContent = '🧾 รวม ' + res.parts.length + ' ไฟล์: ' + res.parts.map(x => x.amount ? '฿' + Number(x.amount).toLocaleString('th-TH') + (x.kind === 'slip' ? ' (สลิป)' : '') : '?').join(' + ') + ' = ฿' + Number(b.amount || 0).toLocaleString('th-TH') + (res.parts.some(x => x.kind === 'slip') ? ' · สลิปที่ยอดเท่าใบเสร็จไม่นับซ้ำ' : '');
    box.append(pp);
  }
  const p2 = document.createElement('p');
  p2.className = 'hint';
  p2.textContent = got.length ? 'ตรวจให้ถูกก่อนกดบันทึก (อ่านอัตโนมัติอาจผิดได้)' : 'รูปชัด ไม่เอียง เห็นทั้งใบ จะอ่านได้ดีขึ้น';
  box.append(p1, p2);
  box.hidden = false;
  if (!ocr.amount && !p.amount) setTimeout(() => form.elements.amount.focus(), 60);
}

/* 📷 เลือกหลายรูป: ถามว่ารวมเป็นบิลเดียว หรือแยกบิลละใบ */
function askMany(n) {
  let d = $('#manyDlg');
  if (!d) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="manyDlg" class="rem-dlg"><form method="dialog"><h2 tabindex="-1" autofocus></h2>
      <div class="rem-opts many-opts"><button type="button" data-v="split"><b>🧾🧾 แยกบิลละใบ</b><small>ใบเสร็จคนละร้าน/คนละวัน · อ่านทีละใบให้เอง</small></button>
      <button type="button" data-v="one"><b>🧾 รวมเป็นบิลเดียว</b><small>ใบเสร็จ + สลิป หรือบิลยาวหลายหน้าของรายการเดียวกัน</small></button></div>
      <div class="dlg-actions"><span class="spacer"></span><button type="button" class="ghost" data-v="">ยกเลิก</button></div></form></dialog>`);
    d = $('#manyDlg');
  }
  d.querySelector('h2').textContent = `เลือกมา ${n} ไฟล์`;
  return new Promise(ok => {
    d.onclick = e => { const b = e.target.closest('[data-v]'); if (b) { d.close(); ok(b.dataset.v); } else if (e.target === d) { d.close(); ok(''); } };
    d.oncancel = () => ok('');
    d.showModal();
  });
}
/** แยกบิลละใบ: อ่านทีละไฟล์ (สูงสุด 15) แล้วพาไปดูรายการที่ต้องตรวจ */
async function snapMany(files) {
  const list = files.slice(0, 15), p = parseQuick($('#bInput').value);
  let ok = 0, fail = 0, noAmt = 0;
  const got = [];
  for (let i = 0; i < list.length; i++) {
    let prep;
    try { prep = await prepare(list[i]); } catch (err) { fail++; continue; }
    busyStart(prep.thumb, `ใบที่ ${i + 1}/${list.length}`);
    const t = { id: uid(), project: p.project };
    try {
      const res = await api('bill_snap', { bill: t, ...prep });
      upsert(res.bill); ok++; got.push(res.bill);
      if (!Number(res.bill.amount)) noAmt++;
    } catch (err) { fail++; }
  }
  busyEnd();
  $('#bInput').value = '';
  render();
  // บิลที่วันที่ไม่ใช่เดือนที่ดูอยู่ จะไม่ขึ้นในรายการ → บอกว่าไปอยู่เดือนไหน
  const away = {};
  got.filter(b => b.date && !inMonth(b, sumMonth)).forEach(b => { const m = b.date.slice(0, 7); away[m] = (away[m] || 0) + 1; });
  const awayTxt = Object.keys(away).sort().map(m => `${monthShort(m)} ${away[m]}`).join(', ');
  const msg = `🧾 เพิ่ม ${ok} บิล` + (noAmt ? ` · ${noAmt} ใบอ่านยอดไม่ได้ กรอกเอง` : '') + (awayTxt ? ` · อยู่เดือนอื่น: ${awayTxt}` : '') + (fail ? ` · ไม่สำเร็จ ${fail} ไฟล์ ลองส่งใหม่` : '') + (files.length > 15 ? ` · ส่งได้ครั้งละ 15 ไฟล์` : '');
  if (fail || awayTxt) showStatus(msg + (fail ? '' : ' · ตรวจยอดอีกครั้งนะ'), !fail); else toast(msg + ' · ตรวจยอดอีกครั้งนะ');
  go('list/all');
}

/* ย่อรูปก่อนส่ง (ประหยัดเน็ตและพื้นที่) + ทำรูปเล็กไว้แสดงในแอป */
async function prepare(file) {
  if (file.type === 'application/pdf') {
    if (file.size > 10 * 1024 * 1024) throw new Error('PDF ใหญ่เกิน 10MB');
    return { mime: 'application/pdf', data: await toB64(file), thumb: '' };
  }
  const img = await loadImage(file);
  return {
    mime: 'image/jpeg',
    data: draw(img, 1800, 0.82).split(',')[1],
    thumb: draw(img, 160, 0.6),
  };
}
function loadImage(file) {
  return new Promise((ok, bad) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => bad(new Error('เปิดรูปนี้ไม่ได้'));
    img.src = url;
  });
}
function draw(img, max, q) {
  const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * r);
  c.height = Math.round(img.naturalHeight * r);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
function toB64(file) {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = () => bad(new Error('อ่านไฟล์ไม่ได้'));
    r.readAsDataURL(file);
  });
}

/* ---------- ใบเบิก (แยก/รวม มี VAT · ไม่มี VAT) ---------- */
const cDlg = $('#cDlg');
let cVat = '*';
$('#cSplit').checked = LS.get('claimSplit', false);
$('#cSplit').onchange = () => { LS.set('claimSplit', $('#cSplit').checked); updateTotal(); };
$('#cAttach').checked = LS.get('claimAttach', true);
let cSize = LS.get('claimSize', 'full');
const paintSize = () => $('#cSize').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === cSize));
paintSize();
$('#cSize').querySelectorAll('button').forEach(x => x.onclick = () => { cSize = x.dataset.v; LS.set('claimSize', cSize); paintSize(); });

/* PDF → ภาพทุกหน้า (ใช้ pdf.js โหลดเมื่อจำเป็น) */
let pdfjsReady = null;
function loadPdfJs() {
  if (!pdfjsReady) pdfjsReady = new Promise((ok, bad) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; ok(window.pdfjsLib); };
    sc.onerror = () => { pdfjsReady = null; bad(new Error('โหลดตัวอ่าน PDF ไม่ได้')); };
    document.head.appendChild(sc);
  });
  return pdfjsReady;
}
async function pdfPages(b64, max = 15) {
  const lib = await loadPdfJs();
  const bytes = Uint8Array.from(atob(b64), ch => ch.charCodeAt(0));
  const pdf = await lib.getDocument({ data: bytes, isEvalSupported: false }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(pdf.numPages, max); i++) {
    const page = await pdf.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 1700 / v1.width });   // กว้าง ~1700px ≈ 200dpi บน A4
    const cv = document.createElement('canvas');
    cv.width = vp.width; cv.height = vp.height;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    out.push(cv.toDataURL('image/jpeg', 0.88));
  }
  return { pages: out, total: pdf.numPages };
}
$('#cAttach').onchange = () => LS.set('claimAttach', $('#cAttach').checked);
$('#cVat').querySelectorAll('button').forEach(x => x.onclick = () => { cVat = x.dataset.v; renderClaim(); });
$('#btnClaim').onclick = () => {
  const ready = bills.filter(b => b.status === 'ready');
  // เบิกจาก: เริ่มที่ที่มีบิลพร้อมเบิกมากสุด
  const cnt = {};
  ready.forEach(b => { const id = orgOf(b).id; cnt[id] = (cnt[id] || 0) + 1; });
  cfgOrg = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || orgList()[0].id;
  orgOptions($('#cOrg'), cfgOrg);
  $('#cOrg').closest('label').hidden = orgList().length < 2;
  cVat = '*';
  $('#cDate').value = today();
  fillProj();
  renderClaim();
  loadCfg();
  cDlg.showModal();
};
function fillProj() {
  const ready = bills.filter(b => b.status === 'ready' && orgOf(b).id === cfgOrg);
  const projs = [...new Set(ready.map(b => b.project || ''))];
  const sel = $('#cProj');
  sel.innerHTML = '';
  sel.add(new Option('ทั้งหมด', '*'));
  projs.forEach(p => sel.add(new Option(p || 'ไม่ระบุโปรเจ็ค', p)));
  sel.closest('label').hidden = projs.length < 2;
}
$('#cOrg').onchange = () => { cfgOrg = $('#cOrg').value; fillProj(); renderClaim(); fillCfg(); };
$('#cProj').onchange = renderClaim;
function claimItems() {
  return [...$('#cList').querySelectorAll('input:checked')].map(i => bills.find(b => b.id === i.value)).filter(Boolean);
}
const isVat = b => vatOf(b) === 'yes';
function renderClaim() {
  const p = $('#cProj').value;
  $('#cVat').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === cVat));
  const list = bills.filter(b => b.status === 'ready' && orgOf(b).id === orgById(cfgOrg).id && (p === '*' || (b.project || '') === p)
      && (cVat === '*' || (cVat === 'yes' ? isVat(b) : !isVat(b))))
    .sort((a, b) => (isVat(b) - isVat(a)) || (a.date || '').localeCompare(b.date || ''));
  const box = $('#cList');
  box.innerHTML = '';
  let lastGroup = null;
  list.forEach(b => {
    const g = isVat(b) ? 'yes' : 'no';
    if (cVat === '*' && g !== lastGroup) {
      const h = document.createElement('p');
      h.className = 'c-group';
      h.textContent = g === 'yes' ? '🧾 มี VAT' : 'ไม่มี VAT';
      box.appendChild(h);
      lastGroup = g;
    }
    const lab = document.createElement('label');
    lab.className = 'meet';
    lab.innerHTML = '<input type="checkbox" checked><span><span class="t"></span><span class="s"></span></span><b class="c-amt"></b>';
    lab.querySelector('input').value = b.id;
    lab.querySelector('.t').textContent = b.desc;
    lab.querySelector('.s').textContent = [short(b.date), b.project, isVat(b) ? 'VAT ' + baht(vatAmtOf(b)) : '', (b.files || []).map(f => KIND[f.kind].name).join(', ')].filter(Boolean).join(' · ');
    lab.querySelector('.c-amt').textContent = baht(b.amount);
    lab.querySelector('input').onchange = updateTotal;
    box.appendChild(lab);
  });
  if (!list.length) box.innerHTML = '<p class="empty small">ไม่มีรายการพร้อมเบิกตามที่เลือก</p>';
  updateTotal();
}
function claimGroups() {
  const items = claimItems();
  const v = items.filter(isVat), n = items.filter(b => !isVat(b));
  const split = $('#cSplit').checked && v.length && n.length;
  return { items, v, n, split };
}
function updateTotal() {
  const { items, v, n, split } = claimGroups();
  $('#cTotal').textContent = `${baht(sum(items))} (${items.length} รายการ)`;
  $('#cVatSum').textContent = items.length
    ? `🧾 มี VAT ${baht(sum(v))} (ก่อน VAT ${baht(sum(v) - v.reduce((s, b) => s + vatAmtOf(b), 0))} · VAT ${baht(v.reduce((s, b) => s + vatAmtOf(b), 0))}) · ไม่มี VAT ${baht(sum(n))}` +
      (split ? ' · จะออกเป็น 2 ใบ' : '')
    : '';
  $('#cSplitWrap').hidden = !(v.length && n.length);
  const fs = items.flatMap(b => b.files || []);
  const att = fs.filter(f => !isOrig(f)).length;
  $('#cAttachN').textContent = items.length ? `แนบภาพ ${att} ไฟล์ · ใช้ตัวจริง ${fs.length - att} ไฟล์` : '';
  $('#btnSubmitted').disabled = !items.length;
}
const claimDate = () => $('#cDate').value || today();   // วันที่ในใบเบิก (แก้ได้)
function claimNo(ymdStr) {
  const d = new Date((ymdStr || today()) + 'T00:00:00');
  const o = orgById(cfgOrg), nm = (o.short || o.company || 'อื่น').replace(/[\s/]+/g, '').slice(0, 12), tag = isMainOrg(o) ? '' : nm + '-';   // ไม่มีชื่อย่อ = ใช้ต้นชื่อเต็ม (กันเลขซ้ำกับ TIBD)   // ที่อื่นที่ไม่ใช่ TIBD: ใส่ชื่อย่อในเลขที่
  return `เบิก-${tag}${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}
/* ชุดเอกสาร: รวม = 1 ใบ (แบ่งหัวข้อ มี/ไม่มี VAT) | แยก = 2 ใบ เลขต่อท้าย -V / -N */
function claimDocs() {
  const { items, v, n, split } = claimGroups();
  const no = claimNo(claimDate());
  if (split) return [{ no: no + '-V', title: 'รายการที่มี VAT (ใบกำกับภาษี)', groups: [['', v]] }, { no: no + '-N', title: 'รายการที่ไม่มี VAT', groups: [['', n]] }];
  const groups = v.length && n.length ? [['มี VAT', v], ['ไม่มี VAT', n]] : [['', items]];
  return [{ no, title: '', groups }];
}
$('#btnCopy').onclick = async () => {
  const head = ['ลำดับ', 'วันที่', 'รายละเอียด', 'โปรเจ็ค', 'หมวด', 'หลักฐาน', 'VAT', 'ยอดก่อน VAT', 'ยอด VAT', 'จำนวนเงิน'];
  const rows = [];
  claimDocs().forEach((d, di) => {
    if (di) rows.push([]);
    rows.push([d.no + (d.title ? ' · ' + d.title : '')], head);
    let i = 0;
    d.groups.forEach(([g, list]) => {
      if (g) rows.push(['', '', g]);
      list.forEach(b => rows.push([++i, b.date, b.desc, b.project, b.cat, (b.files || []).map(f => KIND[f.kind].name).join(', '),
        isVat(b) ? 'มี' : 'ไม่มี', Number(b.amount) - vatAmtOf(b), vatAmtOf(b), Number(b.amount)]));
    });
    const all = d.groups.flatMap(x => x[1]);
    const vt = all.reduce((s, b) => s + vatAmtOf(b), 0);
    rows.push(['', '', 'รวม', '', '', '', '', sum(all) - vt, vt, sum(all)]);
  });
  const tsv = rows.map(r => r.join('\t')).join('\n');
  try { await navigator.clipboard.writeText(tsv); $('#btnCopy').textContent = '✅ คัดลอกแล้ว'; }
  catch { prompt('คัดลอกตารางนี้', tsv); }
  setTimeout(() => { $('#btnCopy').textContent = '📋 คัดลอกตาราง (วางใน Excel/อีเมล)'; }, 2500);
};
/* ---------- ข้อมูลบนใบเบิก (เก็บที่ระบบ ใช้ได้ทุกเครื่อง) ---------- */
const CFG_DEFAULT = { company: 'บริษัท ทีไอบีดี จำกัด', short: 'TIBD', addr: '8/24 ซอยนาวงประชาพัฒนา 6 แขวงสีกัน เขตดอนเมือง กรุงเทพมหานคร',
  contact: '', payer: '', payee: 'นิติธร สีดำ', payeeAddr: '', payeeId: '', wht: '', idFile: '', idShow: true };
/* 🏢 เบิกได้หลายบริษัท/โครงการ: ข้อมูลหัวใบเบิกแยกต่อที่ (orgs) · ข้อมูลผู้รับเงินใช้ร่วม
   บิลเก็บ id ที่เบิกในช่อง org · ว่าง = ที่แรก (TIBD) บิลเดิมจึงไม่ต้องแก้ */
const ORG_F = ['company', 'short', 'addr', 'contact', 'payer', 'wht', 'acct'];
const CF = { company: '#cfCompany', short: '#cfShort', addr: '#cfAddr', contact: '#cfContact', payer: '#cfPayer', payee: '#cfPayee', payeeAddr: '#cfPayeeAddr', payeeId: '#cfPayeeId', wht: '#cfWht', acct: '#cfAcct' };
let claimCfg = withOrgs({ ...CFG_DEFAULT, ...LS.get('claimCfg', {}) });
let cfgOrg = '';   // id ของที่เบิกที่กำลังแก้/ทำใบเบิก
function withOrgs(c) {
  if (!Array.isArray(c.orgs) || !c.orgs.length) c.orgs = [Object.assign({ id: 'tibd' }, ...ORG_F.map(k => ({ [k]: c[k] || '' })))];   // ย้ายข้อมูลเดิม (ชุดเดียว) เป็นที่แรก
  return c;
}
const orgList = () => claimCfg.orgs;
const orgById = id => orgList().find(o => o.id === id) || orgList()[0];
const orgOf = b => orgById(b.org || '');
const orgName = o => o.short || (o.company && o.company.length > 18 ? o.company.slice(0, 18) + '…' : o.company) || 'ไม่มีชื่อ';   // ไม่มีชื่อย่อ = ตัดชื่อยาวให้สั้น
const isMainOrg = o => o === orgList()[0];
/** ข้อมูลที่ใช้บนใบเบิกของที่นั้น = ข้อมูลผู้รับเงิน + หัวบริษัท/โครงการ */
const orgCfg = id => Object.assign({}, claimCfg, ...ORG_F.map(k => ({ [k]: orgById(id)[k] || '' })));
function orgOptions(sel, cur, withNew) {
  sel.innerHTML = '';
  const cnt = {};
  if (sel.id === 'cOrg') bills.forEach(b => { if (b.status === 'ready') { const id = orgOf(b).id; cnt[id] = (cnt[id] || 0) + 1; } });   // ใบเบิก: บอกจำนวนบิลพร้อมเบิก
  orgList().forEach(o => sel.add(new Option(orgName(o) + (o.company && o.short && o.company !== o.short ? ' · ' + o.company : '') + (cnt[o.id] ? ` (${cnt[o.id]})` : ''), o.id)));
  // บิลชี้ไปที่เบิกที่เครื่องนี้ยังไม่รู้จัก → คงค่าเดิมไว้ (กันบันทึกแล้วกลายเป็น TIBD)
  if (cur && !orgList().some(o => o.id === cur)) sel.add(new Option('ที่เบิกอื่น (ยังโหลดชื่อไม่เสร็จ)', cur));
  if (withNew) sel.add(new Option('＋ เพิ่มบริษัท/โครงการใหม่…', '__new'));
  sel.value = cur && [...sel.options].some(op => op.value === cur) ? cur : orgById(cur || '').id;
}
function addOrg() {
  const name = (prompt('ชื่อบริษัท/โครงการที่จะเบิก (ชื่อย่อ เช่น บพท. หรือ ABC)') || '').trim();
  if (!name) return null;
  const o = { id: 'o' + Date.now().toString(36), company: name, short: name, addr: '', contact: '', payer: '', wht: '', acct: '' };
  claimCfg.orgs.push(o);
  saveCfg();
  return o;
}
function fillCfg() {
  const o = orgById(cfgOrg);
  Object.entries(CF).forEach(([k, sel]) => { $(sel).value = (ORG_F.includes(k) ? o[k] : claimCfg[k]) || ''; });
  $('#cfOrgH').textContent = `🏢 ข้อมูลของ ${orgName(o)}` + (orgList().length > 1 ? ' (เลือกที่ช่อง "เบิกจาก" ด้านบน)' : '');
  $('#cfOrgDel').hidden = isMainOrg(o);
  $('#cfIdShow').checked = claimCfg.idShow !== false;
  $('#cfIdState').textContent = claimCfg.idFile ? '✅ อัปโหลดแล้ว' : 'ยังไม่มี';
  $('#cfIdDel').hidden = !claimCfg.idFile;
  $('#cfIdBtn').textContent = claimCfg.idFile ? '📇 เปลี่ยนรูปบัตร' : '📇 อัปโหลดสำเนาบัตรประชาชน';
}
function saveCfg() { LS.set('claimCfg', claimCfg); clearTimeout(cfgTimer); cfgTimer = setTimeout(() => api('claim_cfg_set', { cfg: claimCfg }).catch(err => showStatus('บันทึกข้อมูลใบเบิกไม่สำเร็จ: ' + err.message)), 500); }
$('#cfIdShow').onchange = () => { claimCfg.idShow = $('#cfIdShow').checked; saveCfg(); };
$('#cfIdBtn').onclick = () => { $('#cfIdFile').value = ''; $('#cfIdFile').click(); };
$('#cfIdFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  $('#cfIdState').textContent = 'กำลังอัปโหลด…';
  try {
    const prep = await prepare(file);
    const r = await api('claim_idcard', { data: prep.data, mime: prep.mime });
    claimCfg = withOrgs({ ...claimCfg, ...r.cfg });
    if (r.idNo && !claimCfg.payeeId) claimCfg.payeeId = r.idNo;   // อ่านเลขบัตรจากรูปได้ = เติมให้
    LS.set('claimCfg', claimCfg);
    if (r.idNo) api('claim_cfg_set', { cfg: claimCfg }).catch(() => {});
    fillCfg();
    $('#cfIdState').textContent = '✅ อัปโหลดแล้ว' + (r.idNo ? ' · อ่านเลขบัตรให้แล้ว ตรวจอีกครั้ง' : '');
  } catch (err) { $('#cfIdState').textContent = 'อัปโหลดไม่สำเร็จ: ' + err.message; }
};
$('#cfIdDel').onclick = async () => {
  if (!confirm('ลบสำเนาบัตรประชาชนออกจากระบบ? (ไฟล์จะไปอยู่ถังขยะของ Google Drive)')) return;
  try { const r = await api('claim_idcard', { remove: true }); claimCfg = withOrgs({ ...claimCfg, ...r.cfg }); LS.set('claimCfg', claimCfg); fillCfg(); }
  catch (err) { showStatus('ลบไม่สำเร็จ: ' + err.message); }
};
let cfgTimer = null;
Object.entries(CF).forEach(([k, sel]) => $(sel).addEventListener('input', () => {
  if (ORG_F.includes(k)) { orgById(cfgOrg)[k] = $(sel).value.trim(); if (k === 'short' || k === 'company') orgOptions($('#cOrg'), cfgOrg); }
  else claimCfg[k] = $(sel).value.trim();
  saveCfg();
}));
$('#cfOrgAdd').onclick = () => { const o = addOrg(); if (!o) return; cfgOrg = o.id; orgOptions($('#cOrg'), o.id); renderClaim(); fillCfg(); $('#cfCompany').focus(); };
$('#cfOrgDel').onclick = () => {
  const o = orgById(cfgOrg);
  if (isMainOrg(o)) return;
  const used = bills.filter(b => b.org === o.id).length;
  if (used) return showStatus(`ลบไม่ได้ ยังมี ${used} บิลที่เบิกจาก ${orgName(o)} (ย้ายบิลไปที่อื่นก่อน)`);
  if (!confirm(`ลบ "${orgName(o)}" ออกจากรายการที่เบิก?`)) return;
  claimCfg.orgs = orgList().filter(x => x !== o); saveCfg();
  cfgOrg = orgList()[0].id; orgOptions($('#cOrg'), cfgOrg); renderClaim(); fillCfg();
};
async function loadCfg() {
  fillCfg();
  try { const { cfg } = await api('claim_cfg'); if (cfg && Object.keys(cfg).length) { claimCfg = withOrgs({ ...CFG_DEFAULT, ...cfg }); LS.set('claimCfg', claimCfg); orgOptions($('#cOrg'), cfgOrg); fillCfg(); renderClaim(); } } catch {}
  if (!claimCfg.payee) $('#cCfg').open = true;   // ยังไม่ได้ใส่ชื่อผู้รับเงิน = เปิดให้กรอก
}

/* ตัวเลขเป็นคำอ่านภาษาไทย เช่น 5504 → ห้าพันห้าร้อยสี่บาทถ้วน */
function bahtText(n) {
  const D = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], U = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  const read = (s, high) => {
    s = String(s).replace(/^0+/, '');
    if (!s) return '';
    if (s.length > 6) return read(s.slice(0, -6)) + 'ล้าน' + read(s.slice(-6), true);
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const d = +s[i], pos = s.length - i - 1;
      if (!d) continue;
      if (pos === 0 && d === 1 && (s.length > 1 || high)) out += 'เอ็ด';
      else if (pos === 1 && d === 2) out += 'ยี่';
      else if (pos === 1 && d === 1) out += '';
      else out += D[d];
      out += U[pos];
    }
    return out;
  };
  const [bt, st] = Math.abs(Number(n) || 0).toFixed(2).split('.');
  return (read(bt) || 'ศูนย์') + 'บาท' + (+st ? read(st) + 'สตางค์' : 'ถ้วน');
}
const thDate = d => new Date((d || today()) + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
const thMonth = m => new Date(m + '-01T00:00:00').toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });

/* ---------- พิมพ์ใบเบิก: ใบสำคัญรับเงิน + รายงานสรุปแยกหมวด + รายการพร้อมภาพหลักฐาน ---------- */
/* ---------- ดูตัวอย่างใบเบิกในแอป + พิมพ์ ---------- */
// ใส่ #pvDoc นำหน้าทุก selector ให้สไตล์ใบเบิกไม่ไปโดนหน้าแอป (body → #pvDoc)
function scopeCss(css) {
  return css.replace(/(^|\})\s*([^{}@][^{}]*)\{/g, (m, b, sel) =>
    b + sel.split(',').map(x => { x = x.trim(); return x === 'body' ? '#pvDoc' : '#pvDoc ' + x; }).join(',') + '{');
}
// แสดงเป็นกระดาษ A4 (กว้าง 794px) ย่อให้พอดีจอ — ตอนพิมพ์ใช้ขนาดจริง
function pvFit() {
  const d = $('#pvDoc');
  if (d) d.style.zoom = Math.min(1, (window.innerWidth - 16) / 794);
}
window.addEventListener('resize', pvFit);
let pvMailFor = null;
function pvOpen(html, title) {
  let pv = $('#pv');
  if (!pv) {
    if (!document.getElementById('pvFont')) {
      const l = document.createElement('link');
      l.id = 'pvFont'; l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap';
      document.head.appendChild(l);
    }
    pv = document.createElement('div');
    pv.id = 'pv';
    pv.innerHTML = '<div class="pv-bar"><button type="button" id="pvClose" class="ghost">‹ กลับ</button><b id="pvTitle">ใบเบิก</b><button type="button" id="pvMail" class="ghost" hidden>✉️ อีเมล</button><button type="button" id="pvPrint" class="primary">🖨 พิมพ์ / บันทึก PDF</button></div><div id="pvDoc"></div>';
    document.body.appendChild(pv);
    $('#pvClose').onclick = () => { pv.hidden = true; document.body.classList.remove('pv-on'); };
    $('#pvPrint').onclick = () => { document.body.classList.add('printing'); setTimeout(() => { window.print(); }, 50); };
    window.addEventListener('afterprint', () => document.body.classList.remove('printing'));
  }
  $('#pvTitle').textContent = title || 'ใบเบิก';
  const mailFn = pvMailFor;
  $('#pvMail').hidden = !mailFn;
  $('#pvMail').onclick = () => { if (mailFn) mailFn(); };
  $('#pvPrint').disabled = !title;
  $('#pvDoc').innerHTML = html;
  pv.hidden = false;
  document.body.classList.add('pv-on');
  pvFit();
  cDlg.open && cDlg.close();
  pv.scrollTop = 0;
}

$('#btnPrint').onclick = async () => {
  if (!claimItems().length) return;
  // แสดงในแอป (ไม่ใช้หน้าต่างใหม่ — iPad/iPhone มักบล็อกป๊อปอัป)
  pvOpen('<p class="pv-wait">กำลังเตรียมใบเบิกและภาพหลักฐาน… (ถ้ามี PDF อาจใช้เวลาราว 30 วินาที)</p>');
  const c = orgCfg(cfgOrg);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const docs = claimDocs();
  const attach = $('#cAttach').checked;
  let imgs = {};
  const need = attach ? docs.flatMap(d => d.groups.flatMap(g => g[1])).flatMap(b => (b.files || []).filter(f => !isOrig(f))).map(f => f.id) : [];
  const showId = c.idFile && c.idShow !== false;
  if (showId) need.push(c.idFile);
  const full = cSize === 'full';
  if (need.length) { try { imgs = (await api('bill_images', { fileIds: need, full })).images || {}; } catch (e) { imgs = {}; } }
  // PDF: แปลงทุกหน้าเป็นภาพ (เต็มหน้า)
  for (const [id, im] of Object.entries(imgs)) {
    if (!im.pdfData) continue;
    try { const r = await pdfPages(im.pdfData); im.pages = r.pages; im.more = r.total - r.pages.length; } catch (e) {}
    delete im.pdfData;
  }

  const head = `<div class="co"><b>${esc(c.company)}</b><div>${esc(c.addr)}</div><div>${esc(c.contact)}</div></div>`;
  const doc = (d, idx) => {
    const all = d.groups.flatMap(x => x[1]).slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const total = sum(all);
    const months = [...new Set(all.map(b => (b.date || '').slice(0, 7)))].sort();
    const period = months.length === 1 ? 'ประจำเดือน' + thMonth(months[0]) : 'ระหว่าง ' + thMonth(months[0]) + ' – ' + thMonth(months[months.length - 1]);
    // แยกหมวด
    const cats = [];
    all.forEach(b => { const k = (b.cat || '').trim() || 'อื่นๆ'; let g = cats.find(x => x[0] === k); if (!g) cats.push(g = [k, []]); g[1].push(b); });
    const wht = Number(c.wht) || 0, whtAmt = Math.round(total * wht) / 100, net = total - whtAmt;
    const vatT = all.reduce((s, b) => s + vatAmtOf(b), 0);

    // 1) ใบสำคัญรับเงิน (ตามฟอร์มบริษัท)
    const idDigits = String(c.payeeId || '').replace(/\D/g, '').padEnd(13, ' ').slice(0, 13).split('');
    const boxes = (arr) => `<div class="bx">${arr.map(x => `<span>${x.trim() ? esc(x) : '&nbsp;'}</span>`).join('')}</div>`;
    const ROWS = Math.max(13, cats.length);
    const rows = Array.from({ length: ROWS }, (_, i) => {
      const g = cats[i];
      let rem = '';
      if (i < 4 || i >= 7) rem = i === 7 ? `<td class="rem" rowspan="${ROWS - 7}"></td>` : (i > 7 ? '' : '<td class="rem"></td>');
      if (i === 4) rem = `<td class="sb"><span>จำนวนเต็ม</span><b>${r2(total)}</b><span>บาท</span></td>`;
      if (i === 5) rem = `<td class="sb tax"><span>ภาษี</span><i>${wht ? wht : ''}</i><span>%</span><b>${wht ? r2(whtAmt) : ''}</b><span>บาท</span></td>`;
      if (i === 6) rem = `<td class="sb"><span>รับจริง</span><b>${r2(net)}</b><span>บาท</span></td>`;
      return `<tr><td class="c">${i + 1}</td><td></td><td>${g ? esc(g[0]) : ''}</td><td class="r">${g ? r2(sum(g[1])) : ''}</td>${rem}</tr>`;
    }).join('');
    const vDate = (() => { const t = new Date(claimDate() + 'T00:00:00'); const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return `${t.getDate()}-${M[t.getMonth()]}-${String(t.getFullYear() + 543).slice(2)}`; })();
    const idCard = showId && imgs[c.idFile] ? `<img class="idimg" src="${imgs[c.idFile].src}" alt="">` : '';
    const voucher = `<section class="page vch${idx ? ' pb' : ''}">
<div class="vh"><img class="logo" src="${new URL('logo-tibd.png', location.href).href}" alt="" onerror="this.remove()"><div><b>${esc(c.company)}</b><b>${esc(c.addr)}</b><b>${esc(c.contact)}</b></div></div>
<div class="vt-row"><div class="vt">ใบสำคัญรับเงิน</div></div>
<div class="vdate">วันที่ <span class="dl">${vDate}</span></div>
<div class="pl">
  <div class="pl-l">
    <p class="lb">รายละเอียดผู้รับเงิน</p>
    <div class="pf"><span>ชื่อ</span><div class="ln">${idCard ? '' : esc(c.payee)}</div></div>
    <div class="pf"><span>ที่อยู่</span><div class="ln">${idCard ? '' : esc(c.payeeAddr || '')}</div></div>
    <div class="pf"><span></span><div class="ln"></div></div>
    <div class="pf"><span></span><div class="ln"></div></div>
    ${idCard}
  </div>
  <div class="pl-r">
    <div>เลขที่บัตรประจำตัวประชาชน</div>${boxes(idDigits)}
    <div>เลขที่ประจำตัวผู้เสียภาษี</div>${boxes(Array(10).fill(' '))}
  </div>
</div>
<p class="rcv">ได้รับเงินจาก${esc(c.company)} เรียบร้อยแล้ว ดังรายการต่อไปนี้</p>
<table class="vtb"><colgroup><col style="width:9%"><col style="width:15%"><col style="width:36%"><col style="width:14%"><col style="width:26%"></colgroup>
<thead><tr><th>ลำดับที่</th><th>รหัสส่วนงาน</th><th>รายการ</th><th>จำนวนเงิน<br>(บาท)</th><th>หมายเหตุ</th></tr></thead>
<tbody>${rows}
<tr class="wd"><td>ตัวอักษร</td><td colspan="2" class="c">${bahtText(total)}</td><td class="r">${r2(total)}</td><td class="rem"></td></tr></tbody></table>
<div class="vsg"><div><div>ลงชื่อ <span class="dl w"></span></div><div>( <span class="dl n">${esc(c.payer)}</span> )</div><div>ผู้จ่าย</div></div>
<div><div>ลงชื่อ <span class="dl w"></span></div><div>( <span class="dl n">${esc(c.payee)}</span> )</div><div>ผู้รับเงิน</div></div></div>
<div class="vft"><u>หมายเหตุ&nbsp; สำหรับบุคคลภายนอก&nbsp; การรับชำระเงินในแต่ละครั้ง&nbsp; ผู้รับเงินจะต้องแนบสำเนาบัตรประจำตัวประชาชน</u><br>พร้อมลงลายมือชื่อรับรองเอกสาร</div>
</section>`;

    // 2) รายงานสรุป + 3) รายละเอียดแต่ละหมวดพร้อมภาพ
    let no = 0;
    const item = (b, k) => {
      no++;
      const files = b.files || [];
      const shots = attach ? files.filter(f => !isOrig(f)) : [];
      const origs = files.filter(isOrig);
      // ภาพของไฟล์: PDF หลายหน้า = หลายภาพ
      const pics = shots.flatMap(f => { const im = imgs[f.id]; if (!im) return [{ f }]; return (im.pages || [im.src]).map((src, i, arr) => ({ f, src, pg: arr.length > 1 ? `หน้า ${i + 1}/${arr.length + (im.more || 0)}` : '' })); });
      const pic = (x, i) => x.src
        ? (full && i ? `<div class="pgw"><p class="cap">ภาพหลักฐาน รายการที่ ${no} · ${esc(b.desc)} · ${esc(KIND[x.f.kind].name)}${x.pg ? ' · ' + x.pg : ''}</p><img src="${x.src}" alt=""></div>` : `<img src="${x.src}" alt="">${full && x.pg ? `<p class="cap">${x.pg}</p>` : ''}`)
        : `<p class="miss">โหลดภาพไม่ได้ · <a href="${esc(x.f.url)}">เปิดไฟล์</a></p>`;
      const cls = 'it' + (full && pics.some(x => x.src) ? ' big' + (k ? ' nb' : '') : '');
      return `<div class="${cls}"><h4>${no}. ${esc(b.desc)}</h4>
<p class="meta">โปรเจค: ${esc(b.project || '-')} &nbsp;|&nbsp; จำนวนเงิน: ${r2(b.amount)} บาท &nbsp;|&nbsp; ที่มา: ${esc(b.vendor || '-')} &nbsp;|&nbsp; วันที่: ${thDate(b.date)}${isVat(b) ? ` &nbsp;|&nbsp; VAT ${r2(vatAmtOf(b))} บาท` : ''}</p>
${b.note ? `<p class="note">หมายเหตุ: ${esc(b.note)}</p>` : ''}
${origs.length ? `<p class="orig">📄 ${origs.map(f => esc(KIND[f.kind].name)).join(', ')} ตัวจริงแนบแยก</p>` : ''}
${pics.map(pic).join('')}
${!files.length ? '<p class="miss">ยังไม่มีหลักฐาน</p>' : ''}</div>`;
    };
    const report = `<section class="page pb">
<h2 class="rt">${esc(c.company)}${c.short ? ' (' + esc(c.short) + ')' : ''}</h2>
<h3 class="rt">รายงานสรุปค่าใช้จ่ายสำรองจ่าย ${period}</h3>
<p class="rt small">ผู้สำรองจ่าย: ${esc(c.payee || '-')} &nbsp;|&nbsp; จัดทำวันที่ ${thDate(claimDate())} &nbsp;|&nbsp; เลขที่ ${esc(d.no)}${d.title ? ' &nbsp;|&nbsp; ' + esc(d.title) : ''}</p>
<p class="lb">สรุปยอดรวมแต่ละหมวด</p>
<table class="bt"><thead><tr><th>หมวดหมู่</th><th class="c" style="width:120px">จำนวนรายการ</th><th class="r" style="width:150px">ยอดรวม (บาท)</th></tr></thead><tbody>
${cats.map(([k, list]) => `<tr><td>หมวด${esc(k)}</td><td class="c">${list.length}</td><td class="r">${r2(sum(list))}</td></tr>`).join('')}
<tr class="tot"><td>รวมทั้งสิ้น</td><td class="c">${all.length}</td><td class="r">${r2(total)}</td></tr></tbody></table>
${cats.map(([k, list]) => `<div class="cat${full ? ' fc' : ''}"><p class="lb">หมวด${esc(k)}</p><p class="ct">รวมหมวดนี้ <b>${r2(sum(list))}</b> บาท (${list.length} รายการ)</p>${list.map(item).join('')}</div>`).join('')}
</section>`;
    return voucher + report;
  };
  const css = `@page{size:A4;margin:14mm 14mm}body{font-family:"Sarabun","TH Sarabun New",system-ui,sans-serif;color:#111;font-size:14px;margin:0}
.page{max-width:780px;margin:0 auto}.pb{page-break-before:always;break-before:page}
.co{text-align:center;line-height:1.5;margin-bottom:6px}.co b{font-size:18px}
h1.vt{text-align:center;font-size:20px;margin:10px 0 0}.rt{text-align:center;margin:2px 0}h2.rt{font-size:19px}h3.rt{font-size:17px}
p{margin:6px 0}.r{text-align:right}.c{text-align:center}.small{font-size:12.5px;color:#444}.lb{font-weight:700;margin-top:14px}
table.bt{width:100%;border-collapse:collapse;margin:8px 0}table.bt th{background:#1d5fbf;color:#fff;font-weight:600;padding:7px 8px;border:1px solid #1d5fbf}
table.bt td{border:1px solid #999;padding:6px 8px}table.bt tr.tot td{font-weight:700;background:#f1f4f9}
.sign{display:flex;justify-content:space-between;margin-top:40px;text-align:center;line-height:2}.sign div{width:46%}
.vch{font-family:"Sarabun",serif;font-size:15px}.vh{display:flex;align-items:center;gap:14px}.vh .logo{height:58px}.vh b{display:block;font-size:16.5px;line-height:1.35}
.vt-row{margin:8px 0 0}.vt{display:inline-block;border:1.5px solid #000;padding:4px 44px;font-weight:700;font-size:18px}
.vdate{text-align:right;margin:2px 0 4px}.dl{display:inline-block;min-width:150px;border-bottom:1px dotted #000;text-align:center;padding:0 6px}.dl.w{min-width:230px}.dl.n{min-width:230px}
.pl{display:flex;gap:16px;align-items:flex-start}.pl-l{flex:1;position:relative;min-height:196px}.pl-r{width:47%;padding-top:20px;font-size:14.5px}
.lb{font-weight:700;margin:0 0 6px}.pf{display:flex;align-items:flex-end;gap:10px;height:28px}.pf span{width:44px}.pf .ln{flex:1;border-bottom:1px dotted #000;padding:0 4px 1px}
.idimg{position:absolute;left:48px;top:22px;width:7.2cm;height:4.55cm;object-fit:contain;object-position:left top;border-radius:6px}
.bx{display:flex;margin:2px 0 8px}.bx span{width:22px;height:24px;border:1px solid #2b4ccf;margin-left:-1px;display:flex;align-items:center;justify-content:center;font-size:14px}
.rcv{margin:14px 0 4px}
table.vtb{width:100%;border-collapse:collapse;table-layout:fixed}table.vtb th,table.vtb td{border:1px solid #000;padding:1px 6px;height:22px;font-size:14px}
table.vtb th{font-weight:700;text-align:center;line-height:1.25}
table.vtb td.sb{padding:0 4px}table.vtb td.sb{display:table-cell}.sb span,.sb b,.sb i{display:inline-block}.sb span:first-child{width:66px}.sb b{width:calc(100% - 66px - 36px);text-align:right;font-weight:400;border-bottom:1px dotted #000}.sb span:last-child{width:30px;text-align:right}
.sb.tax span:first-child{width:46px;text-align:center}.sb.tax i{width:26px;font-style:normal;text-align:center;border-left:1px solid #000;border-right:1px solid #000}.sb.tax span:nth-child(3){width:18px;text-align:center}.sb.tax b{width:calc(100% - 46px - 26px - 18px - 36px)}
tr.wd td:first-child{white-space:nowrap;font-size:13.5px;padding:2px 3px}
.vsg{display:flex;justify-content:space-between;border:1px solid #000;border-bottom:0;margin-top:6px;padding:10px 16px 6px}.vsg>div{width:48%;line-height:1.95}.vsg>div>div:last-child{text-align:center}.vsg>div>div:nth-child(2){padding-left:26px}
.vft{border:1px solid #000;text-align:center;font-size:13.5px;padding:6px 8px;line-height:1.9}
.payee{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.idc{flex:none;text-align:center}.idc img{display:block;width:8.6cm;max-height:5.6cm;object-fit:contain;border:1px solid #ccc}.idc small{font-size:11px;color:#444}
.foot{font-size:11.5px;color:#444;margin-top:28px;border-top:1px solid #ccc;padding-top:6px}.id{letter-spacing:2px}
.cat{margin-top:18px}.cat>.lb,.ct{break-after:avoid;page-break-after:avoid}.ct{color:#444}.ct b{color:#c2410c;font-size:16px}
.it{margin:14px 0 18px;break-inside:avoid-page}.it h4{font-size:16px;margin:0}.meta{font-size:13px;color:#333;margin:2px 0}
.note{color:#b91c1c;font-style:italic;font-size:13px}.orig{font-size:13px;color:#92400e}.miss{color:#b45309;font-size:13px}
.it img{display:block;max-width:100%;max-height:10.5cm;margin:6px 0;border:1px solid #ddd;break-inside:avoid}
.fc{break-before:page;page-break-before:always}.it.big.nb{break-before:page;page-break-before:always}.it.big{break-inside:auto}
.it.big img{max-height:240mm;margin:6px auto;object-fit:contain}.it.big:not(.nb)>img:first-of-type{max-height:212mm}.pgw{break-before:page;page-break-before:always}.pgw img{max-height:258mm}.cap{font-size:12px;color:#555;margin:2px 0}
a{color:#0f766e}`;
  pvMailFor = () => claimMail(docs);
  pvOpen(`<style>${scopeCss(css)}</style>${docs.map(doc).join('')}`, docs.map(d => d.no).join(' + '));
  pvMailFor = null;
};
/** ✉️ เปิดแอปอีเมลพร้อมหัวเรื่อง/สรุป ให้เจ้าของแนบ PDF แล้วกดส่งเอง (ระบบไม่ส่งแทน) */
function claimMail(docs) {
  const all = docs.flatMap(d => d.groups.flatMap(x => x[1]));
  const subj = `ขอเบิกเงินสำรองจ่าย ${docs.map(d => d.no).join(' + ')} · ${baht(sum(all))}`;
  const body = [`เรียน ฝ่ายบัญชี`, '', `ขอส่งใบเบิกเงินสำรองจ่าย ${docs.map(d => d.no).join(' + ')} รวม ${all.length} รายการ ยอด ${baht(sum(all))} ครับ`, '']
    .concat(all.slice(0, 40).map((b, i) => `${i + 1}. ${b.date} ${b.desc}${b.project ? ' [' + b.project + ']' : ''} ${baht(Number(b.amount))}`))
    .concat(all.length > 40 ? ['…'] : [])
    .concat(['', '(แนบไฟล์ PDF ใบเบิกและหลักฐาน)', '', 'ขอบคุณครับ', claimCfg.payee || '']).join('\n');
  const acct = orgCfg(cfgOrg).acct;
  if (!acct && !confirm('ยังไม่ได้ใส่อีเมลฝ่ายบัญชี (ตั้งได้ที่ ⚙ ข้อมูลบนใบเบิก)\nเปิดอีเมลแบบไม่ใส่ผู้รับไปก่อนไหม?')) return;
  alert('ขั้นตอน\n1) กด 🖨 พิมพ์ / บันทึก PDF เก็บไฟล์ไว้ก่อน\n2) แอปอีเมลจะเปิดพร้อมหัวเรื่องและสรุป แนบไฟล์ PDF แล้วกดส่งเองครับ');
  location.href = `mailto:${encodeURIComponent(acct || '')}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`;
}
$('#btnCCancel').onclick = () => cDlg.close();
$('#btnSubmitted').onclick = async () => {
  const items = claimItems();
  if (!items.length) return;
  const docs = claimDocs();
  cDlg.close();
  go('list/submitted');
  toast(`📤 ส่งเบิกแล้ว · ${items.length} รายการ` + (docs.length > 1 ? ' (2 ใบ)' : ''), () => mark(items.map(b => b.id), 'ready'));
  for (const d of docs) await mark(d.groups.flatMap(x => x[1]).map(b => b.id), 'submitted', d.no);
};

/* เปลี่ยนสถานะแบบแตะเดียว + ปุ่มยกเลิก (ย้อนกลับได้ 10 วินาที · หลังจากนั้นใช้ปุ่ม ↩ ที่หัวใบเบิก หรือแตะขั้นในหน้ารายละเอียด) */
let toastTimer = null;
function toast(msg, undo) {
  $('#toastMsg').textContent = msg;
  $('#toastUndo').hidden = !undo;
  $('#toastUndo').onclick = () => { $('#toast').hidden = true; if (undo) undo(); };
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 10000);
}
async function quickMark(list, status, quiet) {
  const prev = list.map(snap);
  const label = { draft: '📝 ขาดหลักฐาน', ready: '📎 พร้อมเบิก', submitted: '📤 ส่งเบิกแล้ว', paid: '✅ ได้เงินคืนแล้ว' }[status];
  const what = list.length === 1 ? (list[0].desc || 'รายการนี้') : `${list.length} รายการ`;
  if (!quiet) toast(`${label} · ${what}`, () => restore(prev));   // ย้อนกลับ = คืนค่าเดิมทุกช่อง (เลขที่ใบเบิก/วันที่ยื่นไม่หาย)
  if (status === 'submitted' && list.some(b => b.status === 'paid')) {
    // ได้เงินแล้ว → รอเงินคืน: คงเลขที่ใบเบิกและวันที่ยื่นเดิม
    return restore(prev.map(x => x.status === 'paid' ? { ...x, status: 'submitted', paid: '' } : x));
  }
  await mark(list.map(b => b.id), status, status === 'submitted' ? claimNo() : '');
}

const snap = b => ({ id: b.id, status: b.status, claim: b.claim || '', submitted: b.submitted || '', paid: b.paid || '' });
/** คืนสถานะ/เลขที่ใบเบิก/วันที่ ตามที่จำไว้ (ใช้กับปุ่มย้อนกลับ) */
async function restore(snaps) {
  snaps.forEach(s => { const b = bills.find(x => x.id === s.id); if (b) Object.assign(b, s); });
  LS.set('bills', bills);
  render();
  try {
    for (const s of snaps) { const { bill } = await api('bill_save', { bill: s }); upsert(bill); }
    render();
  } catch (e) { showStatus('ย้อนกลับไม่สำเร็จ: ' + e.message); }
}
async function mark(ids, status, claim) {
  ids.forEach(id => {
    const b = bills.find(x => x.id === id);
    if (!b) return;
    b.status = status;
    if (claim) b.claim = claim;
    if (status === 'submitted') { b.submitted = today(); b.paid = ''; }
    if (status === 'paid') b.paid = today();
    if (status === 'ready' || status === 'draft') { b.submitted = ''; b.paid = ''; b.claim = ''; }
  });
  LS.set('bills', bills);
  render();
  try {
    const { bills: changed } = await api('bill_mark', { ids, status, claim });
    changed.forEach(upsert);
    render();
  } catch (e) { showStatus('อัปเดตไม่สำเร็จ: ' + e.message); }
}

/* ---------- เลือกเดือน ---------- */
$('#mPrev').onclick = () => { sumMonth = addMonth(sumMonth, -1); render(); };
$('#mNext').onclick = () => { if (sumMonth < today().slice(0, 7)) { sumMonth = addMonth(sumMonth, 1); render(); } };
$('#mLabel').onclick = () => { sumMonth = today().slice(0, 7); render(); };

/* ---------- เริ่มต้น ---------- */
$('#btnSync').onclick = sync;
route();
sync();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
