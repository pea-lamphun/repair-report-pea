// ===================================================================
//  LINE Webhook — ระบบแจ้งซ่อม PEA ลำพูน (แยกจากระบบ Unsafe Report)
//  Vercel Serverless Function (Node 22, ไม่มี dependency)
//
//  หน้าที่
//   1) รับ event จาก LINE (ตรวจลายเซ็น X-Line-Signature)
//      - เพิ่มเพื่อน → ข้อความต้อนรับ
//      - "ลงทะเบียน" → เลือกหน่วยงาน (Quick Reply) → บันทึกที่ repairLineUsers/<userId>
//      - "Admin" → ขอสิทธิ์ Admin (ต้องให้ Admin ยืนยันในหน้าเว็บ)
//      - "สถานะ" / "ยกเลิก" / "แจ้งซ่อม"
//   2) รับคำสั่งจากหน้าเว็บระบบแจ้งซ่อม
//      - { action: 'notify', target: 'admins' | 'unit', unitName, message }  → ส่งถึงผู้ลงทะเบียนเท่านั้น
//      - GET ?info=1 → ข้อมูล LINE OA (basicId) สำหรับปุ่มเพิ่มเพื่อน
//
//  Environment Variables (ตั้งใน Vercel → Settings → Environment Variables)
//   LINE_CHANNEL_ACCESS_TOKEN  — Messaging API: Channel access token (long-lived)
//   LINE_CHANNEL_SECRET        — Basic settings: Channel secret
//   FIREBASE_DB_SECRET         — Firebase: Project settings → Service accounts → Database secrets
//   FIREBASE_DB_URL            — (ไม่บังคับ) ค่าเริ่มต้น = ฐานข้อมูล unsafe-report
//   ALLOWED_ORIGINS            — (ไม่บังคับ) ค่าเริ่มต้น = https://pea-lamphun.github.io
// ===================================================================
const crypto = require('crypto');

const DB_URL = (process.env.FIREBASE_DB_URL || 'https://unsafe-report-default-rtdb.asia-southeast1.firebasedatabase.app').replace(/\/+$/, '');
const USERS = 'repairLineUsers';
const SITE = 'https://pea-lamphun.github.io/repair-report-pea';
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://pea-lamphun.github.io').split(',').map(s => s.trim()).filter(Boolean);
const TEAL = '#0F766E';

// ── หน่วยงาน (ชุดเดียวกับหน้าเว็บ RESPONSIBLE_UNITS / UNIT_GROUPS) ──
const UNITS = {
  1: 'ผปบ. กฟจ.ลำพูน', 2: 'ผกส. กฟจ.ลำพูน', 3: 'ผมต. กฟจ.ลำพูน', 4: 'ผบส. กฟจ.ลำพูน', 5: 'ผคพ. กฟจ.ลำพูน', 6: 'ผบร. กฟจ.ลำพูน', 7: 'ผสน. กฟจ.ลำพูน',
  8: 'ผปร. กฟส.ป่าซาง', 9: 'ผบค. กฟส.ป่าซาง', 10: 'ผบง. กฟส.ป่าซาง',
  11: 'ผปร. กฟส.บ้านโฮ่ง', 12: 'ผบค. กฟส.บ้านโฮ่ง', 13: 'ผบง. กฟส.บ้านโฮ่ง',
  14: 'ผปร. กฟส.ลี้', 15: 'ผบค. กฟส.ลี้', 16: 'ผบง. กฟส.ลี้',
  17: 'ผปร. กฟส.บ้านธิ', 18: 'ผบค. กฟส.บ้านธิ', 19: 'ผบง. กฟส.บ้านธิ',
  20: 'กฟส.แม่ทา', 21: 'กฟส.นครเจดีย์', 22: 'กฟส.เวียงหนองล่อง', 23: 'กฟส.ทุ่งหัวช้าง', 24: 'กฟส.แม่ตืน',
  25: 'อื่นๆ'
};
// mgr: true → มีตัวเลือก “ผจก.” / “ผจก./รจก.” (เก็บที่ managerOf) — แจ้งเพื่อทราบเฉพาะตอนมอบหมายงานให้แผนกในสังกัด และตอนปิดงาน
// mgrTitle: ชื่อตำแหน่งที่แสดง (กฟจ.ลำพูน = ผจก./รจก. · กฟส.S = ผจก.)
const GROUPS = [
  { name: 'กฟจ.ลำพูน', ids: [1, 2, 3, 4, 5, 6, 7], mgr: true, mgrTitle: 'ผจก./รจก.' },
  { name: 'กฟส.ป่าซาง', ids: [8, 9, 10], mgr: true },
  { name: 'กฟส.บ้านโฮ่ง', ids: [11, 12, 13], mgr: true },
  { name: 'กฟส.ลี้', ids: [14, 15, 16], mgr: true },
  { name: 'กฟส.บ้านธิ', ids: [17, 18, 19], mgr: true },
  { name: 'กฟส.ขนาดเล็ก (XS)', ids: [20, 21, 22, 23, 24] },
  { name: 'อื่นๆ', ids: [25] }
];
const mgrTitle = office => ((GROUPS.find(g => g.name === office) || {}).mgrTitle || 'ผจก.');
// การไฟฟ้าที่มี ผจก./รจก. (กฟจ.ลำพูน + กฟส.S) — ไม่ใช่ก็คืนค่าว่าง
function mgrOfficeOfUnit(unitName) {
  const id = Object.keys(UNITS).find(k => UNITS[k] === unitName);
  const g = GROUPS.find(x => x.mgr && x.ids.includes(Number(id)));
  return g ? g.name : '';
}
const shortUnit = (id, g) => g.ids.length > 1 && g.name.indexOf('XS') < 0 ? UNITS[id].replace(' ' + g.name, '') : UNITS[id];

// ── Firebase REST (ใช้ Database secret — ข้าม Rules ฝั่งเซิร์ฟเวอร์เท่านั้น) ──
async function db(method, path, body) {
  const secret = process.env.FIREBASE_DB_SECRET;
  if (!secret) throw new Error('FIREBASE_DB_SECRET not set');
  const r = await fetch(DB_URL + '/' + path + '.json?auth=' + encodeURIComponent(secret), {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!r.ok) throw new Error('Firebase ' + method + ' ' + path + ' → HTTP ' + r.status);
  return r.status === 204 ? null : r.json();
}
const userKey = id => USERS + '/' + String(id).replace(/[.#$\[\]\/]/g, '_');

// ── LINE API ──
async function line(path, body, method) {
  const r = await fetch('https://api.line.me' + path, {
    method: method || 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (process.env.LINE_CHANNEL_ACCESS_TOKEN || '') },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  if (!r.ok) throw new Error('LINE ' + path + ' → HTTP ' + r.status + ' ' + text.slice(0, 200));
  return text ? JSON.parse(text) : {};
}
const reply = (token, messages) => line('/v2/bot/message/reply', { replyToken: token, messages: [].concat(messages).slice(0, 5) });

// ข้อความ + ปุ่มตอบด่วน (Quick Reply) — label ไม่เกิน 20 ตัวอักษร, ไม่เกิน 13 ปุ่ม
function qText(text, buttons) {
  const m = { type: 'text', text: String(text).slice(0, 5000) };
  if (buttons && buttons.length) {
    m.quickReply = { items: buttons.slice(0, 13).map(b => ({ type: 'action', action:
      b.uri ? { type: 'uri', label: b.label.slice(0, 20), uri: b.uri }
            : b.data ? { type: 'postback', label: b.label.slice(0, 20), data: b.data, displayText: (b.display || b.label).slice(0, 300) }
                     : { type: 'message', label: b.label.slice(0, 20), text: b.text || b.label } })) };
  }
  return m;
}
const BTN_REG = { label: 'ลงทะเบียนหน่วยงาน', text: 'ลงทะเบียน' };
const BTN_STATUS = { label: 'สถานะของฉัน', text: 'สถานะ' };
const BTN_REPORT = { label: 'แจ้งซ่อม', uri: SITE + '/?page=report' };

function groupPicker() {
  return qText('เลือกการไฟฟ้าที่สังกัด 👇', GROUPS.map((g, i) => ({ label: g.name, data: 'reg=group&g=' + i, display: g.name }))
    .concat([{ label: 'Admin', data: 'reg=admin', display: 'ขอสิทธิ์ Admin' }]));
}
function unitPicker(gi) {
  const g = GROUPS[gi];
  if (!g) return groupPicker();
  const opts = g.ids.map(id => ({ label: shortUnit(id, g), data: 'reg=unit&u=' + id, display: UNITS[id] }));
  const t = mgrTitle(g.name);
  if (g.mgr) opts.push({ label: t, data: 'reg=mgr&g=' + gi, display: t + g.name });
  return qText('เลือกหน่วยงานที่รับผิดชอบ (' + g.name + ') 👇' + (g.mgr ? '\n' + t + ' เลือก “' + t + '” รับแจ้งเตือนเฉพาะตอนมอบหมายงานให้แผนกในสังกัด และตอนปิดงาน' : ''),
    opts.concat([{ label: '« ย้อนกลับ', data: 'reg=start', display: 'ย้อนกลับ' }]));
}
function statusText(u) {
  if (!u || u.status === 'inactive') return 'ยังไม่ได้ลงทะเบียน\nกด “ลงทะเบียนหน่วยงาน” เพื่อรับแจ้งเตือนเรื่องแจ้งซ่อมของหน่วยงาน';
  const units = Array.isArray(u.unitNames) ? u.unitNames : [];
  const mgr = Array.isArray(u.managerOf) ? u.managerOf : [];
  return 'ข้อมูลของ ' + (u.displayName || 'ท่าน') + '\n' +
    (units.length ? '🏢 หน่วยงาน:\n' + units.map(n => '• ' + n).join('\n') : '🏢 หน่วยงาน: -') +
    (mgr.length ? '\n👔 ผู้บริหาร (แจ้งตอนมอบหมายงาน / ปิดงาน):\n' + mgr.map(n => '• ' + mgrTitle(n) + n).join('\n') : '') +
    '\n🔑 สิทธิ์ Admin: ' + (u.isAdmin ? 'ได้รับแล้ว' : u.adminRequested ? 'รอยืนยันจาก Admin' : 'ไม่มี');
}

// มีคำขอสิทธิ์ Admin ใหม่ → แจ้ง Admin เดิมทุกคนให้ไปกดยืนยันในหน้าเว็บ
async function alertOtherAdmins(uid, u) {
  const ids = Object.values((await db('GET', USERS)) || {})
    .filter(x => x && x.userId && x.userId !== uid && x.isAdmin === true && x.status !== 'inactive').map(x => x.userId);
  if (!ids.length) return;
  await line('/v2/bot/message/multicast', { to: ids.slice(0, 500), messages: [qText(
    '📨 มีคำขอสิทธิ์ Admin ใหม่ใน LINE ระบบแจ้งซ่อม\n👤 ' + (u.displayName || '-') +
    '\n\nถ้ารู้จัก กด “ยืนยัน Admin” ได้ที่หน้าเว็บ Admin → LINE Users', [{ label: 'เปิดหน้า Admin', uri: SITE + '/?openExternalBrowser=1&page=admin' }])] });
}

async function getProfile(userId) {
  try { return await line('/v2/bot/profile/' + encodeURIComponent(userId), undefined, 'GET'); } catch (e) { return {}; }
}
async function loadUser(userId) { return (await db('GET', userKey(userId))) || null; }
async function saveUser(userId, patch) {
  const now = new Date().toISOString();
  const cur = await loadUser(userId);
  const p = await getProfile(userId);
  const next = Object.assign({ userId, unitNames: [], isAdmin: false, registeredAt: now }, cur || {}, {
    displayName: p.displayName || (cur && cur.displayName) || '', pictureUrl: p.pictureUrl || (cur && cur.pictureUrl) || '',
    status: 'active', updatedAt: now
  }, patch);
  if (!cur || cur.status === 'inactive') next.registeredAt = now;
  await db('PUT', userKey(userId), next);
  return next;
}

// ── จัดการ event จาก LINE ──
async function handleEvent(ev) {
  const uid = ev.source && ev.source.userId;
  if (!uid || (ev.source.type && ev.source.type !== 'user')) return;   // ใช้ได้เฉพาะแชต 1:1
  const tok = ev.replyToken;

  if (ev.type === 'follow') {
    return reply(tok, qText('ยินดีต้อนรับสู่ LINE ระบบแจ้งซ่อม PEA ลำพูน 🔧\n\n' +
      '• หัวหน้าหน่วยงาน / Admin: กด “ลงทะเบียนหน่วยงาน” เพื่อรับแจ้งเตือนเรื่องแจ้งซ่อมของหน่วยงาน\n' +
      '• พนักงานทั่วไป: กด “แจ้งซ่อม” ได้เลย ไม่ต้องลงทะเบียน', [BTN_REG, BTN_REPORT, BTN_STATUS]));
  }
  if (ev.type === 'unfollow') {
    const cur = await loadUser(uid);
    if (cur) await db('PATCH', userKey(uid), { status: 'inactive', updatedAt: new Date().toISOString() });
    return;
  }
  if (ev.type === 'postback') {
    const q = new URLSearchParams(String(ev.postback && ev.postback.data || ''));
    const act = q.get('reg');
    if (act === 'start') return reply(tok, groupPicker());
    if (act === 'group') return reply(tok, unitPicker(parseInt(q.get('g'), 10)));
    if (act === 'unit') {
      const id = parseInt(q.get('u'), 10), name = UNITS[id];
      if (!name) return reply(tok, groupPicker());
      const cur = await loadUser(uid);
      const list = (cur && cur.status !== 'inactive' && Array.isArray(cur.unitNames) ? cur.unitNames : []).filter(n => n !== name).concat([name]);
      const u = await saveUser(uid, { unitNames: list, role: (cur && cur.role) || 'หัวหน้าหน่วยงาน' });
      return reply(tok, qText('✅ ลงทะเบียนแล้ว: ' + name + '\nท่านจะได้รับแจ้งเตือนเมื่อมีเรื่องแจ้งซ่อมมอบหมายให้หน่วยงานนี้\n\n' + statusText(u),
        [{ label: 'เพิ่มหน่วยงานอื่น', data: 'reg=start', display: 'เพิ่มหน่วยงานอื่น' }, BTN_STATUS, { label: 'ยกเลิกการลงทะเบียน', text: 'ยกเลิก' }]));
    }
    if (act === 'mgr') {
      const g = GROUPS[parseInt(q.get('g'), 10)];
      if (!g || !g.mgr) return reply(tok, groupPicker());
      const cur = await loadUser(uid);
      const list = (cur && cur.status !== 'inactive' && Array.isArray(cur.managerOf) ? cur.managerOf : []).filter(n => n !== g.name).concat([g.name]);
      const u = await saveUser(uid, { managerOf: list, role: mgrTitle(g.name) });
      return reply(tok, qText('✅ ลงทะเบียนแล้ว: ' + mgrTitle(g.name) + g.name + '\nท่านจะได้รับแจ้งเตือนเพื่อทราบ 2 ครั้งต่อเรื่อง คือ ตอน Admin มอบหมายงานให้แผนกในสังกัด (' + g.ids.map(id => shortUnit(id, g)).join(' ') + ')' +
        ' และตอนแก้ไขเสร็จ ปิดงานแล้ว\n\n' + statusText(u),
        [{ label: 'เพิ่มหน่วยงานอื่น', data: 'reg=start', display: 'เพิ่มหน่วยงานอื่น' }, BTN_STATUS, { label: 'ยกเลิกการลงทะเบียน', text: 'ยกเลิก' }]));
    }
    if (act === 'admin') {
      // ขอสิทธิ์ Admin → ต้องให้ Admin ยืนยันในหน้าเว็บ (หน่วยงาน / ผจก. ไม่ต้องยืนยัน) · แจ้ง Admin เดิมใน LINE ให้ไปกดยืนยัน
      const cur = await loadUser(uid);
      const active = cur && cur.status !== 'inactive';
      if (active && cur.isAdmin === true) return reply(tok, qText('✅ ท่านเป็น Admin อยู่แล้ว\n\n' + statusText(cur), [BTN_STATUS]));
      const u = await saveUser(uid, { adminRequested: true, role: 'Admin' });
      if (!(active && cur.adminRequested)) await alertOtherAdmins(uid, u).catch(e => console.error('alert admins', e && e.message));
      return reply(tok, qText('📨 ส่งคำขอสิทธิ์ Admin แล้ว\nรอ Admin กด “ยืนยัน Admin” ในหน้าเว็บระบบแจ้งซ่อม แล้วท่านจะได้รับแจ้งเตือนของ Admin', [BTN_STATUS]));
    }
    if (act === 'cancel') {
      await db('DELETE', userKey(uid));
      return reply(tok, qText('ยกเลิกการลงทะเบียนแล้ว — จะไม่ได้รับแจ้งเตือนจากระบบแจ้งซ่อมอีก', [BTN_REG]));
    }
    return reply(tok, groupPicker());
  }
  if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
    const t = String(ev.message.text || '').trim().replace(/\s+/g, '');
    if (/^(ลงทะเบียน|register|สมัคร)/i.test(t)) return reply(tok, groupPicker());
    if (/^(สถานะ|status|ข้อมูลของฉัน)/i.test(t)) return reply(tok, qText(statusText(await loadUser(uid)), [BTN_REG]));
    if (/^(ยกเลิก|cancel)/i.test(t)) {
      return reply(tok, qText('ต้องการยกเลิกการลงทะเบียนทั้งหมดหรือไม่?', [{ label: 'ยืนยันยกเลิก', data: 'reg=cancel', display: 'ยืนยันยกเลิกการลงทะเบียน' }, BTN_STATUS]));
    }
    if (/^(แจ้งซ่อม|แจ้ง)/.test(t)) return reply(tok, qText('แจ้งซ่อม/ข้อเสนอแนะได้ที่ลิงก์นี้ 👇\n' + SITE + '/?page=report', [BTN_REPORT]));
    return reply(tok, qText('ระบบแจ้งซ่อม PEA ลำพูน 🔧\nเลือกเมนูด้านล่างได้เลยครับ', [BTN_REPORT, BTN_REG, BTN_STATUS]));
  }
}

// ── ส่งแจ้งเตือนจากหน้าเว็บ: ส่งได้เฉพาะผู้ที่ลงทะเบียนในระบบนี้ ──
async function notify(body) {
  const msg = body && body.message;
  if (!msg || typeof msg !== 'object' || ['flex', 'text'].indexOf(msg.type) < 0) return { success: false, error: 'bad message' };
  if (JSON.stringify(msg).length > 30000) return { success: false, error: 'message too large' };
  const all = Object.values((await db('GET', USERS)) || {}).filter(u => u && u.userId && u.status !== 'inactive');
  let to;
  const isMgr = (u, office) => !!office && Array.isArray(u.managerOf) && u.managerOf.includes(office);
  if (body.target === 'admins') to = all.filter(u => u.isAdmin === true);
  else if (body.target === 'unit' || body.target === 'managers') {
    // unit = เฉพาะหัวหน้าแผนก · managers = เฉพาะ ผจก./รจก. ของการไฟฟ้านั้น (หน้าเว็บส่งเฉพาะตอนมอบหมายงาน / ปิดงาน)
    const name = String(body.unitName || '');
    if (!Object.values(UNITS).includes(name)) return { success: false, error: 'unknown unit' };
    const office = mgrOfficeOfUnit(name);
    to = body.target === 'managers' ? all.filter(u => isMgr(u, office))
      : all.filter(u => Array.isArray(u.unitNames) && u.unitNames.includes(name));
  } else return { success: false, error: 'bad target' };
  const ids = [...new Set(to.map(u => u.userId))];
  if (!ids.length) return { success: false, count: 0, error: 'no registered user' };
  await line('/v2/bot/message/multicast', { to: ids.slice(0, 500), messages: [msg] });
  return { success: true, count: ids.length };
}

async function rawBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks);
}
function cors(req, res) {
  const o = req.headers.origin || '';
  if (ORIGINS.includes(o)) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  return o;
}
const send = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); };

module.exports = async function handler(req, res) {
  const origin = cors(req, res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  if (req.method === 'GET') {
    const configured = { token: !!process.env.LINE_CHANNEL_ACCESS_TOKEN, secret: !!process.env.LINE_CHANNEL_SECRET, db: !!process.env.FIREBASE_DB_SECRET };
    let bot = null;
    if (configured.token) { try { const b = await line('/v2/bot/info', undefined, 'GET'); bot = { basicId: b.basicId, displayName: b.displayName, pictureUrl: b.pictureUrl }; } catch (e) { bot = { error: 'token ใช้ไม่ได้' }; } }
    return send(res, 200, { ok: true, service: 'repair-report-webhook', version: '1.6.0', configured, bot });
  }
  if (req.method !== 'POST') return send(res, 405, { success: false });

  let raw = await rawBody(req);
  if (!raw.length && req.body) raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
  const sig = req.headers['x-line-signature'];
  try {
    if (sig) {
      // ── มาจาก LINE ──
      const secret = process.env.LINE_CHANNEL_SECRET || '';
      const want = crypto.createHmac('sha256', secret).update(raw).digest('base64');
      const ok = secret && sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
      if (!ok) return send(res, 401, { success: false, error: 'bad signature' });
      const body = JSON.parse(raw.toString('utf8') || '{}');
      for (const ev of body.events || []) {
        try { await handleEvent(ev); } catch (e) { console.error('event error', e && e.message); }
      }
      return send(res, 200, { success: true });
    }
    // ── มาจากหน้าเว็บระบบแจ้งซ่อม ──
    if (!ORIGINS.includes(origin)) return send(res, 403, { success: false, error: 'origin not allowed' });
    const body = JSON.parse(raw.toString('utf8') || '{}');
    if (body.action === 'notify') return send(res, 200, await notify(body));
    return send(res, 400, { success: false, error: 'unknown action' });
  } catch (e) {
    console.error('webhook error', e && e.message);
    return send(res, 500, { success: false, error: 'server error' });
  }
};
