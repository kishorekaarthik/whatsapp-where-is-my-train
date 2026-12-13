import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config } from "../src/env";
import { createRailRadar } from "../src/railradar/client";
import { RailRadarError } from "../src/railradar/types";
import { budgetTryConsume, setQuotaBlock } from "../src/store";
import { rawBoard, rawLive } from "./helpers";

type Reply = { status: number; body: unknown; headers?: Record<string, string> } | Error;

function stub(reply: Reply | ((url: string) => Reply)) {
  const calls: { url: string; auth: string | null }[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, auth: new Headers(init?.headers).get("Authorization") });
    const r = typeof reply === "function" ? reply(url) : reply;
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
  }) as typeof fetch;
  return { f, calls };
}

let t = Date.parse("2026-12-13T10:00:00Z");
function make(f: typeof fetch, kind: "lookup" | "alert" = "lookup", cfgOver = {}) {
  const now = { v: (t += 86_400_000) }; // fresh IST day per test -> fresh budget
  void setQuotaBlock(env.DB, 0); // clear any block left by an earlier test
  const rr = createRailRadar({
    db: env.DB, apiKey: "test-key", cfg: { ...config(env), ...cfgOver }, kind, now: () => now.v, fetch: f,
  });
  return { rr, now };
}

const ok = (body: unknown) => ({ status: 200, body });
const err = (status: number, code: string) => ({ status, body: { success: false, error: { code, message: code } } });

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(RailRadarError);
    return (e as RailRadarError).code;
  }
  throw new Error("expected rejection");
}

describe("RailRadar client", () => {
  it("serves from cache within TTL", async () => {
    const s = stub(ok(rawLive()));
    const { rr, now } = make(s.f);
    const a = await rr.getLive("12627", "2026-12-13");
    now.v += 60_000;
    await rr.getLive("12627", "2026-12-13");
    expect(s.calls.length).toBe(1);
    now.v += 70_000;
    await rr.getLive("12627", "2026-12-13");
    expect(s.calls.length).toBe(2);
    expect(a.trainNumber).toBe("12627");
  });

  it("auto and dated are cached separately", async () => {
    const s = stub(ok(rawLive()));
    const { rr } = make(s.f);
    await rr.getLive("12627");
    await rr.getLive("12627", "2026-12-13");
    await rr.getLive("12627");
    expect(s.calls.length).toBe(2);
  });

  it("sends bearer key and builds URLs", async () => {
    const s = stub((url) => (url.includes("/stations/") ? ok(rawBoard()) : ok(rawLive())));
    const { rr } = make(s.f);
    await rr.getLive("12627");
    await rr.getLive("12627", "2026-12-12");
    const b = await rr.getBoard("KPD");
    expect(s.calls.map((c) => c.auth)).toEqual(["Bearer test-key", "Bearer test-key", "Bearer test-key"]);
    expect(s.calls[0].url).toBe("https://api.railradar.in/v1/trains/12627/live");
    expect(s.calls[1].url).toBe("https://api.railradar.in/v1/trains/12627/live?date=2026-12-12");
    expect(s.calls[2].url).toBe("https://api.railradar.in/v1/stations/KPD/live?hours=8");
    expect(b.stationCode).toBe("KPD");
  });

  it("maps errors", async () => {
    expect(await code(make(stub(err(404, "TRAIN_NOT_FOUND")).f).rr.getLive("99999"))).toBe("TRAIN_NOT_FOUND");
    expect(await code(make(stub(err(404, "STATION_NOT_FOUND")).f).rr.getBoard("ZZZZ"))).toBe("STATION_NOT_FOUND");
    expect(await code(make(stub({ status: 404, body: "nope" }).f).rr.getBoard("ZZZZ"))).toBe("STATION_NOT_FOUND");
    expect(await code(make(stub(err(422, "TRAIN_NOT_RUNNING")).f).rr.getLive("22691", "2026-11-18"))).toBe("TRAIN_NOT_RUNNING");
    expect(await code(make(stub(err(429, "TOO_MANY_REQUESTS")).f).rr.getLive("12627"))).toBe("RATE_LIMITED");
    expect(await code(make(stub(err(503, "X")).f).rr.getLive("12627"))).toBe("UNAVAILABLE");
    expect(await code(make(stub(new TypeError("network")).f).rr.getLive("12627"))).toBe("UNAVAILABLE");
    const timeout = new DOMException("timed out", "TimeoutError");
    expect(await code(make(stub(timeout as unknown as Error).f).rr.getLive("12627"))).toBe("UNAVAILABLE");
    expect(await code(make(stub(ok({ success: true, data: {} })).f).rr.getLive("12627"))).toBe("UNAVAILABLE");
  });

  it("errors are not cached", async () => {
    let n = 0;
    const s = stub(() => (n++ === 0 ? err(503, "X") : ok(rawLive())));
    const { rr } = make(s.f);
    await code(rr.getLive("12627"));
    expect((await rr.getLive("12627")).trainNumber).toBe("12627");
  });

  it("budget exhausted: throws without fetching; cache hits still work", async () => {
    const s = stub(ok(rawLive()));
    const { rr, now } = make(s.f, "lookup", { dailyApiCap: 1 });
    await rr.getLive("12627");
    expect(await code(rr.getLive("12627", "2026-12-12"))).toBe("BUDGET_EXHAUSTED");
    expect(s.calls.length).toBe(1);
    expect((await rr.getLive("12627")).trainNumber).toBe("12627");
    void now;
  });

  it("per-minute 429 blocks calls for a minute", async () => {
    let n = 0;
    const s = stub(() => (n++ === 0 ? { ...err(429, "TOO_MANY_REQUESTS"), headers: { "X-RateLimit-Remaining-Month": "200" } } : ok(rawLive())));
    const { rr, now } = make(s.f);
    expect(await code(rr.getLive("12627"))).toBe("RATE_LIMITED");
    expect(await code(rr.getLive("12627"))).toBe("RATE_LIMITED");
    expect(s.calls.length).toBe(1);
    now.v += 61_000;
    expect((await rr.getLive("12627")).trainNumber).toBe("12627");
  });

  it("monthly quota used up: stops calling and says so", async () => {
    const s = stub({ ...err(429, "TOO_MANY_REQUESTS"), headers: { "X-RateLimit-Remaining-Month": "0" } });
    const { rr, now } = make(s.f);
    expect(await code(rr.getLive("12627"))).toBe("QUOTA_EXHAUSTED");
    now.v += 60 * 60_000;
    expect(await code(rr.getLive("12627", "2026-12-12"))).toBe("QUOTA_EXHAUSTED");
    expect(s.calls.length).toBe(1);
  });

  it("last monthly call succeeds, then blocks further calls", async () => {
    const s = stub({ ...ok(rawLive()), headers: { "X-RateLimit-Remaining-Month": "0" } });
    const { rr } = make(s.f);
    expect((await rr.getLive("12627")).trainNumber).toBe("12627");
    expect(await code(rr.getLive("12627", "2026-12-12"))).toBe("QUOTA_EXHAUSTED");
    expect(s.calls.length).toBe(1);
  });

  it("alert kind uses the alert sub-cap", async () => {
    const s = stub(ok(rawLive()));
    const { rr, now } = make(s.f, "alert", { alertDailyApiCap: 1 });
    await rr.getLive("12627", "2026-12-13");
    now.v += 10 * 60_000;
    expect(await code(rr.getLive("12627", "2026-12-13"))).toBe("BUDGET_EXHAUSTED");
    // lookups still have room in the same day
    expect(await budgetTryConsume(env.DB, new Date(now.v + 330 * 60_000).toISOString().slice(0, 10), "lookup", { total: 16, alert: 1 })).toBe(true);
  });
});
