const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shifted(ms: number): Date {
  return new Date(ms + IST_OFFSET_MS);
}

/** YYYY-MM-DD in IST. */
export function istDate(now: Date): string {
  return shifted(now.getTime()).toISOString().slice(0, 10);
}

/** HH:MM (24h) in IST. */
export function istTime(ms: number): string {
  return shifted(ms).toISOString().slice(11, 16);
}

/** "2026-12-12" -> "12 Dec". */
export function istDayLabel(isoDate: string): string {
  const [, m, d] = isoDate.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

export function addDays(isoDate: string, n: number): string {
  const t = Date.parse(`${isoDate}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
