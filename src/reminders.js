// Quy tắc nhắc: lặp theo Dương/Âm lịch, hàng tháng/hàng năm.
// Mỗi mục có:
//   send_hour  : giờ gửi trong ngày (0..23, giờ VN)
//   lead_days  : báo trước số ngày
//   lead_hours : báo trước thêm số giờ (0..23)
// Tổng báo trước = lead_days*24 + lead_hours (giờ), tính lùi từ mốc
// "ngày sự kiện lúc send_hour:00".

import { convertSolar2Lunar, canChiYear } from './lunar-calendar.js';

export const CALENDARS = ['solar', 'lunar'];
export const RECURRENCES = ['monthly', 'yearly'];

const pad = (n) => String(n).padStart(2, '0');

// ---- CRUD ----

export async function listReminders(db) {
  if (!db) return [];
  try {
    const { results } = await db.prepare(`SELECT * FROM reminders ORDER BY id`).all();
    return results;
  } catch (err) {
    console.error('listReminders lỗi:', err?.message ?? err);
    return [];
  }
}

// Suy ra (day, month) từ một ngày Dương lịch người dùng chọn trên date picker.
// solar -> dùng trực tiếp; lunar -> đổi sang Âm lịch.
export function deriveDayMonth(calendar, solarDateStr, timeZone = 7) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(solarDateStr).trim());
  if (!m) throw new Error('Ngày không hợp lệ (YYYY-MM-DD)');
  const yy = Number(m[1]), mm = Number(m[2]), dd = Number(m[3]);
  if (calendar === 'lunar') {
    const l = convertSolar2Lunar(dd, mm, yy, timeZone);
    return { day: l.day, month: l.month };
  }
  return { day: dd, month: mm };
}

// Chuẩn hóa + kiểm tra. Nếu có solarDate thì suy ra day/month theo lịch.
export function validateReminder(r, timeZone = 7) {
  const title = String(r.title ?? '').trim();
  const calendar = CALENDARS.includes(r.calendar) ? r.calendar : null;
  const recurrence = RECURRENCES.includes(r.recurrence) ? r.recurrence : null;
  if (!title) throw new Error('Thiếu tiêu đề');
  if (!calendar) throw new Error("calendar phải là 'solar' hoặc 'lunar'");
  if (!recurrence) throw new Error("recurrence phải là 'monthly' hoặc 'yearly'");

  let day, month;
  if (r.solarDate) {
    const d = deriveDayMonth(calendar, r.solarDate, timeZone);
    day = d.day;
    month = recurrence === 'yearly' ? d.month : null;
  } else {
    day = Number(r.day);
    month = recurrence === 'yearly' ? Number(r.month) : null;
  }

  const sendHour = clampInt(r.sendHour ?? r.send_hour, 0, 23, 7);
  const leadDays = clampInt(r.leadDays ?? r.lead_days, 0, 365, 0);
  const leadHours = clampInt(r.leadHours ?? r.lead_hours, 0, 23, 0);
  const enabled = r.enabled === 0 || r.enabled === false ? 0 : 1;

  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error('Ngày phải trong 1..31');
  if (recurrence === 'yearly' && (!Number.isInteger(month) || month < 1 || month > 12))
    throw new Error('Tháng (hàng năm) phải trong 1..12');

  return { title, calendar, recurrence, day, month, sendHour, leadDays, leadHours, enabled };
}

function clampInt(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isInteger(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

export async function createReminder(db, r, nowIso, timeZone = 7) {
  if (!db) throw new Error('Chưa cấu hình binding D1 (env.DB)');
  const v = validateReminder(r, timeZone);
  const res = await db
    .prepare(
      `INSERT INTO reminders (title, calendar, recurrence, day, month, send_hour, lead_days, lead_hours, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(v.title, v.calendar, v.recurrence, v.day, v.month, v.sendHour, v.leadDays, v.leadHours, v.enabled, nowIso)
    .run();
  return res.meta?.last_row_id ?? null;
}

export async function updateReminder(db, r, timeZone = 7) {
  if (!db) throw new Error('Chưa cấu hình binding D1 (env.DB)');
  const id = Number(r.id);
  if (!Number.isInteger(id)) throw new Error('Thiếu id hợp lệ');
  const v = validateReminder(r, timeZone);
  await db
    .prepare(
      `UPDATE reminders SET title=?, calendar=?, recurrence=?, day=?, month=?, send_hour=?, lead_days=?, lead_hours=?, enabled=? WHERE id=?`,
    )
    .bind(v.title, v.calendar, v.recurrence, v.day, v.month, v.sendHour, v.leadDays, v.leadHours, v.enabled, id)
    .run();
  return id;
}

export async function setReminderEnabled(db, id, enabled) {
  if (!db) throw new Error('Chưa cấu hình binding D1 (env.DB)');
  await db.prepare(`UPDATE reminders SET enabled=? WHERE id=?`).bind(enabled ? 1 : 0, Number(id)).run();
}

export async function deleteReminder(db, id) {
  if (!db) throw new Error('Chưa cấu hình binding D1 (env.DB)');
  await db.prepare(`DELETE FROM reminders WHERE id=?`).bind(Number(id)).run();
}

// ---- Khớp & dựng tin ----

// Quy tắc có khớp ngày sự kiện (đã có solar+lunar của ngày đó) không?
export function eventMatches(rule, eventSolar, eventLunar) {
  if (rule.calendar === 'solar') {
    if (rule.recurrence === 'monthly') return eventSolar.day === rule.day;
    return eventSolar.day === rule.day && eventSolar.month === rule.month;
  }
  if (rule.recurrence === 'monthly') return eventLunar.day === rule.day;
  return eventLunar.day === rule.day && eventLunar.month === rule.month;
}

/**
 * Các mục cần GỬI tại thời điểm nowVN (Date đã chỉnh sang giờ VN, chẵn giờ).
 * Logic: mốc sự kiện = nowVN + tổng_báo_trước_giờ. Nếu mốc đó rơi đúng
 * "một ngày lúc send_hour:00" VÀ ngày đó khớp quy tắc -> gửi ngay bây giờ.
 * @returns {Array<{rule,eventSolar,eventLunar,leadDays,leadHours,sendHour}>}
 */
export function dueReminders(reminders, nowVN, timeZone = 7) {
  const due = [];
  for (const rule of reminders) {
    if (!rule.enabled) continue;
    const sendHour = Number(rule.send_hour ?? 7);
    const leadDays = Number(rule.lead_days ?? 0);
    const leadHours = Number(rule.lead_hours ?? 0);
    const totalLeadH = leadDays * 24 + leadHours;

    const anchor = new Date(nowVN.getTime() + totalLeadH * 3600000);
    if (anchor.getUTCHours() !== sendHour) continue; // chưa tới giờ gửi của mốc này

    const eventSolar = { day: anchor.getUTCDate(), month: anchor.getUTCMonth() + 1, year: anchor.getUTCFullYear() };
    const eventLunar = convertSolar2Lunar(eventSolar.day, eventSolar.month, eventSolar.year, timeZone);
    if (eventMatches(rule, eventSolar, eventLunar)) {
      due.push({ rule, eventSolar, eventLunar, leadDays, leadHours, sendHour });
    }
  }
  return due;
}

export function humanLead(days, hours) {
  const parts = [];
  if (days) parts.push(`${days} ngày`);
  if (hours) parts.push(`${hours} giờ`);
  return parts.join(' ') || '0';
}

const fmtSolar = (s) => `${pad(s.day)}/${pad(s.month)}/${s.year}`;
const fmtLunar = (l) => `${pad(l.day)}/${pad(l.month)}${l.leap ? ' (nhuận)' : ''} năm ${canChiYear(l.year)}`;

export function buildReminderMessage({ rule, eventSolar, eventLunar, leadDays, leadHours }) {
  const total = leadDays * 24 + leadHours;
  const head = total > 0 ? `⏰ Còn ${humanLead(leadDays, leadHours)} nữa: ${rule.title}` : `🔔 Hôm nay: ${rule.title}`;
  return [
    head,
    ``,
    `📅 Dương lịch: ${fmtSolar(eventSolar)}`,
    `🏮 Âm lịch: ${fmtLunar(eventLunar)}`,
  ].join('\n');
}
