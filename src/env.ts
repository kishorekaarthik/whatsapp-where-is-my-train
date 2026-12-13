export interface Env {
  DB: D1Database;
  WHATSAPP_TOKEN: string;
  WHATSAPP_PHONE_NUMBER_ID: string;
  WHATSAPP_APP_SECRET: string;
  WHATSAPP_VERIFY_TOKEN: string;
  RAILRADAR_API_KEY: string;
  DAILY_API_CAP: string;
  ALERT_DAILY_API_CAP: string;
  USER_DAILY_LOOKUPS: string;
  CACHE_TTL_SECONDS: string;
  /** Secret: comma-separated WhatsApp numbers allowed to use alerts. */
  ALERT_ALLOWLIST?: string;
  ALERT_STEP_MINUTES: string;
  ALERT_CHECK_INTERVAL_MINUTES: string;
  ALERT_WINDOW_MINUTES: string;
  MAX_ALERTS_PER_USER: string;
  DRY_RUN: string;
}

export interface Config {
  dailyApiCap: number;
  alertDailyApiCap: number;
  userDailyLookups: number;
  cacheTtlSeconds: number;
  alertAllowlist: string[];
  alertStepMinutes: number;
  alertCheckIntervalMinutes: number;
  alertWindowMinutes: number;
  maxAlertsPerUser: number;
  dryRun: boolean;
}

function int(v: string | undefined, fallback: number): number {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

export function config(env: Env): Config {
  return {
    dailyApiCap: int(env.DAILY_API_CAP, 16),
    alertDailyApiCap: int(env.ALERT_DAILY_API_CAP, 8),
    userDailyLookups: int(env.USER_DAILY_LOOKUPS, 10),
    cacheTtlSeconds: int(env.CACHE_TTL_SECONDS, 120),
    alertAllowlist: (env.ALERT_ALLOWLIST ?? "").split(",").map((s) => s.trim().replace(/^\+/, "")).filter(Boolean),
    alertStepMinutes: int(env.ALERT_STEP_MINUTES, 30),
    alertCheckIntervalMinutes: int(env.ALERT_CHECK_INTERVAL_MINUTES, 30),
    alertWindowMinutes: int(env.ALERT_WINDOW_MINUTES, 180),
    maxAlertsPerUser: int(env.MAX_ALERTS_PER_USER, 3),
    dryRun: env.DRY_RUN === "true",
  };
}
