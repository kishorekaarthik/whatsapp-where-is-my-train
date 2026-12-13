-- "about 10 min away" alerts: remember the station's name and platform from the last check,
-- and whether the approach message has been sent.
ALTER TABLE subscriptions ADD COLUMN station_name TEXT;
ALTER TABLE subscriptions ADD COLUMN platform TEXT;
ALTER TABLE subscriptions ADD COLUMN arrival_notified INTEGER NOT NULL DEFAULT 0;
