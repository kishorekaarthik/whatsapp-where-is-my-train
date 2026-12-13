// Sends a signed fake WhatsApp text message to a local `wrangler dev`.
// Usage: node --env-file=.dev.vars scripts/send-test-webhook.mjs "12627 HUP" [url]
import { createHmac, randomUUID } from "node:crypto";

const text = process.argv[2] ?? "12627";
const url = process.argv[3] ?? "http://localhost:8787/webhook";
const secret = process.env.WHATSAPP_APP_SECRET;
if (!secret) throw new Error("WHATSAPP_APP_SECRET missing");

const body = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA_ID", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "15550000000", phone_number_id: "111" },
    contacts: [{ profile: { name: "Local Test" }, wa_id: "919800000001" }],
    messages: [{ from: "919800000001", id: `wamid.local-${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
  } }] }],
});
const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
const res = await fetch(url, { method: "POST", body, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig } });
console.log(res.status, await res.text());
