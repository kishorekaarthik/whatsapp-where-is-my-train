// One-off: records real RailRadar responses into test/fixtures/.
// Run: node --env-file=.dev.vars scripts/capture-fixtures.mjs
import { writeFileSync } from "node:fs";

const BASE = "https://api.railradar.in";
const key = process.env.RAILRADAR_API_KEY;
if (!key) throw new Error("RAILRADAR_API_KEY missing");

async function call(path, file) {
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${key}` } });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  writeFileSync(`test/fixtures/${file}`, JSON.stringify({ status: res.status, body }, null, 2));
  const rl = [...res.headers].filter(([k]) => k.toLowerCase().startsWith("x-ratelimit"));
  console.log(res.status, path, "->", file, Object.fromEntries(rl));
  return { status: res.status, body };
}

const daysAgo = (n) => new Date(Date.now() + 330 * 60000 - n * 86400000).toISOString().slice(0, 10);

const auto = await call("/v1/trains/12627/live", "live-auto.json");
const start = auto.body?.data?.startDate ?? auto.body?.startDate ?? daysAgo(0);
await call(`/v1/trains/12627/live?date=${start}`, "live-dated.json");
const nr = await call(`/v1/trains/22691/live?date=${daysAgo(25)}`, "live-not-running.json");
if (nr.status === 200) console.log("22691 ran 25 days ago; not-running fixture needs a different date");
await call("/v1/trains/99999/live", "live-unknown-train.json");
await call("/v1/stations/KPD/live?hours=8", "board.json");
await call("/v1/stations/ZZZZ/live", "board-unknown.json");
