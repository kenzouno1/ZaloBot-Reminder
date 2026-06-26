-- Thêm giờ gửi + báo trước theo giờ.
--   send_hour : giờ gửi trong ngày (0..23, giờ VN). Mặc định 7 (07:00).
--   lead_hours: số giờ báo trước (cộng thêm vào lead_days). 0..23.
-- Tổng báo trước = lead_days*24 + lead_hours (giờ).
-- Áp dụng: wrangler d1 execute am-lich-reminder-db --file=./migrations/0004-send-time.sql --remote

ALTER TABLE reminders ADD COLUMN send_hour  INTEGER NOT NULL DEFAULT 7;
ALTER TABLE reminders ADD COLUMN lead_hours INTEGER NOT NULL DEFAULT 0;
