import type { RailRadar } from "../railradar/client";
import { RailRadarError, type LiveStatus, type StationRef } from "../railradar/types";
import { addDays } from "../time";

export interface SelectErrorInfo {
  from?: string;
  to?: string;
  stationName?: string;
  /** "Tambaram (TBM)": set when the stop is cut off by a short run. */
  endsAt?: string;
  startsAt?: string;
}

export class SelectError extends Error {
  public from?: string;
  public to?: string;
  public stationName?: string;
  public endsAt?: string;
  public startsAt?: string;
  constructor(
    public code: "STATION_NOT_ON_ROUTE" | "STATION_SKIPPED" | "NEXT_RUN_NOT_FOUND",
    info: SelectErrorInfo = {},
  ) {
    super(code);
    this.name = "SelectError";
    Object.assign(this, info);
  }
  get info(): SelectErrorInfo {
    return { from: this.from, to: this.to, stationName: this.stationName, endsAt: this.endsAt, startsAt: this.startsAt };
  }
}

const refLabel = (s: StationRef) => `${s.name} (${s.code})`;

function onRoute(live: LiveStatus, station: string) {
  const s = live.route.find((r) => r.stationCode === station);
  if (s) return s;
  const ch = live.changes;
  const skipped = ch?.skipped.find((x) => x.code === station);
  if (ch && skipped) {
    const diverted = ch.diversion?.skipped.some((x) => x.code === station) ?? false;
    throw new SelectError("STATION_SKIPPED", {
      stationName: skipped.name,
      endsAt: !diverted && ch.newDestination ? refLabel(ch.newDestination.station) : undefined,
      startsAt: !diverted && ch.newSource ? refLabel(ch.newSource.station) : undefined,
    });
  }
  throw new SelectError("STATION_NOT_ON_ROUTE", { from: live.route[0]?.stationName, to: live.route.at(-1)?.stationName });
}

/**
 * Picks the run the user means: an explicit date wins; with a station, the run that
 * reaches that station next (not merely the run that starts today); otherwise the
 * run RailRadar auto-detects as current.
 */
export async function selectRun(rr: RailRadar, q: { train: string; station?: string; date?: string }): Promise<LiveStatus> {
  if (q.date) return rr.getLive(q.train, q.date);
  if (!q.station) return rr.getLive(q.train);
  const station = q.station;

  const board = await rr.getBoard(station);
  const candidates = board.trains
    .filter((t) => t.trainNumber === q.train && t.type !== "departed")
    .sort((a, b) => (a.expectedArrival ?? Infinity) - (b.expectedArrival ?? Infinity));
  if (candidates.length) {
    const live = await rr.getLive(q.train, candidates[0].startDate);
    onRoute(live, station);
    return live;
  }

  // Not within the board's 8-hour window: start from the current run.
  const current = await rr.getLive(q.train);
  const stop = onRoute(current, station);
  if (!stop.passed && current.state !== "completed") return current;
  try {
    return await rr.getLive(q.train, addDays(current.startDate, 1));
  } catch (e) {
    if (e instanceof RailRadarError && e.code === "TRAIN_NOT_RUNNING") throw new SelectError("NEXT_RUN_NOT_FOUND");
    throw e;
  }
}
