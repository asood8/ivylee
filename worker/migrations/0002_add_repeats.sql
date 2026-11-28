-- Repeat reminders until tomorrow's list is written, up to the end of the person's day.
ALTER TABLE subscriptions ADD COLUMN repeat_minutes INTEGER NOT NULL DEFAULT 0; -- 0 means just once
ALTER TABLE subscriptions ADD COLUMN day_end INTEGER NOT NULL DEFAULT 4;        -- hour the day ends, 0-6
ALTER TABLE subscriptions ADD COLUMN night_end INTEGER NOT NULL DEFAULT 0;      -- when tonight's repeats stop, or 0
