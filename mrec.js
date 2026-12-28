/* mrec.js — แกนกลางของระบบอัดและถอดเสียงประชุม (ต้นฉบับอยู่ที่ repo MEETING/meetrec)
 * ไม่แตะหน้าจอ ไม่ต่อเน็ต ไม่ใช้ AI · แอปอื่นคัดลอกไฟล์นี้ไปใช้ ห้ามแก้ที่ปลายทาง */
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const hms = s => { s = Math.max(0, Math.floor(s || 0)); return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s % 3600 / 60)) + ':' + pad(s % 60); };
  const short = s => { const t = hms(s); return t.slice(0, 3) === '00:' ? t.slice(3) : t; };
  const LINE = /^\[(\d{1,2}):(\d{2}):(\d{2})\]\s?(.*)$/;

  /** ไฟล์ .txt จากตัวถอดเสียง → { head: [บรรทัดหัว], dur, lines: [{ t, x, loop? }] } */
  function parse(text) {
    const head = [], lines = [];
    String(text || '').replace(/^\ufeff/, '').split(/\r?\n/).forEach(l => {
      const m = LINE.exec(l.trim());
      if (m) lines.push({ t: +m[1] * 3600 + +m[2] * 60 + +m[3], x: m[4].trim() });
      else if (!lines.length) { if (l.trim()) head.push(l.trim()); }
      else if (l.trim()) lines[lines.length - 1].x += ' ' + l.trim();
    });
    const d = /ความยาวเสียง:\s*(\d+):(\d{2}):(\d{2})/.exec(head.join('\n'));
    return { head, dur: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : lines.length ? lines[lines.length - 1].t : 0, lines };
  }
  const format = p => p.head.concat('').concat(p.lines.map(l => `[${hms(l.t)}] ${l.x}`)).join('\n') + '\n';

  /** ยุบวลีที่โมเดลวนซ้ำติดกัน 3 ครั้งขึ้นไปในบรรทัดเดียว เหลือครั้งเดียว · คำซ้ำสั้นๆ แบบคนพูดจริง ("ครับ ครับ ครับ") ไม่แตะ */
  function unloopText(x) {
    let hit = false;
    const out = String(x).replace(/(\S.{7,79}?)(?:\s*\1){2,}(\s*\S*)/g, (all, a, tail) => {
      const w = a.trim().split(/\s+/);
      if (!/[ก-๙a-z]/i.test(a) || (w.length > 1 && w.every(k => k === w[0]))) return all;
      hit = true;
      const r = tail.trim();
      return a.trim() + (r && !a.trim().startsWith(r) ? ' ' + r : '');
    });
    return { x: out.trim(), loop: hit };
  }
  /** ทั้งไฟล์: วลีวนในบรรทัด + บรรทัดเดียวกันซ้ำติดกัน → ยุบและติดป้าย loop ให้คนฟังซ้ำ */
  function unloop(lines) {
    const out = [];
    lines.forEach(l => {
      const u = unloopText(l.x), prev = out[out.length - 1];
      if (prev && prev.x === u.x && u.x.length > 5) { prev.loop = true; return; }
      out.push(Object.assign({}, l, { x: u.x }, u.loop || l.loop ? { loop: true } : {}));
    });
    return out;
  }

  const NUMW = '(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)';
  const UNIT = '(?:บาท|เปอร์เซ็นต์|เปอร์เซนต์|กิโล|กรัม|ลิตร|มิลลิ|ตัน|ชิ้น|กล่อง|วัน|เดือน|ปี|ดอลลาร์|ยูโร|องศา|ไร่)';
  const NUM = new RegExp(`\\d|${NUMW}{2,}|${NUMW}\\s?${UNIT}|\\b(?:eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|percent)\\b`, 'i');
  /** จุดที่ควรฟังซ้ำ: loop = เสียงวน · num = มีตัวเลข · lost = ฟังไม่ออก · lang = ไม่แน่ใจว่าพูดภาษาอะไร · diff = สองโมเดลได้ยินคนละเรื่อง (l.q) · '' = ปกติ หรือตัวเลขที่สองโมเดลตรงกัน (l.same) */
  const NEG = /ไม่|ห้าม|ยกเลิก|เลิก|งด/;
  /** ความสำคัญของจุดที่ต้องฟัง (มาก = ฟังก่อน): สิ่งที่ฟังผิดแล้วความหมายกลับ ตัวเลขผิด หรือข้อความหาย มาก่อน */
  const weight = (l, held) => { const f = flag(l); return !f ? 0 : ({ lost: 50, num: 45, lang: 40, diff: 38, odd: 30, loop: 25, fast: 22, word: 15 }[f] || 10) + (held ? 40 : 0) + (f !== 'lost' && NUM.test(l.x) ? 12 : 0) + (NEG.test(l.x) ? 8 : 0); };
  const top = (lines, n, held) => lines.map((l, i) => ({ i, w: weight(l, held && held(l)) })).filter(x => x.w).sort((a, b) => b.w - a.w || a.i - b.i).slice(0, n || 15).map(x => x.i);
  const flag = l => l.ok ? '' : l.loop ? 'loop' : /\[ฟังไม่ออก\]/.test(l.x) ? 'lost' : l.q ? l.q : NUM.test(l.x) && !l.same ? 'num' : '';

  /** ชื่อคนที่อาจถอดผิด: คำหลังคำนำหน้าชื่อ คล้ายชื่อเล่นที่รู้จักแต่ไม่ตรง ต่างกันตัวอักษรเดียว → [{a, b}] แค่เสนอ ไม่แก้เอง */
  const HON = '(?:พี่|คุณ|น้อง|อาจารย์|ดร\\.?|หมอ|ลุง)', MARKS = /[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/g;
  const near1 = (a, b) => { if (Math.abs(a.length - b.length) > 1) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++; let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++; return Math.max(a.length, b.length) - i - j <= 1; };
  function nameHints(x, people) {
    const know = [...new Set((people || []).flatMap(p => String(p).split(/[\s(),/]+/)).map(w => w.replace(new RegExp('^' + HON), '')).filter(w => /^[ก-๙]{3,9}$/.test(w) && w.replace(MARKS, '').length > 1))], out = [];
    for (const g of String(x).matchAll(new RegExp(HON + '\\s?([ก-๙]{2,})', 'g'))) {
      const t = g[1]; if (know.some(n => t.startsWith(n))) continue;
      for (const n of know) { const c = [n.length, n.length + 1, n.length - 1].map(k => t.slice(0, k)).find(w => w.length > 2 && !/^[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/.test(t[w.length] || '') && near1(w, n)); if (c && !out.some(o => o.b === n)) out.push({ a: c, b: n }); }
    }
    return out.slice(0, 3);
  }

  /** จำได้เฉพาะคำ ไม่ใช่ตัวเลขหรือคำสั้น — แก้เลขที่หนึ่งต้องไม่ลามไปทั้งไฟล์ */
  const okFix = (a, b) => { a = String(a || '').trim(); b = String(b || '').trim(); return a.length >= 3 && a.length <= 60 && b.length >= 1 && b.length <= 60 && a !== b && !/\d/.test(a) && !new RegExp(`^${NUMW}+$`).test(a); };
  /** แก้คำตามรายการที่เจ้าของเคยแก้ [{a: ได้ยินว่า, b: ที่ถูก}] · รอบเดียว ยาวก่อน ผลที่แก้แล้วไม่ถูกแก้ซ้ำ */
  function applyFixes(x, fixes) {
    const map = new Map((fixes || []).filter(f => okFix(f.a, f.b)).map(f => [f.a, f.b]));
    if (!map.size) return x;
    // b มี a อยู่ในตัว (วุฒิ → พี่วุฒิ): เจอรูปที่ถูกอยู่แล้วต้องไม่เติมซ้ำ
    [...map].forEach(([a, b]) => { if (b.includes(a) && !map.has(b)) map.set(b, b); });
    const re = new RegExp([...map.keys()].sort((p, q) => q.length - p.length).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
    return String(x).replace(re, s => map.get(s));
  }
  /** เดาคู่คำที่เปลี่ยนจากการแก้ทั้งบรรทัด (ขยายถึงขอบคำ) → {a, b} หรือ null เมื่อแก้ยาวหรือเป็นตัวเลข */
  function guessFix(from, to) {
    const cut = s => { try { return [...new Intl.Segmenter('th', { granularity: 'word' }).segment(s)].map(x => x.segment); } catch (e) { return s.split(/(\s+)/); } };
    const A = cut(from), B = cut(to);
    let i = 0, j = 0;
    while (i < A.length && i < B.length && A[i] === B[i]) i++;
    while (j < A.length - i && j < B.length - i && A[A.length - 1 - j] === B[B.length - 1 - j]) j++;
    const a = A.slice(i, A.length - j).join('').trim(), b = B.slice(i, B.length - j).join('').trim();
    return a.length <= 30 && b.length <= 40 && okFix(a, b) ? { a, b } : null;
  }

  /** บรรทัดที่กำลังพูด ณ วินาที t (บรรทัดสุดท้ายที่เริ่มไม่เกิน t) */
  function lineAt(lines, t) { let lo = 0, hi = lines.length - 1, r = 0; while (lo <= hi) { const k = (lo + hi) >> 1; if (lines[k].t <= t + 0.05) { r = k; lo = k + 1; } else hi = k - 1; } return r; }
  const MARK = { star: ['📌', 'สำคัญ'], todo: ['☐', 'งาน'], dec: ['✅', 'ตกลง'] };
  /** หมุดที่กดตอนอัด → หมายเลขบรรทัด · คนกดหลังพูดจบ จึงถอยกลับ 5 วินาที */
  function markLines(lines, marks) { const o = {}; if (lines.length) (marks || []).forEach(k => { const i = lineAt(lines, Math.max(0, k.t - 5)); (o[i] = o[i] || []).push(k.k); }); return o; }

  /** ตัวเฝ้าระดับเสียง: ป้อน rms, peak (0–1), เวลา ms ทุกครั้งที่วัด → '' | 'quiet' | 'clip' | 'dead'
   *  dead = ไมค์ไม่ส่งเสียงเลย 5 วิ · quiet = เบาตลอด 20 วิ · clip = เสียงแตกใน 4 จาก 10 วิล่าสุด */
  function meter() {
    let q = 0, dead = 0, clips = [], last = null;
    return { push(rms, peak, now) {
      const dt = last === null ? 0 : Math.min(2, (now - last) / 1000); last = now;
      dead = peak < 0.0005 ? dead + dt : 0;
      q = rms < 0.006 ? q + dt : Math.max(0, q - dt * 4);
      const sec = Math.floor(now / 1000); if (peak >= 0.99 && !clips.includes(sec)) clips.push(sec); clips = clips.filter(c => sec - c < 10);   // นับเป็นวินาที เคาะโต๊ะครั้งเดียวไม่เตือน
      return dead >= 5 ? 'dead' : clips.length >= 4 ? 'clip' : q >= 20 ? 'quiet' : '';
    }, reset() { q = dead = 0; clips = []; last = null; } };
  }

  /** ร่างรายงานตามแบบคลัง TIBD จากสิ่งที่คนเลือกไว้ในบันทึก · ไม่ใช้ AI ไม่แต่งข้อความ
   *  note = { title, when:'YYYY-MM-DDTHH:MM', place, people:[], sections:[{name, rows, notes}], todos, asks, decs:[{t, at?, who?, due?}] } */
  function draft(note, opt) {
    const n = note || {}, o = opt || {}, w = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(n.when || ''), txt = a => (a || []).filter(x => x && String(x.t || '').trim());
    const verify = [], V = (item, field, text, at, kind) => verify.push({ item, at: at || '', kind: kind || '', field, text: text || '', checked: false });
    const end = w && w[4] && o.dur ? (+w[4] * 60 + +w[5] + Math.ceil(o.dur / 60)) % 1440 : null;
    const agenda = (n.sections || []).filter(s => !s.brk).map(s => ({ topic: (s.name || '').trim(), summary: [s.who ? 'ผู้นำเสนอ: ' + s.who : '', ...(s.rows || []).filter(r => r.k || r.v).map(r => `${r.k || ''}${r.k && r.v ? ': ' : ''}${r.v || ''}${r.u ? ' ' + r.u : ''}`), (s.notes || '').trim()].filter(Boolean).join('\n') })).filter(s => s.topic || s.summary);
    const decs = txt(n.decs), asks = txt(n.asks), todos = txt(n.todos);
    if (!agenda.length) agenda.push({ topic: n.title || 'เรื่องที่ประชุม', summary: '' });
    if (asks.length) agenda.push({ topic: 'ประเด็นที่ยังค้าง', summary: asks.map(x => '- ' + x.t.trim()).join('\n') });
    // ข้อตกลงไม่ได้ผูกกับวาระ → รวมเป็นวาระสุดท้าย ไม่เดาว่าเป็นของวาระไหน
    if (decs.length) agenda.push({ topic: 'ข้อตกลงของที่ประชุม', summary: `ที่ประชุมตกลงกัน ${decs.length} ข้อ`, decision: decs.map(x => '- ' + x.t.trim()).join('\n') });
    const out = agenda.map((a, i) => ({ no: i + 1, topic: a.topic || `เรื่องที่ ${i + 1}`, summary: a.summary || 'ยังไม่ได้สรุป', decision: a.decision || 'ยังไม่มีมติ' }));
    out.forEach(a => { if (a.summary === 'ยังไม่ได้สรุป') V(`วาระที่ ${a.no} ยังไม่มีสรุป`, `agenda.${a.no}.summary`, a.summary); });
    const actions = todos.map((x, i) => ({ no: i + 1, task: x.t.trim(), owner: x.who || '', team: '', status: x.done ? 'เสร็จสิ้นแล้ว' : 'อยู่ระหว่างดำเนินการ', due: /^\d{4}-\d{2}-\d{2}$/.test(x.due || '') ? x.due : '', ref: x.at != null ? hms(x.at) : '' }));
    todos.forEach((x, i) => { if (!x.who) V(`งานข้อ ${i + 1} ยังไม่มีผู้รับผิดชอบ`, `actions.${i + 1}.owner`, '', x.at != null ? hms(x.at) : ''); });
    /* บรรทัดที่มาจากเสียงและผิดแล้วเสียหาย = ต้องฟังยืนยัน: ตัวเลข · ได้/ไม่ได้ · ฟังไม่ออก · จุดที่ยังไม่ได้ตรวจตอนเก็บ */
    const risk = (x, field, val, dec) => {
      if (x.at == null) return;
      const t = x.t.trim(), why = [/\[(?:ฟังไม่ออก|ไม่ชัด)/.test(t) && 'ฟังไม่ออก', x.f && x.f !== 'num' && x.f !== 'lost' && 'ผลถอดไม่แน่นอน', NUM.test(t) && 'ตัวเลขจากเสียง', (NEG.test(t) || (dec && /ได้/.test(t))) && 'ได้หรือไม่ได้'].filter(Boolean);
      if (why.length) V(`${why.join(' และ ')}: ${t.slice(0, 80)}`, field, val.split(t).length === 2 ? t : '', hms(x.at), NUM.test(t) ? 'ตัวเลข' : '');
    };
    todos.forEach((x, i) => risk(x, `actions.${i + 1}.task`, actions[i].task));
    decs.forEach(x => risk(x, `agenda.${out.length}.decision`, out[out.length - 1].decision, true));
    const ask = out.length - (decs.length ? 1 : 0); asks.forEach(x => risk(x, `agenda.${ask}.summary`, out[ask - 1].summary));
    if (o.guessStart && w && w[4]) V('เวลาเริ่มประชุมเดาจากเวลาที่สร้างบันทึก', 'start_time', `${w[4]}.${w[5]}`);
    const name = n.title || '';
    return { template: 'tibd', org: 'บริษัท ทีไอบีดี จำกัด (TIBD Co., Ltd.)', meeting_name: name, short_title: name.slice(0, 40), doc_title: 'รายงานการประชุม ' + name.slice(0, 40),
      meeting_date: w ? `${w[3]}/${w[2]}/${w[1]}` : '', start_time: w && w[4] ? `${w[4]}.${w[5]}` : '', end_time: end === null ? '' : `${pad(Math.floor(end / 60))}.${pad(end % 60)}`,
      location: n.place || '', attendees: (n.people || []).length ? [{ side: 'ผู้เข้าร่วม', people: n.people.join(', ') }] : [], objectives: [], agenda: out, actions, verify_items: verify, audio_duration: o.dur ? hms(o.dur) : '',
      notes: [!(n.people || []).length && 'รายชื่อผู้เข้าร่วมประชุม', !n.place && 'สถานที่หรือช่องทางประชุม', 'วัตถุประสงค์ของการประชุม'].filter(Boolean),
      source_note: o.audio ? 'จัดทำจากข้อความที่คนเลือกจากผลถอดเสียงอัตโนมัติและบันทึกในแอปจดงาน ไม่ใช้ AI เรียบเรียง' : 'จัดทำจากบันทึกในแอปจดงาน ไม่ใช้ AI เรียบเรียง', recorder: o.by || '', next_meeting: '' };
  }

  /** หลายเครื่องอัดประชุมเดียวกัน: segs = [[เวลากลาง, เวลาในไฟล์, ยาว], ...] จาก autotx/align.py
   *  toFile = เวลากลาง → เวลาในไฟล์ (null = เครื่องนี้ไม่ได้อัดตอนนั้น) · toMid = กลับทาง */
  const toFile = (segs, g) => { for (const [a, f, n] of segs) if (g >= a && g < a + n) return f + g - a; return null; };
  const toMid = (segs, x) => { let best = null; for (const [a, f, n] of segs) { if (x >= f && x < f + n) return a + x - f; const d = x < f ? f - x : x - f - n; if (!best || d < best.d) best = { d, g: x < f ? a : a + n }; } return best ? best.g : x; };
  /** หมุดที่กดบนแต่ละเครื่อง → เวลากลาง เรียงตามเวลา */
  const midMarks = (tracks, marksOf) => tracks.flatMap((t, i) => (marksOf[i] || []).map(k => ({ t: toMid(t.segs, k.t), k: k.k }))).sort((a, b) => a.t - b.t);

  const API = { toFile, toMid, midMarks, hms, short, parse, format, unloopText, unloop, flag, nameHints, applyFixes, okFix, guessFix, lineAt, markLines, MARK, meter, draft, weight, top };
  if (typeof module === 'object' && module.exports) module.exports = API; else root.MREC = API;
})(typeof self !== 'undefined' ? self : this);
