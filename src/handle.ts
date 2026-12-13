import { parseCommand, type Command } from "./commands/parse";
import type { Config, Env } from "./env";
import { messages, type ErrorContext } from "./format/messages";
import { formatStatus } from "./format/status";
import type { RailRadar } from "./railradar/client";
import { RailRadarError } from "./railradar/types";
import { SelectError, selectRun } from "./runs/select";
import {
  addSubscription, consumeUserLookup, countSubscriptions, deleteSubscriptionsForUser, markProcessed, touchUser,
} from "./store";
import { istDate } from "./time";
import type { Incoming } from "./whatsapp/webhook";

export interface HandleDeps {
  env: Env;
  cfg: Config;
  rr: RailRadar;
  now: number;
}

const DAY = 86_400_000;

function errorReply(e: unknown, ctx: ErrorContext): string {
  if (e instanceof RailRadarError) return messages.errors[e.code](ctx);
  if (e instanceof SelectError) return messages.errors[e.code]({ ...ctx, from: e.from, to: e.to });
  console.error("handleIncoming: unexpected error", e);
  return messages.errors.UNAVAILABLE(ctx);
}

async function status(deps: HandleDeps, from: string, cmd: Extract<Command, { kind: "status" }>): Promise<string> {
  const { cfg, env, now } = deps;
  if (!(await consumeUserLookup(env.DB, from, istDate(new Date(now)), cfg.userDailyLookups))) {
    return messages.errors.USER_LIMIT({ n: cfg.userDailyLookups });
  }
  try {
    const live = await selectRun(deps.rr, cmd);
    return formatStatus(live, { station: cmd.station, now });
  } catch (e) {
    return errorReply(e, cmd);
  }
}

async function alert(deps: HandleDeps, from: string, cmd: Extract<Command, { kind: "alert" }>): Promise<string> {
  const { cfg, env, now } = deps;
  if (!cfg.alertAllowlist.includes(from)) return messages.errors.ALERTS_UNAVAILABLE({});
  if ((await countSubscriptions(env.DB, from)) >= cfg.maxAlertsPerUser) {
    return messages.errors.TOO_MANY_ALERTS({ max: cfg.maxAlertsPerUser });
  }
  try {
    const live = await selectRun(deps.rr, cmd);
    if (live.state === "cancelled" || live.state === "completed") {
      return formatStatus(live, { station: cmd.station, now });
    }
    const stop = live.route.find((r) => r.stationCode === cmd.station);
    const step = cfg.alertStepMinutes;
    await addSubscription(env.DB, {
      phone: from,
      train: cmd.train,
      startDate: live.startDate,
      station: cmd.station,
      lastAlertedDelay: Math.max(0, Math.floor(live.delayMinutes / step) * step),
      expectedArrival: stop?.expectedArrival ?? null,
      lastCheckedAt: now,
      expiresAt: now + DAY,
    });
    return messages.alertStarted(cmd.train, cmd.station, live.delayMinutes);
  } catch (e) {
    return errorReply(e, cmd);
  }
}

/** Handles one incoming WhatsApp message. Returns the reply text, or null to send nothing. */
export async function handleIncoming(deps: HandleDeps, msg: Incoming): Promise<string | null> {
  const db = deps.env.DB;
  if (!(await markProcessed(db, msg.id, deps.now))) return null;
  await touchUser(db, msg.from, deps.now);
  if (msg.text === null) return messages.help;

  const cmd = parseCommand(msg.text, new Date(deps.now));
  switch (cmd.kind) {
    case "status":
      return status(deps, msg.from, cmd);
    case "alert":
      return alert(deps, msg.from, cmd);
    case "stop":
      return messages.alertsStopped(await deleteSubscriptionsForUser(db, msg.from));
    default:
      return messages.help;
  }
}
