import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config } from "../src/env";
import { formatStatus } from "../src/format/status";
import { messages } from "../src/format/messages";
import { handleIncoming } from "../src/handle";
import type { RailRadar } from "../src/railradar/client";
import { RailRadarError, type LiveStatus } from "../src/railradar/types";
import { countSubscriptions } from "../src/store";

const NOW = Date.parse("2026-12-13T06:00:00Z");
const OWNER = "919800000001"; // in ALERT_ALLOWLIST (vitest.config.ts)

const live: LiveStatus = {
  trainNumber: "12627", trainName: "Karnataka Express", startDate: "2026-12-13", state: "running",
  delayMinutes: 47, lastUpdatedAt: NOW - 60_000, current: null,
  route: [
    { stationCode: "SBC", stationName: "KSR Bengaluru", distanceKm: 0, isHalt: true, passed: true, scheduledArrival: null,
      scheduledDeparture: null, actualArrival: null, actualDeparture: null, expectedArrival: null, platform: null },
    { stationCode: "HUP", stationName: "Hindupur", distanceKm: 110, isHalt: true, passed: false, scheduledArrival: NOW + 3600_000,
      scheduledDeparture: null, actualArrival: null, actualDeparture: null, expectedArrival: NOW + 2 * 3600_000, platform: "2" },
  ],
};

function rr(over: Partial<RailRadar> = {}): RailRadar {
  return {
    getLive: async () => live,
    getBoard: async (s) => ({ stationCode: s, stationName: s, trains: [] }),
    ...over,
  };
}

let seq = 0;
const msg = (from: string, text: string | null, id = `wamid.${++seq}`) => ({ id, from, text, type: text === null ? "image" : "text", timestamp: NOW });
const run = (m: ReturnType<typeof msg>, r: RailRadar = rr()) => handleIncoming({ env, cfg: config(env), rr: r, now: NOW }, m);

describe("handleIncoming", () => {
  it("dedupes repeated message id", async () => {
    const m = msg("91u1", "12627");
    expect(await run(m)).toBe(formatStatus(live, { now: NOW, hint: true }));
    expect(await run(m)).toBeNull();
    const row = await env.DB.prepare("SELECT lookups FROM users WHERE phone = '91u1'").first<{ lookups: number }>();
    expect(row!.lookups).toBe(1);
  });

  it("status with station highlights it", async () => {
    expect(await run(msg("91u2", "12627 HUP"))).toBe(formatStatus(live, { station: "HUP", now: NOW }));
  });

  it("11th lookup in a day is refused", async () => {
    for (let i = 0; i < 10; i++) await run(msg("91u3", "12627"));
    expect(await run(msg("91u3", "12627"))).toBe("you've used your 10 lookups for today. try again after midnight.");
  });

  it("maps RailRadar errors to copy", async () => {
    const r = rr({ getLive: async () => { throw new RailRadarError("TRAIN_NOT_FOUND"); } });
    expect(await run(msg("91u4", "12345"), r)).toBe("couldn't find a train with number 12345. double check it?");
    const r2 = rr({ getLive: async () => { throw new RailRadarError("TRAIN_NOT_RUNNING"); } });
    expect(await run(msg("91u4", "12627 12-12"), r2)).toBe("12627 doesn't run on 12 dec.");
    const r3 = rr({ getBoard: async () => { throw new RailRadarError("STATION_NOT_FOUND"); } });
    expect(await run(msg("91u4", "12627 ZZZ"), r3)).toBe("no station with code zzz. codes look like sbc or kpd.");
  });

  it("station not on route", async () => {
    expect(await run(msg("91u5", "12627 MAS"))).toBe("12627 doesn't stop at mas. it runs ksr bengaluru to hindupur.");
  });

  it("unexpected error gives the unavailable line", async () => {
    const r = rr({ getLive: async () => { throw new Error("boom"); } });
    expect(await run(msg("91u6", "12627"), r)).toBe(messages.errors.UNAVAILABLE({}));
  });

  it("image or unknown text gives help", async () => {
    expect(await run(msg("91u7", null))).toBe(messages.help);
    expect(await run(msg("91u7", "hi"))).toBe(messages.help);
  });

  it("alert from a number not on the allowlist", async () => {
    expect(await run(msg("91stranger", "alert 12627 HUP"))).toBe("alerts aren't open yet, sorry.");
    expect(await countSubscriptions(env.DB, "91stranger")).toBe(0);
  });

  it("alert from the owner creates a subscription; 4th is refused; stop clears", async () => {
    expect(await run(msg(OWNER, "alert 12627 HUP"))).toBe(messages.alertStarted("12627", "HUP", 47));
    const row = await env.DB.prepare("SELECT * FROM subscriptions WHERE phone = ?").bind(OWNER).first<any>();
    expect(row).toMatchObject({ train: "12627", start_date: "2026-12-13", station: "HUP", last_alerted_delay: 30, expected_arrival: NOW + 2 * 3600_000 });
    expect(row.expires_at).toBe(NOW + 24 * 3600_000);
    expect(row).toMatchObject({ station_name: "Hindupur", platform: "2", arrival_notified: 0 });
    await run(msg(OWNER, "alert 12627 SBC"));
    await run(msg(OWNER, "alert 12627 XYZ".replace("XYZ", "HUP")));
    const both = rr({ getLive: async () => ({ ...live, route: [...live.route, { ...live.route[1], stationCode: "DMM", distanceKm: 200 }, { ...live.route[1], stationCode: "ATP", distanceKm: 300 }] }) });
    await run(msg(OWNER, "alert 12627 DMM"), both);
    expect(await run(msg(OWNER, "alert 12627 ATP"), both)).toBe("you already have 3 alerts. send stop to clear them.");
    expect(await run(msg(OWNER, "stop"))).toBe("stopped 3 alert(s).");
    expect(await run(msg(OWNER, "stop"))).toBe("you don't have any alerts on.");
  });

  it("repeating an alert does not duplicate it", async () => {
    await run(msg(OWNER, "alert 12627 HUP"));
    expect(await run(msg(OWNER, "alert 12627 HUP"))).toBe(messages.alertExists("12627", "HUP"));
    expect(await countSubscriptions(env.DB, OWNER)).toBe(1);
    await run(msg(OWNER, "stop"));
  });

  it("replying to an alert keeps it on without the help text", async () => {
    await run(msg(OWNER, "alert 12627 HUP"));
    expect(await run(msg(OWNER, "ok thanks"))).toBe(messages.alertsKept);
    expect(await run(msg(OWNER, null))).toBe(messages.alertsKept);
    expect(await run({ ...msg(OWNER, null), type: "reaction" })).toBeNull();
    await run(msg(OWNER, "stop"));
    expect(await run(msg(OWNER, "ok"))).toBe(messages.help);
  });

  it("alerts don't use the lookup count", async () => {
    await run(msg(OWNER, "alert 12627 HUP"));
    const row = await env.DB.prepare("SELECT lookups FROM users WHERE phone = ?").bind(OWNER).first<{ lookups: number }>();
    expect(row?.lookups ?? 0).toBe(0);
    await run(msg(OWNER, "stop"));
  });
});
