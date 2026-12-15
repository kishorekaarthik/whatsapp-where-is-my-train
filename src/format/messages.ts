import type { LiveStatus, RailRadarErrorCode } from "../railradar/types";
import { istDayLabel, istTime } from "../time";
import { duration, stationLine } from "./status";

// All copy is lowercase, casual and emoji-free (owner's choice).

export interface ErrorContext {
  train?: string;
  station?: string;
  date?: string;
  from?: string;
  to?: string;
  n?: number;
  max?: number;
  stationName?: string;
  endsAt?: string;
  startsAt?: string;
}

export type ErrorKey =
  | RailRadarErrorCode
  | "STATION_NOT_ON_ROUTE"
  | "STATION_SKIPPED"
  | "NEXT_RUN_NOT_FOUND"
  | "USER_LIMIT"
  | "ALERTS_UNAVAILABLE"
  | "TOO_MANY_ALERTS";

const lc = (s?: string) => (s ?? "").toLowerCase();
const UNAVAILABLE = "can't reach the train data right now. try again in a few minutes.";

const help = [
  "send a train number and i'll tell you where it is.",
  "",
  "12627             current run",
  "12627 kpd         the run coming to your station",
  "12627 12-12       the run that started on 12 dec",
  "alert 12627 kpd   ping me if it gets late",
  "stop              cancel alerts",
  "",
  "live data from railradar, can be a bit off sometimes. not affiliated with indian railways.",
].join("\n");

const errors: Record<ErrorKey, (c: ErrorContext) => string> = {
  TRAIN_NOT_FOUND: (c) => `couldn't find a train with number ${c.train}. double check it?`,
  STATION_NOT_FOUND: (c) => `no station with code ${lc(c.station)}. codes look like sbc or kpd.`,
  TRAIN_NOT_RUNNING: (c) => `${c.train} doesn't run on ${c.date ? istDayLabel(c.date).toLowerCase() : "that date"}.`,
  RATE_LIMITED: () => UNAVAILABLE,
  UNAVAILABLE: () => UNAVAILABLE,
  QUOTA_EXHAUSTED: () => "the bot's used up its train data for the month. try again later.",
  BUDGET_EXHAUSTED: () => "the bot's hit its daily limit. try again after midnight.",
  USER_LIMIT: (c) => `you've used your ${c.n} lookups for today. try again after midnight.`,
  STATION_NOT_ON_ROUTE: (c) => `${c.train} doesn't stop at ${lc(c.station)}. it runs ${lc(c.from)} to ${lc(c.to)}.`,
  STATION_SKIPPED: (c) => {
    const why = c.endsAt
      ? `it ends at ${lc(c.endsAt)} instead`
      : c.startsAt
        ? `it starts from ${lc(c.startsAt)} instead`
        : "it's been diverted";
    return `${c.train} skips ${lc(c.stationName ?? c.station)} (${lc(c.station)}) this run, ${why}.`;
  },
  NEXT_RUN_NOT_FOUND: (c) =>
    `couldn't find the next run to ${lc(c.station)}. send ${c.train} ${lc(c.station)} dd-mm with the start date.`,
  ALERTS_UNAVAILABLE: () => "alerts aren't open yet, sorry.",
  TOO_MANY_ALERTS: (c) => `you already have ${c.max} alerts. send stop to clear them.`,
};

export const messages = {
  help,
  errors,
  alertStarted: (train: string, station: string, delayMin: number) =>
    `alert set for ${train} at ${lc(station)}. ` +
    `${delayMin > 0 ? `it's running ${duration(delayMin)} late right now` : "it's on time right now"}. ` +
    "i'll ping you when it's about 10 min away, and if it gets later. alerts stop 24 h after your last message.",
  alertApproach: (train: string, stationName: string | null, code: string, expected: number, platform: string | null, now: number) => {
    const mins = Math.max(1, Math.round((expected - now) / 60_000));
    const place = stationName ? `${lc(stationName)} (${lc(code)})` : lc(code);
    return `${train} is about ${mins} min from ${place}\n\nexpected ${istTime(expected)}${platform ? `, pf ${platform}` : ""}. time to head to the platform.`;
  },
  alertLate: (live: LiveStatus, station: string, _now: number) =>
    [`heads up, ${live.trainNumber} is now ${duration(live.delayMinutes)} late`, stationLine(live, station), "reply anything to keep alerts on"]
      .filter((x): x is string => Boolean(x))
      .join("\n\n"),
  alertExists: (train: string, station: string) => `you already have an alert for ${train} at ${lc(station)}.`,
  alertsKept: "cool, alerts stay on. send stop to cancel them.",
  alertCancelled: (train: string) => `${train} got cancelled for this run. removed your alert.`,
  alertsStopped: (count: number) => (count > 0 ? `stopped ${count} alert(s).` : "you don't have any alerts on."),
};
