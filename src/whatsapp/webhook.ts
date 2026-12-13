export interface Incoming {
  id: string;
  from: string;
  /** null for non-text messages (images, locations, ...). */
  text: string | null;
  /** WhatsApp message type: text, image, reaction, ... */
  type: string;
  /** epoch ms */
  timestamp: number;
}

const enc = new TextEncoder();

/** Checks Meta's X-Hub-Signature-256 header ("sha256=<hex>") over the raw body. */
export async function verifySignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header || !header.startsWith("sha256=") || !appSecret) return false;
  const given = header.slice(7).toLowerCase();
  const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Extracts user messages from a webhook payload; ignores delivery/read statuses. */
export function parseIncoming(payload: unknown): Incoming[] {
  const out: Incoming[] = [];
  for (const entry of arr((payload as any)?.entry)) {
    for (const change of arr(entry?.changes)) {
      for (const m of arr(change?.value?.messages)) {
        if (typeof m?.id !== "string" || typeof m?.from !== "string") continue;
        const text = m.type === "text" && typeof m.text?.body === "string" ? m.text.body : null;
        const ts = Number(m.timestamp);
        out.push({ id: m.id, from: m.from, text, type: String(m.type ?? "unknown"), timestamp: Number.isFinite(ts) ? ts * 1000 : 0 });
      }
    }
  }
  return out;
}
