-- Nâng cấp: từ 1 danh sách ngày ÂL -> nhiều quy tắc nhắc (Dương/Âm, hàng tháng/năm).
-- Áp dụng: wrangler d1 execute am-lich-reminder-db --file=./migrations/0002-reminders.sql --remote

CREATE TABLE IF NOT EXISTS reminders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,            -- nhãn hiển thị, vd "Rằm", "Giỗ ông"
  calendar    TEXT    NOT NULL,            -- 'solar' (dương) | 'lunar' (âm)
  recurrence  TEXT    NOT NULL,            -- 'monthly' (hàng tháng) | 'yearly' (hàng năm)
  day         INTEGER NOT NULL,            -- ngày 1..31
  month       INTEGER,                     -- 1..12, chỉ dùng khi recurrence='yearly'
  enabled     INTEGER NOT NULL DEFAULT 1,  -- 1 bật, 0 tắt
  created_at  TEXT
);

-- reminder_log: gắn mỗi lần gửi với quy tắc nào.
ALTER TABLE reminder_log ADD COLUMN reminder_id INTEGER;
ALTER TABLE reminder_log ADD COLUMN title TEXT;

-- Chống gửi trùng: mỗi (ngày dương, quy tắc) chỉ gửi thành công 1 lần.
DROP INDEX IF EXISTS idx_reminder_sent_per_day;
CREATE UNIQUE INDEX IF NOT EXISTS idx_reminder_sent_per_rule
  ON reminder_log (solar_date, reminder_id)
  WHERE status = 'sent';

-- Seed quy tắc mặc định "Rằm 15 ÂL hàng tháng" (chỉ chèn nếu bảng đang rỗng).
INSERT INTO reminders (title, calendar, recurrence, day, month, enabled, created_at)
SELECT 'Rằm (15 Âm lịch)', 'lunar', 'monthly', 15, NULL, 1, datetime('now')
WHERE NOT EXISTS (SELECT 1 FROM reminders);

-- Không còn dùng key remind_days (đã thay bằng bảng reminders).
DELETE FROM settings WHERE key = 'remind_days';
