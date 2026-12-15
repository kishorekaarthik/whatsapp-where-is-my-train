import autoFx from "./fixtures/live-auto.json";
import completedFx from "./fixtures/live-completed.json";
import boardFx from "./fixtures/board.json";
import divertedFx from "./fixtures/live-diverted.json";
import divertedLostFx from "./fixtures/live-diverted-lost.json";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Raw API bodies (the `body` part of captured fixtures). */
export const rawLive = () => clone(autoFx.body) as any;
export const rawCompleted = () => clone(completedFx.body) as any;
export const rawBoard = () => clone(boardFx.body) as any;
/** Real 16128 run of 2026-12-13, diverted VPT-TPJ and short-terminated at TBM; fetched 2026-12-14 14:20:44 IST. */
export const rawDiverted = () => clone(divertedFx.body) as any;
export const DIVERTED_FETCHED_AT = 1797238244800;
/**
 * Real 16128 run of 2026-12-14, fetched 2026-12-15 17:24:35 IST. RailRadar says status
 * "cancelled" (only DIVERTED + PARTIALLY_CANCELLED exceptions), tracking lost after 11:51,
 * currentLocation reset to GUV at 0 km. The train was actually running.
 */
export const rawDivertedLost = () => clone(divertedLostFx.body) as any;
export const DIVERTED_LOST_FETCHED_AT = 1797335675262;

/** Real running response turned into an at-station one at ORH. */
export function rawAtStation() {
  const b = rawLive();
  b.data.currentLocation.status = "at-station";
  const i = b.data.route.findIndex((r: any) => r.stationCode === "ORH");
  b.data.route[i].status = "at-station";
  b.data.route[i].platform = "1";
  return b;
}

export function rawNotStarted() {
  const b = rawLive();
  b.data.status = "not-started";
  b.data.isLive = false;
  b.data.currentLocation = null;
  for (const r of b.data.route) {
    r.status = "upcoming";
    delete r.actualArrival;
    delete r.actualDeparture;
    delete r.provenance;
  }
  return b;
}

export function rawCancelled() {
  const b = rawNotStarted();
  b.data.status = "cancelled";
  return b;
}
