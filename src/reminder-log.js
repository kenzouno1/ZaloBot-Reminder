// Ghi/đọc lịch sử nhắc đã gửi trong Cloudflare D1.
// Best-effort: thiếu binding DB hoặc DB lỗi thì không chặn việc gửi (chỉ log console).

/**
 * Quy tắc này đã gửi thành công cho ngày (dương) này chưa? -> chống gửi trùng.
 * @param {D1Database|undefined} db
 * @param {string} solarDate YYYY-MM-DD (ngày gửi)
 * @param {number} reminderId
 */
export async function alreadySentReminder(db, solarDate, reminderId) {
  if (!db) return false;
  try {
    const row = await db
      .prepare(
        `SELECT 1 FROM reminder_log WHERE solar_date = ? AND reminder_id = ? AND status = 'sent' LIMIT 1`,
      )
      .bind(solarDate, reminderId)
      .first();
    return Boolean(row);
  } catch (err) {
    console.error('alreadySentReminder lỗi:', err?.message ?? err);
    return false; // không chắc -> cho gửi, tránh bỏ sót
  }
}

/**
 * Lưu một bản ghi nhắc.
 * @param {D1Database|undefined} db
 * @param {{ solarDate:string, reminderId:number|null, title:string,
 *           lunar:{day,month,year,leap}, message:string,
 *           status:'sent'|'error', detail?:string, createdAt:string }} entry
 */
export async function logReminder(db, entry) {
  if (!db) return;
  const { solarDate, reminderId = null, title = '', lunar, message, status, detail = '', createdAt } = entry;
  try {
    await db
      .prepare(
        `INSERT INTO reminder_log
           (solar_date, reminder_id, title, lunar_day, lunar_month, lunar_year, lunar_leap, message, status, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        solarDate,
        reminderId,
        title,
        lunar.day,
        lunar.month,
        lunar.year,
        lunar.leap ? 1 : 0,
        message,
        status,
        detail,
        createdAt,
      )
      .run();
  } catch (err) {
    console.error('logReminder lỗi:', err?.message ?? err);
  }
}
