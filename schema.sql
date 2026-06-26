-- Schema đầy đủ cho cài đặt MỚI (DB hiện tại đã áp dụng dần qua migrations/).
-- Áp dụng: wrangler d1 execute am-lich-reminder-db --file=./schema.sql --remote

-- Quy tắc nhắc: lặp theo lịch Âm/Dương, hàng tháng/hàng năm, báo trước lead_days ngày.
CREATE TABLE IF NOT EXISTS reminders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,            -- nhãn, vd "Rằm", "Giỗ ông"
  calendar    TEXT    NOT NULL,            -- 'solar' (dương) | 'lunar' (âm)
  recurrence  TEXT    NOT NULL,            -- 'monthly' | 'yearly'
  day         INTEGER NOT NULL,            -- 1..31
  month       INTEGER,                     -- 1..12, chỉ dùng khi recurrence='yearly'
  send_hour   INTEGER NOT NULL DEFAULT 7,  -- giờ gửi trong ngày (0..23, giờ VN)
  lead_days   INTEGER NOT NULL DEFAULT 0,  -- báo trước số ngày
  lead_hours  INTEGER NOT NULL DEFAULT 0,  -- báo trước thêm số giờ (0..23)
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT
);

-- Lịch sử gửi (gắn với từng quy tắc).
CREATE TABLE IF NOT EXISTS reminder_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  solar_date  TEXT    NOT NULL,            -- YYYY-MM-DD (ngày gửi, giờ VN)
  reminder_id INTEGER,                     -- FK -> reminders.id
  title       TEXT,
  lunar_day   INTEGER NOT NULL,
  lunar_month INTEGER NOT NULL,
  lunar_year  INTEGER NOT NULL,
  lunar_leap  INTEGER NOT NULL DEFAULT 0,
  message     TEXT,
  status      TEXT    NOT NULL,            -- 'sent' | 'error'
  detail      TEXT,
  created_at  TEXT    NOT NULL
);

-- Mỗi (ngày dương, quy tắc) chỉ gửi thành công 1 lần -> chống gửi trùng.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reminder_sent_per_rule
  ON reminder_log (solar_date, reminder_id)
  WHERE status = 'sent';

-- Cấu hình key-value (zalo_chat_id do webhook ghi; last_webhook để debug).
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT
);

-- Quy tắc mặc định: Rằm 15 ÂL hàng tháng (chỉ chèn nếu bảng rỗng).
INSERT INTO reminders (title, calendar, recurrence, day, month, send_hour, lead_days, lead_hours, enabled, created_at)
SELECT 'Rằm (15 Âm lịch)', 'lunar', 'monthly', 15, NULL, 7, 0, 0, 1, datetime('now')
WHERE NOT EXISTS (SELECT 1 FROM reminders);
