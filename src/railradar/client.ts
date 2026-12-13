import type { Config } from "../env";
import { budgetTryConsume, cacheGet, cachePut, quotaBlock, setQuotaBlock } from "../store";
import { istDate } from "../time";
import { normalizeBoard, normalizeLive } from "./normalize";
import { RailRadarError, type LiveStatus, type StationBoard } from "./types";

const BASE = "https://api.railradar.in";
const TIMEOUT_MS = 8000;
const MINUTE_BLOCK_MS = 60_000;
/** After the monthly quota runs out, probe again at most every 6 hours. */
const MONTH_BLOCK_MS = 6 * 3600_000;

export interface RailRadar {
  getLive(train: string, date?: string): Promise<LiveStatus>;
  /** Station live board, 8 hours ahead. */
  getBoard(station: string): Promise<StationBoard>;
}

export interface RailRadarDeps {
  db: D1Database;
  apiKey: string;
  cfg: Config;
  kind: "lookup" | "alert";
  now: () => number;
  fetch?: typeof fetch;
}

function errorCode(body: unknown): string | null {
  const c = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof c === "string" ? c : null;
}

export function createRailRadar(deps: RailRadarDeps): RailRadar {
  const doFetch = deps.fetch ?? fetch;

  /** Fetches a fresh body from RailRadar (spending one call from the budget). */
  async function fetchBody(path: string, notFound: "TRAIN_NOT_FOUND" | "STATION_NOT_FOUND"): Promise<unknown> {
    const now = deps.now();

    const block = await quotaBlock(deps.db, now);
    if (block) throw new RailRadarError(block.reason === "month" ? "QUOTA_EXHAUSTED" : "RATE_LIMITED");

    const allowed = await budgetTryConsume(deps.db, istDate(new Date(now)), deps.kind, {
      total: deps.cfg.dailyApiCap,
      alert: deps.cfg.alertDailyApiCap,
    });
    if (!allowed) throw new RailRadarError("BUDGET_EXHAUSTED");

    let res: Response;
    try {
      res = await doFetch(BASE + path, {
        headers: { Authorization: `Bearer ${deps.apiKey}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new RailRadarError("UNAVAILABLE", `RailRadar request failed: ${(e as Error)?.message ?? e}`);
    }

    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    const monthLeft = res.headers.get("X-RateLimit-Remaining-Month");
    const monthGone = monthLeft !== null && Number(monthLeft) <= 0;
    if (monthGone) await setQuotaBlock(deps.db, now + MONTH_BLOCK_MS, "month");

    if (res.ok) return body;
    const code = errorCode(body);
    if (res.status === 404) {
      if (code === "TRAIN_NOT_FOUND" || code === "STATION_NOT_FOUND") throw new RailRadarError(code);
      throw new RailRadarError(notFound);
    }
    if (res.status === 422 && code === "TRAIN_NOT_RUNNING") throw new RailRadarError("TRAIN_NOT_RUNNING");
    if (res.status === 429) {
      if (monthGone) throw new RailRadarError("QUOTA_EXHAUSTED");
      await setQuotaBlock(deps.db, now + MINUTE_BLOCK_MS, "minute");
      throw new RailRadarError("RATE_LIMITED");
    }
    throw new RailRadarError("UNAVAILABLE", `RailRadar HTTP ${res.status}${code ? ` ${code}` : ""}`);
  }

  async function load<T>(path: string, key: string, notFound: "TRAIN_NOT_FOUND" | "STATION_NOT_FOUND", norm: (b: unknown) => T): Promise<T> {
    const cached = await cacheGet(deps.db, key, deps.cfg.cacheTtlSeconds * 1000, deps.now());
    if (cached !== null) return norm(cached);
    const body = await fetchBody(path, notFound);
    const value = norm(body); // only cache bodies that normalise
    await cachePut(deps.db, key, body, deps.now());
    return value;
  }

  return {
    getLive(train, date) {
      const path = `/v1/trains/${encodeURIComponent(train)}/live${date ? `?date=${date}` : ""}`;
      return load(path, `live:${train}:${date ?? "auto"}`, "TRAIN_NOT_FOUND", normalizeLive);
    },
    getBoard(station) {
      const path = `/v1/stations/${encodeURIComponent(station)}/live?hours=8`;
      return load(path, `board:${station}`, "STATION_NOT_FOUND", normalizeBoard);
    },
  };
}
