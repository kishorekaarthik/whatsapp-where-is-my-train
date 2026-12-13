-- One alert per (user, run, station): repeated "alert" commands refresh it instead of duplicating.
DELETE FROM subscriptions
WHERE id NOT IN (SELECT MIN(id) FROM subscriptions GROUP BY phone, train, start_date, station);
CREATE UNIQUE INDEX subscriptions_unique ON subscriptions (phone, train, start_date, station);

-- Set after RailRadar says the per-minute or monthly quota is used up.
CREATE TABLE api_block (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  until INTEGER NOT NULL,
  reason TEXT NOT NULL
);
