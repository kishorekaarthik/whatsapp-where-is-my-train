import { runAlertChecks } from "./alerts/check";
import { config, type Env } from "./env";
import { handleIncoming } from "./handle";
import { PRIVACY_HTML } from "./privacy";
import { TERMS_HTML } from "./terms";
import { createRailRadar } from "./railradar/client";
import { sendText } from "./whatsapp/client";
import { parseIncoming, verifySignature } from "./whatsapp/webhook";

function whatsapp(env: Env) {
  const cfg = config(env);
  return { token: env.WHATSAPP_TOKEN, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID, dryRun: cfg.dryRun };
}

async function processPayload(env: Env, payload: unknown): Promise<void> {
  const cfg = config(env);
  for (const msg of parseIncoming(payload)) {
    try {
      const now = Date.now();
      const rr = createRailRadar({ db: env.DB, apiKey: env.RAILRADAR_API_KEY, cfg, kind: "lookup", now: () => Date.now() });
      const reply = await handleIncoming({ env, cfg, rr, now }, msg);
      if (reply !== null) await sendText(whatsapp(env), msg.from, reply);
    } catch (e) {
      console.error(`failed to handle message ${msg.id}`, e);
    }
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const page = req.method === "GET" ? { "/privacy": PRIVACY_HTML, "/terms": TERMS_HTML }[url.pathname] : undefined;
    if (page) return new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    if (url.pathname !== "/webhook") return new Response("not found", { status: 404 });

    if (req.method === "GET") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      if (mode === "subscribe" && token && token === env.WHATSAPP_VERIFY_TOKEN) {
        return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
      }
      return new Response("forbidden", { status: 403 });
    }

    if (req.method === "POST") {
      const raw = await req.text(); // signature covers the raw bytes
      if (!(await verifySignature(raw, req.headers.get("X-Hub-Signature-256"), env.WHATSAPP_APP_SECRET))) {
        return new Response("bad signature", { status: 401 });
      }
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        return new Response("ok", { status: 200 });
      }
      // Reply to Meta immediately so it doesn't retry; do the work in the background.
      ctx.waitUntil(processPayload(env, payload));
      return new Response("ok", { status: 200 });
    }

    return new Response("not found", { status: 404 });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const cfg = config(env);
    const now = Date.now();
    const rr = createRailRadar({ db: env.DB, apiKey: env.RAILRADAR_API_KEY, cfg, kind: "alert", now: () => Date.now() });
    ctx.waitUntil(
      runAlertChecks({ env, cfg, rr, now, send: (to, body) => sendText(whatsapp(env), to, body) }).catch((e) =>
        console.error("alert run failed", e),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
