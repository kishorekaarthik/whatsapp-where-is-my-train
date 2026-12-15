import { describe, expect, it } from "vitest";
import { formatStatus, journeyBar, lateLine } from "../src/format/status";
import { messages } from "../src/format/messages";
import type { LiveStatus, RouteStop } from "../src/railradar/types";
import { normalizeLive } from "../src/railradar/normalize";
import { DIVERTED_FETCHED_AT, DIVERTED_LOST_FETCHED_AT, rawDiverted, rawDivertedLost } from "./helpers";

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
      st("SBC", "KSR Bengaluru", 0, { passed: true, scheduledDeparture: T("2026-12-12T23:45:00"), actualDeparture: T("2026-12-12T23:50:00"), platform: "2" }),
      st("AB", "Ambur", 100, { passed: true, actualDeparture: NOW - 6 * 60_000, actualArrival: NOW - 8 * 60_000 }),
      st("VN", "Vaniyambadi", 116, {}),
      st("KPD", "Katpadi", 150, { scheduledArrival: T("2026-12-13T07:17:00"), expectedArrival: T("2026-12-13T07:42:00"), platform: "2" }),
      st("NZM", "Hazrat Nizamuddin", 2000, { scheduledArrival: T("2026-12-14T10:00:00") }),
    ],
    ...over,
  };
}

const lines = (s: string) => s.split("\n");

describe("journeyBar", () => {
  it("is 25 characters between the codes", () => {
    expect(journeyBar("sbc", "nzm", 0)).toBe("sbc ●──────────────────────── nzm");
    expect(journeyBar("sbc", "nzm", 1)).toBe("sbc ━━━━━━━━━━━━━━━━━━━━━━━━● nzm");
    expect(journeyBar("sbc", "nzm", 0.5)).toBe("sbc ━━━━━━━━━━━━●──────────── nzm");
  });
  it("clamps out-of-range progress", () => {
    expect(journeyBar("a", "b", -1)).toBe(journeyBar("a", "b", 0));
    expect(journeyBar("a", "b", 7)).toBe(journeyBar("a", "b", 1));
  });
});

describe("lateLine", () => {
  it("plain under 90 min", () => {
    expect(lateLine(0, "12627", "2026-12-12")).toBe("running on time, nice");
    expect(lateLine(-4, "12627", "2026-12-12")).toBe("running on time, nice");
    expect(lateLine(2, "12627", "2026-12-12")).toBe("running 2 min late");
    expect(lateLine(45, "12627", "2026-12-12")).toBe("running 45 min late");
    expect(lateLine(80, "12627", "2026-12-12")).toBe("running 1 h 20 min late");
    expect(lateLine(60, "12627", "2026-12-12")).toBe("running 1 h late");
  });
  it("adds one short line from 90 min, stable for the same run", () => {
    const a = lateLine(135, "12627", "2026-12-12");
    expect(a).toMatch(/^running 2 h 15 min late\. [a-z].*\.$/);
    expect(lateLine(140, "12627", "2026-12-12").split(". ").slice(1)).toEqual(a.split(". ").slice(1));
  });
});

describe("formatStatus", () => {
  it("running, with your station", () => {
    expect(formatStatus(running(), { station: "KPD", now: NOW })).toBe(
      [
        "12627 karnataka express · started 12 dec",
        "",
        "sbc ━●─────────────────────── nzm",
        "104 of 2000 km done",
        "",
        "just passed ambur (ab), 6 min ago, now 4.2 km past it",
        "11.8 km to vaniyambadi (vn), doing 82 km/h",
        "running 25 min late",
        "",
        "your stop, katpadi (kpd): around 07:42 instead of 07:17, pf 2",
        "",
        "updated a minute ago",
      ].join("\n"),
    );
  });

  it("whole numbers above 10 km", () => {
    const l = running();
    l.route[2].distanceKm = 130;
    expect(lines(formatStatus(l, { now: NOW }))).toContain("26 km to vaniyambadi (vn), doing 82 km/h");
  });

  it("no actual time: last passed", () => {
    const l = running();
    l.route[1].actualDeparture = null;
    l.route[1].actualArrival = null;
    expect(lines(formatStatus(l, { now: NOW }))).toContain("last passed ambur (ab), now 4.2 km past it");
  });

  it("zero distance and zero speed are left out", () => {
    const l = running();
    l.current = { ...l.current!, distanceFromOriginKm: 100, distanceFromLastStationKm: 0, speedKmh: 0 };
    const out = lines(formatStatus(l, { now: NOW }));
    expect(out).toContain("just passed ambur (ab), 6 min ago");
    expect(out).toContain("16 km to vaniyambadi (vn)");
  });

  it("very late gets one short line", () => {
    const out = formatStatus(running({ delayMinutes: 135 }), { now: NOW });
    expect(out).toMatch(/\nrunning 2 h 15 min late\. [a-z].*\.\n/);
  });

  it("standing at a station", () => {
    const l = running({ state: "at_station" });
    l.route[1].passed = false;
    l.route[1].platform = "3";
    l.current = { ...l.current!, distanceFromOriginKm: 100, distanceFromLastStationKm: 0 };
    const out = lines(formatStatus(l, { now: NOW }));
    expect(out).toContain("standing at ambur (ab) right now, pf 3");
    expect(out).toContain("running 25 min late");
  });

  it("not started: source platform, starts label, empty bar", () => {
    const out = lines(formatStatus(running({ state: "not_started", current: null, delayMinutes: 0 }), { now: NOW }));
    expect(out[0]).toBe("12627 karnataka express · starts 12 dec");
    expect(out).toContain("sbc ●──────────────────────── nzm");
    expect(out).toContain("hasn't left yet");
    expect(out).toContain("leaves ksr bengaluru (sbc) at 23:45 from pf 2");
    expect(out).toContain("nothing's moved so far, looks on time");
  });

  it("not started but expected late", () => {
    const out = lines(formatStatus(running({ state: "not_started", current: null, delayMinutes: 20 }), { now: NOW }));
    expect(out).toContain("looks like it'll leave about 20 min late");
  });

  it("not started without a known platform", () => {
    const l = running({ state: "not_started", current: null });
    l.route[0].platform = null;
    expect(lines(formatStatus(l, { now: NOW }))).toContain("leaves ksr bengaluru (sbc) at 23:45");
  });

  it("completed", () => {
    const l = running({ state: "completed" });
    l.route[4] = { ...l.route[4], passed: true, actualArrival: T("2026-12-14T10:05:00") };
    const out = formatStatus(l, { now: NOW });
    expect(lines(out)).toContain("sbc ━━━━━━━━━━━━━━━━━━━━━━━━● nzm");
    expect(lines(out)).toContain("reached hazrat nizamuddin (nzm) at 10:05. all done.");
    expect(out).not.toContain("updated");
  });

  it("cancelled", () => {
    const out = formatStatus(running({ state: "cancelled" }), { station: "KPD", now: NOW });
    expect(lines(out)[0]).toBe("12627 karnataka express · 12 dec");
    expect(lines(out)).toContain("this run's cancelled. sorry, check other trains or another date.");
    expect(out).not.toContain("katpadi");
    expect(out).not.toContain("━");
  });

  it("your station already passed", () => {
    const l = running();
    l.route[3] = { ...l.route[3], passed: true, actualDeparture: T("2026-12-13T07:44:00") };
    expect(lines(formatStatus(l, { station: "KPD", now: NOW }))).toContain("your stop, katpadi (kpd): already left at 07:44");
  });

  it("your station on time", () => {
    const l = running();
    l.route[3].expectedArrival = l.route[3].scheduledArrival;
    expect(lines(formatStatus(l, { station: "KPD", now: NOW }))).toContain("your stop, katpadi (kpd): on time at 07:17, pf 2");
  });

  it("updated age wording", () => {
    expect(formatStatus(running({ lastUpdatedAt: NOW - 20_000 }), { now: NOW })).toMatch(/updated just now$/);
    expect(formatStatus(running({ lastUpdatedAt: NOW - 7 * 60_000 }), { now: NOW })).toMatch(/updated 7 min ago$/);
  });

  it("number-only hint", () => {
    expect(lines(formatStatus(running(), { now: NOW, hint: true })).at(-1)).toBe(
      "send 12627 with your station code (like 12627 kpd) to get the run coming to you",
    );
    expect(formatStatus(running(), { now: NOW })).not.toContain("station code");
  });
});

describe("diversions, short runs and old data", () => {
  it("real diverted 16128: diversion and new end, bar ends at tbm, old data said plainly", () => {
    const out = formatStatus(normalizeLive(rawDiverted()), { now: DIVERTED_FETCHED_AT });
    const l = lines(out);
    expect(l[2]).toMatch(/^guv [━●─]{25} tbm$/);
    expect(l).toContain("diverted between virudunagar jn (vpt) and tiruchchirappalli jn (tpj) this run. skips madurai jn, sholavandan and 3 more");
    expect(l).toContain("ends at tambaram (tbm) this run, not chennai egmore (ms)");
    expect(l.at(-1)).toBe("no live update since 13:33 (47 min). railradar hasn't seen it since.");
    expect(out).not.toContain("updated");
  });

  it("real 16128 14 dec run that railradar called cancelled", () => {
    const out = formatStatus(normalizeLive(rawDivertedLost()), { station: "TBM", now: DIVERTED_LOST_FETCHED_AT });
    const l = lines(out);
    expect(l[0]).toBe("16128 chennai egmore guv chennai exp · started 14 dec");
    expect(out).not.toContain("cancelled.");
    expect(l).toContain("ends at tambaram (tbm) this run, not chennai egmore (ms)");
    expect(l).toContain("last passed narikkudi (nkk) at 11:51");
    expect(l).toContain("running 19 min late");
    expect(l.find((x) => x.startsWith("your stop, tambaram (tbm):"))).toBeDefined();
    expect(l.at(-1)).toBe("no live update since 12:38 (4 h 46 min). railradar hasn't seen it since.");
  });

  it("names every skipped stop when there are two or fewer", () => {
    const l = running();
    l.changes = {
      diversion: { from: { code: "AB", name: "Ambur" }, to: { code: "KPD", name: "Katpadi" }, skipped: [{ code: "VN", name: "Vaniyambadi" }] },
      newDestination: null, newSource: null, skipped: [{ code: "VN", name: "Vaniyambadi" }],
    };
    expect(lines(formatStatus(l, { now: NOW }))).toContain("diverted between ambur (ab) and katpadi (kpd) this run. skips vaniyambadi");
  });

  it("new source", () => {
    const l = running();
    l.changes = { diversion: null, newDestination: null, newSource: { station: { code: "AB", name: "Ambur" }, instead: { code: "SBC", name: "KSR Bengaluru" } }, skipped: [] };
    expect(lines(formatStatus(l, { now: NOW }))).toContain("starts from ambur (ab) this run, not ksr bengaluru (sbc)");
  });

  it("data 20 min old or newer keeps the updated line", () => {
    expect(formatStatus(running({ lastUpdatedAt: NOW - 19 * 60_000 }), { now: NOW })).toMatch(/updated 19 min ago$/);
    expect(formatStatus(running({ lastUpdatedAt: NOW - 20 * 60_000 }), { now: NOW })).toMatch(
      /no live update since 06:40 \(20 min\)\. railradar hasn't seen it since\.$/,
    );
    expect(formatStatus(running({ lastUpdatedAt: NOW - 75 * 60_000 }), { now: NOW })).toMatch(/\(1 h 15 min\)/);
  });

  it("old data note only while the train is moving", () => {
    const out = formatStatus(running({ state: "not_started", current: null, lastUpdatedAt: NOW - 90 * 60_000 }), { now: NOW });
    expect(out).not.toContain("no live update");
  });
});

describe("messages", () => {
  const ctx = { train: "12627", station: "KPD", date: "2026-12-12", from: "KSR Bengaluru", to: "New Delhi", n: 10, max: 3 };
  it("error copy", () => {
    expect(messages.errors.TRAIN_NOT_FOUND(ctx)).toBe("couldn't find a train with number 12627. double check it?");
    expect(messages.errors.STATION_NOT_FOUND(ctx)).toBe("no station with code kpd. codes look like sbc or kpd.");
    expect(messages.errors.TRAIN_NOT_RUNNING(ctx)).toBe("12627 doesn't run on 12 dec.");
    expect(messages.errors.RATE_LIMITED(ctx)).toBe("can't reach the train data right now. try again in a few minutes.");
    expect(messages.errors.UNAVAILABLE(ctx)).toBe("can't reach the train data right now. try again in a few minutes.");
    expect(messages.errors.QUOTA_EXHAUSTED(ctx)).toBe("the bot's used up its train data for the month. try again later.");
    expect(messages.errors.BUDGET_EXHAUSTED(ctx)).toBe("the bot's hit its daily limit. try again after midnight.");
    expect(messages.errors.USER_LIMIT(ctx)).toBe("you've used your 10 lookups for today. try again after midnight.");
    expect(messages.errors.STATION_NOT_ON_ROUTE(ctx)).toBe("12627 doesn't stop at kpd. it runs ksr bengaluru to new delhi.");
    expect(messages.errors.NEXT_RUN_NOT_FOUND(ctx)).toBe("couldn't find the next run to kpd. send 12627 kpd dd-mm with the start date.");
    expect(messages.errors.ALERTS_UNAVAILABLE(ctx)).toBe("alerts aren't open yet, sorry.");
    expect(messages.errors.STATION_SKIPPED({ train: "16128", station: "MDU", stationName: "Madurai Jn" })).toBe(
      "16128 skips madurai jn (mdu) this run, it's been diverted.",
    );
    expect(messages.errors.STATION_SKIPPED({ train: "16128", station: "MS", stationName: "Chennai Egmore", endsAt: "Tambaram (TBM)" })).toBe(
      "16128 skips chennai egmore (ms) this run, it ends at tambaram (tbm) instead.",
    );
    expect(messages.errors.STATION_SKIPPED({ train: "16128", station: "GUV", stationName: "Guruvayur", startsAt: "Thrissur (TCR)" })).toBe(
      "16128 skips guruvayur (guv) this run, it starts from thrissur (tcr) instead.",
    );
    expect(messages.errors.TOO_MANY_ALERTS(ctx)).toBe("you already have 3 alerts. send stop to clear them.");
  });
  it("alert copy", () => {
    expect(messages.alertStarted("12627", "KPD", 25)).toBe(
      "alert set for 12627 at kpd. it's running 25 min late right now. i'll ping you when it's about 10 min away, and if it gets later. alerts stop 24 h after your last message.",
    );
    expect(messages.alertApproach("12627", "Hindupur", "HUP", NOW + 8 * 60_000, "2", NOW)).toBe(
      "12627 is about 8 min from hindupur (hup)\n\nexpected 07:08, pf 2. time to head to the platform.",
    );
    expect(messages.alertApproach("12627", null, "HUP", NOW + 30_000, null, NOW)).toBe(
      "12627 is about 1 min from hup\n\nexpected 07:00. time to head to the platform.",
    );
    expect(messages.alertStarted("12627", "KPD", 0)).toContain("it's on time right now.");
    expect(messages.alertLate(running({ delayMinutes: 65 }), "KPD", NOW)).toBe(
      "heads up, 12627 is now 1 h 5 min late\n\nyour stop, katpadi (kpd): around 07:42 instead of 07:17, pf 2\n\nreply anything to keep alerts on",
    );
    expect(messages.alertExists("12627", "KPD")).toBe("you already have an alert for 12627 at kpd.");
    expect(messages.alertsKept).toBe("cool, alerts stay on. send stop to cancel them.");
    expect(messages.alertCancelled("12627")).toBe("12627 got cancelled for this run. removed your alert.");
    expect(messages.alertsStopped(2)).toBe("stopped 2 alert(s).");
    expect(messages.alertsStopped(0)).toBe("you don't have any alerts on.");
  });
  it("help mentions source and disclaimer", () => {
    expect(messages.help).toContain("not affiliated with indian railways");
  });
});

describe("tone", () => {
  it("every reply is lowercase with no emoji", () => {
    const ctx = { train: "12627", station: "KPD", date: "2026-12-12", from: "KSR Bengaluru", to: "New Delhi", n: 10, max: 3 };
    const variants: LiveStatus[] = [
      normalizeLive(rawDiverted()), running(), running({ delayMinutes: 200 }), running({ state: "at_station" }), running({ state: "not_started", current: null }),
      running({ state: "completed" }), running({ state: "cancelled" }),
    ];
    const outs = [
      ...variants.map((v) => formatStatus(v, { station: "KPD", now: NOW, hint: true })),
      messages.help,
      ...Object.values(messages.errors).map((f) => f(ctx)),
      messages.alertStarted("12627", "KPD", 25), messages.alertLate(running(), "KPD", NOW), messages.alertExists("12627", "KPD"),
      messages.alertsKept, messages.alertCancelled("12627"), messages.alertApproach("12627", "Hindupur", "HUP", NOW + 9 * 60_000, "2", NOW), messages.alertsStopped(1), messages.alertsStopped(0),
    ];
    for (let delay = 90; delay < 600; delay += 7) outs.push(lateLine(delay, String(10000 + delay), "2026-12-12"));
    for (const o of outs) {
      expect(o).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(o).not.toMatch(/[A-Z]/);
    }
  });
});
