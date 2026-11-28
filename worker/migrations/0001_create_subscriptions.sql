-- One row per device with reminders turned on.
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,                    -- SHA-256 of the push endpoint
  endpoint TEXT NOT NULL,                 -- where the push service accepts messages for the device
  p256dh TEXT NOT NULL,                   -- the device's public key, for encrypting messages
  auth TEXT NOT NULL,                     -- the device's auth secret
  time TEXT NOT NULL,                     -- reminder time on the person's clock, 'HH:MM'
  time_zone TEXT NOT NULL,                -- IANA name, such as 'America/New_York'
  next_at INTEGER NOT NULL,               -- when the next reminder is due (ms since 1970, UTC)
  skip_until INTEGER NOT NULL DEFAULT 0,  -- stay quiet until then (tomorrow's list is already written)
  failures INTEGER NOT NULL DEFAULT 0,    -- refused sends in a row; removed after 3
  last_test INTEGER NOT NULL DEFAULT 0,   -- last test reminder, to limit how often they're sent
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS subscriptions_next_at ON subscriptions (next_at);
