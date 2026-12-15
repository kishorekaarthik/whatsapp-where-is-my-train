import { describe, expect, it } from "vitest";
import { normalizeBoard, normalizeLive } from "../src/railradar/normalize";
import { RailRadarError } from "../src/railradar/types";
import { rawAtStation, rawBoard, rawCancelled, rawCompleted, rawDiverted, rawDivertedLost, rawLive, rawNotStarted } from "./helpers";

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

describe("normalizeLive: diversions and partial cancellation (real 16128 capture)", () => {
  const l = normalizeLive(rawDiverted());

  it("reads the diversion and its skipped stops", () => {
    expect(l.changes?.diversion).toEqual({
      from: { code: "VPT", name: "Virudunagar Jn" },
      to: { code: "TPJ", name: "Tiruchchirappalli Jn" },
      skipped: [
        { code: "MDU", name: "Madurai Jn" },
        { code: "SDN", name: "Sholavandan" },
        { code: "KQN", name: "Kodaikanal Road" },
        { code: "DG", name: "Dindigul Jn" },
        { code: "MPA", name: "Manaparai" },
      ],
    });
  });

  it("reads the new destination", () => {
    expect(l.changes?.newDestination).toEqual({ station: { code: "TBM", name: "Tambaram" }, instead: { code: "MS", name: "Chennai Egmore" } });
    expect(l.changes?.newSource).toBeNull();
  });

  it("route ends at the new destination and has no cancelled stops", () => {
    expect(l.route.at(-1)?.stationCode).toBe("TBM");
    for (const code of ["MS", "MSC", "MBM", "MDU"]) expect(l.route.some((r) => r.stationCode === code)).toBe(false);
  });

  it("lists every stop the run skips", () => {
    const codes = l.changes!.skipped.map((s) => s.code);
    expect(codes).toEqual(expect.arrayContaining(["MDU", "DG", "MS", "MSC", "MBM"]));
    expect(codes).not.toContain("TBM");
  });

  it("normal runs have no changes", () => {
    expect(normalizeLive(rawLive()).changes).toEqual({ diversion: null, newDestination: null, newSource: null, skipped: [] });
  });
});

describe("normalizeLive: 'cancelled' run that is only diverted (real 16128 14 dec capture)", () => {
  const l = normalizeLive(rawDivertedLost());

  it("is running, not cancelled", () => {
    expect(l.state).toBe("running");
    expect(l.changes?.newDestination?.station.code).toBe("TBM");
  });

  it("position is the last stop it was seen at, not the reset location", () => {
    expect(l.current).toEqual({
      stationCode: "NKK", stationName: "Narikkudi", distanceFromOriginKm: 607.6, distanceFromLastStationKm: 0, speedKmh: null,
    });
  });

  it("delay comes from the last sighting", () => {
    expect(l.delayMinutes).toBe(19);
  });

  it("stops it was seen leaving count as passed", () => {
    for (const code of ["APK", "TCH", "NKK"]) expect(l.route.find((r) => r.stationCode === code)?.passed).toBe(true);
    expect(l.route.find((r) => r.stationCode === "TBM")?.passed).toBe(false);
  });

  it("a really cancelled run stays cancelled", () => {
    expect(normalizeLive(rawCancelled()).state).toBe("cancelled");
    const raw = rawDivertedLost();
    raw.data.exceptions.push({ type: "CANCELLED", message: "This train service has been cancelled/discontinued." });
    expect(normalizeLive(raw).state).toBe("cancelled");
  });
});
