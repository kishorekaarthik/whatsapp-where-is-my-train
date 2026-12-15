// The only module that knows RailRadar's raw response shape.
// See test/fixtures/README.md for the observed shape.
import {
  RailRadarError,
  type LiveStatus,
  type RouteStop,
  type RunChanges,
  type RunState,
  type StationBoard,
  type StationRef,
} from "./types";

type Raw = Record<string, any>;

const bad = (what: string) => new RailRadarError("UNAVAILABLE", `Unexpected RailRadar response: ${what}`);

function time(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function dataOf(raw: unknown): Raw {
  const data = (raw as Raw | null)?.data;
  if (!data || typeof data !== "object") throw bad("missing data");
  return data;
}

/**
 * RailRadar sometimes says "cancelled" for a run that is only diverted or cut short
 * (real 16128, 14 dec: no CANCELLED exception, and the train was seen running).
 * A run counts as cancelled unless it has only those exceptions.
 */
function fullyCancelled(data: Raw): boolean {
  const types: string[] = (Array.isArray(data.exceptions) ? data.exceptions : []).map((e: Raw) => String(e?.type ?? ""));
  if (types.includes("CANCELLED")) return true;
  return !types.some((t) => t === "DIVERTED" || t === "PARTIALLY_CANCELLED");
}

function runState(data: Raw, seenMoving: boolean): RunState {
  const s = String(data.status ?? "").toLowerCase().replace(/_/g, "-");
  if (s === "completed" || s === "arrived") return "completed";
  if (s === "cancelled" || s === "canceled") {
    if (fullyCancelled(data)) return "cancelled";
    return seenMoving ? "running" : "not_started";
  }
  if (s === "not-started" || s === "scheduled" || s === "upcoming") return "not_started";
  if (!data.currentLocation) return "not_started";
  return data.currentLocation.status === "at-station" ? "at_station" : "running";
}

function stop(r: Raw, delayMinutes: number): RouteStop {
  const observed = r.provenance === "observed";
  // Diverted stops can stay "upcoming" after an observed departure.
  const passed = r.status === "departed" || (observed && time(r.actualDeparture) !== null);
  const schedArr = time(r.scheduledArrival);
  const schedDep = time(r.scheduledDeparture);
  const arrField = time(r.actualArrival);
  const actualArrival = observed ? arrField : null;
  const actualDeparture = observed ? time(r.actualDeparture) : null;
  const base = schedArr ?? schedDep;
  const expectedArrival = arrField ?? (base === null ? null : base + (passed ? 0 : delayMinutes) * 60_000);
  return {
    stationCode: String(r.stationCode),
    stationName: String(r.stationName ?? r.stationCode),
    distanceKm: num(r.distance) ?? 0,
    isHalt: Boolean(r.isHalt),
    passed,
    scheduledArrival: schedArr,
    scheduledDeparture: schedDep,
    actualArrival,
    actualDeparture,
    expectedArrival,
    platform: r.platform ? String(r.platform) : null,
  };
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * Reads data.exceptions (DIVERTED, PARTIALLY_CANCELLED) and drops the stops this run
 * does not serve from the route. Seen on a real 16128 capture: skipped stops are missing
 * from route[], stops past a new destination stay in it with status cancelled/diverted.
 */
function runChanges(data: Raw): { changes: RunChanges; route: Raw[] } {
  let route: Raw[] = [...data.route].sort((a, b) => (num(a.sequence) ?? 0) - (num(b.sequence) ?? 0));
  const nameOf = (code: string, fallback: unknown) => {
    const r = route.find((s) => s.stationCode === code);
    return r?.stationName ? String(r.stationName) : titleCase(String(fallback ?? code));
  };
  const ref = (s: Raw | undefined): StationRef | null =>
    s?.code ? { code: String(s.code), name: nameOf(String(s.code), s.name) } : null;
  const changes: RunChanges = { diversion: null, newDestination: null, newSource: null, skipped: [] };
  const dropped: StationRef[] = [];
  const drop = (rs: Raw[]) => dropped.push(...rs.map((r) => ({ code: String(r.stationCode), name: String(r.stationName ?? r.stationCode) })));

  for (const e of Array.isArray(data.exceptions) ? data.exceptions : []) {
    if (e?.type === "DIVERTED" && e.diverted) {
      const from = ref(e.diverted.from);
      const to = ref(e.diverted.to);
      // RailRadar also lists stops lost to a partial cancellation here (even the new
      // destination), so keep only those between the two ends of the diversion.
      const lo = num(e.diverted.from?.sequence) ?? -Infinity;
      const hi = num(e.diverted.to?.sequence) ?? Infinity;
      const listed: Raw[] = Array.isArray(e.diverted.skippedStations) ? e.diverted.skippedStations : [];
      const inside = (s: Raw) => {
        const seq = num(s.scheduledSequence);
        return seq === null || (seq > lo && seq < hi);
      };
      const skipped = listed.filter((s) => s?.code && inside(s)).map((s) => ({ code: String(s.code), name: String(s.name ?? s.code) }));
      if (from && to) changes.diversion = { from, to, skipped };
    }
    const p = e?.type === "PARTIALLY_CANCELLED" ? e.partiallyCancelled : null;
    const station = ref(p?.newStation);
    const instead = ref(p?.originalStation);
    if (!p || !station || !instead) continue;
    const at = route.findIndex((s) => s.stationCode === station.code);
    if (p.changeType === "DESTINATION") {
      changes.newDestination = { station, instead };
      if (at >= 0) {
        drop(route.slice(at + 1));
        route = route.slice(0, at + 1);
      }
    } else if (p.changeType === "SOURCE") {
      changes.newSource = { station, instead };
      if (at >= 0) {
        drop(route.slice(0, at));
        route = route.slice(at);
      }
    }
  }

  drop(route.filter((s) => s.status === "cancelled"));
  route = route.filter((s) => s.status !== "cancelled");

  // Stops the run still serves are never "skipped".
  const seen = new Set<string>(route.map((s) => String(s.stationCode)));
  for (const s of [...(changes.diversion?.skipped ?? []), ...dropped]) {
    if (seen.has(s.code)) continue;
    seen.add(s.code);
    changes.skipped.push(s);
  }
  return { changes, route };
}

export function normalizeLive(raw: unknown): LiveStatus {
  const data = dataOf(raw);
  if (!data.trainNumber || !Array.isArray(data.route) || typeof data.startDate !== "string") {
    throw bad("missing train fields");
  }
  const { changes, route: served } = runChanges(data);
  const lastSeen = [...served]
    .filter((r) => r.provenance === "observed" && time(r.actualDeparture) !== null)
    .sort((a, b) => (num(a.distance) ?? 0) - (num(b.distance) ?? 0))
    .at(-1);
  const delayMinutes =
    num(data.delayMinutes) ?? num(lastSeen?.delayDeparture) ?? num(lastSeen?.delayArrival) ?? num(data.currentLocation?.delayMinutes) ?? 0;
  const route = served.map((r) => stop(r, delayMinutes)).sort((a, b) => a.distanceKm - b.distanceKm);
  let loc: Raw | null = data.currentLocation ?? null;
  let state = runState(data, lastSeen !== undefined);
  // When tracking is lost RailRadar can reset currentLocation to the origin. Never place
  // the train behind the furthest stop it was actually seen leaving.
  const seenKm = num(lastSeen?.distance);
  if (lastSeen && seenKm !== null && (state === "running" || state === "at_station") && (!loc || (num(loc.distanceFromOriginKm) ?? 0) < seenKm)) {
    loc = { stationCode: lastSeen.stationCode, stationName: lastSeen.stationName, distanceFromOriginKm: seenKm, distanceFromLastStationKm: 0, speedKmh: null };
    state = "running";
  }
  return {
    trainNumber: String(data.trainNumber),
    trainName: String(data.trainName ?? data.train?.name ?? ""),
    startDate: data.startDate.slice(0, 10),
    state,
    delayMinutes,
    lastUpdatedAt: time(data.lastUpdatedAt),
    current: loc
      ? {
          stationCode: String(loc.stationCode),
          stationName: String(loc.stationName ?? loc.stationCode),
          distanceFromOriginKm: num(loc.distanceFromOriginKm) ?? 0,
          distanceFromLastStationKm: num(loc.distanceFromLastStationKm) ?? 0,
          speedKmh: num(loc.speedKmh),
        }
      : null,
    route,
    changes,
  };
}

export function normalizeBoard(raw: unknown): StationBoard {
  const data = dataOf(raw);
  if (!data.station?.code || !Array.isArray(data.trains)) throw bad("missing board fields");
  return {
    stationCode: String(data.station.code),
    stationName: String(data.station.name ?? data.station.code),
    trains: data.trains
      .filter((t: Raw) => t?.train?.number && typeof t?.live?.startDate === "string")
      .map((t: Raw) => ({
        trainNumber: String(t.train.number),
        startDate: t.live.startDate.slice(0, 10),
        expectedArrival: time(t.live.expectedArrivalTime),
        type: String(t.live.type ?? ""),
      })),
  };
}
