export type RunState = "not_started" | "running" | "at_station" | "completed" | "cancelled";

export interface RouteStop {
  stationCode: string;
  stationName: string;
  distanceKm: number;
  isHalt: boolean;
  /** Train has left / gone past this stop. */
  passed: boolean;
  /** All times are epoch ms. Actual times are observed only, never predicted. */
  scheduledArrival: number | null;
  scheduledDeparture: number | null;
  actualArrival: number | null;
  actualDeparture: number | null;
  /** Actual if passed, else RailRadar's prediction, else scheduled + delay. */
  expectedArrival: number | null;
  platform: string | null;
}

export interface CurrentLocation {
  stationCode: string;
  stationName: string;
  distanceFromOriginKm: number;
  distanceFromLastStationKm: number;
  speedKmh: number | null;
}

export interface StationRef {
  code: string;
  name: string;
}

/** How this run differs from the timetable (diversion, short start or end). */
export interface RunChanges {
  diversion: { from: StationRef; to: StationRef; skipped: StationRef[] } | null;
  newDestination: { station: StationRef; instead: StationRef } | null;
  newSource: { station: StationRef; instead: StationRef } | null;
  /** Every timetabled stop this run does not serve. */
  skipped: StationRef[];
}

export interface LiveStatus {
  trainNumber: string;
  trainName: string;
  /** YYYY-MM-DD, journey start date at source. */
  startDate: string;
  state: RunState;
  delayMinutes: number;
  lastUpdatedAt: number | null;
  current: CurrentLocation | null;
  /** Ordered by distance from origin. Only stops this run serves. */
  route: RouteStop[];
  /** Set by normalizeLive; absent means no changes known. */
  changes?: RunChanges;
}

export interface BoardEntry {
  trainNumber: string;
  startDate: string;
  expectedArrival: number | null;
  type: string;
}

export interface StationBoard {
  stationCode: string;
  stationName: string;
  trains: BoardEntry[];
}

export type RailRadarErrorCode =
  | "TRAIN_NOT_FOUND"
  | "STATION_NOT_FOUND"
  | "TRAIN_NOT_RUNNING"
  | "RATE_LIMITED"
  | "QUOTA_EXHAUSTED"
  | "BUDGET_EXHAUSTED"
  | "UNAVAILABLE";

export class RailRadarError extends Error {
  constructor(
    public code: RailRadarErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "RailRadarError";
  }
}
