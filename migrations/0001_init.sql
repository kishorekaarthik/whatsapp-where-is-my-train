CREATE TABLE api_cache (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);

CREATE TABLE api_budget (
  day TEXT PRIMARY KEY,
  total INTEGER NOT NULL DEFAULT 0,
  alert INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE users (
  phone TEXT PRIMARY KEY,
  last_message_at INTEGER NOT NULL,
  lookup_day TEXT,
  lookups INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE processed_messages (
  id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL
);

CREATE TABLE subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  train TEXT NOT NULL,
  start_date TEXT NOT NULL,
  station TEXT NOT NULL,
  last_alerted_delay INTEGER NOT NULL DEFAULT 0,
  expected_arrival INTEGER,
  last_checked_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX subscriptions_phone ON subscriptions (phone);
