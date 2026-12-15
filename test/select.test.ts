import { describe, expect, it } from "vitest";
import type { RailRadar } from "../src/railradar/client";
import { RailRadarError, type BoardEntry, type LiveStatus, type RouteStop } from "../src/railradar/types";
import { SelectError, selectRun } from "../src/runs/select";

const stop = (code: string, km: number, passed = false): RouteStop => ({
  stationCode: code, stationName: `${code} Jn`, distanceKm: km, isHalt: true, passed,
  scheduledArrival: null, scheduledDeparture: null, actualArrival: null, actualDeparture: null, expectedArrival: null, platform: null,
});

const live = (startDate: string, kpdPassed = false, state: LiveStatus["state"] = "running"): LiveStatus => ({
  trainNumber: "12627", trainName: "Test Exp", startDate, state, delayMinutes: 0, lastUpdatedAt: null, current: null,
  route: [stop("SBC", 0, true), stop("KPD", 100, kpdPassed), stop("NDLS", 2000)],
});

function fake(opts: {
  board?: BoardEntry[] | RailRadarError;
  live?: Record<string, LiveStatus | RailRadarError>; // key: date or "auto"
}) {
  const calls: string[] = [];
  const rr: RailRadar = {
    async getBoard(station) {
      calls.push(`board:${station}`);
      if (opts.board instanceof RailRadarError) throw opts.board;
      return { stationCode: station, stationName: station, trains: opts.board ?? [] };
    },
    async getLive(train, date) {
      calls.push(`live:${train}:${date ?? "auto"}`);
      const v = opts.live?.[date ?? "auto"];
      if (!v) throw new RailRadarError("TRAIN_NOT_RUNNING");
      if (v instanceof RailRadarError) throw v;
      return v;
    },
  };
  return { rr, calls };
}

const entry = (startDate: string, expectedArrival: number | null, type = "upcoming", trainNumber = "12627"): BoardEntry => ({
  trainNumber, startDate, expectedArrival, type,
});

async function selErr(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as SelectError;
  }
  throw new Error("expected rejection");
}

describe("selectRun", () => {
  it("with a date: exactly that run", async () => {
    const f = fake({ live: { "2026-12-12": live("2026-12-12") } });
    const r = await selectRun(f.rr, { train: "12627", date: "2026-12-12" });
    expect(r.startDate).toBe("2026-12-12");
    expect(f.calls).toEqual(["live:12627:2026-12-12"]);
  });

  it("train only: auto-detected run", async () => {
    const f = fake({ live: { auto: live("2026-12-13") } });
    await selectRun(f.rr, { train: "12627" });
    expect(f.calls).toEqual(["live:12627:auto"]);
  });

  it("station on the board picks the run heading there (23:45 example)", async () => {
    // Run of the 12th is coming to KPD at 07:00 on the 13th; the 13th's run starts tonight.
    const f = fake({
      board: [entry("2026-12-12", 1000, "upcoming"), entry("2026-12-11", 500, "departed"), entry("2026-12-13", null, "not-started", "99999")],
      live: { "2026-12-12": live("2026-12-12"), "2026-12-13": live("2026-12-13") },
    });
    const r = await selectRun(f.rr, { train: "12627", station: "KPD" });
    expect(r.startDate).toBe("2026-12-12");
    expect(f.calls).toEqual(["board:KPD", "live:12627:2026-12-12"]);
  });

  it("several board entries: earliest non-null expected arrival", async () => {
    const f = fake({
      board: [entry("2026-12-13", 2000), entry("2026-12-12", null), entry("2026-12-11", 1500)],
      live: { "2026-12-11": live("2026-12-11") },
    });
    expect((await selectRun(f.rr, { train: "12627", station: "KPD" })).startDate).toBe("2026-12-11");
  });

  it("not on the board: falls back to auto run if it has not passed the station", async () => {
    const f = fake({ board: [], live: { auto: live("2026-12-13") } });
    expect((await selectRun(f.rr, { train: "12627", station: "KPD" })).startDate).toBe("2026-12-13");
    expect(f.calls).toEqual(["board:KPD", "live:12627:auto"]);
  });

  it("fallback run already passed the station: tries next day's run", async () => {
    const f = fake({ board: [], live: { auto: live("2026-12-12", true), "2026-12-13": live("2026-12-13") } });
    expect((await selectRun(f.rr, { train: "12627", station: "KPD" })).startDate).toBe("2026-12-13");
  });

  it("fallback completed run: tries next day's run", async () => {
    const f = fake({ board: [], live: { auto: live("2026-12-12", false, "completed"), "2026-12-13": live("2026-12-13") } });
    expect((await selectRun(f.rr, { train: "12627", station: "KPD" })).startDate).toBe("2026-12-13");
  });

  it("next day not running: NEXT_RUN_NOT_FOUND", async () => {
    const f = fake({ board: [], live: { auto: live("2026-12-12", true) } });
    const e = await selErr(selectRun(f.rr, { train: "12627", station: "KPD" }));
    expect(e).toBeInstanceOf(SelectError);
    expect(e.code).toBe("NEXT_RUN_NOT_FOUND");
  });

  it("station not in route: STATION_NOT_ON_ROUTE with endpoints", async () => {
    const f = fake({ board: [], live: { auto: live("2026-12-13") } });
    const e = await selErr(selectRun(f.rr, { train: "12627", station: "MAS" }));
    expect(e.code).toBe("STATION_NOT_ON_ROUTE");
    expect(e.from).toBe("SBC Jn");
    expect(e.to).toBe("NDLS Jn");
  });

  it("unknown station propagates STATION_NOT_FOUND", async () => {
    const f = fake({ board: new RailRadarError("STATION_NOT_FOUND") });
    const e = await selErr(selectRun(f.rr, { train: "12627", station: "ZZZZ" }));
    expect((e as unknown as RailRadarError).code).toBe("STATION_NOT_FOUND");
  });
});

describe("skipped stops", () => {
  const skippedRun = (): LiveStatus => ({
    ...live("2026-12-13"),
    changes: {
      diversion: { from: { code: "SBC", name: "SBC Jn" }, to: { code: "NDLS", name: "NDLS Jn" }, skipped: [{ code: "MDU", name: "Madurai Jn" }] },
      newDestination: { station: { code: "NDLS", name: "New Delhi" }, instead: { code: "NZM", name: "Hazrat Nizamuddin" } },
      newSource: null,
      skipped: [{ code: "MDU", name: "Madurai Jn" }, { code: "NZM", name: "Hazrat Nizamuddin" }],
    },
  });

  it("a stop skipped by a diversion says so", async () => {
    const { rr } = fake({ live: { auto: skippedRun() } });
    const e = await selectRun(rr, { train: "12627", station: "MDU" }).catch((x) => x);
    expect(e).toBeInstanceOf(SelectError);
    expect(e).toMatchObject({ code: "STATION_SKIPPED", stationName: "Madurai Jn", endsAt: undefined });
  });

  it("a stop cut off by a short run names the new end", async () => {
    const { rr } = fake({ live: { auto: skippedRun() } });
    const e = await selectRun(rr, { train: "12627", station: "NZM" }).catch((x) => x);
    expect(e).toMatchObject({ code: "STATION_SKIPPED", stationName: "Hazrat Nizamuddin", endsAt: "New Delhi (NDLS)" });
  });

  it("a stop cut off by a late start names the new start", async () => {
    const run = skippedRun();
    run.changes = { ...run.changes!, newDestination: null, newSource: { station: { code: "KPD", name: "Katpadi" }, instead: { code: "SBC", name: "KSR Bengaluru" } },
      skipped: [{ code: "BNC", name: "Bengaluru Cant" }] };
    const { rr } = fake({ live: { auto: run } });
    const e = await selectRun(rr, { train: "12627", station: "BNC" }).catch((x) => x);
    expect(e).toMatchObject({ code: "STATION_SKIPPED", stationName: "Bengaluru Cant", startsAt: "Katpadi (KPD)", endsAt: undefined });
  });
});
