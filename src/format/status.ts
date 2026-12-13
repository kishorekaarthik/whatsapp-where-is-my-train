import type { LiveStatus, RouteStop } from "../railradar/types";
import { istDayLabel, istTime } from "../time";

const MIN = 60_000;

const label = (s: { stationName: string; stationCode: string }) => `${s.stationName} (${s.stationCode})`;

function ago(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / MIN));
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min ago` : `${h} h ago`;
}

export function delayLine(delayMinutes: number): string {
  return delayMinutes > 0 ? `Running ${delayMinutes} min late` : "Running on time";
}

function positionLines(live: LiveStatus, now: number): string[] {
  const cur = live.current;
  if (!cur) return [];
  const here = live.route.find((r) => r.stationCode === cur.stationCode);
  if (live.state === "at_station") {
    return [`At ${label(cur)}${here?.platform ? `, PF ${here.platform}` : ""}`];
  }
  const lines: string[] = [];
  const past = cur.distanceFromLastStationKm >= 0.1 ? `, now ${cur.distanceFromLastStationKm.toFixed(1)} km past it` : "";
  const passedAt = here ? (here.actualDeparture ?? here.actualArrival) : null;
  lines.push(passedAt !== null ? `Passed ${label(cur)} ${ago(now - passedAt)}${past}` : `Last passed ${label(cur)}${past}`);

  // distanceFromOriginKm may be the live position or the last station's km; take whichever is further.
  const position = Math.max(cur.distanceFromOriginKm, (here?.distanceKm ?? 0) + cur.distanceFromLastStationKm);
  const next = live.route.find((r) => r.distanceKm > position);
  if (next) {
    const speed = cur.speedKmh && cur.speedKmh > 0 ? `, moving at ${Math.round(cur.speedKmh)} km/h` : "";
    lines.push(`${(next.distanceKm - position).toFixed(1)} km to ${label(next)}${speed}`);
  }
  return lines;
}

function bodyLines(live: LiveStatus, now: number): string[] {
  switch (live.state) {
    case "cancelled":
      return ["This run is cancelled"];
    case "not_started": {
      const src = live.route[0];
      const dep = src?.scheduledDeparture;
      return src && dep !== null ? [`Not started yet. Departs ${label(src)} at ${istTime(dep)}`] : ["Not started yet"];
    }
    case "completed": {
      const dest = live.route.at(-1);
      const at = dest ? (dest.actualArrival ?? dest.expectedArrival) : null;
      return dest && at !== null ? [`Reached ${label(dest)} at ${istTime(at)}`] : ["Reached destination"];
    }
    default:
      return [...positionLines(live, now), delayLine(live.delayMinutes)];
  }
}

/** "Katpadi (KPD): expected 07:42, scheduled 07:17, PF 2", or null if the station isn't on the route. */
export function stationLine(live: LiveStatus, code: string): string | null {
  const s: RouteStop | undefined = live.route.find((r) => r.stationCode === code);
  if (!s) return null;
  if (s.passed) {
    const t = s.actualDeparture ?? s.actualArrival ?? s.expectedArrival;
    return t !== null ? `${label(s)}: departed ${istTime(t)}` : `${label(s)}: departed`;
  }
  const parts: string[] = [];
  if (s.expectedArrival !== null) parts.push(`expected ${istTime(s.expectedArrival)}`);
  const sched = s.scheduledArrival ?? s.scheduledDeparture;
  if (sched !== null) parts.push(`scheduled ${istTime(sched)}`);
  if (s.platform) parts.push(`PF ${s.platform}`);
  return parts.length ? `${label(s)}: ${parts.join(", ")}` : label(s);
}

function updatedLine(lastUpdatedAt: number | null, now: number): string | null {
  if (lastUpdatedAt === null) return null;
  const age = now - lastUpdatedAt;
  if (age < MIN) return "Updated just now";
  if (age < 60 * MIN) return `Updated ${Math.floor(age / MIN)} min ago`;
  return `Updated ${Math.floor(age / (60 * MIN))} h ago`;
}

/** `hint`: add a line suggesting a station code (for number-only queries). */
export function formatStatus(live: LiveStatus, opts: { station?: string; now: number; hint?: boolean }): string {
  const blocks: string[][] = [
    [`${live.trainNumber} ${live.trainName}`.trim(), `Run started ${istDayLabel(live.startDate)}`],
    bodyLines(live, opts.now),
  ];
  if (opts.station && live.state !== "cancelled") {
    const line = stationLine(live, opts.station);
    if (line) blocks.push([line]);
  }
  const updated = live.state === "completed" ? null : updatedLine(live.lastUpdatedAt, opts.now);
  if (updated) blocks.push([updated]);
  if (opts.hint) {
    blocks.push([`Send ${live.trainNumber} with your station code (e.g. ${live.trainNumber} KPD) for the run coming to you.`]);
  }
  return blocks.map((b) => b.join("\n")).join("\n\n");
}
