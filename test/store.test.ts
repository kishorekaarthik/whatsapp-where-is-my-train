import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config } from "../src/env";
import {
  activeSubscriptions, addSubscription, budgetTryConsume, cacheGet, cachePut, cleanup, consumeUserLookup,
  countSubscriptions, deleteSubscription, deleteSubscriptionsForUser, markProcessed, quotaBlockedUntil, setQuotaBlock,
  touchUser, updateSubscription,
} from "../src/store";

const db = () => env.DB;
const H = 3600_000;
const T0 = Date.parse("2026-12-13T10:00:00Z");

const sub = (phone: string, over = {}) => ({
  phone, train: "12627", startDate: "2026-12-13", station: "HUP", lastAlertedDelay: 0,
  expectedArrival: null, lastCheckedAt: null, expiresAt: T0 + 24 * H,
  stationName: null as string | null, platform: null as string | null, arrivalNotified: false, ...over,
});

describe("config", () => {
  it("parses vars", () => {
    const c = config(env);
    expect(c.dailyApiCap).toBe(16);
    expect(c.alertDailyApiCap).toBe(8);
    expect(c.userDailyLookups).toBe(10);
    expect(c.cacheTtlSeconds).toBe(120);
    expect(c.alertAllowlist).toEqual(["919800000001"]);
    expect(c.alertStepMinutes).toBe(30);
    expect(c.alertCheckIntervalMinutes).toBe(30);
    expect(c.alertWindowMinutes).toBe(180);
    expect(c.maxAlertsPerUser).toBe(3);
    expect(c.dryRun).toBe(true);
  });
});

describe("cache", () => {
  it("returns the body within max age and null after it", async () => {
    await cachePut(db(), "k1", { a: 1 }, T0);
    expect(await cacheGet(db(), "k1", 120_000, T0 + 60_000)).toEqual({ a: 1 });
    expect(await cacheGet(db(), "k1", 120_000, T0 + 130_000)).toBeNull();
    expect(await cacheGet(db(), "missing", 120_000, T0)).toBeNull();
  });
  it("overwrites", async () => {
    await cachePut(db(), "k2", 1, T0);
    await cachePut(db(), "k2", 2, T0 + 1);
    expect(await cacheGet(db(), "k2", 1000, T0 + 2)).toBe(2);
  });
});

describe("budget", () => {
  it("budget caps total and alert separately", async () => {
    const cap = { total: 3, alert: 1 };
    const day = "2026-12-01";
    expect(await budgetTryConsume(db(), day, "alert", cap)).toBe(true);
    expect(await budgetTryConsume(db(), day, "alert", cap)).toBe(false);
    expect(await budgetTryConsume(db(), day, "lookup", cap)).toBe(true);
    expect(await budgetTryConsume(db(), day, "lookup", cap)).toBe(true);
    expect(await budgetTryConsume(db(), day, "lookup", cap)).toBe(false);
  });
  it("resets on a new day", async () => {
    const cap = { total: 1, alert: 1 };
    expect(await budgetTryConsume(db(), "2026-12-02", "lookup", cap)).toBe(true);
    expect(await budgetTryConsume(db(), "2026-12-02", "lookup", cap)).toBe(false);
    expect(await budgetTryConsume(db(), "2026-12-03", "lookup", cap)).toBe(true);
  });
});

describe("quota block", () => {
  it("blocks until a time, then clears", async () => {
    expect(await quotaBlockedUntil(db(), T0)).toBeNull();
    await setQuotaBlock(db(), T0 + 60_000);
    expect(await quotaBlockedUntil(db(), T0)).toBe(T0 + 60_000);
    expect(await quotaBlockedUntil(db(), T0 + 60_000)).toBeNull();
  });
});

describe("dedupe", () => {
  it("markProcessed returns true then false", async () => {
    expect(await markProcessed(db(), "wamid.1", T0)).toBe(true);
    expect(await markProcessed(db(), "wamid.1", T0)).toBe(false);
  });
});

describe("users", () => {
  it("consumeUserLookup caps per day and resets", async () => {
    await touchUser(db(), "91a", T0);
    expect(await consumeUserLookup(db(), "91a", "2026-12-13", 2)).toBe(true);
    expect(await consumeUserLookup(db(), "91a", "2026-12-13", 2)).toBe(true);
    expect(await consumeUserLookup(db(), "91a", "2026-12-13", 2)).toBe(false);
    expect(await consumeUserLookup(db(), "91a", "2026-12-14", 2)).toBe(true);
  });
  it("works for a user never touched", async () => {
    expect(await consumeUserLookup(db(), "91new", "2026-12-13", 1)).toBe(true);
  });
  it("touchUser extends expiresAt of that user's subscriptions only", async () => {
    await addSubscription(db(), sub("91b", { expiresAt: T0 }));
    await addSubscription(db(), sub("91c", { expiresAt: T0 }));
    await touchUser(db(), "91b", T0 + H);
    const subs = await activeSubscriptions(db(), T0 - 1);
    expect(subs.find((s) => s.phone === "91b")!.expiresAt).toBe(T0 + 25 * H);
    expect(subs.find((s) => s.phone === "91c")!.expiresAt).toBe(T0);
  });
});

describe("subscriptions", () => {
  it("addSubscription upserts on (phone, train, startDate, station)", async () => {
    expect(await addSubscription(db(), sub("91dup"))).toBe(true);
    expect(await addSubscription(db(), sub("91dup", { expiresAt: T0 + 30 * H }))).toBe(false);
    expect(await countSubscriptions(db(), "91dup")).toBe(1);
    const [s] = (await activeSubscriptions(db(), T0)).filter((x) => x.phone === "91dup");
    expect(s.expiresAt).toBe(T0 + 30 * H);
  });

  it("add, count, update, delete", async () => {
    await addSubscription(db(), sub("91d"));
    await addSubscription(db(), sub("91d", { station: "YNK" }));
    expect(await countSubscriptions(db(), "91d")).toBe(2);
    const [s] = (await activeSubscriptions(db(), T0)).filter((x) => x.phone === "91d");
    expect(s).toMatchObject(sub("91d"));
    expect(typeof s.id).toBe("number");
    await updateSubscription(db(), s.id, {
      lastAlertedDelay: 30, lastCheckedAt: T0, expectedArrival: T0 + H, stationName: "Hindupur", platform: "2", arrivalNotified: true,
    });
    const again = (await activeSubscriptions(db(), T0)).find((x) => x.id === s.id)!;
    expect(again).toMatchObject({
      lastAlertedDelay: 30, lastCheckedAt: T0, expectedArrival: T0 + H, stationName: "Hindupur", platform: "2", arrivalNotified: true,
    });
    await deleteSubscription(db(), s.id);
    expect(await countSubscriptions(db(), "91d")).toBe(1);
    expect(await deleteSubscriptionsForUser(db(), "91d")).toBe(1);
    expect(await countSubscriptions(db(), "91d")).toBe(0);
  });
  it("activeSubscriptions excludes expired; cleanup removes them", async () => {
    await addSubscription(db(), sub("91e", { expiresAt: T0 - 1 }));
    expect((await activeSubscriptions(db(), T0)).some((s) => s.phone === "91e")).toBe(false);
    await markProcessed(db(), "old-msg", T0 - 3 * 24 * H);
    await cachePut(db(), "old-cache", 1, T0 - 2 * 24 * H);
    await cleanup(db(), T0);
    const rows = await db().prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE phone = '91e'").first<{ n: number }>();
    expect(rows!.n).toBe(0);
    expect(await markProcessed(db(), "old-msg", T0)).toBe(true);
    expect(await cacheGet(db(), "old-cache", 10 * 24 * H, T0)).toBeNull();
  });

  it("cleanup removes users inactive for 30 days without alerts", async () => {
    await touchUser(db(), "91old", T0 - 31 * 24 * H);
    await touchUser(db(), "91recent", T0 - 5 * 24 * H);
    await touchUser(db(), "91oldsub", T0 - 31 * 24 * H);
    await addSubscription(db(), sub("91oldsub", { expiresAt: T0 + H }));
    await cleanup(db(), T0);
    const { results } = await db().prepare("SELECT phone FROM users WHERE phone IN ('91old','91recent','91oldsub') ORDER BY phone").all<{ phone: string }>();
    expect(results.map((r) => r.phone)).toEqual(["91oldsub", "91recent"]);
  });
});
