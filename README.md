# WhatsApp Where Is My Train

Live Indian train running status over WhatsApp. Send a train number and get back
where the train is right now, how late it's running, and when it reaches your
station. Opt-in alerts tell you when the delay gets worse.

The bot runs on Cloudflare's free tier, with no server to manage and no running
cost.

## Example

You send `12627 HUP` and get:

```
12627 karnataka express · started 13 dec

sbc ━●─────────────────────── ndls
55 of 2393 km done

just passed oddarahalli (orh), 6 min ago
10 km to makalidurga (mkl)
running 34 min late

your stop, hindupur (hup): around 21:36 instead of 21:06, pf 2

updated a minute ago
```

Replies are casual, all lowercase and emoji-free, with a progress bar for the
journey. Delays of 90 minutes or more get one short extra line ("good time for
a chai."), always the same one for a given run. Before a train leaves, the reply
shows its departure platform at the source station. Diversions and short runs are
spelled out ("ends at tambaram (tbm) this run, not chennai egmore (ms)"), and when
RailRadar's position is 20+ minutes old the reply says so plainly instead of guessing.

## Commands

| Message | What you get |
|---|---|
| `12627` | Status of the train's current run |
| `12627 KPD` | Status of the run that will reach station KPD next, with your station's expected time and platform |
| `12627 12-12` | Status of the run that started on 12 Dec |
| `alert 12627 KPD` | Late alerts for that run at your station (allowlisted numbers only for now) |
| `stop` | Cancel your alerts |
| anything else | Help text |

### Picking the right run

Long-distance trains often have two or three runs on the track at once. "Today's
train" isn't the right answer. If a train leaves its source at 23:45 and you board
mid-route at 07:00 the next morning, you need yesterday's run, not tonight's.

With a station code, the bot reads that station's live board to find the run
that will reach you next. If the train is more than 8 hours away, it checks the
current run and moves to the next day's run if the current one has already
passed your station.

### Alerts

`alert 12627 KPD` sets up two kinds of message for that run:

- **about 10 min away**: sent once, roughly 5 to 10 minutes before the train is
  expected at your station, with the platform. The bot refreshes the prediction
  about 40 minutes out, then times this message from it without another API call.
- **delay got worse**: checked every 30 minutes in the last 3 hours before your
  station. You get a message only when the delay crosses a new 30-minute step
  (30, 60, 90...), or if the run is cancelled.

Alerts end when the train passes your station, when you send `stop`, or 24 hours
after your last message, which keeps every message inside WhatsApp's free
service window. Sending the same alert again refreshes it, and replying "ok" to
an alert keeps it on.

## Architecture

```mermaid
flowchart LR
  U[WhatsApp user] -->|message| M[Meta WhatsApp Cloud API]
  M -->|webhook POST, HMAC signed| W[Cloudflare Worker]
  W -->|live status, station board| R[RailRadar API]
  W <-->|cache, budget, users, alerts| D[(Cloudflare D1)]
  W -->|reply| M
  C[Cron every 5 min] --> W
```

- **Webhook** (`src/index.ts`): verifies Meta's `X-Hub-Signature-256`, returns
  200 immediately, and handles the message in `ctx.waitUntil`, so Meta doesn't
  retry. Repeated deliveries are dropped by message id.
- **Pure core**: command parser (`src/commands`), response normaliser
  (`src/railradar/normalize.ts`), run selection (`src/runs`), formatter
  (`src/format`) and alert thresholds (`src/alerts/threshold.ts`). These hold
  most of the logic and are fully unit tested.
- **Thin I/O**: D1 store (`src/store.ts`), RailRadar client
  (`src/railradar/client.ts`), WhatsApp client (`src/whatsapp`).

### Working inside a 500-request/month API quota

RailRadar's free plan allows 500 requests a month, about 16 a day. The bot is
built around that limit:

- **Shared cache:** each live status and station board is cached for 2 minutes.
  Everyone asking about the same run shares one API call.
- **Daily budget:** 16 calls per IST day, counted atomically in D1. Alerts may
  use at most 8 of them, so lookups always have room.
- **Per-user limit:** 10 lookups per person per day.
- **Alert polling:** checks run only near the station, at most every 30 minutes
  (about 6 calls per alert, within the 8 reserved), with one fetch per run shared
  by everyone watching it.
- **Quota guard:** if RailRadar reports the monthly quota is used up (or returns
  429), the bot stops calling and says so, instead of spending budget on failed
  calls.
- **Clear failures:** when the budget or API is out, users get a one-line
  explanation, never silence.

All limits are `[vars]` in `wrangler.toml`.

## Local development

Requirements: Node 20+.

```sh
npm install
cp .dev.vars.example .dev.vars   # fill in RAILRADAR_API_KEY and a WHATSAPP_APP_SECRET
npm test                         # 150 tests, run inside the Workers runtime
npm run typecheck
```

Run the bot locally without WhatsApp. With `DRY_RUN=true`, replies are printed to
the console instead of being sent:

```sh
npx wrangler d1 migrations apply train-bot --local
npm run dev
# in another terminal:
node --env-file=.dev.vars scripts/send-test-webhook.mjs "12627 HUP" http://127.0.0.1:8787/webhook
```

To trigger the alert cron locally:
`curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled"`.

## Deploy

1. `npx wrangler login`
2. `npx wrangler d1 create train-bot`, then copy the printed `database_id` into
   `wrangler.toml`.
3. `npx wrangler d1 migrations apply train-bot --remote`
4. Set secrets:
   ```sh
   npx wrangler secret put RAILRADAR_API_KEY
   npx wrangler secret put WHATSAPP_TOKEN
   npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID
   npx wrangler secret put WHATSAPP_APP_SECRET
   npx wrangler secret put WHATSAPP_VERIFY_TOKEN
   npx wrangler secret put ALERT_ALLOWLIST   # your WhatsApp number, e.g. 919876543210
   ```
   `ALERT_ALLOWLIST` is a secret so your phone number never lands in git.
5. `npm run deploy`
6. Connect the webhook in Meta's dashboard. See
   [docs/whatsapp-setup.md](docs/whatsapp-setup.md).

## Tech

TypeScript, Cloudflare Workers, D1 (SQLite), Cron Triggers, WhatsApp Cloud API,
RailRadar API, Vitest with `@cloudflare/vitest-plugin`.

## Data and disclaimer

Live data comes from [RailRadar](https://railradar.in). It can be delayed or
wrong. This project is not affiliated with Indian Railways, CRIS, IRCTC or
RailRadar.
