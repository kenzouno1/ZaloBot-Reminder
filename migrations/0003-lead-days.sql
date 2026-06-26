-- Thêm "gửi trước bao lâu": báo trước lead_days ngày so với ngày sự kiện.
-- lead_days = 0 nghĩa là nhắc đúng hôm đó.
-- Áp dụng: wrangler d1 execute am-lich-reminder-db --file=./migrations/0003-lead-days.sql --remote

ALTER TABLE reminders ADD COLUMN lead_days INTEGER NOT NULL DEFAULT 0;
