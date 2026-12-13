import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { runAlertChecks } from "../src/alerts/check";
import { config } from "../src/env";
import { messages } from "../src/format/messages";
import type { RailRadar } from "../src/railradar/client";
import { RailRadarError, type LiveStatus } from "../src/railradar/types";
import { activeSubscriptions, addSubscription } from "../src/store";

const NOW = Date.parse("2026-12-13T06:00:00Z");
const MIN = 60_000;

function liveWith(over: { delay?: number; passed?: boolean; state?: LiveStatus["state"]; expected?: number } = {}): LiveStatus {
  return {
    trainNumber: "12627", trainName: "Karnataka Express", startDate: "2026-12-13", state: over.state ?? "running",
    delayMinutes: over.delay ?? 40, lastUpdatedAt: NOW, current: null,
    route: [
      { stationCode: "SBC", stationName: "KSR Bengaluru", distanceKm: 0, isHalt: true, passed: true, scheduledArrival: null,
        scheduledDeparture: null, actualArrival: null, actualDeparture: null, expectedArrival: null, platform: null },
      { stationCode: "HUP", stationName: "Hindupur", distanceKm: 110, isHalt: true, passed: over.passed ?? false,
        scheduledArrival: NOW + 60 * MIN, scheduledDeparture: null, actualArrival: null, actualDeparture: null,
        expectedArrival: over.expected ?? NOW + 100 * MIN, platform: "2" },
    ],
  };
}

function setup(liveOrErr: LiveStatus | RailRadarError) {
  const fetches: string[] = [];
  const sent: { to: string; body: string }[] = [];
  const rr: RailRadar = {
    async getLive(train, date) {
      fetches.push(`${train}:${date}`);
      if (liveOrErr instanceof RailRadarError) throw liveOrErr;
      return liveOrErr;
    },
    async getBoard() {
      throw new Error("not used");
    },
  };
  const go = (now = NOW) =>
    runAlertChecks({ env, cfg: config(env), rr, now, send: async (to, body) => void sent.push({ to, body }) });
  return { fetches, sent, go };
}

const base = { phone: "91a1", train: "12627", startDate: "2026-12-13", station: "HUP", lastAlertedDelay: 0,
  expectedArrival: NOW + 100 * MIN, lastCheckedAt: null as number | null, expiresAt: NOW + 20 * 60 * MIN,
  stationName: "Hindupur" as string | null, platform: "2" as string | null, arrivalNotified: false };

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM subscriptions").run();
});

describe("runAlertChecks", () => {
  it("station more than 3 h away: no fetch", async () => {
    await addSubscription(env.DB, { ...base, expectedArrival: NOW + 5 * 60 * MIN });
    const s = setup(liveWith());
    await s.go();
    expect(s.fetches).toEqual([]);
    expect(s.sent).toEqual([]);
  });

  it("within window and never checked: fetch, alert, update", async () => {
    await addSubscription(env.DB, base);
    const s = setup(liveWith({ delay: 40, expected: NOW + 110 * MIN }));
    await s.go();
    expect(s.fetches).toEqual(["12627:2026-12-13"]);
    expect(s.sent).toEqual([{ to: "91a1", body: messages.alertLate(liveWith({ delay: 40, expected: NOW + 110 * MIN }), "HUP", NOW) }]);
    const [sub] = await activeSubscriptions(env.DB, NOW);
    expect(sub).toMatchObject({ lastAlertedDelay: 30, lastCheckedAt: NOW, expectedArrival: NOW + 110 * MIN });
  });

  it("no message when delay hasn't crossed a new step", async () => {
    await addSubscription(env.DB, { ...base, lastAlertedDelay: 30 });
    const s = setup(liveWith({ delay: 45 }));
    await s.go();
    expect(s.fetches.length).toBe(1);
    expect(s.sent).toEqual([]);
  });

  it("respects the check interval", async () => {
    await addSubscription(env.DB, { ...base, lastCheckedAt: NOW - 10 * MIN });
    const s = setup(liveWith());
    await s.go();
    expect(s.fetches).toEqual([]);
    await s.go(NOW + 15 * MIN); // 25 min since last check: still waiting (interval 30)
    expect(s.fetches).toEqual([]);
    await s.go(NOW + 21 * MIN); // 31 min

    expect(s.fetches.length).toBe(1);
  });

  it("subscriptions on the same run share one fetch", async () => {
    await addSubscription(env.DB, base);
    await addSubscription(env.DB, { ...base, phone: "91a2" });
    const s = setup(liveWith({ delay: 35 }));
    await s.go();
    expect(s.fetches.length).toBe(1);
    expect(s.sent.map((x) => x.to).sort()).toEqual(["91a1", "91a2"]);
  });

  it("run passed the station: deleted, no message", async () => {
    await addSubscription(env.DB, base);
    const s = setup(liveWith({ passed: true, delay: 90 }));
    await s.go();
    expect(s.sent).toEqual([]);
    expect(await activeSubscriptions(env.DB, NOW)).toEqual([]);
  });

  it("cancelled: one message, then deleted", async () => {
    await addSubscription(env.DB, base);
    const s = setup(liveWith({ state: "cancelled" }));
    await s.go();
    expect(s.sent).toEqual([{ to: "91a1", body: messages.alertCancelled("12627") }]);
    expect(await activeSubscriptions(env.DB, NOW)).toEqual([]);
  });

  it("budget exhausted: no send, subscription kept, no throw", async () => {
    await addSubscription(env.DB, base);
    const s = setup(new RailRadarError("BUDGET_EXHAUSTED"));
    await s.go();
    expect(s.sent).toEqual([]);
    expect((await activeSubscriptions(env.DB, NOW)).length).toBe(1);
  });

  it("a failing send does not stop the others", async () => {
    await addSubscription(env.DB, base);
    await addSubscription(env.DB, { ...base, phone: "91a2" });
    const sent: string[] = [];
    const rr: RailRadar = { getLive: async () => liveWith({ delay: 35 }), getBoard: async () => { throw new Error(); } };
    await runAlertChecks({
      env, cfg: config(env), rr, now: NOW,
      send: async (to) => {
        if (to === "91a1") throw new Error("meta down");
        sent.push(to);
      },
    });
    expect(sent).toEqual(["91a2"]);
  });

  it("expired subscription is never checked and is cleaned up", async () => {
    await addSubscription(env.DB, { ...base, expiresAt: NOW - 1 });
    const s = setup(liveWith());
    await s.go();
    expect(s.fetches).toEqual([]);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM subscriptions").first<{ n: number }>();
    expect(n!.n).toBe(0);
  });
});

describe("alert budget over a full approach", () => {
  it("default config keeps checking until the train reaches the station", async () => {
    const arrival = NOW + 180 * MIN;
    await addSubscription(env.DB, { ...base, expectedArrival: arrival, lastCheckedAt: null });
    const cfg = config(env);
    let alertCalls = 0;
    let lastFetchAt = 0;
    const rr: RailRadar = {
      async getLive() {
        if (alertCalls >= cfg.alertDailyApiCap) throw new RailRadarError("BUDGET_EXHAUSTED");
        alertCalls++;
        return liveWith({ delay: 10, expected: arrival });
      },
      getBoard: async () => { throw new Error(); },
    };
    for (let t = NOW; t < arrival; t += 5 * MIN) {
      const before = alertCalls;
      await runAlertChecks({ env, cfg, rr, now: t, send: async () => {} });
      if (alertCalls > before) lastFetchAt = t;
    }
    expect(alertCalls).toBeLessThanOrEqual(cfg.alertDailyApiCap);
    expect(arrival - lastFetchAt).toBeLessThanOrEqual(35 * MIN);
  });
});

describe("about 10 min away", () => {
  it("sends once when the stored expected arrival is 10 min out, without fetching", async () => {
    await addSubscription(env.DB, { ...base, expectedArrival: NOW + 8 * MIN, lastCheckedAt: NOW - 5 * MIN });
    const s = setup(liveWith());
    await s.go();
    expect(s.fetches).toEqual([]);
    expect(s.sent).toEqual([{ to: "91a1", body: messages.alertApproach("12627", "Hindupur", "HUP", NOW + 8 * MIN, "2", NOW) }]);
    await s.go(NOW + 5 * MIN);
    expect(s.sent.length).toBe(1);
    const [sub] = await activeSubscriptions(env.DB, NOW);
    expect(sub.arrivalNotified).toBe(true);
  });

  it("not yet when more than 10 min away", async () => {
    await addSubscription(env.DB, { ...base, expectedArrival: NOW + 14 * MIN, lastCheckedAt: NOW - 5 * MIN });
    const s = setup(liveWith());
    await s.go();
    expect(s.sent).toEqual([]);
  });

  it("refreshes the prediction once about 40 min before arrival", async () => {
    await addSubscription(env.DB, { ...base, expectedArrival: NOW + 38 * MIN, lastCheckedAt: NOW - 20 * MIN });
    const s = setup(liveWith({ delay: 10, expected: NOW + 45 * MIN }));
    await s.go();
    expect(s.fetches.length).toBe(1);
    const [sub] = await activeSubscriptions(env.DB, NOW);
    expect(sub.expectedArrival).toBe(NOW + 45 * MIN);
    await s.go(NOW + 5 * MIN);
    expect(s.fetches.length).toBe(1); // no second refresh
  });

  it("uses fresh data when a check lands inside the last 10 min", async () => {
    await addSubscription(env.DB, { ...base, expectedArrival: NOW + 40 * MIN, lastCheckedAt: NOW - 31 * MIN });
    const s = setup(liveWith({ delay: 10, expected: NOW + 7 * MIN }));
    await s.go();
    expect(s.sent).toEqual([{ to: "91a1", body: messages.alertApproach("12627", "Hindupur", "HUP", NOW + 7 * MIN, "2", NOW) }]);
  });

  it("skips the message if the expected time has already passed", async () => {
    await addSubscription(env.DB, { ...base, expectedArrival: NOW - 5 * MIN, lastCheckedAt: NOW - 5 * MIN });
    const s = setup(liveWith());
    await s.go();
    expect(s.sent).toEqual([]);
  });

  it("delay alerts keep working alongside", async () => {
    await addSubscription(env.DB, { ...base, expectedArrival: NOW + 60 * MIN, lastCheckedAt: null });
    const s = setup(liveWith({ delay: 65, expected: NOW + 60 * MIN }));
    await s.go();
    expect(s.sent.map((x) => x.body)).toEqual([messages.alertLate(liveWith({ delay: 65, expected: NOW + 60 * MIN }), "HUP", NOW)]);
  });
});
