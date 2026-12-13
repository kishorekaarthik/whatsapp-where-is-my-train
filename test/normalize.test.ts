import { describe, expect, it } from "vitest";
import { normalizeBoard, normalizeLive } from "../src/railradar/normalize";
import { RailRadarError } from "../src/railradar/types";
import { rawAtStation, rawBoard, rawCancelled, rawCompleted, rawLive, rawNotStarted } from "./helpers";

describe("normalizeLive", () => {
  it("normalizes captured live response", () => {
    const l = normalizeLive(rawLive());
    expect(l.trainNumber).toBe("12627");
    expect(l.trainName).toBe("Karnataka Express");
    expect(l.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(l.state).toBe("running");
    expect(l.delayMinutes).toBe(34);
    expect(l.lastUpdatedAt).toBe(Date.parse("2026-12-13T21:03:18+05:30"));
    expect(l.route.length).toBeGreaterThan(10);
    const d = l.route.map((r) => r.distanceKm);
    expect([...d].sort((a, b) => a - b)).toEqual(d);
    expect(l.route.some((r) => r.passed)).toBe(true);
    expect(l.current).toEqual({
      stationCode: "ORH",
      stationName: "Oddarahalli",
      distanceFromOriginKm: 55.1,
      distanceFromLastStationKm: 0,
      speedKmh: 0,
    });
    for (const r of l.route)
      for (const k of ["scheduledArrival", "scheduledDeparture", "actualArrival", "actualDeparture", "expectedArrival"] as const)
        expect(r[k] === null || typeof r[k] === "number").toBe(true);
  });

  it("observed times are actual; predicted times are only expected", () => {
    const l = normalizeLive(rawLive());
    const orh = l.route.find((r) => r.stationCode === "ORH")!;
    expect(orh.passed).toBe(true);
    expect(orh.actualDeparture).toBe(Date.parse("2026-12-13T20:58:07+05:30"));
    const ndls = l.route.at(-1)!;
    expect(ndls.passed).toBe(false);
    expect(ndls.actualArrival).toBeNull();
    expect(ndls.expectedArrival).toBe(Date.parse("2026-12-15T11:07:00+05:30"));
  });

  it("upcoming stop without prediction gets scheduled + delay", () => {
    const l = normalizeLive(rawLive());
    const mkl = l.route.find((r) => r.stationCode === "MKL")!;
    expect(mkl.expectedArrival).toBe(Date.parse("2026-12-13T20:31:00+05:30") + 34 * 60000);
  });

  it("at station", () => expect(normalizeLive(rawAtStation()).state).toBe("at_station"));
  it("not started", () => {
    const l = normalizeLive(rawNotStarted());
    expect(l.state).toBe("not_started");
    expect(l.current).toBeNull();
  });
  it("completed (real)", () => expect(normalizeLive(rawCompleted()).state).toBe("completed"));
  it("cancelled", () => expect(normalizeLive(rawCancelled()).state).toBe("cancelled"));

  it("throws on garbage", () => {
    expect(() => normalizeLive({})).toThrow(RailRadarError);
    try {
      normalizeLive({});
    } catch (e) {
      expect((e as RailRadarError).code).toBe("UNAVAILABLE");
    }
  });
});

describe("normalizeBoard", () => {
  it("normalizes board", () => {
    const b = normalizeBoard(rawBoard());
    expect(b.stationCode).toBe("KPD");
    expect(b.stationName).toBe("Katpadi Jn");
    expect(b.trains.length).toBe(44);
    for (const t of b.trains) expect(t.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(b.trains[0]).toEqual({
      trainNumber: "12512",
      startDate: "2026-12-13",
      expectedArrival: Date.parse("2026-12-13T20:57:00+05:30"),
      type: "at-station",
    });
  });
  it("throws on garbage", () => expect(() => normalizeBoard({ data: {} })).toThrow(RailRadarError));
});
