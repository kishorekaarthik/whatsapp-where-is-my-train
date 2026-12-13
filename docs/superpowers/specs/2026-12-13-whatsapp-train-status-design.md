# WhatsApp Train Status Bot — Design

Date: 2026-12-13
Status: draft, awaiting approval (reviewer questions answered)

## Intent

A WhatsApp chatbot that does the core job of "Where is my Train": a user sends
a train number and gets the live running status back as a WhatsApp message.
Optional late alerts tell the user when their train's delay gets worse.

Why: a personal project to strengthen the owner's resume, and it should be good
enough that real people (friends and beyond) actually use it. It must cost
nothing to run.

## Goals

- Send a train number and get the live status of the right run in a single
  WhatsApp reply.
- Exact position, as precise as the data allows: last station passed, how long
  ago, km past it, km to the next station, speed, and delay.
- Pick the run the user is actually on or waiting for, not "the run that
  starts today" (see Run selection).
- Opt-in late alerts for one train and station.
- Zero running cost.

## Non-goals (maybe later)

- PNR status, seat availability, booking, fares, timetable search.
- Map pin or GPS location.
- Languages other than English.
- Station lookup by name (users send station codes, e.g. KPD).

## Anti-goals (a failure even if it technically works)

- **"AI slop" messages.** No emojis, no chirpy filler ("Great question!",
  "Hope this helps!"), no marketing tone. Plain, compact, informative text, like
  a railway enquiry display.
- Any spending. If something needs a paid tier, the bot degrades gracefully
  instead.
- Getting the WhatsApp number banned. Only the official Meta API is used.
- Failing silently. When the bot can't answer (quota, API down, unknown train),
  it says so plainly.

## Constraints

- **Train data: RailRadar API** (https://railradar.in/docs). The owner has a key
  (prefix `rg_`) on the Free/Hobby plan. The dashboard confirms 500
  requests/month and 30/minute; the monthly quota resets on the 12th.
  - Terms (https://railradar.in/terms §7, updated 16 Nov 2026): "You may show
    API data in your own apps and websites", with no reselling, bulk
    redistribution or competing data service. The pricing page says the free
    plan is for "personal projects. Non-commercial use." It doesn't say whether
    a free public bot is allowed. Before opening the bot to the public, the owner
    emails contact@railradar.in to confirm. The terms don't mention attribution
    or caching limits.
  - The bot's help text says the data comes from RailRadar, may be delayed, and
    is not affiliated with Indian Railways.

  Endpoints used:
  - `GET /v1/trains/{number}/live?date=YYYY-MM-DD`: live status. `date` is the
    journey start date at source; leave it out to auto-detect the current run.
    Fields: `currentLocation` (`stationCode`, `stationName`, `status`,
    `distanceFromOriginKm`, `distanceFromLastStationKm`, `speedKmh`,
    `delayMinutes`), `previousHalt`, `nextHalt`, `route[]` (`stationCode`,
    `status`, scheduled/actual times, `delayDeparture`, `platform`,
    `distance`), `startDate`, `lastUpdatedAt`, `isLive`. A date the train
    doesn't run gives 422 `TRAIN_NOT_RUNNING`.
  - `GET /v1/stations/{code}/live?hours=2|4|6|8`: station board. Each train has
    `live.startDate`, `expectedArrivalTime`, `delayMinutes`, `type`.
- **WhatsApp: Meta WhatsApp Cloud API.** Replies sent within 24 hours of the
  user's last message are free up to about 1,000 per month per number (pricing
  changed Oct 2026). Messages sent by the bot outside that window need paid
  templates, so the bot never sends one.
- **Real users:** Meta's test number can only message 5 pre-registered
  recipients. To let anyone use the bot, the owner registers a real phone number
  (a SIM not already on WhatsApp) with the Cloud API. Business verification is
  not needed when users message first.
- **Hosting must be free and always on** (webhook latency and scheduled alert
  checks).

## Approaches considered

1. **Cloudflare Workers + D1 + Cron Triggers, TypeScript. Chosen.** Always on
   with no cold-start sleep, built-in cron for alerts, a SQLite database (D1)
   for state, generous free tier with no card. Good resume story (serverless,
   edge).
2. Python FastAPI on Render/Railway free tier. Rejected: free instances sleep
   when idle, so the first reply is slow and scheduled alert checks stop.
3. Python/Node on an always-free VM (Oracle/GCP). Rejected: the owner has to
   patch and monitor the server, and Oracle needs a card.

The owner went with the recommendation (approach 1).

## User-facing behaviour

### Commands

Case-insensitive, extra whitespace ignored.

| Message | Meaning |
|---|---|
| `12627` | Status of the current run (see Run selection) |
| `12627 KPD` | Status of the run that will reach KPD next, with the user's station highlighted |
| `12627 12-12` | Status of the run that started on 12 Dec (dd-mm; year inferred, nearest date) |
| `alert 12627 KPD` | Start late alerts for that run and station (station required) |
| `stop` | Cancel all of the user's alerts |
| `help` or anything unrecognised | Short usage text |

### Run selection (decided by the owner)

"Today" means the run the user will travel on, not the run that starts today.
Example: a train leaves its source at 23:45 on the 12th and the user boards
mid-route at 07:00 on the 13th. A query at 06:30 on the 13th must show the run
that started on the 12th, not the not-yet-departed run of the 13th.

- **Number + station:** pick the run that will reach that station next, leaving
  out runs that have already passed it. Builder's suggestion: call the station
  board (`hours=8`) to find the `startDate` of this train's next arrival, then
  call live status with that date. If the train isn't on the board (more than 8
  hours away), fall back to working out the start date from the route's day
  offset for that station.
- **Number only:** use the run RailRadar auto-detects (no `date`). The reply
  shows the run's start date and suggests adding a station code to get the run
  heading to the user. (Builder's call: discovering every run in progress costs
  several API calls each time, which the quota can't afford. Listing runs for
  the user to pick is left for later.)
- **Number + date:** exactly that run.
- A station code not on the train's route returns a plain error naming the
  train's route endpoints.

### Status message format (decided by the owner: plain, no emojis)

Example:

```
12627 Karnataka Express
Run started 12 Dec

Passed Ambur (AB) 6 min ago, now 4.2 km past it
11.8 km to Vaniyambadi (VN), moving at 82 km/h
Running 25 min late

Katpadi (KPD): expected 07:42, scheduled 07:17, PF 2

Updated 1 min ago
```

- The "your station" line appears only when a station was given.
- "Passed X N min ago" uses the actual time from the passed station's `route[]`
  entry. If the API doesn't provide it, the line becomes
  "Last passed Ambur (AB), now 4.2 km past it". This needs testing with a real
  key.
- km to the next station = the next `route[]` station's `distance` minus
  `currentLocation.distanceFromOriginKm`.
- State variants: not started yet (scheduled departure from source), at a
  station ("At Ambur (AB), PF 1"), reached destination, cancelled, train not
  running on that date.
- "Updated N min ago" comes from `lastUpdatedAt`, so stale data is visible.
- Times are in IST, 24-hour.

### Late alerts (decided by the owner: only when late)

**Phase 1 (this build): alerts are for the owner only.** Because of the quota,
alerts work only for phone numbers on an allowlist (`ALERT_ALLOWLIST` var,
which holds the owner's number). Anyone else who sends `alert` gets a plain
"Alerts are not available yet." Lookups are open to everyone.
**Phase 2 (later, once phase 1 works well):** alerts for everyone, with checks
every 30 min in the last 2 h before the station (about 4 calls per alert) and
at most 2 alerted runs per day across all users. Build the alert service with
these values configurable so phase 2 needs only a config change. Phase 2 is
not part of this build.

- `alert 12627 KPD` subscribes the user to the run heading to KPD (chosen as in
  Run selection). The bot confirms with the current delay.
- The bot messages the user only when the delay gets worse. Suggested
  thresholds (builder's call): first at 30 min or more, then each further
  30 min (60, 90, ...). Also once if the train is cancelled. Nothing when the
  train is on time or recovering.
- An alert ends when any of these happens: the train passes the user's station,
  the user sends `stop`, or 24 hours pass since the user's last message. That
  last limit keeps every message in WhatsApp's free window. Each alert ends
  with "Reply anything to keep alerts on."
- At most 3 active alerts per user (builder's call).

### Error and limit messages

Plain one-liners: unknown train number, not running on that date, unknown
station, data service down ("Train data is unavailable right now. Try again in
a few minutes."), and daily limit reached ("Daily lookup limit reached. Try
again after midnight."). When the bot sends these messages is up to the builder.

## Protecting the API quota

With about 500 calls a month (about 16 a day), quota is the main design
pressure:

- **Shared cache:** live-status responses are cached by (train, startDate) for
  2 minutes, and station boards for 2 minutes. Every user and alert check reads
  through the cache.
- **Alert polling:** a Cron Trigger runs every 5 minutes. Each subscription is
  checked at most every 15 minutes, and only once the train is within about
  3 hours of the user's station (judged from the last known expected arrival).
  Subscriptions on the same run share one fetch.
- **Daily budget:** a counter in D1 for each IST day. The default cap is 16
  calls a day (500 / 31), configurable. Phase 1 split: owner alerts may use at
  most 8 calls a day, and lookups get the rest. Unused calls do not roll over.
  That's the builder's call, kept simple.
- **Per-user limit:** for example 10 lookups per user per day (configurable),
  so one person can't drain the shared quota.
- RailRadar's `X-RateLimit-Remaining-*` headers are read. On 429 the bot stops
  calling until the window resets.

## Architecture

One Cloudflare Worker (TypeScript) with two entry points:

- `fetch` handler: the WhatsApp webhook.
  - `GET` handles Meta's verification handshake (`hub.verify_token`).
  - `POST` checks the `X-Hub-Signature-256` HMAC against the app secret and
    returns 200 right away. The message is processed in `ctx.waitUntil` so Meta
    doesn't retry. Duplicate deliveries are dropped by WhatsApp message id.
  - Non-text messages get the help text.
- `scheduled` handler: the alert checker (cron `*/5 * * * *`).

Modules (names are the builder's call): WhatsApp client (send text, parse
webhook), RailRadar client (with cache and budget), run selection, message
formatter (pure functions, easy to test), command parser, alert service.

### D1 tables (shape is the builder's call, roughly)

- `subscriptions`: user phone, train number, start date, station code,
  last alerted delay threshold, expires_at, created_at.
- `users`: phone, last_message_at, lookups today and date.
- `api_cache`: key, JSON body, fetched_at. (Could use the Workers Cache API
  instead; builder's call.)
- `api_budget`: IST date, calls used.
- `processed_messages`: WhatsApp message id, received_at (pruned daily).

Expired subscriptions and old message ids are deleted by the cron job. Phone
numbers are stored only as needed for these features.

### Secrets and config

Set with `wrangler secret`: `WHATSAPP_TOKEN` (permanent system-user token),
`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`,
`RAILRADAR_API_KEY`. Daily budget and per-user limits go in `wrangler.toml`
vars.

## Testing

- Unit tests (Vitest with the Cloudflare Workers pool) for the command parser,
  run selection, formatter, and alert threshold logic, using recorded RailRadar
  JSON fixtures, including a train mid-route, at a station, not started,
  finished, cancelled, and multiple runs.
- Webhook signature verification and dedupe tests.
- An early spike against the real RailRadar API with a real key, to confirm the
  fields the message format relies on (per-station actual times, route
  distances) before building the formatter for real.

## Accounts and build order

- Ready: RailRadar key, Cloudflare account, Meta account.
- Missing: the WhatsApp Cloud API setup (Meta developer app, WhatsApp product,
  test number, permanent token). The owner does this, following a step-by-step
  guide written as part of this build. Until it's ready, the bot is built and
  tested against recorded fixtures, and the webhook is tested with sample Meta
  payloads. A real spare SIM is needed only to go beyond 5 test recipients.
  Moving to a real number is an owner step after this build.
- The RailRadar key appeared in a screenshot during the design conversation.
  It gets rotated before go-live, and it lives only in `wrangler secret` and a
  git-ignored `.dev.vars`, never in the repo.

## Deliverables beyond the code

- README with a setup guide: Meta app plus WhatsApp Cloud API setup, test
  number, then a real number; RailRadar key; Cloudflare deploy. Also an
  architecture diagram and screenshots, since this is a resume piece.

## Left to the builder

Module layout, exact table schemas, cache storage choice, alert threshold
values, the exact wording of help and error text (within the plain-tone rule),
and the station-board fallback details.
