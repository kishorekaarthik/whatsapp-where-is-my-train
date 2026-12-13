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

function isDue(s: Subscription, cfg: Config, now: number): boolean {
  const inWindow = s.expectedArrival === null || s.expectedArrival - now <= cfg.alertWindowMinutes * MIN;
  const intervalPassed = s.lastCheckedAt === null || now - s.lastCheckedAt >= cfg.alertCheckIntervalMinutes * MIN;
  return inWindow && intervalPassed;
}

async function trySend(deps: AlertDeps, to: string, body: string): Promise<void> {
  try {
    await deps.send(to, body);
  } catch (e) {
    console.error(`alert send to ${to} failed`, e);
  }
}

async function applyToSubscription(deps: AlertDeps, s: Subscription, live: LiveStatus): Promise<void> {
  const db = deps.env.DB;
  if (live.state === "cancelled") {
    await trySend(deps, s.phone, messages.alertCancelled(s.train));
    await deleteSubscription(db, s.id);
    return;
  }
  const stop = live.route.find((r) => r.stationCode === s.station);
  if (!stop || stop.passed || live.state === "completed") {
    await deleteSubscription(db, s.id);
    return;
  }
  const threshold = nextAlertThreshold(live.delayMinutes, s.lastAlertedDelay, deps.cfg.alertStepMinutes);
  if (threshold !== null) await trySend(deps, s.phone, messages.alertLate(live, s.station, deps.now));
  await updateSubscription(db, s.id, {
    lastAlertedDelay: threshold ?? s.lastAlertedDelay,
    lastCheckedAt: deps.now,
    expectedArrival: stop.expectedArrival,
  });
}

/** Cron entry point: checks due alert subscriptions, one RailRadar fetch per run. */
export async function runAlertChecks(deps: AlertDeps): Promise<void> {
  const subs = await activeSubscriptions(deps.env.DB, deps.now);
  const groups = new Map<string, Subscription[]>();
  for (const s of subs) {
    const key = `${s.train}|${s.startDate}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  for (const members of groups.values()) {
    if (!members.some((s) => isDue(s, deps.cfg, deps.now))) continue;
    const { train, startDate } = members[0];
    let live: LiveStatus;
    try {
      live = await deps.rr.getLive(train, startDate);
    } catch (e) {
      console.error(`alert check for ${train} ${startDate} failed`, e);
      continue;
    }
    for (const s of members) await applyToSubscription(deps, s, live);
  }

  await cleanup(deps.env.DB, deps.now);
}
