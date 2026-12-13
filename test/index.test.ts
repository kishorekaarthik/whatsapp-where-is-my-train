import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import metaText from "./fixtures/meta-text.json";

async function sign(body: string, secret = "test-secret") {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function call(req: Request) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

function payload(text: string, id: string) {
  const p = JSON.parse(JSON.stringify(metaText));
  p.entry[0].changes[0].value.messages[0].text.body = text;
  p.entry[0].changes[0].value.messages[0].id = id;
  return JSON.stringify(p);
}

afterEach(() => vi.restoreAllMocks());

describe("worker fetch", () => {
  it("verifies the webhook subscription", async () => {
    const ok = await call(new Request("https://x/webhook?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=abc"));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("abc");
    const bad = await call(new Request("https://x/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc"));
    expect(bad.status).toBe(403);
  });

  it("rejects a bad signature", async () => {
    const body = payload("hello", "wamid.IDX1");
    const res = await call(new Request("https://x/webhook", { method: "POST", body, headers: { "X-Hub-Signature-256": "sha256=00" } }));
    expect(res.status).toBe(401);
  });

  it("accepts a signed message and processes it in the background (dry run, no Graph call)", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const body = payload("hello", "wamid.IDX2");
    const res = await call(new Request("https://x/webhook", { method: "POST", body, headers: { "X-Hub-Signature-256": await sign(body) } }));
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT id FROM processed_messages WHERE id = 'wamid.IDX2'").first();
    expect(row).not.toBeNull();
    expect(spy.mock.calls.some(([u]) => String(u).includes("graph.facebook.com"))).toBe(false);
    expect(log.mock.calls.some(([m]) => String(m).startsWith("[DRY_RUN] to=919800000001"))).toBe(true);
  });

  it("invalid JSON with a valid signature is accepted and ignored", async () => {
    const body = "not json";
    const res = await call(new Request("https://x/webhook", { method: "POST", body, headers: { "X-Hub-Signature-256": await sign(body) } }));
    expect(res.status).toBe(200);
  });

  it("serves a privacy policy page", async () => {
    const res = await call(new Request("https://x/privacy"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("<title>privacy policy");
    expect(html).toContain("phone number");
    expect(html).toContain("30 days");
    expect(html).toContain("railradar");
    expect(html).toContain("deleting your data");
    // casual, all-lowercase copy: no capitalised words in the visible text
    const text = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ");
    expect(text).not.toMatch(/[A-Z]/);
  });

  it("serves a terms of service page", async () => {
    const res = await call(new Request("https://x/terms"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("<title>terms of service");
    expect(html).toContain("no guarantees");
    expect(html).toContain("railradar");
    expect(html).toContain('href="/privacy"');
    const text = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ");
    expect(text).not.toMatch(/[A-Z]/);
  });

  it("other paths are 404", async () => {
    expect((await call(new Request("https://x/"))).status).toBe(404);
    expect((await call(new Request("https://x/webhook", { method: "PUT" }))).status).toBe(404);
  });
});

describe("worker scheduled", () => {
  it("runs alert checks without throwing", async () => {
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ scheduledTime: Date.now(), cron: "*/5 * * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
  });
});
