// Cấu hình key-value lưu trong D1 (bảng settings).
// Hiện dùng cho: zalo_chat_id (webhook ghi), last_webhook (debug).

const CHAT_ID_KEY = 'zalo_chat_id';

/** Đọc một giá trị cấu hình bất kỳ từ D1. */
export async function getSetting(db, key) {
  if (!db) return null;
  try {
    const row = await db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(key).first();
    return row?.value ?? null;
  } catch (err) {
    console.error('getSetting lỗi:', err?.message ?? err);
    return null;
  }
}

/** Ghi một giá trị cấu hình bất kỳ vào D1 (upsert). */
export async function setSetting(db, key, value, nowIso) {
  if (!db) throw new Error('Chưa cấu hình binding D1 (env.DB)');
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, String(value), nowIso)
    .run();
}

/** chat_id Zalo: ưu tiên biến môi trường -> D1 (do webhook ghi). */
export async function getChatId(db, envChatId) {
  if (envChatId) return envChatId;
  return getSetting(db, CHAT_ID_KEY);
}

/** Lưu chat_id (webhook gọi khi user nhắn bot lần đầu). */
export async function saveChatId(db, chatId, nowIso) {
  await setSetting(db, CHAT_ID_KEY, chatId, nowIso);
}
