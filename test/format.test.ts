import { describe, expect, it } from "vitest";
import { formatStatus } from "../src/format/status";
import { messages } from "../src/format/messages";
import type { LiveStatus, RouteStop } from "../src/railradar/types";

const T = (iso: string) => Date.parse(`${iso}+05:30`);
const NOW = T("2026-12-13T07:00:00");

function st(code: string, name: string, km: number, extra: Partial<RouteStop> = {}): RouteStop {
  return {
    stationCode: code, stationName: name, distanceKm: km, isHalt: true, passed: false,
    scheduledArrival: null, scheduledDeparture: null, actualArrival: null, actualDeparture: null,
    expectedArrival: null, platform: null, ...extra,
  };
}

function running(over: Partial<LiveStatus> = {}): LiveStatus {
  return {
    trainNumber: "12627", trainName: "Karnataka Express", startDate: "2026-12-12",
    state: "running", delayMinutes: 25, lastUpdatedAt: NOW - 60_000,
    current: { stationCode: "AB", stationName: "Ambur", distanceFromOriginKm: 104.2, distanceFromLastStationKm: 4.2, speedKmh: 82 },
    route: [
      st("SBC", "Bengaluru", 0, { passed: true, scheduledDeparture: T("2026-12-12T23:45:00"), actualDeparture: T("2026-12-12T23:50:00") }),
      st("AB", "Ambur", 100, { passed: true, actualDeparture: NOW - 6 * 60_000, actualArrival: NOW - 8 * 60_000 }),
      st("VN", "Vaniyambadi", 116, {}),
      st("KPD", "Katpadi", 150, { scheduledArrival: T("2026-12-13T07:17:00"), expectedArrival: T("2026-12-13T07:42:00"), platform: "2" }),
      st("NZM", "Delhi", 2000, { scheduledArrival: T("2026-12-14T10:00:00") }),
    ],
    ...over,
  };
}

describe("formatStatus", () => {
  it("matches the spec example", () => {
    expect(formatStatus(running(), { station: "KPD", now: NOW })).toBe(
      [
        "12627 Karnataka Express",
        "Run started 12 Dec",
        "",
        "Passed Ambur (AB) 6 min ago, now 4.2 km past it",
        "11.8 km to Vaniyambadi (VN), moving at 82 km/h",
        "Running 25 min late",
        "",
        "Katpadi (KPD): expected 07:42, scheduled 07:17, PF 2",
        "",
        "Updated 1 min ago",
      ].join("\n"),
    );
  });

  it("no actual time fallback", () => {
    const l = running();
    l.route[1].actualDeparture = null;
    l.route[1].actualArrival = null;
    expect(formatStatus(l, { now: NOW })).toContain("Last passed Ambur (AB), now 4.2 km past it");
  });

  it("number-only reply suggests adding a station code", () => {
    const out = formatStatus(running(), { now: NOW, hint: true });
    expect(out.split("\n").at(-1)).toBe("Send 12627 with your station code (e.g. 12627 KPD) for the run coming to you.");
    expect(formatStatus(running(), { now: NOW })).not.toContain("station code");
  });

  it("no station line without station", () => {
    expect(formatStatus(running(), { now: NOW })).not.toContain("Katpadi");
  });

  it("speed unknown", () => {
    const l = running();
    l.current!.speedKmh = null;
    expect(formatStatus(l, { now: NOW }).split("\n")).toContain("11.8 km to Vaniyambadi (VN)");
  });

  it("zero distance and zero speed are left out", () => {
    const l = running();
    l.current = { ...l.current!, distanceFromOriginKm: 100, distanceFromLastStationKm: 0, speedKmh: 0 };
    const lines = formatStatus(l, { now: NOW }).split("\n");
    expect(lines).toContain("Passed Ambur (AB) 6 min ago");
    expect(lines).toContain("16.0 km to Vaniyambadi (VN)");
  });

  it("position works when distanceFromOriginKm is the station's km", () => {
    const l = running();
    l.current!.distanceFromOriginKm = 100;
    expect(formatStatus(l, { now: NOW })).toContain("11.8 km to Vaniyambadi (VN)");
  });

  it("on time", () => {
    expect(formatStatus(running({ delayMinutes: 0 }), { now: NOW })).toContain("\nRunning on time\n");
    expect(formatStatus(running({ delayMinutes: -3 }), { now: NOW })).toContain("\nRunning on time\n");
  });

  it("at station", () => {
    const l = running({ state: "at_station" });
    l.route[1].passed = false;
    l.route[1].platform = "1";
    l.current!.distanceFromLastStationKm = 0;
    l.current!.distanceFromOriginKm = 100;
    const lines = formatStatus(l, { now: NOW }).split("\n");
    expect(lines).toContain("At Ambur (AB), PF 1");
    expect(lines).toContain("Running 25 min late");
  });

  it("not started", () => {
    const l = running({ state: "not_started", current: null });
    expect(formatStatus(l, { now: NOW }).split("\n")).toContain("Not started yet. Departs Bengaluru (SBC) at 23:45");
  });

  it("completed", () => {
    const l = running({ state: "completed" });
    l.route[4].actualArrival = T("2026-12-14T10:05:00");
    l.route[4].passed = true;
    expect(formatStatus(l, { now: NOW }).split("\n")).toContain("Reached Delhi (NZM) at 10:05");
  });

  it("completed run has no Updated line", () => {
    const l = running({ state: "completed", lastUpdatedAt: NOW - 500 * 3600_000 });
    expect(formatStatus(l, { now: NOW })).not.toContain("Updated");
  });

  it("cancelled", () => {
    const out = formatStatus(running({ state: "cancelled" }), { station: "KPD", now: NOW });
    expect(out.split("\n")).toContain("This run is cancelled");
    expect(out).not.toContain("Katpadi");
  });

  it("user station already passed", () => {
    const l = running();
    l.route[3] = { ...l.route[3], passed: true, actualDeparture: T("2026-12-13T07:44:00") };
    expect(formatStatus(l, { station: "KPD", now: NOW }).split("\n")).toContain("Katpadi (KPD): departed 07:44");
  });

  it("shows stale age in hours", () => {
    expect(formatStatus(running({ lastUpdatedAt: NOW - 3 * 3600_000 - 60_000 }), { now: NOW })).toMatch(/Updated 3 h ago$/);
    expect(formatStatus(running({ lastUpdatedAt: NOW - 20_000 }), { now: NOW })).toMatch(/Updated just now$/);
  });

  it("no emoji anywhere", () => {
    const outs = [
      formatStatus(running(), { station: "KPD", now: NOW }),
      messages.help,
      ...Object.values(messages.errors).map((f) =>
        f({ train: "12627", station: "KPD", date: "2026-12-12", from: "A", to: "B", n: 10, max: 3 }),
      ),
      messages.alertStarted("12627", "KPD", 25),
      messages.alertLate(running(), "KPD", NOW),
      messages.alertCancelled("12627"),
      messages.alertsStopped(1),
      messages.alertsStopped(0),
      messages.alertExists("12627", "KPD"),
      messages.alertsKept,
      messages.errors.QUOTA_EXHAUSTED({}),
    ];
    for (const o of outs) expect(o).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("messages", () => {
  const ctx = { train: "12627", station: "KPD", date: "2026-12-12", from: "KSR Bengaluru", to: "New Delhi", n: 10, max: 3 };
  it("error copy", () => {
    expect(messages.errors.TRAIN_NOT_FOUND(ctx)).toBe("No train found with number 12627.");
    expect(messages.errors.STATION_NOT_FOUND(ctx)).toBe("No station found with code KPD.");
    expect(messages.errors.TRAIN_NOT_RUNNING(ctx)).toBe("12627 does not run on 12 Dec.");
    expect(messages.errors.RATE_LIMITED(ctx)).toBe("Train data is unavailable right now. Try again in a few minutes.");
    expect(messages.errors.UNAVAILABLE(ctx)).toBe("Train data is unavailable right now. Try again in a few minutes.");
    expect(messages.errors.BUDGET_EXHAUSTED(ctx)).toBe("Daily lookup limit reached. Try again after midnight.");
    expect(messages.errors.USER_LIMIT(ctx)).toBe("You have used today's 10 lookups. Try again after midnight.");
    expect(messages.errors.STATION_NOT_ON_ROUTE(ctx)).toBe("12627 does not stop at KPD. It runs KSR Bengaluru to New Delhi.");
    expect(messages.errors.NEXT_RUN_NOT_FOUND(ctx)).toBe(
      "Could not find the next run to KPD. Send 12627 KPD dd-mm with the start date.",
    );
    expect(messages.errors.ALERTS_UNAVAILABLE(ctx)).toBe("Alerts are not available yet.");
    expect(messages.errors.TOO_MANY_ALERTS(ctx)).toBe("You already have 3 alerts. Send stop to clear them.");
  });
  it("alert copy", () => {
    expect(messages.alertStarted("12627", "KPD", 25)).toBe(
      "Alert set for 12627 at KPD. Currently 25 min late. You will get a message if the delay grows. Alerts end 24 h after your last message.",
    );
    expect(messages.alertStarted("12627", "KPD", 0)).toContain("Currently on time.");
    expect(messages.alertLate(running({ delayMinutes: 40 }), "KPD", NOW)).toBe(
      "12627 is now running 40 min late\n\nKatpadi (KPD): expected 07:42, scheduled 07:17, PF 2\n\nReply anything to keep alerts on.",
    );
    expect(messages.alertCancelled("12627")).toBe("12627 has been cancelled for this run. Alert removed.");
    expect(messages.alertsStopped(2)).toBe("Stopped 2 alert(s).");
    expect(messages.alertsStopped(0)).toBe("You have no active alerts.");
  });
  it("help mentions source and disclaimer", () => {
    expect(messages.help).toContain("Not affiliated with Indian Railways.");
  });
});
