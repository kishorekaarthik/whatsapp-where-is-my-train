// All D1 access lives here.
const DAY = 86_400_000;

// ---- cache ----
export async function cacheGet(db: D1Database, key: string, maxAgeMs: number, now: number): Promise<unknown | null> {
  const row = await db
    .prepare("SELECT body, fetched_at FROM api_cache WHERE key = ?")
    .bind(key)
    .first<{ body: string; fetched_at: number }>();
  if (!row || now - row.fetched_at > maxAgeMs) return null;
  return JSON.parse(row.body);
}

export async function cachePut(db: D1Database, key: string, body: unknown, now: number): Promise<void> {
  await db
    .prepare("INSERT INTO api_cache (key, body, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at")
    .bind(key, JSON.stringify(body), now)
    .run();
}

// ---- API budget ----
/** Atomically takes one RailRadar call from the day's budget. */
export async function budgetTryConsume(
  db: D1Database,
  day: string,
  kind: "lookup" | "alert",
  cap: { total: number; alert: number },
): Promise<boolean> {
  await db.prepare("INSERT OR IGNORE INTO api_budget (day, total, alert) VALUES (?, 0, 0)").bind(day).run();
  const res =
    kind === "alert"
      ? await db
          .prepare("UPDATE api_budget SET total = total + 1, alert = alert + 1 WHERE day = ? AND total < ? AND alert < ?")
          .bind(day, cap.total, cap.alert)
          .run()
      : await db.prepare("UPDATE api_budget SET total = total + 1 WHERE day = ? AND total < ?").bind(day, cap.total).run();
  return res.meta.changes > 0;
}

// ---- quota block (after RailRadar 429 / monthly quota used up) ----
export type BlockReason = "minute" | "month";

export async function setQuotaBlock(db: D1Database, until: number, reason: BlockReason = "minute"): Promise<void> {
  await db
    .prepare("INSERT INTO api_block (id, until, reason) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET until = excluded.until, reason = excluded.reason")
    .bind(until, reason)
    .run();
}

export async function quotaBlock(db: D1Database, now: number): Promise<{ until: number; reason: BlockReason } | null> {
  const row = await db.prepare("SELECT until, reason FROM api_block WHERE id = 1").first<{ until: number; reason: BlockReason }>();
  return row && row.until > now ? row : null;
}

export async function quotaBlockedUntil(db: D1Database, now: number): Promise<number | null> {
  return (await quotaBlock(db, now))?.until ?? null;
}

// ---- dedupe ----
export async function markProcessed(db: D1Database, messageId: string, now: number): Promise<boolean> {
  const res = await db
    .prepare("INSERT OR IGNORE INTO processed_messages (id, received_at) VALUES (?, ?)")
    .bind(messageId, now)
    .run();
  return res.meta.changes > 0;
}

// ---- users ----
export async function touchUser(db: D1Database, phone: string, now: number): Promise<void> {
  await db.batch([
    db
      .prepare("INSERT INTO users (phone, last_message_at) VALUES (?, ?) ON CONFLICT(phone) DO UPDATE SET last_message_at = excluded.last_message_at")
      .bind(phone, now),
    db.prepare("UPDATE subscriptions SET expires_at = ? WHERE phone = ?").bind(now + DAY, phone),
  ]);
}

export async function consumeUserLookup(db: D1Database, phone: string, day: string, max: number): Promise<boolean> {
  await db.prepare("INSERT OR IGNORE INTO users (phone, last_message_at, lookup_day, lookups) VALUES (?, 0, ?, 0)").bind(phone, day).run();
  await db.prepare("UPDATE users SET lookup_day = ?, lookups = 0 WHERE phone = ? AND (lookup_day IS NULL OR lookup_day <> ?)").bind(day, phone, day).run();
  const res = await db.prepare("UPDATE users SET lookups = lookups + 1 WHERE phone = ? AND lookups < ?").bind(phone, max).run();
  return res.meta.changes > 0;
}

// ---- subscriptions ----
export interface Subscription {
  id: number;
  phone: string;
  train: string;
  startDate: string;
  station: string;
  lastAlertedDelay: number;
  expectedArrival: number | null;
  lastCheckedAt: number | null;
  expiresAt: number;
  /** From the last check, for the "about 10 min away" message. */
  stationName: string | null;
  platform: string | null;
  arrivalNotified: boolean;
}

interface SubRow {
  id: number;
  phone: string;
  train: string;
  start_date: string;
  station: string;
  last_alerted_delay: number;
  expected_arrival: number | null;
  last_checked_at: number | null;
  expires_at: number;
  station_name: string | null;
  platform: string | null;
  arrival_notified: number;
}

const fromRow = (r: SubRow): Subscription => ({
  id: r.id,
  phone: r.phone,
  train: r.train,
  startDate: r.start_date,
  station: r.station,
  lastAlertedDelay: r.last_alerted_delay,
  expectedArrival: r.expected_arrival,
  lastCheckedAt: r.last_checked_at,
  expiresAt: r.expires_at,
  stationName: r.station_name,
  platform: r.platform,
  arrivalNotified: r.arrival_notified === 1,
});

const COLUMNS: Record<keyof Omit<Subscription, "id">, string> = {
  phone: "phone",
  train: "train",
  startDate: "start_date",
  station: "station",
  lastAlertedDelay: "last_alerted_delay",
  expectedArrival: "expected_arrival",
  lastCheckedAt: "last_checked_at",
  expiresAt: "expires_at",
  stationName: "station_name",
  platform: "platform",
  arrivalNotified: "arrival_notified",
};

/** Adds an alert; if the same (phone, train, startDate, station) exists, refreshes its expiry. Returns true if new. */
export async function addSubscription(db: D1Database, s: Omit<Subscription, "id">): Promise<boolean> {
  const res = await db
    .prepare(
      "INSERT OR IGNORE INTO subscriptions (phone, train, start_date, station, last_alerted_delay, expected_arrival, last_checked_at, expires_at, created_at, station_name, platform, arrival_notified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      s.phone, s.train, s.startDate, s.station, s.lastAlertedDelay, s.expectedArrival, s.lastCheckedAt, s.expiresAt, Date.now(),
      s.stationName, s.platform, s.arrivalNotified ? 1 : 0,
    )
    .run();
  if (res.meta.changes > 0) return true;
  await db
    .prepare("UPDATE subscriptions SET expires_at = ? WHERE phone = ? AND train = ? AND start_date = ? AND station = ?")
    .bind(s.expiresAt, s.phone, s.train, s.startDate, s.station)
    .run();
  return false;
}

export async function hasSubscription(db: D1Database, phone: string, train: string, startDate: string, station: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS x FROM subscriptions WHERE phone = ? AND train = ? AND start_date = ? AND station = ?")
    .bind(phone, train, startDate, station)
    .first();
  return row !== null;
}

export async function countSubscriptions(db: D1Database, phone: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE phone = ?").bind(phone).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function deleteSubscriptionsForUser(db: D1Database, phone: string): Promise<number> {
  const res = await db.prepare("DELETE FROM subscriptions WHERE phone = ?").bind(phone).run();
  return res.meta.changes;
}

export async function activeSubscriptions(db: D1Database, now: number): Promise<Subscription[]> {
  const { results } = await db.prepare("SELECT * FROM subscriptions WHERE expires_at > ? ORDER BY id").bind(now).all<SubRow>();
  return results.map(fromRow);
}

export async function updateSubscription(db: D1Database, id: number, patch: Partial<Omit<Subscription, "id">>): Promise<void> {
  const keys = Object.keys(patch) as (keyof typeof COLUMNS)[];
  if (!keys.length) return;
  const sets = keys.map((k) => `${COLUMNS[k]} = ?`).join(", ");
  await db
    .prepare(`UPDATE subscriptions SET ${sets} WHERE id = ?`)
    .bind(...keys.map((k) => (typeof patch[k] === "boolean" ? (patch[k] ? 1 : 0) : (patch[k] ?? null))), id)
    .run();
}

export async function deleteSubscription(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM subscriptions WHERE id = ?").bind(id).run();
}

export async function cleanup(db: D1Database, now: number): Promise<void> {
  const weekAgo = new Date(now - 7 * DAY).toISOString().slice(0, 10);
  await db.batch([
    db.prepare("DELETE FROM subscriptions WHERE expires_at <= ?").bind(now),
    db.prepare("DELETE FROM processed_messages WHERE received_at < ?").bind(now - 2 * DAY),
    db.prepare("DELETE FROM api_cache WHERE fetched_at < ?").bind(now - DAY),
    db.prepare("DELETE FROM api_budget WHERE day < ?").bind(weekAgo),
    db
      .prepare("DELETE FROM users WHERE last_message_at < ? AND phone NOT IN (SELECT phone FROM subscriptions)")
      .bind(now - 30 * DAY),
  ]);
}
