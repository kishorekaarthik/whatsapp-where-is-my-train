import type { LiveStatus, RailRadarErrorCode } from "../railradar/types";
import { istDayLabel } from "../time";
import { stationLine } from "./status";

export interface ErrorContext {
  train?: string;
  station?: string;
  date?: string;
  from?: string;
  to?: string;
  n?: number;
  max?: number;
}

export type ErrorKey =
  | RailRadarErrorCode
  | "STATION_NOT_ON_ROUTE"
  | "NEXT_RUN_NOT_FOUND"
  | "USER_LIMIT"
  | "ALERTS_UNAVAILABLE"
  | "TOO_MANY_ALERTS";

const UNAVAILABLE = "Train data is unavailable right now. Try again in a few minutes.";

const help = [
  "Send a train number for its live status.",
  "",
  "12627             current run",
  "12627 KPD         the run coming to your station",
  "12627 12-12       the run that started on 12 Dec",
  "alert 12627 KPD   late alerts (limited)",
  "stop              cancel alerts",
  "",
  "Live data from RailRadar. It can be delayed. Not affiliated with Indian Railways.",
].join("\n");

const errors: Record<ErrorKey, (c: ErrorContext) => string> = {
  TRAIN_NOT_FOUND: (c) => `No train found with number ${c.train}.`,
  STATION_NOT_FOUND: (c) => `No station found with code ${c.station}.`,
  TRAIN_NOT_RUNNING: (c) => `${c.train} does not run on ${c.date ? istDayLabel(c.date) : "that date"}.`,
  RATE_LIMITED: () => UNAVAILABLE,
  UNAVAILABLE: () => UNAVAILABLE,
  QUOTA_EXHAUSTED: () => "Train data for this month has run out. Try again later.",
  BUDGET_EXHAUSTED: () => "Daily lookup limit reached. Try again after midnight.",
  USER_LIMIT: (c) => `You have used today's ${c.n} lookups. Try again after midnight.`,
  STATION_NOT_ON_ROUTE: (c) => `${c.train} does not stop at ${c.station}. It runs ${c.from} to ${c.to}.`,
  NEXT_RUN_NOT_FOUND: (c) =>
    `Could not find the next run to ${c.station}. Send ${c.train} ${c.station} dd-mm with the start date.`,
  ALERTS_UNAVAILABLE: () => "Alerts are not available yet.",
  TOO_MANY_ALERTS: (c) => `You already have ${c.max} alerts. Send stop to clear them.`,
};

export const messages = {
  help,
  errors,
  alertStarted: (train: string, station: string, delayMin: number) =>
    `Alert set for ${train} at ${station}. Currently ${delayMin > 0 ? `${delayMin} min late` : "on time"}. ` +
    "You will get a message if the delay grows. Alerts end 24 h after your last message.",
  alertLate: (live: LiveStatus, station: string, _now: number) =>
    [
      `${live.trainNumber} is now running ${live.delayMinutes} min late`,
      stationLine(live, station),
      "Reply anything to keep alerts on.",
    ]
      .filter((x): x is string => Boolean(x))
      .join("\n\n"),
  alertExists: (train: string, station: string) => `Alert already set for ${train} at ${station}.`,
  alertsKept: "Alerts kept on. Send stop to cancel them.",
  alertCancelled: (train: string) => `${train} has been cancelled for this run. Alert removed.`,
  alertsStopped: (count: number) => (count > 0 ? `Stopped ${count} alert(s).` : "You have no active alerts."),
};
