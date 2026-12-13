import { istDate } from "../time";

export type Command =
  | { kind: "status"; train: string; station?: string; date?: string }
  | { kind: "alert"; train: string; station: string }
  | { kind: "stop" }
  | { kind: "help" };

const TRAIN = /^\d{5}$/;
const STATION = /^[A-Z]{1,5}$/;
const DATE = /^(\d{1,2})-(\d{1,2})$/;
const HELP: Command = { kind: "help" };

/** dd-mm -> YYYY-MM-DD, choosing the year that puts it closest to today (IST). */
function resolveDate(token: string, now: Date): string | null {
  const m = DATE.exec(token);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const today = Date.parse(`${istDate(now)}T00:00:00Z`);
  const year = Number(istDate(now).slice(0, 4));
  let best: { iso: string; diff: number } | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const d = new Date(Date.UTC(y, month - 1, day));
    if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
    const diff = Math.abs(d.getTime() - today);
    if (!best || diff < best.diff) best = { iso: d.toISOString().slice(0, 10), diff };
  }
  return best ? best.iso : null;
}

export function parseCommand(text: string, now: Date): Command {
  const cleaned = text.trim().replace(/[.,!]+$/, "").trim();
  if (!cleaned) return HELP;
  const tokens = cleaned.split(/\s+/);
  const head = tokens[0].toLowerCase();

  if (head === "stop" && tokens.length === 1) return { kind: "stop" };

  if (head === "alert") {
    if (tokens.length !== 3) return HELP;
    const [, train, station] = tokens;
    const code = station.toUpperCase();
    if (!TRAIN.test(train) || !STATION.test(code)) return HELP;
    return { kind: "alert", train, station: code };
  }

  const train = tokens[0];
  if (!TRAIN.test(train) || tokens.length > 2) return HELP;
  if (tokens.length === 1) return { kind: "status", train };

  const arg = tokens[1];
  if (DATE.test(arg)) {
    const date = resolveDate(arg, now);
    return date ? { kind: "status", train, date } : HELP;
  }
  const code = arg.toUpperCase();
  return STATION.test(code) ? { kind: "status", train, station: code } : HELP;
}
