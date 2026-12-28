/* จดครบ — หน้าบ้าน PWA */

const $ = s => document.querySelector(s);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// ที่อยู่ระบบหลังบ้าน (ไม่ใช่ความลับ) ตั้งไว้ให้เลย เหลือแค่รหัส ซึ่งได้จากลิงก์ใน LINE
const DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbwaM09cNIMYY1_HMRTEL0Sm-3qg5rSvxd93k6jLU2EgoaHNZvMUvhgoQ_jRnELgY0FAbA/exec';
let cfg = LS.get('cfg', { url: '', key: '' });
if (!cfg.url) cfg.url = DEFAULT_URL;

/* รับรหัสจากลิงก์ส่วนตัว (#k=...) หรือข้อความที่วางมา (ลิงก์ทั้งก้อน / รหัสอย่างเดียว) */
function keyFrom(text) {
  const s = String(text || '').trim();
  const m = s.match(/[#&?]k=([A-Za-z0-9]+)/);
  if (m) return m[1];
  return /^[A-Za-z0-9]{16,}$/.test(s) ? s : '';
}
let justLinked = false;
(() => {
  const k = keyFrom(location.hash);
  if (!k) return;
  cfg.key = k;
  LS.set('cfg', cfg);
  justLinked = true;
  history.replaceState(null, '', location.pathname + location.search);   // ลบรหัสออกจากแถบที่อยู่
})();
let tasks = LS.get('tasks', []);
let editing = null;
let filter = LS.get('filter', '');   // '' = ทั้งหมด, NONE = ไม่มีโปรเจ็ค, อื่นๆ = ชื่อโปรเจ็ค
const NONE = '\u0000none';
let mode = LS.get('mode', 'list');   // 'list' | 'cal'
let query = '';                       // คำค้นหา
let calMonth, selDay;                 // ตั้งค่าหลังมีฟังก์ชันวันที่
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

/* ---------- วันที่ ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
const short = s => { if (!s) return ''; const [, m, d] = s.split('-'); return `${+d}/${+m}`; };
const TH_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const dayName = s => { const [y, m, d] = s.split('-').map(Number); return TH_DAYS[new Date(y, m - 1, d).getDay()]; };
selDay = today();
calMonth = selDay.slice(0, 7);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/-/g, '');

/* พิมพ์เร็ว: "พรุ่งนี้ 10:00 ส่งรายงาน", "5/11 14:30 ประชุม" */
function parseQuick(text) {
  let s = ' ' + text.trim() + ' ', date = '', time = '', project = '', m;
  const t = today();
  const cut = (re, fn) => { const mm = s.match(re); if (!mm) return null; s = s.slice(0, mm.index) + ' ' + s.slice(mm.index + mm[0].length); fn && fn(mm); return mm; };
  const tidy = x => x.replace(/\s{2,}/g, ' ').trim();
  // #แท็ก ที่ไหนก็ได้ = โปรเจ็ค/บริษัท
  cut(/\s#(\S+)(?=\s)/, mm => { project = mm[1]; });
  // ช่วงเวลาคร่าวๆ / ไม่แน่ใจ (อยู่ตรงไหนของประโยคก็ได้)
  if ((m = cut(/\s(?:ภายใน)?(สัปดาห์นี้|อาทิตย์นี้|สัปดาห์หน้า|อาทิตย์หน้า|เดือนนี้|เดือนหน้า)(?=\s)/))) {
    const r = softDate(m[1]);
    return { title: tidy(s), date: r.date, time: '', project, due: r.due, typedDate: true };
  }
  if (cut(/\s(ไม่แน่ใจ|ยังไม่รู้|สักวัน)(?=\s)/)) return { title: tidy(s), date: '', time: '', project, due: '', typedDate: true };
  // วัน
  if ((m = cut(/\s(วันนี้|พรุ่งนี้|มะรืน(?:นี้)?)(?=\s)/))) date = addDays(t, { 'วันนี้': 0, 'พรุ่งนี้': 1 }[m[1]] ?? 2);
  else if ((m = s.match(/\s(\d{1,2})\/(\d{1,2})(?=\s)/))) {
    const d = +m[1], mo = +m[2];
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      const y = +t.slice(0, 4);
      let c = `${y}-${pad(mo)}-${pad(d)}`;
      if (c < t) c = `${y + 1}-${pad(mo)}-${pad(d)}`;
      date = c; cut(/\s(\d{1,2})\/(\d{1,2})(?=\s)/);
    }
  }
  // เวลา: 10:00, 10.30 น., 10 โมง(เช้า), บ่าย 2 (โมง), เย็น 5 โมง, 2 ทุ่ม, เที่ยง(วัน)
  const set = (h, mi = 0) => { if (h >= 0 && h < 24 && mi >= 0 && mi < 60) time = `${pad(h)}:${pad(mi)}`; };
  if ((m = cut(/\s(\d{1,2})[:.](\d{2})(?:\s*น\.?)?(?=\s)/))) set(+m[1], +m[2]);
  else if ((m = cut(/\s(?:บ่าย|เย็น)\s*(\d{1,2})(?:\s*โมง)?(?:ครึ่ง)?(?=\s)/))) set(+m[1] + (+m[1] < 12 ? 12 : 0), /ครึ่ง/.test(m[0]) ? 30 : 0);
  else if ((m = cut(/\s(\d{1,2})\s*ทุ่ม(ครึ่ง)?(?=\s)/))) set(+m[1] + 18, m[2] ? 30 : 0);
  else if ((m = cut(/\s(\d{1,2})\s*โมง(?:เช้า)?(ครึ่ง)?(?=\s)/))) set(+m[1], m[2] ? 30 : 0);
  else if (cut(/\sเที่ยง(?:วัน|ตรง)?(?=\s)/)) set(12);
  const typedDate = !!date;
  if (time && !date) date = t;
  return { title: tidy(s), date, time, project, due: '', typedDate };
}

/* วันสุดท้ายของสัปดาห์ (อาทิตย์) หรือเดือน — คำว่า "หน้า" = ถัดไป */
function softDate(word) {
  const now = new Date();
  if (/สัปดาห์|อาทิตย์/.test(word)) {
    const toSun = (7 - now.getDay()) % 7 + (/หน้า/.test(word) ? 7 : 0);
    return { date: addDays(today(), toSun), due: 'week' };
  }
  const plus = /หน้า/.test(word) ? 1 : 0;
  return { date: ymd(new Date(now.getFullYear(), now.getMonth() + 1 + plus, 0)), due: 'month' };
}

/* "ก่อนงาน…": dep = ชื่องานที่พิมพ์เอง, date = วันของงานนั้น
   (ข้อมูลเก่าที่ dep เป็น id ของงานในระบบ ยังอ่านได้) */
const SOFT = { week: 1, month: 1, before: 1 };
const depOf = t => t.due === 'before' && t.dep ? tasks.find(x => x.id === t.dep) : null;
const depName = t => { const d = depOf(t); return d ? d.title : (t.dep || ''); };
function effDate(t) {
  if (t.due === 'before') { if (t.date) return t.date; const d = depOf(t); return d ? (d.date || '') : ''; }
  return t.date || '';
}
function dueText(t) {
  const d = effDate(t);
  if (t.due === 'before') {
    return 'ก่อน' + (depName(t) ? ': ' + depName(t) : 'งาน') + (d ? ` (${dayName(d)} ${short(d)})` : '');
  }
  if (t.due === 'week' || t.due === 'month') return d ? `ภายใน ${dayName(d)} ${short(d)}` : (t.due === 'week' ? 'ภายในสัปดาห์นี้' : 'ภายในเดือนนี้');
  return '';
}

/* ---------- API ---------- */
/** รายการว่างบอกได้ต่อเมื่อโหลดสำเร็จแล้วเท่านั้น ไม่งั้นเหมือนข้อมูลหาย */
let got = 0;
const emptyOr = html => got === 1 ? html : !cfg.key ? '<p class="empty">ยังไม่ได้เชื่อมเครื่องนี้ พิมพ์ "ลิงก์" ใน LINE แล้วเปิดลิงก์ที่ได้</p>' : got < 0 ? '<p class="empty">โหลดไม่ได้ ข้อมูลยังอยู่ครบ<br><button type="button" class="mini" onclick="document.getElementById(\'btnSync\').click()">ลองใหม่</button></p>' : '<p class="empty">กำลังโหลด…</p>';
async function api(action, payload = {}) {
  if (!cfg.url || !cfg.key) throw new Error('ยังไม่ได้ตั้งค่าการเชื่อมต่อ');
  // ส่งเป็น text/plain เพื่อไม่ให้ติด CORS preflight ของ Apps Script
  const res = await fetch(cfg.url, {
    method: 'POST',
    body: JSON.stringify({ action, key: cfg.key, ...payload }),
    redirect: 'follow',
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'เกิดข้อผิดพลาด');
  return data;
}

function showStatus(msg) {
  const el = $('#status');
  el.classList.toggle('ok', /^✅/.test(msg || ''));
  el.textContent = msg || '';
  el.hidden = !msg;
}

/* โควตาข้อความ LINE เดือนนี้ */
function showQuota(q) {
  const el = $('#quota');
  if (!q) { el.hidden = true; return; }
  el.hidden = false;
  if (!q.limit) { el.textContent = `LINE เดือนนี้ ${q.used} ข้อความ`; el.className = 'quota'; return; }
  const pct = Math.round(q.used * 100 / q.limit);
  el.className = 'quota' + (pct >= 80 ? ' warn' : '');
  el.innerHTML = '<span class="bar"><i></i></span><span class="txt"></span>';
  el.querySelector('i').style.width = Math.min(pct, 100) + '%';
  el.querySelector('.txt').textContent = (pct >= 80 ? '⚠️ ' : '') + `LINE ${q.used}/${q.limit}`;
  el.title = pct >= 80 ? 'โควตาใกล้เต็ม การเตือนอาจส่งไม่ได้ แต่จดในแชทยังใช้ได้' : 'ข้อความที่ระบบส่งเตือนเดือนนี้';
}

async function sync() {
  if (!cfg.key) { showStatus('ยังไม่ได้เชื่อมเครื่องนี้: พิมพ์ "ลิงก์" ในแชท LINE แล้วเปิดลิงก์ที่ได้ (หรือวางลิงก์ในหน้า ⚙)'); return; }
  $('#btnSync').classList.add('spin');
  try {
    const { tasks: remote, quota } = await api('list');
    tasks = remote; got = 1;
    LS.set('tasks', tasks);
    showStatus(justLinked ? '✅ เชื่อมเครื่องนี้แล้ว' : '');
    if (justLinked) { justLinked = false; setTimeout(() => showStatus(''), 4000); }
    showQuota(quota);
    render();
  } catch (e) {
    showStatus('ดึงข้อมูลไม่สำเร็จ: ' + e.message); if (got !== 1) { got = -1; if (!tasks.length) render(); }
  } finally {
    $('#btnSync').classList.remove('spin');
  }
}

/* บันทึกบนเครื่องทันที แล้วส่งขึ้น Sheet */
async function save(action, task) {
  const i = tasks.findIndex(t => t.id === task.id);
  const was = i > -1 ? tasks[i] : null;
  if (action === 'delete') { if (i > -1) tasks.splice(i, 1); }
  else if (i > -1) tasks[i] = { ...tasks[i], ...task };
  else tasks.push(task);
  if (action !== 'delete' && task.done !== undefined) {   // ✅ วันเสร็จในเครื่อง (หลังบ้านตั้ง doneat ของจริงเอง)
    const k = tasks.findIndex(t => t.id === task.id);
    if (k > -1) tasks[k].doneat = task.done === '1' ? (was && was.done === '1' ? was.doneat || '' : new Date().toISOString()) : '';
  }
  // 🔁 ติ๊กเสร็จงานทำซ้ำ → รอบถัดไปขึ้นทันที (id เดียวกับที่ระบบหลังบ้านสร้าง จึงไม่ซ้ำ)
  let spawned = null;
  if (action === 'update' && was && was.done !== '1' && task.done === '1' && REPEAT_TH[was.repeat]) {
    const cur = tasks[i], d = nextRepeat(cur.date, cur.repeat), id = String(cur.id).split('~')[0] + '~' + d.replace(/-/g, '');
    if (!tasks.some(x => x.id === id)) {
      let ck = ''; try { const a = JSON.parse(cur.checks || '[]'); ck = a.length ? JSON.stringify(a.map(c => ({ t: c.t, d: '' }))) : ''; } catch (e) {}
      spawned = { ...cur, id, date: d, done: '', notified: '', prenoted: '', earlynoted: '', doneat: '', checks: ck, created: new Date().toISOString(), updated: new Date().toISOString() };
      tasks.push(spawned);
    }
  }
  LS.set('tasks', tasks);
  render();
  if (spawned) showStatus(`✅ 🔁 สร้างรอบถัดไปแล้ว: ${dayName(spawned.date)} ${short(spawned.date)}`);
  try {
    if (action === 'delete') await api('delete', { id: task.id });
    else await api(action, { task });
    if (!spawned) showStatus('');
    else setTimeout(() => showStatus(''), 3500);
  } catch (e) {
    showStatus('บันทึกขึ้นระบบไม่สำเร็จ: ' + e.message + ' (กด ⟳ เพื่อลองใหม่)');
  }
}

/* ---------- 🔁 ทำซ้ำ ---------- */
const REPEAT_TH = { day: 'ทุกวัน', week: 'ทุกสัปดาห์', month: 'ทุกเดือน', year: 'ทุกปี' };
function nextRepeat(date, rep) {
  const t = today();
  let d = date || t, guard = 0;
  const step = x => {
    const [y, m, dd] = x.split('-').map(Number);
    let nd;
    if (rep === 'day') nd = new Date(Date.UTC(y, m - 1, dd + 1));
    else if (rep === 'week') nd = new Date(Date.UTC(y, m - 1, dd + 7));
    else if (rep === 'month') nd = new Date(Date.UTC(y, m, Math.min(dd, new Date(Date.UTC(y, m + 1, 0)).getUTCDate())));
    else nd = new Date(Date.UTC(y + 1, m - 1, Math.min(dd, new Date(Date.UTC(y + 1, m, 0)).getUTCDate())));
    return nd.toISOString().slice(0, 10);
  };
  do { d = step(d); } while (d <= t && ++guard < 1000);
  return d;
}
const checksOf = t => { try { const a = JSON.parse(t.checks || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

/* ---------- แสดงผล ---------- */
const whenKey = t => (effDate(t) || '9999-99-99') + (t.time || '99:99');

/* รายชื่อโปรเจ็คที่มีอยู่ (ชื่อแรกที่เจอเป็นตัวสะกดหลัก) + จำนวนงานค้าง */
function projects() {
  const map = new Map();
  for (const x of tasks) {
    if (!x.project) continue;
    const k = x.project.toLowerCase();
    if (!map.has(k)) map.set(k, { name: x.project, open: 0 });
    if (x.done !== '1') map.get(k).open++;
  }
  return [...map.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name, 'th'));
}

function renderChips() {
  const list = projects();
  const nav = $('#chips');
  nav.innerHTML = '';
  if (!list.length) { filter = ''; return; }
  if (filter && filter !== NONE && !list.some(p => same(p.name, filter))) filter = '';

  const openAll = tasks.filter(x => x.done !== '1').length;
  const openNone = tasks.filter(x => x.done !== '1' && !x.project).length;
  // ซ่อนโปรเจ็คที่ไม่มีงานค้าง (ยกเว้นอันที่เลือกอยู่) · เรียงตามจำนวนงานค้างอยู่แล้ว
  const shown = list.filter(p => p.open > 0 || same(filter, p.name));
  const items = [['ทั้งหมด', '', openAll], ...shown.map(p => ['#' + p.name, p.name, p.open])];
  if (openNone) items.push(['ไม่มีโปรเจ็ค', NONE, openNone]);

  for (const [label, value, n] of items) {
    const b = document.createElement('button');
    b.className = 'chip' + (same(filter, value) ? ' on' : '');
    b.innerHTML = '<span></span><span class="n"></span>';
    b.firstChild.textContent = label;
    b.lastChild.textContent = n;
    b.onclick = () => { filter = value; LS.set('filter', filter); render(); };
    nav.appendChild(b);
  }
  $('#projectList').innerHTML = list.map(p => `<option></option>`).join('');
  [...$('#projectList').children].forEach((o, i) => o.value = list[i].name);
}

/* ---------- ✅ เสร็จสัปดาห์นี้ ---------- */
/** วันจันทร์ของสัปดาห์นี้ (yyyy-mm-dd) */
function weekStart() { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); }
/** วันที่ติ๊กเสร็จ (ใช้เวลาแก้ไขล่าสุด · ISO จากเครื่อง = แปลงเป็นเวลาไทยก่อน) */
function doneDay(x) {
  const u = String(x.doneat || x.updated || '');   // doneat = เวลาติ๊กเสร็จจริง (งานเก่าใช้ updated)
  if (/T.*Z$/.test(u)) { const d = new Date(u); if (!isNaN(d)) return ymd(d); }
  return u.slice(0, 10);
}
function weekReport(list) {
  const by = new Map();
  list.forEach(x => { const k = x.project || 'ทั่วไป'; if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
  const d0 = new Date(weekStart() + 'T00:00:00');
  const head = `สรุปงานที่เสร็จ สัปดาห์ ${d0.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })} – ${new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })} (${list.length} งาน)`;
  const body = [...by].map(([k, xs]) => (by.size > 1 || k !== 'ทั่วไป' ? `\n${k}\n` : '\n') + xs.map(x => '• ' + x.title.replace(/\s+/g, ' ').trim()).join('\n')).join('\n');
  return head + '\n' + body;
}

function render() {
  renderChips();
  if (window.hubToday) hubToday();
  const t = today(), tmr = addDays(t, 1);
  const view = !filter ? tasks
    : filter === NONE ? tasks.filter(x => !x.project)
    : tasks.filter(x => same(x.project, filter));
  $('#btnView').innerHTML = mode === 'cal' ? `<b>${window.ICO ? ICO.list : '☰'}</b><small>รายการ</small>` : `<b>${window.ICO ? ICO.cal : '📅'}</b><small>ปฏิทิน</small>`;
  $('#btnView').title = mode === 'cal' ? 'ดูแบบรายการ' : 'ดูแบบปฏิทิน';
  if (query) { renderSearch(view, t); return; }
  if (mode === 'cal') { renderCal(view, t); return; }

  const star = x => x.star === '1';
  const open = view.filter(x => x.done !== '1').sort((a, b) => (+star(b) - +star(a)) || (whenKey(a) < whenKey(b) ? -1 : 1));   // ⭐ ขึ้นก่อนในแต่ละกลุ่ม
  const doneAll = view.filter(x => x.done === '1').sort((a, b) => doneDay(b) < doneDay(a) ? -1 : doneDay(b) > doneDay(a) ? 1 : (b.updated || '') < (a.updated || '') ? -1 : 1);
  const wk = weekStart();
  const doneWeek = doneAll.filter(x => doneDay(x) >= wk);
  const done = doneAll.filter(x => doneDay(x) < wk).slice(0, 10);

  const E = x => effDate(x), soft = x => !!SOFT[x.due];
  const waiting = open.filter(x => x.wait);
  const mine = open.filter(x => !x.wait);   // งานที่รอคนอื่นแยกกลุ่มไว้ ไม่ปนกับงานที่ต้องลงมือเอง
  const groups = [
    ['เลยกำหนด', 'overdue', mine.filter(x => E(x) && E(x) < t)],
    ['วันนี้', '', mine.filter(x => !soft(x) && E(x) === t)],
    ['พรุ่งนี้', '', mine.filter(x => !soft(x) && E(x) === tmr)],
    ['ภายในช่วงเวลา', '', mine.filter(x => soft(x) && E(x) >= t)],
    ['ถัดไป', '', mine.filter(x => !soft(x) && E(x) > tmr)],
    ['⏳ รอคนอื่น', 'waiting', waiting],
    ['ยังไม่กำหนดวัน', '', mine.filter(x => !E(x))],
    ['✅ เสร็จสัปดาห์นี้', 'doneweek', doneWeek],
    ['เสร็จก่อนหน้านี้', '', done],
  ];

  const list = $('#list');
  list.innerHTML = '';
  if (!view.length) {
    list.innerHTML = tasks.length
      ? '<p class="empty">ไม่มีงานในโปรเจ็คนี้</p>'
      : emptyOr('<p class="empty">ยังไม่มีงาน เริ่มพิมพ์ด้านบนได้เลย</p>');
    return;
  }
  for (const [name, cls, items] of groups) {
    if (!items.length) continue;
    const sec = document.createElement('section');
    sec.className = 'group ' + cls;
    sec.innerHTML = `<h3>${name} · ${items.length}</h3><div class="items"></div>`;
    if (cls === 'overdue' && items.length > 1) {
      const h = sec.querySelector('h3'), b = document.createElement('button');
      b.type = 'button'; b.className = 'resched-all'; b.textContent = 'เลื่อนทั้งหมด → พรุ่งนี้';
      b.onclick = () => { if (confirm(`เลื่อนงานที่เลยกำหนดทั้ง ${items.length} งานไปพรุ่งนี้?`)) reschedule(items, addDays(today(), 1)); };
      h.append(b);
    }
    if (cls === 'doneweek') {   // 📋 ก็อปสรุปงานที่เสร็จสัปดาห์นี้ ไว้รายงานหัวหน้า
      const h = sec.querySelector('h3'), b = document.createElement('button');
      b.type = 'button'; b.className = 'resched-all'; b.textContent = '📋 ก็อปสรุป';
      b.onclick = async () => {
        const txt = weekReport(items);
        try { await navigator.clipboard.writeText(txt); b.textContent = '✓ ก็อปแล้ว'; } catch (e) { prompt('ก็อปข้อความนี้', txt); }
        setTimeout(() => { b.textContent = '📋 ก็อปสรุป'; }, 1800);
      };
      h.append(b);
    }
    const box = sec.querySelector('.items');
    for (const task of items) box.appendChild(row(task, t));
    list.appendChild(sec);
  }
}

/* ---------- ค้นหา ---------- */
function renderSearch(view, t) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = view.filter(x => {
    const hay = [x.title, x.note, x.project].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  }).sort((a, b) => (a.done === '1') - (b.done === '1') || (whenKey(a) < whenKey(b) ? -1 : 1));

  const list = $('#list');
  list.innerHTML = '';
  const sec = document.createElement('section');
  sec.className = 'group';
  sec.innerHTML = '<h3></h3><div class="items"></div>';
  sec.querySelector('h3').textContent = `ผลการค้นหา · ${hits.length}` + (filter ? ' (ในโปรเจ็คที่เลือก)' : '');
  const box = sec.querySelector('.items');
  if (hits.length) hits.slice(0, 100).forEach(x => box.appendChild(row(x, t)));
  else box.innerHTML = '<p class="day-empty">ไม่พบงานที่ตรงกับคำค้น</p>';
  list.appendChild(sec);
  if (window.hubSearch) list.insertAdjacentHTML('beforeend', hubSearch(query));   // ค้นหาข้ามหมวด

  // ไฮไลต์คำที่ค้นในชื่องาน
  box.querySelectorAll('.title').forEach(el => {
    const tag = el.querySelector('.tag');
    const text = el.lastChild && el.lastChild.nodeType === 3 ? el.lastChild : null;
    if (!text) return;
    const src = text.textContent, low = src.toLowerCase();
    const frag = document.createDocumentFragment();
    let i = 0;
    while (i < src.length) {
      let best = -1, len = 0;
      for (const w of words) { const p = low.indexOf(w, i); if (p > -1 && (best < 0 || p < best)) { best = p; len = w.length; } }
      if (best < 0) { frag.append(src.slice(i)); break; }
      frag.append(src.slice(i, best));
      const mk = document.createElement('mark'); mk.textContent = src.slice(best, best + len); frag.append(mk);
      i = best + len;
    }
    text.replaceWith(frag);
    if (tag) el.prepend(tag);
  });
}

// ช่องค้นหาแสดงตลอด พิมพ์แล้วกรองทันที (กด Esc หรือ × เพื่อล้าง)
const searchInput = $('#searchInput');
searchInput.addEventListener('input', () => { query = searchInput.value.trim(); render(); });
searchInput.addEventListener('keydown', e => {
  if (e.key === 'Escape') { searchInput.value = ''; query = ''; render(); }
});

/* ---------- ดึงประชุมจาก Google Calendar ---------- */
const meetDlg = $('#meetDlg'), meetForm = $('#meetForm'), meetList = $('#meetList');
let meetEvents = [];

$('#btnMeet').onclick = async () => {
  meetList.innerHTML = '<p class="hint">กำลังดึงนัดจาก Calendar…</p>';
  meetForm.elements.project.value = filter && filter !== NONE ? filter : '';
  $('#btnMeetAdd').disabled = true;
  meetDlg.showModal();
  try {
    const { events, missing } = await api('events');
    meetEvents = events;
    renderMeetings();
    if (missing && missing.length) {
      const p = document.createElement('p');
      p.className = 'hint warn';
      p.textContent = 'ยังดึงปฏิทินนี้ไม่ได้ (ต้องแชร์ให้บัญชีระบบก่อน): ' + missing.join(', ');
      meetList.prepend(p);
    }
  } catch (e) {
    meetList.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'ดึงไม่สำเร็จ: ' + e.message;
    meetList.appendChild(p);
  }
};

function renderMeetings() {
  meetList.innerHTML = '';
  if (!meetEvents.length) {
    meetList.innerHTML = '<p class="hint">ไม่มีนัดประชุมใน 14 วันข้างหน้า</p>';
    return;
  }
  let lastDay = '';
  meetEvents.forEach((ev, i) => {
    if (ev.date !== lastDay) {
      lastDay = ev.date;
      const h = document.createElement('div');
      h.className = 'meet-day';
      h.textContent = `${dayName(ev.date)} ${short(ev.date)}` + (ev.date === today() ? ' · วันนี้' : '');
      meetList.appendChild(h);
    }
    const lab = document.createElement('label');
    lab.className = 'meet' + (ev.imported ? ' added' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.i = i;
    // ตอบรับ/เป็นเจ้าของนัด = ติ๊กไว้ก่อน ยกเว้นเคยกดไม่เข้าแล้ว
    cb.checked = ev.imported || (!ev.skipped && (ev.status === 'YES' || ev.status === 'OWNER'));
    cb.disabled = ev.imported;
    const txt = document.createElement('span');
    txt.innerHTML = '<span class="t"></span><span class="s"></span>';
    txt.querySelector('.t').textContent = ev.title;
    if (ev.imported) {
      const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'เพิ่มแล้ว';
      txt.querySelector('.t').append(b);
    }
    const st = { YES: 'ตอบรับแล้ว', MAYBE: 'อาจจะ', INVITED: 'ยังไม่ตอบ', OWNER: 'นัดของคุณ' }[ev.status] || '';
    txt.querySelector('.s').textContent = [`${ev.time}–${ev.end}`, ev.location, st, ev.cal && '📆 ' + ev.cal].filter(Boolean).join(' · ');
    lab.append(cb, txt);
    meetList.appendChild(lab);
  });
  $('#btnMeetAdd').disabled = false;
}

$('#btnMeetCancel').onclick = () => meetDlg.close();
meetForm.addEventListener('submit', async () => {
  const boxes = [...meetList.querySelectorAll('input[type=checkbox]:not(:disabled)')];
  const pick = boxes.filter(b => b.checked).map(b => meetEvents[b.dataset.i]);
  const skip = boxes.filter(b => !b.checked).map(b => meetEvents[b.dataset.i].key);
  if (!pick.length && !skip.length) return;
  let project = meetForm.elements.project.value.trim().replace(/^#/, '');
  const known = projects().find(x => same(x.name, project));
  if (known) project = known.name;
  showStatus('กำลังเพิ่มประชุม…');
  try {
    const { tasks: added } = await api('import', { meetings: pick, skip, project });
    if (!Array.isArray(added)) throw new Error('ระบบหลังบ้านยังเป็นเวอร์ชันเก่า');
    tasks.push(...added);
    LS.set('tasks', tasks);
    showStatus('');
    render();
  } catch (e) {
    showStatus('เพิ่มประชุมไม่สำเร็จ: ' + e.message);
  }
});

/* ---------- ปฏิทิน ---------- */
function renderCal(view, t) {
  const [y, m] = calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const start = new Date(y, m - 1, 1 - first.getDay());          // อาทิตย์ก่อนวันที่ 1
  const weeks = Math.ceil((first.getDay() + new Date(y, m, 0).getDate()) / 7);

  const byDay = {};
  for (const x of view) { const d = effDate(x); if (d) (byDay[d] = byDay[d] || []).push(x); }
  for (const k in byDay) byDay[k].sort((a, b) => whenKey(a) < whenKey(b) ? -1 : 1);

  const list = $('#list');
  list.innerHTML = '';
  const cal = document.createElement('section');
  cal.className = 'cal';
  cal.innerHTML = `
    <div class="cal-head">
      <button class="icon-btn" data-nav="-1" aria-label="เดือนก่อน">‹</button>
      <strong></strong>
      <button class="icon-btn" data-nav="1" aria-label="เดือนถัดไป">›</button>
      <button class="cal-today">วันนี้</button>
    </div>
    <div class="cal-grid">${TH_DAYS.map(d => `<span class="dow">${d.replace('.', '')}</span>`).join('')}</div>`;
  cal.querySelector('strong').textContent = first.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
  cal.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => {
    const d = new Date(y, m - 1 + Number(b.dataset.nav), 1);
    calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    render();
  });
  cal.querySelector('.cal-today').onclick = () => { selDay = t; calMonth = t.slice(0, 7); render(); };

  const grid = cal.querySelector('.cal-grid');
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = ymd(d);
    const items = byDay[key] || [];
    const cell = document.createElement('button');
    cell.className = 'day'
      + (key.slice(0, 7) !== calMonth ? ' out' : '')
      + (key === t ? ' today' : '')
      + (key === selDay ? ' sel' : '');
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = d.getDate();
    cell.appendChild(num);

    // จอมือถือ = จุด, จอใหญ่ = ชื่องานย่อ
    const dots = document.createElement('span');
    dots.className = 'dots';
    const names = document.createElement('span');
    names.className = 'names';
    items.forEach((x, j) => {
      const st = (x.done === '1' ? 'done' : key < t ? 'late' : 'open') + (SOFT[x.due] ? ' soft' : '');
      if (j < 4) {
        const dot = document.createElement('i');
        dot.className = st;
        dots.appendChild(dot);
      }
      if (j < 3) {
        const n = document.createElement('span');
        n.className = 'nm ' + st;
        n.textContent = (SOFT[x.due] ? '≤ ' : x.time ? x.time + ' ' : '') + x.title;
        names.appendChild(n);
      }
    });
    if (items.length > 3) {
      const more = document.createElement('span');
      more.className = 'nm more';
      more.textContent = `+${items.length - 3}`;
      names.appendChild(more);
    }
    cell.append(dots, names);
    cell.setAttribute('aria-label', `${d.getDate()} ${items.length} งาน`);
    cell.onclick = () => { selDay = key; calMonth = key.slice(0, 7); render(); };
    grid.appendChild(cell);
  }
  list.appendChild(cal);

  // รายการงานของวันที่เลือก
  const items = byDay[selDay] || [];
  const sec = document.createElement('section');
  sec.className = 'group';
  const label = `${dayName(selDay)} ${short(selDay)}` + (selDay === t ? ' · วันนี้' : '');
  sec.innerHTML = `<h3></h3><div class="items"></div>`;
  sec.querySelector('h3').textContent = `${label} · ${items.length} งาน`;
  const box = sec.querySelector('.items');
  if (items.length) items.forEach(x => box.appendChild(row(x, t)));
  else box.innerHTML = '<p class="day-empty">ไม่มีงาน พิมพ์ด้านบนเพื่อเพิ่มงานวันนี้</p>';
  list.appendChild(sec);

  const undated = view.filter(x => !effDate(x) && x.done !== '1').length;
  if (undated) {
    const p = document.createElement('p');
    p.className = 'cal-note';
    p.textContent = `ยังไม่กำหนดวัน ${undated} งาน (ดูได้ในมุมมองรายการ) · ≤ = ภายในวันนั้น`;
    list.appendChild(p);
  }
}

function row(task, t) {
  const el = document.createElement('div');
  el.className = 'item' + (task.done === '1' ? ' done' : '');

  const chk = document.createElement('button');
  chk.className = 'chk';
  chk.setAttribute('aria-label', task.done === '1' ? 'ยกเลิกเสร็จ' : 'ทำเสร็จ');
  chk.textContent = task.done === '1' ? '✓' : '';
  chk.onclick = () => {
    if (task.done === '1' || el.classList.contains('completing')) return save('update', { id: task.id, done: task.done === '1' ? '' : '1' });
    // ✓ ติ๊กเสร็จ: วงเต็ม + ขีดฆ่าวิ่งผ่านชื่องาน แล้วค่อยย้ายไปกลุ่มเสร็จ
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.classList.add('completing'); chk.textContent = '✓';
    setTimeout(() => save('update', { id: task.id, done: '1' }), calm ? 0 : 420);
  };

  const body = document.createElement('button');
  body.className = 'body';
  const meta = [];
  const ed = effDate(task);
  if (SOFT[task.due]) meta.push(dueText(task));
  else if (ed && ed !== t) meta.push(`${dayName(ed)} ${short(ed)}`);
  if (task.time && !SOFT[task.due]) meta.push(task.time);
  if (task.remind === '1' && task.time) meta.push('🔔' + (task.early ? ' +ก่อน ' + earlyTxt(task.early) : ''));
  if (task.pre) meta.push('⏳' + task.pre.split(',').join('/') + ' วัน');
  if (REPEAT_TH[task.repeat]) meta.push('🔁 ' + REPEAT_TH[task.repeat]);
  const cks = checksOf(task);
  if (cks.length) meta.push(`☑ ${cks.filter(c => c.d).length}/${cks.length}`);
  if (task.note) meta.push('📝');
  if (task.source) meta.push('👥');
  const late = task.done !== '1' && ed && ed < t;
  body.innerHTML = `<span class="title"></span><span class="meta${late ? ' late' : ''}"></span>`;
  body.querySelector('.title').textContent = task.title;
  if (task.star === '1' && task.done !== '1') { el.classList.add('starred'); body.querySelector('.title').prepend(Object.assign(document.createElement('span'), { className: 'star', textContent: '⭐', title: 'งานสำคัญ' })); }
  if (task.project && !filter) {   // ดูรวมทุกโปรเจ็ค = แสดงป้ายโปรเจ็ค
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = task.project;
    body.querySelector('.title').prepend(tag);
  }
  const m = body.querySelector('.meta');
  m.textContent = meta.join(' · ');
  if (!meta.length) m.remove();
  if (task.wait && task.done !== '1') {   // ⏳ รอใคร + ปุ่มก็อปข้อความตามเรื่อง
    const w = document.createElement('span');
    w.className = 'wait-tag';
    w.textContent = '⏳ รอ ' + task.wait + (ed ? (ed <= t ? ' · ถึงวันตามเรื่อง' : ' · ตาม ' + short(ed)) : '');
    body.appendChild(w);
  }
  body.onclick = () => openEdit(task);   // กดที่ตัวงาน = แก้ไข
  body.setAttribute('aria-label', 'แก้ไข ' + task.title);
  el.append(chk, body);
  if (task.wait && task.done !== '1') {
    const fu = document.createElement('button');
    fu.type = 'button'; fu.className = 'follow-btn'; fu.textContent = '💬 ตาม';
    fu.title = 'ก็อปข้อความตามเรื่อง';
    fu.onclick = async () => {
      const msg = `สวัสดีครับ ขอติดตามเรื่อง "${task.title}" ครับ ไม่ทราบว่าคืบหน้าถึงไหนแล้วครับ 🙏`;
      try { await navigator.clipboard.writeText(msg); fu.textContent = '✓ ก็อปแล้ว'; } catch (e) { prompt('ก็อปข้อความนี้', msg); }
      setTimeout(() => { fu.textContent = '💬 ตาม'; }, 1800);
    };
    el.append(fu);
  }

  // เลยกำหนด → ปุ่มเลื่อนเร็วในแถว ไม่ต้องเปิดแก้ทีละงาน
  if (late) {
    el.classList.add('late');
    const rs = document.createElement('div');
    rs.className = 'resched';
    rs.innerHTML = RESCHED.map((r, i) => `<button type="button" data-r="${i}">${r[0]}</button>`).join('')
      + '<label class="rs-date">เลือกวัน…<input type="date" aria-label="เลือกวันที่จะเลื่อนไป"></label>'
      + '<button type="button" class="rs-x" data-x title="ยกเลิกงาน" aria-label="ยกเลิกงาน">✕</button>';
    const di = rs.querySelector('input[type=date]');
    di.min = today();
    di.addEventListener('click', () => { try { di.showPicker(); } catch (e) {} });
    di.addEventListener('change', () => { if (di.value) reschedule([task], di.value); });
    rs.onclick = e => {
      const b = e.target.closest('[data-r]');
      if (b) return reschedule([task], RESCHED[b.dataset.r][1]());
      if (e.target.closest('[data-x]') && confirm(`ยกเลิกงาน "${task.title}"?\nงานจะถูกลบออกจากรายการ`)) save('delete', { id: task.id });
    };
    el.append(rs);
  }
  return el;
}

/* ---------- เลื่อนงานเร็ว ---------- */
const nextMonday = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return ymd(d); };
const RESCHED = [
  ['วันนี้', () => today()],
  ['พรุ่งนี้', () => addDays(today(), 1)],
  ['จ.หน้า', nextMonday],
  ['ไม่ระบุ', () => ''],
];
/** เลื่อนหลายงานพร้อมกัน: แก้ในเครื่องทันที แล้วส่งขึ้นระบบทีละงาน */
async function reschedule(list, date) {
  const patch = x => date ? { id: x.id, date, due: '', dep: '' } : { id: x.id, date: '', time: '', due: '', dep: '', remind: '' };
  const patches = list.map(patch);
  for (const p of patches) { const i = tasks.findIndex(t => t.id === p.id); if (i > -1) tasks[i] = { ...tasks[i], ...p }; }
  LS.set('tasks', tasks);
  render();
  showStatus(`กำลังเลื่อน ${patches.length} งาน…`);
  let fail = 0;
  for (const p of patches) { try { await api('update', { task: p }); } catch (e) { fail++; } }
  showStatus(fail ? `เลื่อนขึ้นระบบไม่สำเร็จ ${fail} งาน (กด ⟳ เพื่อลองใหม่)` : '');
}

/* ชื่องานที่มีอยู่ ให้เลือกได้ตอนพิมพ์ "ก่อนงาน…" (พิมพ์ชื่อใหม่เองก็ได้) */
let depChoices = [];
function fillDeps(excludeId) {
  depChoices = tasks.filter(x => x.done !== '1' && x.id !== excludeId).sort((a, b) => whenKey(a) < whenKey(b) ? -1 : 1);
  const dl = $('#depList');
  dl.innerHTML = '';
  for (const x of depChoices) {
    const o = document.createElement('option');
    o.value = x.title;
    const d = effDate(x);
    if (d) o.label = `${dayName(d)} ${short(d)}`;
    dl.appendChild(o);
  }
}

/* ---------- เพิ่ม / แก้ไขงาน (หน้าต่างเดียวกัน กดยืนยันถึงบันทึก) ---------- */
const qInput = $('#quickInput');
const editDlg = $('#editDlg'), editForm = $('#editForm'), eWhen = $('#eWhen');
let eKind = '';          // today | tomorrow | date | week | month | before | unsure
let isNew = false;

/* งาน → ปุ่มที่ควรถูกเลือก */
function kindOf(t) {
  if (t.due === 'week' || t.due === 'month' || t.due === 'before') return t.due;
  if (!t.date) return 'unsure';
  if (t.date === today()) return 'today';
  if (t.date === addDays(today(), 1)) return 'tomorrow';
  return 'date';
}

function updateEditDue() {
  const f = editForm.elements, k = eKind;
  eWhen.querySelectorAll('[data-k]').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  const showDate = k === 'date' || k === 'week' || k === 'month' || k === 'before';
  const showTime = k === 'today' || k === 'tomorrow' || k === 'date';
  $('#eDateRow').hidden = !showDate && !showTime;
  f.date.closest('label').hidden = !showDate;
  $('#eTimeWrap').hidden = !showTime;
  $('#eDateLabel').textContent = k === 'week' || k === 'month' ? 'ภายในวันที่' : k === 'before' ? 'วันที่ของงานนั้น' : 'วันที่';
  $('#eDepRow').hidden = k !== 'before';
  $('#ePreRow').hidden = !PRE_KINDS[k];
  f.remind.closest('label').hidden = !showTime || !f.time.value;
  $('#eEarlyRow').hidden = !showTime || !f.time.value || !f.remind.checked;
}
function earlyTxt(m) { return +m >= 60 ? (+m / 60) + ' ชม.' : m + ' นาที'; }
editForm.elements.remind.addEventListener('change', () => updateEditDue());
const PRE_KINDS = { date: 1, week: 1, month: 1, before: 1 };   // แบบที่ตั้งเตือนล่วงหน้าได้
const ePre = $('#ePre');
ePre.querySelectorAll('[data-d]').forEach(b => b.onclick = () => b.classList.toggle('on'));
const setPre = s => { const v = String(s || '').split(','); ePre.querySelectorAll('[data-d]').forEach(b => b.classList.toggle('on', v.includes(b.dataset.d))); };
const getPre = () => [...ePre.querySelectorAll('.on')].map(b => +b.dataset.d).sort((a, b) => b - a).join(',');

eWhen.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
  const f = editForm.elements;
  eKind = b.dataset.k;
  // ตั้งค่าเริ่มต้นให้ช่องที่เกี่ยวข้อง (ยังไม่บันทึกจนกด ยืนยัน/บันทึก)
  if (eKind === 'week' || eKind === 'month') f.date.value = softDate(eKind === 'week' ? 'สัปดาห์นี้' : 'เดือนนี้').date;
  if (eKind === 'date' && !f.date.value) f.date.value = mode === 'cal' ? selDay : today();
  if (eKind === 'before') { fillDeps(isNew ? null : editing.id); if (!f.dep.value) f.dep.focus(); }
  updateEditDue();
});
// เลือกชื่องานที่มีอยู่แล้ว = เติมวันของงานนั้นให้ (แก้ได้)
editForm.elements.dep.addEventListener('change', () => {
  const f = editForm.elements;
  const hit = depChoices.find(x => x.title === f.dep.value.trim());
  if (hit && effDate(hit)) f.date.value = effDate(hit);
});
editForm.elements.time.addEventListener('input', () => {
  editForm.elements.remind.checked = !!editForm.elements.time.value;
  updateEditDue();
});

function openEdit(task, creating) {
  isNew = !!creating;
  editing = task;
  const f = editForm.elements;
  $('#editTitle').textContent = isNew ? 'งานใหม่' : 'แก้ไขงาน';
  $('#btnSave').textContent = isNew ? 'ยืนยัน' : 'บันทึก';
  $('#btnDelete').hidden = isNew;
  f.title.value = task.title || '';
  f.date.value = task.date || '';
  f.time.value = task.time || '';
  f.remind.checked = task.remind === '1' || (isNew && !!task.time);
  f.early.value = task.early || '';
  f.star.checked = task.star === '1';
  f.note.value = task.note || '';
  f.project.value = task.project || '';
  setPre(task.pre);
  eRepV = REPEAT_TH[task.repeat] ? task.repeat : '';
  paintRep();
  f.wait.value = task.wait || '';
  eChecks = checksOf(task).map(c => ({ ...c }));
  paintChecks();
  eKind = task.kind ?? kindOf(task);
  fillDeps(isNew ? null : task.id);
  f.dep.value = task.due === 'before' ? depName(task) : '';
  if (task.due === 'before' && !task.date) f.date.value = effDate(task);   // ข้อมูลเก่าที่ผูกกับงานในระบบ
  updateEditDue();
  editDlg.showModal();
  if (isNew && !task.kind) eWhen.querySelector('[data-k]').focus();
}

/* พิมพ์แล้วกด ＋ = เปิดหน้าต่างงานใหม่ (ยังไม่บันทึก) */
$('#quick').addEventListener('submit', e => {
  e.preventDefault();
  const p = parseQuick(qInput.value);
  if (!p.title) { qInput.focus(); return; }
  // ไม่ได้พิมพ์ #แท็ก แต่กำลังดูโปรเจ็คไหนอยู่ = ใส่โปรเจ็คนั้นให้
  let project = p.project || (filter && filter !== NONE ? filter : '');
  const known = projects().find(x => same(x.name, project));
  if (known) project = known.name;
  const draft = { title: p.title, date: p.date, time: p.time, due: p.due || '', project, note: '' };
  if (!p.typedDate && !p.time) {
    // ไม่ได้พิมพ์วันมา: หน้าปฏิทิน = วันที่เลือกไว้, หน้าอื่น = ยังไม่เลือก
    if (mode === 'cal') { draft.date = selDay; }
    else draft.kind = '';
  }
  openEdit(draft, true);
});

editForm.addEventListener('submit', () => {
  if (!editing) return;
  const f = editForm.elements;
  let date = f.date.value, time = f.time.value, due = '', dep = '';
  switch (eKind) {
    case 'today':    date = today(); break;
    case 'tomorrow': date = addDays(today(), 1); break;
    case 'date':     date = date || today(); break;
    case 'week':
    case 'month':    due = eKind; date = date || softDate(eKind === 'week' ? 'สัปดาห์นี้' : 'เดือนนี้').date; time = ''; break;
    case 'before':   dep = f.dep.value.trim(); due = dep || date ? 'before' : ''; time = ''; break;
    default:         date = ''; time = '';   // ไม่แน่ใจ / ยังไม่เลือก
  }
  const v = f.project.value.trim().replace(/^#/, '');
  const known = projects().find(x => same(x.name, v));
  const pre = PRE_KINDS[eKind] ? getPre() : '';
  const fields = {
    title: f.title.value.trim() || editing.title,
    date, time, due, dep, pre,
    remind: f.remind.checked && time ? '1' : '',
    early: f.remind.checked && time ? f.early.value : '',
    star: f.star.checked ? '1' : '',
    note: f.note.value,
    repeat: eRepV,
    wait: f.wait.value.trim(),
    checks: eChecks.length ? JSON.stringify(eChecks) : '',
    project: known ? known.name : v,
    updated: new Date().toISOString(),
  };
  if (isNew) {
    save('add', { id: uid(), done: '', created: fields.updated, ...fields });
    qInput.value = '';
  } else {
    save('update', { id: editing.id, ...fields });
  }
  editing = null;
});
$('#btnCancel').onclick = () => { editing = null; editDlg.close(); };

/* ทำซ้ำ / เช็กลิสต์ ในหน้าแก้งาน */
let eRepV = '', eChecks = [];
function paintRep() { $('#eRep').querySelectorAll('[data-r]').forEach(b => b.classList.toggle('on', b.dataset.r === eRepV)); }
$('#eRep').addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) { eRepV = b.dataset.r; paintRep(); } });
function paintChecks() {
  const box = $('#eChecks');
  box.innerHTML = eChecks.map((c, i) => `<div class="ck-row${c.d ? ' on' : ''}"><label><input type="checkbox" data-i="${i}"${c.d ? ' checked' : ''}><span></span></label><button type="button" class="ck-x" data-x="${i}" aria-label="ลบขั้นตอน">✕</button></div>`).join('');
  box.querySelectorAll('.ck-row span').forEach((sp, i) => { sp.textContent = eChecks[i].t; });
  if (typeof paintTpl === 'function') paintTpl();
}
$('#eChecks').addEventListener('change', e => { const i = e.target.dataset.i; if (i !== undefined) { eChecks[i].d = e.target.checked ? '1' : ''; paintChecks(); } });
$('#eChecks').addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) { eChecks.splice(+b.dataset.x, 1); paintChecks(); } });
const addCheck = () => { const v = $('#eCkNew').value.trim(); if (!v) return; eChecks.push({ t: v, d: '' }); $('#eCkNew').value = ''; paintChecks(); $('#eCkNew').focus(); };
$('#eCkAdd').onclick = addCheck;
$('#eCkNew').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCheck(); } });

/* ---------- 📋 ชุดเช็กลิสต์ (ขั้นตอนประจำ) เก็บที่หลังบ้าน TASK_TPL ใช้ได้ทุกเครื่อง ---------- */
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TPL_DEFAULT = [
  { name: 'ไปประชุมลูกค้า', items: ['เตรียมเอกสาร / สไลด์', 'ยืนยันนัดกับลูกค้า', 'จองรถ / เช็กเส้นทาง', 'ส่งสรุปหลังประชุม'] },
  { name: 'ทำใบเบิกสิ้นเดือน', items: ['รวบรวมใบเสร็จให้ครบ', 'ทำใบเบิกในแอป', 'ส่งฝ่ายบัญชี', 'ติดตามเงินคืน'] },
];
let tpls = LS.get('taskTpl', null);
const tplList = () => tpls || TPL_DEFAULT;
async function tplSync() { try { const r = await api('tpl_list'); if (r.tpl && r.tpl.length) { tpls = r.tpl; LS.set('taskTpl', tpls); } } catch (e) {} }
async function tplSave(list) { tpls = list; LS.set('taskTpl', list); paintTpl(); try { await api('tpl_save', { tpl: list }); } catch (e) { showStatus('บันทึกชุดเช็กลิสต์ไม่สำเร็จ: ' + e.message); } }
function paintTpl() {
  const box = $('#eTpl'); if (!box) return;
  const title = ($('#editForm') && $('#editForm').elements.title ? $('#editForm').elements.title.value : '').trim();
  box.innerHTML = '<span class="ck-tpl-h">ชุดสำเร็จรูป:</span>' + tplList().map((t, i) => `<span class="tpl-chip${title && title.includes(t.name) ? ' hit' : ''}"><button type="button" data-t="${i}" title="${esc(t.items.join(' · '))}">📋 ${esc(t.name)} <small>${t.items.length}</small></button><button type="button" class="tpl-x" data-tx="${i}" aria-label="ลบชุด ${esc(t.name)}">✕</button></span>`).join('') +
    `<button type="button" class="mini tpl-save" id="eTplSave"${eChecks.length ? '' : ' disabled'}>💾 เก็บเป็นชุด</button>`;
}
$('#eTpl').addEventListener('click', e => {
  const b = e.target.closest('[data-t]'), x = e.target.closest('[data-tx]');
  if (b) {
    const t = tplList()[+b.dataset.t]; const have = new Set(eChecks.map(c => c.t));
    const add = t.items.filter(v => !have.has(v));
    add.forEach(v => eChecks.push({ t: v, d: '' })); paintChecks(); paintTpl();
    showStatus(add.length ? `📋 เพิ่ม ${add.length} ขั้นตอนจาก "${t.name}"` : 'มีครบทุกขั้นตอนแล้ว'); setTimeout(() => showStatus(''), 2500);
  } else if (x) {
    const list = tplList().slice(); const t = list[+x.dataset.tx];
    if (confirm(`ลบชุด "${t.name}"?`)) { list.splice(+x.dataset.tx, 1); tplSave(list); }
  } else if (e.target.closest('#eTplSave')) {
    if (!eChecks.length) return;
    const f = $('#editForm').elements;
    const name = prompt('ตั้งชื่อชุดเช็กลิสต์ (ใช้ซ้ำได้กับงานอื่น)', (f.title && f.title.value.trim().slice(0, 40)) || '');
    if (!name || !name.trim()) return;
    const list = tplList().filter(t => t.name !== name.trim());
    list.push({ name: name.trim().slice(0, 40), items: eChecks.map(c => c.t).slice(0, 30) });
    tplSave(list); showStatus(`💾 เก็บชุด "${name.trim()}" แล้ว`); setTimeout(() => showStatus(''), 2500);
  }
});
setTimeout(tplSync, 2000);
$('#editForm').elements.title.addEventListener('input', () => paintTpl());
$('#btnDelete').onclick = () => {
  if (!editing || isNew) return;
  if (!confirm('ลบงานนี้?')) return;
  save('delete', { id: editing.id });
  editing = null;
  editDlg.close();
};

/* ---------- ตั้งค่า ---------- */
const setDlg = $('#setDlg'), setForm = $('#setForm');
$('#btnSettings').onclick = () => {
  setForm.elements.url.value = cfg.url;
  setForm.elements.key.value = '';
  setForm.elements.key.placeholder = cfg.key ? 'เชื่อมแล้ว (วางลิงก์ใหม่เพื่อเปลี่ยน)' : 'วางลิงก์จาก LINE ที่นี่';
  $('#setState').textContent = cfg.key ? '✅ เครื่องนี้เชื่อมแล้ว' : 'ยังไม่ได้เชื่อม';
  $('#btnCopyLink').hidden = !cfg.key;
  setDlg.showModal();
};
$('#btnSetCancel').onclick = () => setDlg.close();
setForm.addEventListener('submit', e => {
  const raw = setForm.elements.key.value.trim();
  const k = raw ? keyFrom(raw) : cfg.key;
  if (raw && !k) { e.preventDefault(); setForm.elements.key.setCustomValidity('ไม่พบรหัสในข้อความนี้'); setForm.elements.key.reportValidity(); return; }
  cfg = { url: setForm.elements.url.value.trim() || DEFAULT_URL, key: k };
  LS.set('cfg', cfg);
  if (raw) justLinked = true;
  sync();
});
setForm.elements.key.addEventListener('input', () => setForm.elements.key.setCustomValidity(''));
// คัดลอกลิงก์ไปเปิดในเครื่องอื่น
$('#btnCopyLink').onclick = async () => {
  if (!cfg.key) return;
  const link = location.origin + location.pathname + '#k=' + cfg.key;
  try { await navigator.clipboard.writeText(link); $('#btnCopyLink').textContent = '✅ คัดลอกแล้ว'; }
  catch { prompt('คัดลอกลิงก์นี้', link); }
  setTimeout(() => { $('#btnCopyLink').textContent = '📋 คัดลอกลิงก์สำหรับเครื่องอื่น'; }, 2500);
};

$('#btnSync').onclick = sync;
$('#btnView').onclick = () => { mode = mode === 'cal' ? 'list' : 'cal'; LS.set('mode', mode); render(); };

/* ---------- เริ่มต้น ---------- */
function setToday() {
  const d = new Date();
  $('#today').textContent = d.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'short' });
}
setToday();
render();
sync();

// กลับมาเปิดแอป = ดึงข้อมูลล่าสุดจากเครื่องอื่น
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { setToday(); sync(); }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
