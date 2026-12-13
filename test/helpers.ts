import autoFx from "./fixtures/live-auto.json";
import completedFx from "./fixtures/live-completed.json";
import boardFx from "./fixtures/board.json";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Raw API bodies (the `body` part of captured fixtures). */
export const rawLive = () => clone(autoFx.body) as any;
export const rawCompleted = () => clone(completedFx.body) as any;
export const rawBoard = () => clone(boardFx.body) as any;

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
