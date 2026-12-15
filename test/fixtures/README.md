# RailRadar fixtures

Captured 2026-12-13 ~21:03 IST with `scripts/capture-fixtures.mjs` (6 calls).
Each file is `{ "status": <http status>, "body": <json> }`.

| File | Source |
|---|---|
| `live-auto.json` | `GET /v1/trains/12627/live` (real, run 2026-12-13, running, 34 min late) |
| `live-dated.json` | same with `?date=2026-12-13` (real, identical run) |
| `live-completed.json` | `GET /v1/trains/22691/live?date=2026-11-18` (real, status `completed`) |
| `live-unknown-train.json` | `GET /v1/trains/99999/live` (real 404 `TRAIN_NOT_FOUND`) |
| `live-not-running.json` | hand-written 422 `TRAIN_NOT_RUNNING` in the same error envelope (22691 runs daily, so no real 422 was captured) |
| `live-diverted.json` | `GET /v1/trains/16128/live` (real, run 2026-12-13, fetched 2026-12-14 14:20 IST from the bot's cache; diverted VPT-TPJ and short-terminated at TBM; position 47 min old; diversion geometry removed) |
| `live-diverted-lost.json` | `GET /v1/trains/16128/live?date=2026-12-14` (real, fetched 2026-12-15 17:24 IST from the bot's cache). RailRadar says `status: "cancelled"` but only has DIVERTED + PARTIALLY_CANCELLED exceptions; tracking lost after 11:51 (`trackingMode: "none"`), `currentLocation` reset to GUV at 0 km. The train was actually running. |
| `board.json` | `GET /v1/stations/KPD/live?hours=8` (real, 44 trains) |
| `board-unknown.json` | `GET /v1/stations/ZZZZ/live` (real 404 `STATION_NOT_FOUND`) |

## Findings that shape the normaliser

- Envelope: success `{ success: true, data, meta }`; error `{ success: false, error: { code, message }, meta }`.
- Times are ISO strings with `+05:30` offset, e.g. `2026-12-13T19:25:10+05:30`.
- `data.status`: `running`, `completed` seen. Docs also list not-started / cancelled variants.
- `currentLocation.status`: `departed`, `at-station` seen. Has `distanceFromOriginKm`,
  `distanceFromLastStationKm`, `speedKmh`, `delayMinutes`.
- `route[]` lists every station including non-halts (306 for 12627), ordered by `sequence`;
  `distance` is cumulative km from origin.
- `route[].status`: `departed` or `upcoming` (plus `at-station` presumably).
- **Passed stops carry real `actualArrival`/`actualDeparture` with `provenance: "observed"`.**
- **Upcoming stops may carry predicted times in the same `actualArrival`/`actualDeparture`
  fields with `provenance: "predicted"`.** So: actual = only when provenance is `observed`;
  expected = actual-or-predicted field, else scheduled + delay.
- `train.source` / `train.destination`: `{ code, name }`.
- Board `trains[]`: `{ train: { number, name }, stop: {...}, live: { type, startDate,
  expectedArrivalTime, expectedDepartureTime, delayMinutes } }`. `live.type` seen:
  `at-station`, `upcoming`, `not-started`, `cancelled`, `departed`. The board includes
  trains that already left (2 h back), so run selection must skip `departed`.
- Rate-limit headers present; 404 responses appeared to not always decrement the monthly count.
- Note: 12627 does not call at KPD; KPD in formatter tests is illustrative only.

## Diversions and partial cancellations (from `live-diverted.json`)

- `data.exceptions[]`: `{ type: "DIVERTED", diverted: { from, to, skippedStations, cancelledStationCodes, ... } }`
  and `{ type: "PARTIALLY_CANCELLED", partiallyCancelled: { changeType: "DESTINATION", originalStation, newStation } }`.
  Station refs are `{ code, name (UPPERCASE), sequence }`.
- `diverted.skippedStations` also lists stops lost to the partial cancellation, even the new
  destination (TBM). Only those with `scheduledSequence` between `from` and `to` are diversion skips.
- Stops skipped by the diversion are missing from `route[]`; diverted stops are in it with
  fractional `sequence` and `isDiverted: true`. Stops past the new destination stay in `route[]`
  with status `cancelled` or `diverted`.
- `lastUpdatedAt` is RailRadar's last position fix. Here it was 47 min before the fetch.
- A run with `status: "cancelled"` but only DIVERTED / PARTIALLY_CANCELLED exceptions is not
  cancelled (seen on 16128, 14 dec). A real cancellation has a `CANCELLED` exception (09706).
- When tracking is lost, `currentLocation` can be reset to the origin and top-level `delayMinutes`
  is missing. The furthest stop with an observed `actualDeparture` (and its `delayDeparture`) is
  the last real sighting. Diverted stops can keep status `upcoming` after an observed departure.
