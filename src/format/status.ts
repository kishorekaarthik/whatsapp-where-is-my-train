import type { LiveStatus, RouteStop, StationRef } from "../railradar/types";
import { istDayLabel, istTime } from "../time";

// Replies are lowercase, casual and emoji-free (owner's choice).

const MIN = 60_000;
const BAR_WIDTH = 25;

const lc = (s: string) => s.toLowerCase();
const label = (s: { stationName: string; stationCode: string }) => `${lc(s.stationName)} (${lc(s.stationCode)})`;
const refLabel = (s: StationRef) => `${lc(s.name)} (${lc(s.code)})`;
/** RailRadar's own position this old is called out instead of "updated x min ago". */
const STALE_MS = 20 * MIN;

/** 45 -> "45 min", 80 -> "1 h 20 min", 60 -> "1 h". */
export function duration(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function ago(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / MIN));
  return mins === 0 ? "a moment ago" : `${duration(mins)} ago`;
}

/** Under 20 km: one decimal (dropping ".0"); otherwise whole km. */
function km(d: number): string {
  return d < 20 ? d.toFixed(1).replace(/\.0$/, "") : String(Math.round(d));
}

/** "sbc ━━━━●──────── ndls": 25 characters between the codes. */
export function journeyBar(from: string, to: string, progress: number): string {
  const p = Math.min(1, Math.max(0, progress));
  const done = Math.round(p * (BAR_WIDTH - 1));
  return `${from} ${"━".repeat(done)}●${"─".repeat(BAR_WIDTH - 1 - done)} ${to}`;
}

const QUIPS = [
  "might be worth grabbing a meal first.",
  "not your day, sorry.",
  "maybe pack a book.",
  "the train's taking its time today.",
  "good time for a chai.",
  "might want to tell people you'll be late.",
];

const QUIP_FROM_MIN = 90;

function quipFor(train: string, startDate: string): string {
  let h = 0;
  for (const c of train + startDate) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return QUIPS[h % QUIPS.length];
}

/** "running 25 min late"; from 90 min adds one short line, the same one for the whole run. */
export function lateLine(delayMinutes: number, train: string, startDate: string): string {
  if (delayMinutes <= 0) return "running on time, nice";
  const base = `running ${duration(delayMinutes)} late`;
  return delayMinutes >= QUIP_FROM_MIN ? `${base}. ${quipFor(train, startDate)}` : base;
}

function header(live: LiveStatus): string {
  const name = `${live.trainNumber} ${lc(live.trainName)}`.trim();
  const day = istDayLabel(live.startDate).toLowerCase();
  if (live.state === "cancelled") return `${name} · ${day}`;
  return `${name} · ${live.state === "not_started" ? "starts" : "started"} ${day}`;
}

function position(live: LiveStatus): number {
  const cur = live.current;
  if (!cur) return 0;
  const here = live.route.find((r) => r.stationCode === cur.stationCode);
  // distanceFromOriginKm may be the live position or the last station's km; take whichever is further.
  return Math.max(cur.distanceFromOriginKm, (here?.distanceKm ?? 0) + cur.distanceFromLastStationKm);
}

function barLines(live: LiveStatus): string[] {
  const src = live.route[0];
  const dest = live.route.at(-1);
  if (!src || !dest) return [];
  const bar = (p: number) => journeyBar(lc(src.stationCode), lc(dest.stationCode), p);
  const total = dest.distanceKm;
  switch (live.state) {
    case "cancelled":
      return [];
    case "not_started":
      return [bar(0), "hasn't left yet"];
    case "completed":
      return [bar(1)];
    default: {
      const pos = Math.min(position(live), total);
      return [bar(total > 0 ? pos / total : 0), `${Math.round(pos)} of ${Math.round(total)} km done`];
    }
  }
}

function movingLines(live: LiveStatus, now: number): string[] {
  const cur = live.current;
  if (!cur) return [lateLine(live.delayMinutes, live.trainNumber, live.startDate)];
  const here = live.route.find((r) => r.stationCode === cur.stationCode);
  const late = lateLine(live.delayMinutes, live.trainNumber, live.startDate);

  if (live.state === "at_station") {
    return [`standing at ${label(cur)} right now${here?.platform ? `, pf ${here.platform}` : ""}`, late];
  }

  const past = cur.distanceFromLastStationKm >= 0.1 ? `, now ${cur.distanceFromLastStationKm.toFixed(1)} km past it` : "";
  const passedAt = here ? (here.actualDeparture ?? here.actualArrival) : null;
  let first: string;
  if (passedAt === null) first = `last passed ${label(cur)}${past}`;
  else if (now - passedAt >= STALE_MS) first = `last passed ${label(cur)} at ${istTime(passedAt)}${past}`;
  else first = `just passed ${label(cur)}, ${ago(now - passedAt)}${past}`;
  const lines = [first];

  const pos = position(live);
  const next = live.route.find((r) => r.distanceKm > pos);
  if (next) {
    const speed = cur.speedKmh && cur.speedKmh > 0 ? `, doing ${Math.round(cur.speedKmh)} km/h` : "";
    lines.push(`${km(next.distanceKm - pos)} km to ${label(next)}${speed}`);
  }
  lines.push(late);
  return lines;
}

function skipsText(skipped: StationRef[]): string {
  const names = skipped.map((s) => lc(s.name));
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

function changeLines(live: LiveStatus): string[] {
  const ch = live.changes;
  if (!ch || live.state === "cancelled") return [];
  const out: string[] = [];
  if (ch.diversion) {
    const d = ch.diversion;
    const skips = d.skipped.length ? `. skips ${skipsText(d.skipped)}` : "";
    out.push(`diverted between ${refLabel(d.from)} and ${refLabel(d.to)} this run${skips}`);
  }
  if (ch.newSource) out.push(`starts from ${refLabel(ch.newSource.station)} this run, not ${refLabel(ch.newSource.instead)}`);
  if (ch.newDestination) out.push(`ends at ${refLabel(ch.newDestination.station)} this run, not ${refLabel(ch.newDestination.instead)}`);
  return out;
}

function bodyLines(live: LiveStatus, now: number): string[] {
  switch (live.state) {
    case "cancelled":
      return ["this run's cancelled. sorry, check other trains or another date."];
    case "not_started": {
      const src = live.route[0];
      const dep = src?.scheduledDeparture ?? null;
      const leaves = src && dep !== null ? [`leaves ${label(src)} at ${istTime(dep)}${src.platform ? ` from pf ${src.platform}` : ""}`] : [];
      const delay =
        live.delayMinutes > 0 ? `looks like it'll leave about ${duration(live.delayMinutes)} late` : "nothing's moved so far, looks on time";
      return [...leaves, delay];
    }
    case "completed": {
      const dest = live.route.at(-1);
      const at = dest ? (dest.actualArrival ?? dest.expectedArrival) : null;
      return dest && at !== null ? [`reached ${label(dest)} at ${istTime(at)}. all done.`] : ["reached the last stop. all done."];
    }
    default:
      return movingLines(live, now);
  }
}

/** "your stop, katpadi (kpd): around 07:42 instead of 07:17, pf 2", or null if not on the route. */
export function stationLine(live: LiveStatus, code: string): string | null {
  const s: RouteStop | undefined = live.route.find((r) => r.stationCode === code);
  if (!s) return null;
  const head = `your stop, ${label(s)}:`;
  if (s.passed) {
    const t = s.actualDeparture ?? s.actualArrival ?? s.expectedArrival;
    return t !== null ? `${head} already left at ${istTime(t)}` : `${head} already left`;
  }
  const exp = s.expectedArrival !== null ? istTime(s.expectedArrival) : null;
  const sched = s.scheduledArrival ?? s.scheduledDeparture;
  const schedT = sched !== null ? istTime(sched) : null;
  let when: string;
  if (exp && schedT) when = exp === schedT ? `on time at ${exp}` : `around ${exp} instead of ${schedT}`;
  else if (exp) when = `around ${exp}`;
  else if (schedT) when = `scheduled ${schedT}`;
  else when = "time not known yet";
  return `${head} ${when}${s.platform ? `, pf ${s.platform}` : ""}`;
}

function updatedLine(live: LiveStatus, now: number): string | null {
  const { lastUpdatedAt } = live;
  if (lastUpdatedAt === null) return null;
  const age = now - lastUpdatedAt;
  const moving = live.state === "running" || live.state === "at_station";
  if (moving && age >= STALE_MS) {
    return `no live update since ${istTime(lastUpdatedAt)} (${duration(Math.floor(age / MIN))}). railradar hasn't seen it since.`;
  }
  if (age < MIN) return "updated just now";
  if (age < 2 * MIN) return "updated a minute ago";
  if (age < 60 * MIN) return `updated ${Math.floor(age / MIN)} min ago`;
  return `updated ${Math.floor(age / (60 * MIN))} h ago`;
}

/** `hint`: suggest adding a station code (number-only queries). */
export function formatStatus(live: LiveStatus, opts: { station?: string; now: number; hint?: boolean }): string {
  const blocks: string[][] = [[header(live)], barLines(live), changeLines(live), bodyLines(live, opts.now)];
  if (opts.station && live.state !== "cancelled") {
    const line = stationLine(live, opts.station);
    if (line) blocks.push([line]);
  }
  const updated = live.state === "completed" || live.state === "cancelled" ? null : updatedLine(live, opts.now);
  if (updated) blocks.push([updated]);
  if (opts.hint) {
    blocks.push([`send ${live.trainNumber} with your station code (like ${live.trainNumber} kpd) to get the run coming to you`]);
  }
  return blocks
    .filter((b) => b.length)
    .map((b) => b.join("\n"))
    .join("\n\n");
}
