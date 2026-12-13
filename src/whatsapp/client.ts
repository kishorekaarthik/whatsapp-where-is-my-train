const GRAPH = "https://graph.facebook.com/v23.0";

export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  dryRun: boolean;
}

export async function sendText(cfg: WhatsAppConfig, to: string, body: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (cfg.dryRun) {
    console.log(`[DRY_RUN] to=${to} body=\n${body}`);
    return;
  }
  const res = await fetchImpl(`${GRAPH}/${cfg.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body } }),
  });
  if (!res.ok) throw new Error(`WhatsApp send failed: HTTP ${res.status} ${await res.text()}`);
}
