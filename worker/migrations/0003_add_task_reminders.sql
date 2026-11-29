-- Reminders during the day about today's top 3 tasks.
ALTER TABLE subscriptions ADD COLUMN task_time TEXT NOT NULL DEFAULT '';            -- when they start, 'HH:MM', or '' for off
ALTER TABLE subscriptions ADD COLUMN task_next_at INTEGER NOT NULL DEFAULT 0;       -- when the next one is due, or 0
ALTER TABLE subscriptions ADD COLUMN task_quiet_until INTEGER NOT NULL DEFAULT 0;   -- paused (busy) or done for the day until then

CREATE INDEX IF NOT EXISTS subscriptions_task_next_at ON subscriptions (task_next_at);
