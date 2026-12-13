# WhatsApp Train Status Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A WhatsApp bot where a user sends a train number (optionally with a station code or date) and gets back a plain-text live status, plus opt-in late alerts for the owner only.

**Architecture:** One Cloudflare Worker in TypeScript. The `fetch` handler is the WhatsApp Cloud API webhook. The `scheduled` handler (cron every 5 min) runs alert checks. D1 stores the cache, quota counters, users, alert subscriptions and processed message ids. Pure modules (parser, normaliser, formatter, run selection, thresholds) carry most of the logic. Thin I/O modules wrap D1, RailRadar and WhatsApp.

**Tech Stack:** TypeScript, Cloudflare Workers, D1, Cron Triggers, Wrangler, Vitest with `@cloudflare/vitest-pool-workers`. No other runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-whatsapp-train-status-design.md`. Read it before starting any task.

## Global Constraints

- Cost: free tiers only. No paid services. No WhatsApp template messages. Messages go out only inside the 24 h window after the user's last message.
- Message tone: plain text, **no emojis**, no filler ("Great question!", "Hope this helps!"). All user-visible copy lives in `src/format/messages.ts` and `src/format/status.ts`.
- Times are shown in IST (UTC+5:30) as 24-hour `HH:MM`. Dates are shown as `12 Dec`. An "IST date" means `YYYY-MM-DD` in IST.
- RailRadar: base `https://api.railradar.in`, header `Authorization: Bearer <RAILRADAR_API_KEY>`. Plan limits are 500/month and 30/min.
- Quota defaults (vars in `wrangler.toml`): `DAILY_API_CAP=16`, `ALERT_DAILY_API_CAP=8`, `USER_DAILY_LOOKUPS=10`, `CACHE_TTL_SECONDS=120`.
- Alert defaults (vars): `ALERT_ALLOWLIST` (comma-separated phone numbers in WhatsApp `wa_id` form, e.g. `919876543210`), `ALERT_STEP_MINUTES=30`, `ALERT_CHECK_INTERVAL_MINUTES=15`, `ALERT_WINDOW_MINUTES=180`, `MAX_ALERTS_PER_USER=3`.
- Secrets (never committed): `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `RAILRADAR_API_KEY`. Locally they go in `.dev.vars`, which is git-ignored.
- `DRY_RUN` var: when `"true"`, `sendText` logs instead of calling Meta. This allows local end-to-end runs without WhatsApp set up.
- Only the official WhatsApp Cloud API is used (Graph API `v23.0` or the current version).

## Review Focus

1. **WhatsApp redelivers the same webhook** (it retries on slow or non-200 replies). Expected: one reply, one lookup counted. Covered in Task 8 (`dedupes repeated message id`).
2. **Midnight IST vs UTC.** A query at 00:30 IST on the 13th is 19:00 UTC on the 12th. Expected: IST dates and quota days roll over at IST midnight. Covered in Task 2 (`istDate rolls over at IST midnight`).
3. **Stale live data** (`lastUpdatedAt` hours old). Expected: the reply says "Updated 3 h ago", not a misleading "min ago". Covered in Task 4 (`shows stale age in hours`).
4. **Messy user input** like `  12627   kpd `, `12627.`, `Alert 12627 KPD`, or a 4-digit number. Expected: case and spacing are tolerated. Train numbers must be exactly 5 digits, otherwise the help text is sent. Covered in Task 2.
5. **Non-text or status-only webhooks** (delivery receipts, images, locations). Expected: status-only payloads are ignored silently, non-text messages get the help text, and nothing crashes. Covered in Task 7 (`parseIncoming`) and Task 8.

---

## File Structure

```
wrangler.toml                 Worker config, D1 binding DB, cron, vars
package.json, tsconfig.json, vitest.config.ts, .gitignore, .dev.vars.example
migrations/0001_init.sql      D1 schema
scripts/capture-fixtures.mjs  one-off spike: records real RailRadar responses
src/index.ts                  Worker entry: fetch (webhook) + scheduled
src/env.ts                    Env interface + config reader
src/time.ts                   IST helpers
src/commands/parse.ts         text -> Command
src/railradar/types.ts        normalised LiveStatus / StationBoard types
src/railradar/normalize.ts    raw JSON -> normalised types
src/railradar/client.ts       HTTP + cache + budget + error mapping
src/store.ts                  D1 access: cache, budget, users, dedupe, subscriptions
src/runs/select.ts            which run to show
src/format/status.ts          LiveStatus -> message text
src/format/messages.ts        help / error / alert copy
src/whatsapp/webhook.ts       signature check + payload parsing
src/whatsapp/client.ts        send text
src/handle.ts                 one incoming message -> reply text
src/alerts/threshold.ts       pure "should we alert" logic
src/alerts/check.ts           cron alert run
test/fixtures/*.json          captured + derived RailRadar responses, Meta payloads
test/*.test.ts
README.md, docs/whatsapp-setup.md
```

---

### Task 1: Scaffold, git, and capture real RailRadar fixtures

The spec requires a spike against the real API before the formatter is built. That spike is this task. It spends about 6 of the 500 monthly calls.

**Files:**
- Create: `package.json`, `tsconfig.json`, `wrangler.toml`, `vitest.config.ts`, `.gitignore`, `.dev.vars.example`, `.dev.vars`, `scripts/capture-fixtures.mjs`, `test/fixtures/*.json`, `test/fixtures/README.md`, `test/smoke.test.ts`, `src/index.ts` (stub)

**Interfaces:**
- Produces: fixture files that Task 3 normalises: `live-auto.json`, `live-dated.json`, `live-not-running.json`, `live-unknown-train.json`, `board.json`, `board-unknown.json`.

- [ ] **Step 1:** `git init`, then create a `.gitignore` covering `node_modules`, `.wrangler`, `.dev.vars`, `dist`. Commit the existing `docs/`.
- [ ] **Step 2:** `npm init -y`. Install dev deps: `wrangler`, `typescript`, `vitest`, `@cloudflare/vitest-pool-workers`, `@cloudflare/workers-types`. Use the vitest version that the pool's README says is supported. Add scripts: `"test": "vitest run"`, `"dev": "wrangler dev"`, `"deploy": "wrangler deploy"`, `"typecheck": "tsc --noEmit"`.
- [ ] **Step 3:** `wrangler.toml` contents:
  - `name = "train-status-bot"`, `main = "src/index.ts"`, a current `compatibility_date`.
  - `[[d1_databases]] binding = "DB"`, `database_name = "train-bot"`, `migrations_dir = "migrations"`. The `database_id` is a placeholder filled in at deploy time (Task 11).
  - `[triggers] crons = ["*/5 * * * *"]`.
  - `[vars]` holding every default from Global Constraints, plus `DRY_RUN = "false"`.

  `vitest.config.ts` uses the pool-workers config pointing at `wrangler.toml`. It reads migrations with `readD1Migrations` and applies them in a setup file, following the current pool-workers README.
- [ ] **Step 4:** Create `.dev.vars.example` listing the secret names with empty values. Create `.dev.vars` with `RAILRADAR_API_KEY` set to the owner's key (ask the owner to paste it, or use the one they provided) and `DRY_RUN=true`.
- [ ] **Step 5:** Write `scripts/capture-fixtures.mjs`. It runs under Node (`node --env-file=.dev.vars scripts/capture-fixtures.mjs`), makes these calls, and writes each raw JSON body plus status code to `test/fixtures/`:
  - `GET /v1/trains/12627/live` → `live-auto.json`
  - `GET /v1/trains/12627/live?date=<startDate from previous>` → `live-dated.json`
  - `GET /v1/trains/12627/live?date=<a date 25 days ago>`. If that returns 200, try a train with known non-daily runs (e.g. `22691`) on a day it doesn't run, aiming for a 422 → `live-not-running.json`
  - `GET /v1/trains/99999/live` → `live-unknown-train.json`
  - `GET /v1/stations/KPD/live?hours=8` → `board.json`
  - `GET /v1/stations/ZZZZ/live` → `board-unknown.json`

  Also log the `X-RateLimit-*` response headers.
- [ ] **Step 6:** Run it once. Expected: 6 files written, with remaining-month count about 494.
- [ ] **Step 7:** Write `test/fixtures/README.md` recording what the real responses show. In particular, record whether passed `route[]` stops carry an actual arrival or departure time, the time format (ISO string or epoch), what `currentLocation.status` values look like, and whether `route[].distance` is cumulative from origin. Task 3 depends on these notes.
- [ ] **Step 8:** Write `test/smoke.test.ts` asserting `1 + 1 === 2` inside the workers pool. Run `npm test`. Expected: 1 passed.
- [ ] **Step 9:** Commit everything (not `.dev.vars`) with message `chore: scaffold worker, capture RailRadar fixtures`.

---

### Task 2: Time helpers and command parser

**Files:**
- Create: `src/time.ts`, `src/commands/parse.ts`
- Test: `test/time.test.ts`, `test/parse.test.ts`

**Interfaces:**
- Produces:
  - `istDate(now: Date): string`. Returns `YYYY-MM-DD` in IST.
  - `istTime(ms: number): string`. Returns `HH:MM` in IST.
  - `istDayLabel(isoDate: string): string`. `"2026-12-12"` → `"12 Dec"`.
  - `addDays(isoDate: string, n: number): string`.
  - `type Command = { kind: 'status'; train: string; station?: string; date?: string } | { kind: 'alert'; train: string; station: string } | { kind: 'stop' } | { kind: 'help' }`
  - `parseCommand(text: string, now: Date): Command`

- [ ] **Step 1: Write failing tests.**
  - `istDate rolls over at IST midnight`: `istDate(new Date('2026-12-12T18:29:00Z')) === '2026-12-12'` and `istDate(new Date('2026-12-12T18:30:00Z')) === '2026-12-13'`.
  - `istTime`: `istTime(Date.parse('2026-12-13T01:47:00Z')) === '07:17'`.
  - `istDayLabel('2026-12-12') === '12 Dec'`. `addDays('2026-12-31', 1) === '2027-01-01'`.
  - Parser, with `now = 2026-12-13T06:00:00Z`:
    - `'12627'` → `{kind:'status', train:'12627'}`
    - `'  12627   kpd '` → `{kind:'status', train:'12627', station:'KPD'}`
    - `'12627.'` → status 12627
    - `'12627 12-12'` → `{kind:'status', train:'12627', date:'2026-12-12'}`
    - `'12627 02-01'` → date `'2027-01-02'` (nearest date to today)
    - `'12627 31-02'` → help
    - `'Alert 12627 KPD'` → `{kind:'alert', train:'12627', station:'KPD'}`
    - `'alert 12627'` → help (station required)
    - `'STOP'` → `{kind:'stop'}`
    - `'1262'` → help, `'hello'` → help, `''` → help
    - `'12627 KPD 12-12'` → help (keep the grammar strict)
- [ ] **Step 2:** Run `npx vitest run test/time.test.ts test/parse.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the functions with the signatures above. Do IST by adding 330 min to UTC; no timezone library. Normalise text by trimming, collapsing whitespace, stripping trailing `.`/`,`/`!`, and uppercasing station codes. Station codes are 1–5 letters. A `dd-mm` date picks the year (current, previous or next) that puts it closest to today.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat: IST time helpers and command parser`.

---

### Task 3: Normalised RailRadar types

**Files:**
- Create: `src/railradar/types.ts`, `src/railradar/normalize.ts`, derived fixtures `test/fixtures/live-at-station.json`, `live-not-started.json`, `live-completed.json`, `live-cancelled.json`
- Test: `test/normalize.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  type RunState = 'not_started' | 'running' | 'at_station' | 'completed' | 'cancelled';
  interface RouteStop {
    stationCode: string; stationName: string; distanceKm: number; isHalt: boolean;
    passed: boolean;                      // train has left / gone past this stop
    scheduledArrival: number | null;      // epoch ms, all times
    scheduledDeparture: number | null;
    actualArrival: number | null;
    actualDeparture: number | null;
    expectedArrival: number | null;       // actual if passed, else predicted
    platform: string | null;
  }
  interface LiveStatus {
    trainNumber: string; trainName: string; startDate: string; // YYYY-MM-DD
    state: RunState; delayMinutes: number; lastUpdatedAt: number | null;
    current: { stationCode: string; stationName: string; distanceFromOriginKm: number;
               distanceFromLastStationKm: number; speedKmh: number | null } | null;
    route: RouteStop[];                   // ordered by distance
  }
  interface BoardEntry { trainNumber: string; startDate: string; expectedArrival: number | null; type: string }
  interface StationBoard { stationCode: string; stationName: string; trains: BoardEntry[] }
  type RailRadarErrorCode = 'TRAIN_NOT_FOUND' | 'STATION_NOT_FOUND' | 'TRAIN_NOT_RUNNING' | 'RATE_LIMITED' | 'BUDGET_EXHAUSTED' | 'UNAVAILABLE';
  class RailRadarError extends Error { constructor(public code: RailRadarErrorCode, message?: string) }
  ```
- Produces (`normalize.ts`): `normalizeLive(raw: unknown): LiveStatus`, `normalizeBoard(raw: unknown): StationBoard`.

- [ ] **Step 1:** Make the four derived fixtures by copying `live-dated.json` and editing only the fields needed for each state (status values, `currentLocation`, route statuses). Use the value shapes recorded in `test/fixtures/README.md`.
- [ ] **Step 2: Write failing tests.**
  - `normalizes captured live response`: for `live-dated.json`, `trainNumber === '12627'`, `startDate` matches `/^\d{4}-\d{2}-\d{2}$/`, `route.length > 10`, route is sorted by `distanceKm`, at least one stop has `passed: true` (if the run is under way), and all time fields are `number | null`.
  - One test per derived fixture asserting its `state`.
  - `normalizes board`: `board.json` gives a `stationCode === 'KPD'` and every entry has a `startDate` in `YYYY-MM-DD`.
  - `throws on garbage`: `normalizeLive({})` throws `RailRadarError` with code `UNAVAILABLE`.
- [ ] **Step 3:** Run `npx vitest run test/normalize.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement it. Map the field names according to the fixtures README. Convert every time to epoch ms (IST strings are `+05:30`). The normaliser is the only file that knows RailRadar's raw shape.
- [ ] **Step 5:** Run the tests. Expected: PASS. Commit with message `feat: normalise RailRadar live and board responses`.

---

### Task 4: Message copy and status formatter

**Files:**
- Create: `src/format/messages.ts`, `src/format/status.ts`
- Test: `test/format.test.ts`

**Interfaces:**
- Consumes: `LiveStatus`, `RouteStop` (Task 3); `istTime`, `istDayLabel` (Task 2).
- Produces:
  - `formatStatus(live: LiveStatus, opts: { station?: string; now: number }): string`
  - `messages`: an object with `help: string`, `errors: Record<RailRadarErrorCode | 'STATION_NOT_ON_ROUTE' | 'NEXT_RUN_NOT_FOUND' | 'USER_LIMIT' | 'ALERTS_UNAVAILABLE' | 'TOO_MANY_ALERTS', (ctx) => string>`, `alertStarted(train, station, delayMin): string`, `alertLate(live, station, now): string`, `alertCancelled(train): string`, `alertsStopped(count: number): string`

- [ ] **Step 1: Write failing tests.** Build `LiveStatus` objects in the test file and assert exact strings. The running case must produce exactly the spec example:
  ```
  12627 Karnataka Express
  Run started 12 Dec

  Passed Ambur (AB) 6 min ago, now 4.2 km past it
  11.8 km to Vaniyambadi (VN), moving at 82 km/h
  Running 25 min late

  Katpadi (KPD): expected 07:42, scheduled 07:17, PF 2

  Updated 1 min ago
  ```
  Further tests:
  - `no actual time fallback`: the line becomes `Last passed Ambur (AB), now 4.2 km past it`.
  - `no station line without station`.
  - `speed unknown`: the second line is `11.8 km to Vaniyambadi (VN)`.
  - `on time`: the line is `Running on time` when delay ≤ 0.
  - `at station`: the line is `At Ambur (AB), PF 1`.
  - `not started`: the line is `Not started yet. Departs Bengaluru (SBC) at 23:45`.
  - `completed`: the line is `Reached Delhi (NZM) at 10:05`.
  - `cancelled`: the line is `This run is cancelled`.
  - `user station already passed`: the line is `Katpadi (KPD): departed 07:44`.
  - `shows stale age in hours`: `lastUpdatedAt` 3 h old gives `Updated 3 h ago`. Under 1 min gives `Updated just now`.
  - `no emoji anywhere`: for every formatted output and every `messages` string, assert no character matches `/\p{Extended_Pictographic}/u`.
- [ ] **Step 2:** Run `npx vitest run test/format.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it. The next station is the first `route` stop with `distanceKm > current.distanceFromOriginKm`. Distance to it is the difference, to 1 decimal place. "N min ago" comes from the last passed stop's `actualDeparture ?? actualArrival`. Help text (exact):
  ```
  Send a train number for its live status.

  12627             current run
  12627 KPD         the run coming to your station
  12627 12-12       the run that started on 12 Dec
  alert 12627 KPD   late alerts (limited)
  stop              cancel alerts

  Live data from RailRadar. It can be delayed. Not affiliated with Indian Railways.
  ```
  Error copy (exact, `{}` filled in):
  - `TRAIN_NOT_FOUND`: `No train found with number {train}.`
  - `STATION_NOT_FOUND`: `No station found with code {station}.`
  - `TRAIN_NOT_RUNNING`: `{train} does not run on {12 Dec}.`
  - `RATE_LIMITED` / `UNAVAILABLE`: `Train data is unavailable right now. Try again in a few minutes.`
  - `BUDGET_EXHAUSTED`: `Daily lookup limit reached. Try again after midnight.`
  - `USER_LIMIT`: `You have used today's {n} lookups. Try again after midnight.`
  - `STATION_NOT_ON_ROUTE`: `{train} does not stop at {station}. It runs {FROM} to {TO}.`
  - `NEXT_RUN_NOT_FOUND`: `Could not find the next run to {station}. Send {train} {station} dd-mm with the start date.`
  - `ALERTS_UNAVAILABLE`: `Alerts are not available yet.`
  - `TOO_MANY_ALERTS`: `You already have {max} alerts. Send stop to clear them.`
  - `alertStarted`: `Alert set for {train} at {station}. Currently {N min late | on time}. You will get a message if the delay grows. Alerts end 24 h after your last message.`
  - `alertLate`: the first line is `{train} is now running {N} min late`, followed by the station line from `formatStatus`, then `Reply anything to keep alerts on.`
  - `alertCancelled`: `{train} has been cancelled for this run. Alert removed.`
  - `alertsStopped`: `Stopped {n} alert(s).` or `You have no active alerts.`
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit with message `feat: plain-text status formatter and message copy`.

---

### Task 5: D1 schema and store

**Files:**
- Create: `migrations/0001_init.sql`, `src/store.ts`, `src/env.ts`
- Test: `test/store.test.ts`

**Interfaces:**
- Produces (`env.ts`): an `Env` interface (`DB: D1Database` plus all secrets and vars as strings) and `config(env): Config`, which parses the numeric vars, `ALERT_ALLOWLIST: string[]`, and `DRY_RUN: boolean`.
- Produces (`store.ts`, every function takes `db: D1Database` first):
  - `cacheGet(db, key: string, maxAgeMs: number, now: number): Promise<unknown | null>`; `cachePut(db, key, body: unknown, now: number): Promise<void>`
  - `budgetTryConsume(db, day: string, kind: 'lookup' | 'alert', cap: { total: number; alert: number }): Promise<boolean>`. This is an atomic check-and-increment. Alerts may use at most `alert` calls, and all calls together at most `total`.
  - `markProcessed(db, messageId: string, now: number): Promise<boolean>`. Returns false if the message was already seen.
  - `touchUser(db, phone: string, now: number): Promise<void>`. Sets `last_message_at` and pushes `expires_at` on that user's subscriptions to `now + 24h`.
  - `consumeUserLookup(db, phone, day: string, max: number): Promise<boolean>`
  - `type Subscription = { id: number; phone: string; train: string; startDate: string; station: string; lastAlertedDelay: number; expectedArrival: number | null; lastCheckedAt: number | null; expiresAt: number }`
  - `addSubscription(db, s: Omit<Subscription, 'id'>): Promise<void>`, `countSubscriptions(db, phone): Promise<number>`, `deleteSubscriptionsForUser(db, phone): Promise<number>`, `activeSubscriptions(db, now): Promise<Subscription[]>`, `updateSubscription(db, id, patch: Partial<Subscription>): Promise<void>`, `deleteSubscription(db, id): Promise<void>`
  - `cleanup(db, now): Promise<void>`. Deletes expired subscriptions, processed ids older than 2 days, cache rows older than 1 day, and budget rows older than 7 days.

- [ ] **Step 1:** Write the migration with tables `api_cache(key PK, body TEXT, fetched_at INT)`, `api_budget(day PK, total INT, alert INT)`, `users(phone PK, last_message_at INT, lookup_day TEXT, lookups INT)`, `processed_messages(id PK, received_at INT)`, and `subscriptions(id INTEGER PK AUTOINCREMENT, phone, train, start_date, station, last_alerted_delay INT DEFAULT 0, expected_arrival INT, last_checked_at INT, expires_at INT, created_at INT)`. Add an index on `subscriptions(phone)`.
- [ ] **Step 2: Write failing tests** against the pool's D1:
  - The cache returns the body within max age and null after it.
  - `budget caps total and alert separately`: with cap `{total:3, alert:1}`, alert → true, alert → false, lookup → true, lookup → true, lookup → false.
  - The budget resets on a new day.
  - `markProcessed` returns true then false for the same id.
  - `consumeUserLookup` with max 2 gives true, true, false, and the count resets on the next day.
  - `touchUser` extends `expiresAt` of that user's subscriptions only.
  - `activeSubscriptions` excludes expired rows. `cleanup` removes them.
- [ ] **Step 3:** Run `npx vitest run test/store.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement it. Make the budget atomic with an upsert plus a conditional `UPDATE ... WHERE total < ? [AND alert < ?]`, using `meta.changes` to decide the result.
- [ ] **Step 5:** Run the tests. Expected: PASS. Commit with message `feat: D1 schema and store`.

---

### Task 6: RailRadar client

**Files:**
- Create: `src/railradar/client.ts`
- Test: `test/client.test.ts`

**Interfaces:**
- Consumes: the store's cache and budget functions (Task 5); `normalizeLive`, `normalizeBoard`, `RailRadarError` (Task 3); `istDate` (Task 2).
- Produces:
  ```ts
  interface RailRadar {
    getLive(train: string, date?: string): Promise<LiveStatus>;
    getBoard(station: string): Promise<StationBoard>;   // hours=8
  }
  function createRailRadar(deps: { db: D1Database; apiKey: string; cfg: Config; kind: 'lookup' | 'alert';
                                   now: () => number; fetch?: typeof fetch }): RailRadar
  ```

- [ ] **Step 1: Write failing tests** with an injected `fetch` stub that serves fixtures and counts calls:
  - `serves from cache within TTL`: two `getLive('12627', d)` calls 60 s apart make 1 fetch. At 130 s it makes 2.
  - `auto and dated are cached separately`: keys `live:12627:auto` and `live:12627:<date>`.
  - `sends bearer key`: the `Authorization` header is `Bearer test-key`.
  - The URL includes `?date=` only when a date is given. The board URL has `hours=8`.
  - Error mapping: 404 on train → `TRAIN_NOT_FOUND`, 404 on station → `STATION_NOT_FOUND`, 422 with code `TRAIN_NOT_RUNNING` → `TRAIN_NOT_RUNNING`, 429 → `RATE_LIMITED`, 5xx, network error, or a timeout over 8 s → `UNAVAILABLE`.
  - `budget exhausted`: once the budget is used up, a call throws `BUDGET_EXHAUSTED` without fetching. Cache hits still work and don't consume budget.
- [ ] **Step 2:** Run `npx vitest run test/client.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it. The order is: cache check, then `budgetTryConsume`, then fetch with `AbortSignal.timeout(8000)`, then map errors, then normalise, then cache the raw body. Only successful bodies are cached.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit with message `feat: RailRadar client with cache and budget`.

---

### Task 7: Run selection and WhatsApp I/O

These are two small pure-ish units with no dependencies on each other. They share a task because each is under 100 lines.

**Files:**
- Create: `src/runs/select.ts`, `src/whatsapp/webhook.ts`, `src/whatsapp/client.ts`, `test/fixtures/meta-text.json`, `meta-status.json`, `meta-image.json`
- Test: `test/select.test.ts`, `test/whatsapp.test.ts`

**Interfaces:**
- Consumes: `RailRadar` (Task 6), `LiveStatus`, `RailRadarError` (Task 3), `addDays` (Task 2).
- Produces:
  - `selectRun(rr: RailRadar, q: { train: string; station?: string; date?: string }): Promise<LiveStatus>`. It throws `RailRadarError` or `SelectError` (`code: 'STATION_NOT_ON_ROUTE' | 'NEXT_RUN_NOT_FOUND'`, with `from`/`to` names for the first).
  - `verifySignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean>`
  - `type Incoming = { id: string; from: string; text: string | null; timestamp: number }`
  - `parseIncoming(payload: unknown): Incoming[]`
  - `sendText(cfg: { token: string; phoneNumberId: string; dryRun: boolean }, to: string, body: string): Promise<void>`

- [ ] **Step 1: Write failing selection tests** with a fake `RailRadar` that returns canned `LiveStatus` objects and records its calls:
  - With a date: exactly one `getLive(train, date)` call.
  - Train only: `getLive(train)` with no date.
  - Station on the board: `getBoard('KPD')` gives entry `{trainNumber:'12627', startDate:'2026-12-12'}`, then `getLive('12627','2026-12-12')`. This is the spec's 23:45 example: it must return the run that started on the 12th even when the 13th's run exists.
  - Board has several entries for the train: pick the earliest `expectedArrival` that isn't null.
  - Station not on the board: falls back to `getLive(train)`. If that run hasn't passed KPD, return it.
  - Fallback run already passed KPD: try `getLive(train, addDays(startDate, 1))` and return it.
  - That second call throws `TRAIN_NOT_RUNNING`: throws `NEXT_RUN_NOT_FOUND`.
  - Station not in route: throws `STATION_NOT_ON_ROUTE` with the first and last stop names.
- [ ] **Step 2: Write failing WhatsApp tests:**
  - `verifySignature` returns true for `sha256=` + the hex HMAC-SHA256 of the body with the secret. It returns false for a tampered body, a missing header, or the wrong prefix.
  - `parseIncoming(meta-text.json)` returns one item with `text` set.
  - `meta-status.json` (delivery receipts only) gives `[]`.
  - `meta-image.json` gives one item with `text: null`.
  - Malformed input gives `[]`.
  - `sendText` in dry-run makes no fetch. Otherwise it POSTs to `https://graph.facebook.com/v23.0/{phoneNumberId}/messages` with the bearer token and body `{messaging_product:'whatsapp', to, type:'text', text:{body}}`. Non-2xx throws.
- [ ] **Step 3:** Run `npx vitest run test/select.test.ts test/whatsapp.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement it. Use `crypto.subtle` HMAC with a constant-time compare. Build the Meta fixtures from Meta's documented webhook payload shape.
- [ ] **Step 5:** Run the tests. Expected: PASS. Commit with message `feat: run selection and WhatsApp webhook/client`.

---

### Task 8: Message handler

**Files:**
- Create: `src/handle.ts`
- Test: `test/handle.test.ts`

**Interfaces:**
- Consumes: Tasks 2–7.
- Produces: `handleIncoming(deps: { env: Env; cfg: Config; rr: RailRadar; now: number }, msg: Incoming): Promise<string | null>`. Returns the reply text, or null when nothing should be sent (a duplicate).

The flow is: `markProcessed` (return null if it's a duplicate), then `touchUser`, then `msg.text === null` → help, then `parseCommand`, then dispatch:
- **status:** `consumeUserLookup` (send `USER_LIMIT` if it fails), then `selectRun`, then `formatStatus`. Errors map to `messages.errors`.
- **alert:** the phone must be in `ALERT_ALLOWLIST`, otherwise `ALERTS_UNAVAILABLE`. If `countSubscriptions >= MAX_ALERTS_PER_USER`, reply `TOO_MANY_ALERTS`. Otherwise `selectRun` with the station, store a subscription (`startDate` from the run, `expectedArrival` from the station's stop, `lastAlertedDelay` = the largest multiple of the step at or below the current delay, `expiresAt = now + 24h`), and reply `alertStarted`. Alerts don't use the user's lookup count.
- **stop:** `deleteSubscriptionsForUser`, then `alertsStopped`.
- **help:** help text.

- [ ] **Step 1: Write failing tests** using the pool's D1, a fake `RailRadar`, and fixed `now`:
  - `dedupes repeated message id`: the same `Incoming` twice gives a reply then null, and the lookup count is 1.
  - A status command returns the `formatStatus` output.
  - The 11th lookup in a day gives `USER_LIMIT` text.
  - `TRAIN_NOT_FOUND` from the fake gives `No train found with number 12345.`.
  - An image message gives the help text.
  - `alert` from a number not on the allowlist gives `Alerts are not available yet.` and no row.
  - `alert` from an allowlisted number creates 1 subscription. A 4th alert gives `TOO_MANY_ALERTS`.
  - `stop` removes the subscriptions and replies `Stopped 1 alert(s).`.
- [ ] **Step 2:** Run `npx vitest run test/handle.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `handleIncoming` as described.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit with message `feat: message handler`.

---

### Task 9: Late alerts

**Files:**
- Create: `src/alerts/threshold.ts`, `src/alerts/check.ts`
- Test: `test/threshold.test.ts`, `test/check.test.ts`

**Interfaces:**
- Consumes: store subscription functions (Task 5), `createRailRadar` with `kind: 'alert'` (Task 6), `messages.alertLate`, `messages.alertCancelled` (Task 4), `sendText` (Task 7).
- Produces:
  - `nextAlertThreshold(delayMin: number, lastAlerted: number, step: number): number | null`. Returns the new threshold to alert at, or null.
  - `runAlertChecks(deps: { env: Env; cfg: Config; rr: RailRadar; now: number; send: (to: string, body: string) => Promise<void> }): Promise<void>`

- [ ] **Step 1: Write failing threshold tests** with step 30:
  - `(25, 0)` → null
  - `(31, 0)` → 30
  - `(45, 30)` → null
  - `(95, 30)` → 90 (skips 60, sends one message)
  - `(20, 30)` → null (recovering)
- [ ] **Step 2: Write failing check tests** with D1, a fake `RailRadar` and a recording `send`:
  - A subscription with `expectedArrival` 5 h away: no fetch, no send.
  - Within 3 h with `lastCheckedAt` null: one fetch. Delay 40 from 0 sends `alertLate`, then `lastAlertedDelay=30`, and `lastCheckedAt` and `expectedArrival` are updated.
  - Checked 10 min ago: no fetch. Checked 16 min ago: fetch.
  - Two subscriptions on the same train and start date make one fetch between them.
  - The run has passed the station: the subscription is deleted with no message.
  - Cancelled: sends `alertCancelled`, then deletes.
  - `BUDGET_EXHAUSTED`: no send, subscription kept, no throw.
  - An expired subscription is never checked, and `cleanup` runs at the end.
- [ ] **Step 3:** Run `npx vitest run test/threshold.test.ts test/check.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement it. Group the active subscriptions by `train|startDate`. A group is due if any member is due. One send failure must not stop the others: catch it, log it, and continue.
- [ ] **Step 5:** Run the tests. Expected: PASS. Commit with message `feat: late alert checks`.

---

### Task 10: Worker entry and local end-to-end run

**Files:**
- Create/modify: `src/index.ts`
- Test: `test/index.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: `export default { fetch(req, env, ctx), scheduled(evt, env, ctx) }`.

- [ ] **Step 1: Write failing tests** using `SELF.fetch` from the pool:
  - `GET /webhook?hub.mode=subscribe&hub.verify_token=<right>&hub.challenge=abc` → 200, body `abc`. A wrong token → 403.
  - `POST /webhook` with a bad signature → 401.
  - A valid signature → 200 returned immediately, with processing in `ctx.waitUntil`. With `DRY_RUN` on, assert no outbound fetch to graph.facebook.com.
  - Any other path → 404.
- [ ] **Step 2:** Run `npx vitest run test/index.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it. The fetch handler reads the raw body as text before parsing (the signature covers the raw bytes). For each incoming message, the background task builds a `RailRadar` with `kind: 'lookup'`, calls `handleIncoming`, and calls `sendText` if the reply isn't null. Errors are logged and never thrown. `scheduled` builds a `RailRadar` with `kind: 'alert'` and calls `runAlertChecks` inside `ctx.waitUntil`.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: everything passes with no type errors.
- [ ] **Step 5: Manual local run.**
  - `npx wrangler d1 migrations apply train-bot --local`, then `npm run dev`.
  - POST `test/fixtures/meta-text.json` (text `12627 KPD`), signed with the `.dev.vars` app secret, to `http://localhost:8787/webhook` using a small `scripts/send-test-webhook.mjs`.
  - Expected: the wrangler log prints `[DRY_RUN] to=... body=` followed by a real formatted status. This uses about 2 real API calls.
- [ ] **Step 6:** Commit with message `feat: worker entry, webhook and cron wiring`.

---

### Task 11: Setup guide, deploy, README

**Files:**
- Create: `docs/whatsapp-setup.md`, `README.md`

- [ ] **Step 1:** Write `docs/whatsapp-setup.md`, the owner's step-by-step guide:
  - Create a Meta developer app (type Business) and add the WhatsApp product.
  - Note the test number's Phone Number ID and add up to 5 recipient numbers.
  - Create a System User in Business Settings and give it a permanent token with `whatsapp_business_messaging` and `whatsapp_business_management`.
  - Find the App Secret.
  - Choose a verify token.
  - After deploy, set the webhook URL `https://<worker>.workers.dev/webhook` and subscribe to the `messages` field.
  - Later: add a real number (a SIM not on WhatsApp), and email contact@railradar.in about public use before sharing widely. Rotate the RailRadar key before go-live.
- [ ] **Step 2:** Write `README.md`: what the bot does, a sample reply (the spec example), a commands table, an architecture diagram (mermaid: WhatsApp → Worker webhook → RailRadar; Cron → alert check; D1), quota design notes (cache, budget, per-user limit), local dev, tests, and deploy steps:
  - `npx wrangler d1 create train-bot`, then put the id in `wrangler.toml`.
  - `npx wrangler d1 migrations apply train-bot --remote`.
  - `wrangler secret put` for each secret.
  - Set `ALERT_ALLOWLIST` to the owner's number.
  - `npm run deploy`.
- [ ] **Step 3:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 4:** Commit with message `docs: README and WhatsApp setup guide`.
- [ ] **Step 5 (owner, when Meta setup is done):** deploy, send `12627 KPD` from a recipient phone, and confirm a plain-text reply arrives. Not automatable.
