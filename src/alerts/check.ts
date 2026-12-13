import type { Config, Env } from "../env";
import { messages } from "../format/messages";
import type { RailRadar } from "../railradar/client";
import type { LiveStatus } from "../railradar/types";
import { activeSubscriptions, cleanup, deleteSubscription, updateSubscription, type Subscription } from "../store";
import { nextAlertThreshold } from "./threshold";

export interface AlertDeps {
  env: Env;
  cfg: Config;
  rr: RailRadar;
  now: number;
  send: (to: string, body: string) => Promise<void>;
}

const MIN = 60_000;
/** "about 10 min away" goes out once the expected arrival is this close. */
const APPROACH_MS = 10 * MIN;
/** One extra check this long before arrival, so the 10-min message uses a fresh prediction. */
const REFRESH_BEFORE_MS = 40 * MIN;
const REFRESH_MIN_GAP_MS = 15 * MIN;
/** If the expected time is this far in the past, the train has arrived: skip the message. */
const TOO_LATE_MS = -2 * MIN;

function isDue(s: Subscription, cfg: Config, now: number): boolean {
  const inWindow = s.expectedArrival === null || s.expectedArrival - now <= cfg.alertWindowMinutes * MIN;
  const intervalPassed = s.lastCheckedAt === null || now - s.lastCheckedAt >= cfg.alertCheckIntervalMinutes * MIN;
  const refreshDue =
    !s.arrivalNotified &&
    s.expectedArrival !== null &&
    s.expectedArrival - now <= REFRESH_BEFORE_MS &&
    (s.lastCheckedAt === null ||
      (s.lastCheckedAt < s.expectedArrival - REFRESH_BEFORE_MS && now - s.lastCheckedAt >= REFRESH_MIN_GAP_MS));
  return inWindow && (intervalPassed || refreshDue);
}

async function trySend(deps: AlertDeps, to: string, body: string): Promise<void> {
  try {
    await deps.send(to, body);
  } catch (e) {
    console.error(`alert send to ${to} failed`, e);
  }
}

/** Applies a fresh fetch to one subscription. Returns the updated subscription, or null if it ended. */
async function applyToSubscription(deps: AlertDeps, s: Subscription, live: LiveStatus): Promise<Subscription | null> {
  const db = deps.env.DB;
  if (live.state === "cancelled") {
    await trySend(deps, s.phone, messages.alertCancelled(s.train));
    await deleteSubscription(db, s.id);
    return null;
  }
  const stop = live.route.find((r) => r.stationCode === s.station);
  if (!stop || stop.passed || live.state === "completed") {
    await deleteSubscription(db, s.id);
    return null;
  }
  const threshold = nextAlertThreshold(live.delayMinutes, s.lastAlertedDelay, deps.cfg.alertStepMinutes);
  if (threshold !== null) await trySend(deps, s.phone, messages.alertLate(live, s.station, deps.now));
  const patch = {
    lastAlertedDelay: threshold ?? s.lastAlertedDelay,
    lastCheckedAt: deps.now,
    expectedArrival: stop.expectedArrival,
    stationName: stop.stationName,
    platform: stop.platform,
  };
  await updateSubscription(db, s.id, patch);
  return { ...s, ...patch };
}

/** Sends "about 10 min away" once, from the last known expected arrival (no fetch). */
async function approachCheck(deps: AlertDeps, s: Subscription): Promise<void> {
  if (s.arrivalNotified || s.expectedArrival === null) return;
  const left = s.expectedArrival - deps.now;
  if (left > APPROACH_MS) return;
  if (left > TOO_LATE_MS) {
    await trySend(deps, s.phone, messages.alertApproach(s.train, s.stationName, s.station, s.expectedArrival, s.platform, deps.now));
  }
  await updateSubscription(deps.env.DB, s.id, { arrivalNotified: true });
}

/** Cron entry point: delay alerts (one RailRadar fetch per run) and "about 10 min away" messages. */
export async function runAlertChecks(deps: AlertDeps): Promise<void> {
  const subs = await activeSubscriptions(deps.env.DB, deps.now);
  const groups = new Map<string, Subscription[]>();
  for (const s of subs) {
    const key = `${s.train}|${s.startDate}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  for (const members of groups.values()) {
    let live: LiveStatus | null = null;
    if (members.some((s) => isDue(s, deps.cfg, deps.now))) {
      const { train, startDate } = members[0];
      try {
        live = await deps.rr.getLive(train, startDate);
      } catch (e) {
        console.error(`alert check for ${train} ${startDate} failed`, e);
      }
    }
    for (const s of members) {
      const current = live ? await applyToSubscription(deps, s, live) : s;
      if (current) await approachCheck(deps, current);
    }
  }

  await cleanup(deps.env.DB, deps.now);
}
