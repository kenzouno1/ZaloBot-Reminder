// Cloudflare Worker: hệ thống nhắc theo lịch Dương/Âm, lặp hàng tháng/hàng năm,
// chọn giờ gửi + báo trước (ngày & giờ), gửi qua Zalo Bot.
// Quy tắc lưu trong D1, chỉnh qua UI. Cron chạy MỖI GIỜ (xem wrangler.toml).
//
// Secrets: ZALO_BOT_TOKEN, ZALO_CHAT_ID (thường tự lấy qua webhook),
//          ADMIN_KEY (tùy chọn), WEBHOOK_SECRET.
// Vars:    LUNAR_TIMEZONE (mặc định "7").

import { convertSolar2Lunar, canChiYear } from './lunar-calendar.js';
import { sendZaloMessage } from './zalo-bot.js';
import { alreadySentReminder, logReminder } from './reminder-log.js';
import { getChatId, saveChatId, setSetting } from './settings.js';
import {
  listReminders,
  createReminder,
  updateReminder,
  setReminderEnabled,
  deleteReminder,
  dueReminders,
  buildReminderMessage,
} from './reminders.js';

export default {
  // Cron mỗi giờ: gửi các mục đúng thời điểm (giờ gửi - báo trước).
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runReminders(env, {}));
  },

  // HTTP API (cho UI Pages) + chạy thử.
  //   /webhook                      -> Zalo gọi khi user nhắn bot (bắt chat_id)
  //   GET  /api/reminders           -> { reminders, today, adminRequired, chatConfigured }
  //   POST /api/reminders           -> { op:'create'|'update'|'toggle'|'delete', ... }
  //   GET  /api/lunar?date=YYYY-MM-DD -> đổi ngày dương sang âm (cho date picker)
  //   GET  /api/test                -> gửi 1 tin thử
  //   GET  /api/run?at=YYYY-MM-DDTHH&dry=1 -> đánh giá & gửi (cron dùng logic này)
  //   GET  /api/log                 -> 20 bản ghi gần nhất
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }));

    if (pathname === '/webhook') return handleZaloWebhook(request, env, url);

    if (pathname === '/api/reminders') {
      if (request.method === 'GET') {
        return withCors(
          Response.json({
            reminders: await listReminders(env.DB),
            today: await todayInfo(env),
            adminRequired: Boolean(env.ADMIN_KEY),
            chatConfigured: Boolean(await getChatId(env.DB, env.ZALO_CHAT_ID)),
          }),
        );
      }
      if (request.method === 'POST') {
        if (!checkAdmin(request, env)) return jsonCors({ error: 'Sai hoặc thiếu admin key' }, 401);
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonCors({ error: 'Body JSON không hợp lệ' }, 400);
        }
        try {
          return jsonCors(await handleReminderOp(env.DB, body, timeZoneOf(env)));
        } catch (err) {
          return jsonCors({ error: String(err?.message ?? err) }, 400);
        }
      }
      return jsonCors({ error: 'Method không hỗ trợ' }, 405);
    }

    if (pathname === '/api/lunar') {
      return jsonCors(lunarOf(url.searchParams.get('date'), timeZoneOf(env)));
    }

    if (pathname === '/api/test') return jsonCors(await sendTest(env));

    if (pathname === '/api/run' || pathname === '/') {
      return withCors(
        Response.json(
          await runReminders(env, {
            atParam: url.searchParams.get('at') || url.searchParams.get('date'),
            dryRun: url.searchParams.get('dry') === '1',
          }),
        ),
      );
    }

    if (pathname === '/api/log' || pathname === '/log') {
      return withCors(Response.json(await recentLogs(env.DB)));
    }

    return jsonCors({ error: 'Not found' }, 404);
  },
};

// ---- Lõi: đánh giá & gửi tại thời điểm hiện tại ----

async function runReminders(env, { atParam, dryRun = false } = {}) {
  const timeZone = timeZoneOf(env);
  const db = env.DB;
  const nowVN = getNowVN(atParam, timeZone);
  const sendDate = `${nowVN.getUTCFullYear()}-${pad(nowVN.getUTCMonth() + 1)}-${pad(nowVN.getUTCDate())}`;
  const nowLabel = `${pad(nowVN.getUTCDate())}/${pad(nowVN.getUTCMonth() + 1)}/${nowVN.getUTCFullYear()} ${pad(nowVN.getUTCHours())}:00`;

  const reminders = await listReminders(db);
  const due = dueReminders(reminders, nowVN, timeZone);

  const token = env.ZALO_BOT_TOKEN;
  const chatId = await getChatId(db, env.ZALO_CHAT_ID);

  const results = [];
  for (const item of due) {
    const { rule, eventLunar } = item;
    const message = buildReminderMessage(item);

    if (dryRun) {
      results.push({ id: rule.id, title: rule.title, sent: false, dryRun: true, message });
      continue;
    }
    if (await alreadySentReminder(db, sendDate, rule.id)) {
      results.push({ id: rule.id, title: rule.title, sent: false, reason: 'đã gửi' });
      continue;
    }
    if (!token || !chatId) {
      results.push({ id: rule.id, title: rule.title, sent: false, error: 'Thiếu ZALO_BOT_TOKEN hoặc chat_id' });
      continue;
    }

    const createdAt = new Date().toISOString();
    try {
      const apiResult = await sendZaloMessage(token, chatId, message);
      await logReminder(db, {
        solarDate: sendDate, reminderId: rule.id, title: rule.title, lunar: eventLunar,
        message, status: 'sent', detail: JSON.stringify(apiResult).slice(0, 800), createdAt,
      });
      results.push({ id: rule.id, title: rule.title, sent: true });
    } catch (err) {
      const detail = String(err?.message ?? err);
      await logReminder(db, {
        solarDate: sendDate, reminderId: rule.id, title: rule.title, lunar: eventLunar,
        message, status: 'error', detail, createdAt,
      });
      results.push({ id: rule.id, title: rule.title, sent: false, error: detail });
    }
  }

  return { now: nowLabel, sendDate, dueCount: due.length, results };
}

// ---- CRUD ops ----

async function handleReminderOp(db, body, timeZone) {
  const op = body.op || 'create';
  const now = new Date().toISOString();
  if (op === 'create') return { ok: true, id: await createReminder(db, body, now, timeZone) };
  if (op === 'update') return { ok: true, id: await updateReminder(db, body, timeZone) };
  if (op === 'toggle') {
    await setReminderEnabled(db, body.id, body.enabled);
    return { ok: true };
  }
  if (op === 'delete') {
    await deleteReminder(db, body.id);
    return { ok: true };
  }
  throw new Error("op phải là 'create' | 'update' | 'toggle' | 'delete'");
}

async function sendTest(env) {
  const token = env.ZALO_BOT_TOKEN;
  const chatId = await getChatId(env.DB, env.ZALO_CHAT_ID);
  if (!token || !chatId) return { ok: false, error: 'Thiếu ZALO_BOT_TOKEN hoặc chat_id (nhắn bot để đăng ký)' };
  try {
    const r = await sendZaloMessage(token, chatId, '🔔 Tin thử từ hệ thống nhắc lịch. Nhận được tức là cấu hình OK ✓');
    return { ok: true, result: r };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err) };
  }
}

// ---- Webhook Zalo ----

async function handleZaloWebhook(request, env, url) {
  if (env.WEBHOOK_SECRET && url.searchParams.get('token') !== env.WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  let update = {};
  try {
    update = await request.json();
  } catch {
    /* bỏ qua */
  }
  const nowIso = new Date().toISOString();
  try {
    await setSetting(env.DB, 'last_webhook', JSON.stringify(update).slice(0, 2000), nowIso);
  } catch {
    /* best-effort */
  }
  const chatId = extractChatId(update);
  if (chatId) {
    try {
      await saveChatId(env.DB, chatId, nowIso);
    } catch (err) {
      console.error('saveChatId lỗi:', err?.message ?? err);
    }
    if (env.ZALO_BOT_TOKEN) {
      try {
        await sendZaloMessage(env.ZALO_BOT_TOKEN, chatId, '✅ Đã đăng ký nhận nhắc lịch. Bạn sẽ nhận tin vào ngày đã đặt.');
      } catch (err) {
        console.error('reply webhook lỗi:', err?.message ?? err);
      }
    }
  }
  return Response.json({ ok: true, captured: Boolean(chatId), chatId });
}

function extractChatId(u) {
  if (!u || typeof u !== 'object') return null;
  const m = u.message ?? u.edited_message ?? u;
  const id = m?.chat?.id ?? m?.chat_id ?? m?.from?.id ?? u?.chat?.id ?? u?.chat_id ?? u?.sender?.id ?? null;
  return id == null ? null : String(id);
}

// ---- Helpers ----

const timeZoneOf = (env) => Number(env.LUNAR_TIMEZONE ?? 7);

// "Bây giờ" theo giờ VN, làm tròn xuống đầu giờ. Đọc getUTC* để lấy giờ VN.
// atParam (test): "YYYY-MM-DD" hoặc "YYYY-MM-DDTHH" / "...THH:MM".
function getNowVN(atParam, timeZone) {
  if (atParam) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}))?/.exec(atParam.trim());
    if (m) {
      return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] ? Number(m[4]) : 0));
    }
  }
  const ms = Date.now() + timeZone * 3600000;
  return new Date(Math.floor(ms / 3600000) * 3600000); // chẵn giờ
}

function lunarOf(dateStr, timeZone) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(dateStr ?? '').trim());
  if (!m) return { error: 'Cần tham số date=YYYY-MM-DD' };
  const l = convertSolar2Lunar(Number(m[3]), Number(m[2]), Number(m[1]), timeZone);
  return { day: l.day, month: l.month, year: l.year, leap: l.leap, label: `${pad(l.day)}/${pad(l.month)} ÂL năm ${canChiYear(l.year)}` };
}

async function todayInfo(env) {
  const timeZone = timeZoneOf(env);
  const now = getNowVN(null, timeZone);
  const lunar = convertSolar2Lunar(now.getUTCDate(), now.getUTCMonth() + 1, now.getUTCFullYear(), timeZone);
  return {
    solar: `${pad(now.getUTCDate())}/${pad(now.getUTCMonth() + 1)}/${now.getUTCFullYear()}`,
    lunar: formatLunar(lunar),
    lunarDay: lunar.day,
  };
}

function formatLunar({ day, month, leap, year }) {
  return `${pad(day)}/${pad(month)}${leap ? ' (nhuận)' : ''} năm ${canChiYear(year)}`;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

async function recentLogs(db) {
  if (!db) return { error: 'Chưa cấu hình binding D1 (env.DB)' };
  try {
    const { results } = await db.prepare(`SELECT * FROM reminder_log ORDER BY id DESC LIMIT 20`).all();
    return { count: results.length, results };
  } catch (err) {
    return { error: String(err?.message ?? err) };
  }
}

function withCors(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Key');
  return res;
}

function jsonCors(obj, status = 200) {
  return withCors(Response.json(obj, { status }));
}

function checkAdmin(request, env) {
  if (!env.ADMIN_KEY) return true;
  return request.headers.get('X-Admin-Key') === env.ADMIN_KEY;
}
