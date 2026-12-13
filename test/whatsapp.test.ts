import { describe, expect, it } from "vitest";
import { sendText } from "../src/whatsapp/client";
import { parseIncoming, verifySignature } from "../src/whatsapp/webhook";
import metaImage from "./fixtures/meta-image.json";
import metaStatus from "./fixtures/meta-status.json";
import metaText from "./fixtures/meta-text.json";

async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("verifySignature", () => {
  it("accepts a valid signature and rejects bad ones", async () => {
    const body = JSON.stringify(metaText);
    const hex = await hmacHex("s3cret", body);
    expect(await verifySignature(body, `sha256=${hex}`, "s3cret")).toBe(true);
    expect(await verifySignature(body + " ", `sha256=${hex}`, "s3cret")).toBe(false);
    expect(await verifySignature(body, null, "s3cret")).toBe(false);
    expect(await verifySignature(body, `sha1=${hex}`, "s3cret")).toBe(false);
    expect(await verifySignature(body, `sha256=${hex}`, "other")).toBe(false);
  });
});

describe("parseIncoming", () => {
  it("text message", () => {
    expect(parseIncoming(metaText)).toEqual([
      { id: "wamid.TEXT1", from: "919800000001", text: "12627 KPD", type: "text", timestamp: 1765600000000 },
    ]);
  });
  it("status-only payload gives nothing", () => expect(parseIncoming(metaStatus)).toEqual([]));
  it("image gives text null", () => {
    const [m] = parseIncoming(metaImage);
    expect(m.text).toBeNull();
    expect(m.id).toBe("wamid.IMG1");
    expect(m.type).toBe("image");
  });
  it("malformed input gives nothing", () => {
    expect(parseIncoming(null)).toEqual([]);
    expect(parseIncoming({ entry: "x" })).toEqual([]);
    expect(parseIncoming({ entry: [{ changes: [{ value: { messages: [{}] } }] }] })).toEqual([]);
  });
});

describe("sendText", () => {
  const cfg = { token: "tok", phoneNumberId: "111", dryRun: false };
  it("posts to the Graph API", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(u), init: init! });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    await sendText(cfg, "919800000001", "hello", f);
    expect(calls[0].url).toBe("https://graph.facebook.com/v23.0/111/messages");
    expect(new Headers(calls[0].init.headers).get("Authorization")).toBe("Bearer tok");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      messaging_product: "whatsapp", to: "919800000001", type: "text", text: { body: "hello" },
    });
  });
  it("dry run makes no fetch", async () => {
    let n = 0;
    await sendText({ ...cfg, dryRun: true }, "9198", "hi", (async () => {
      n++;
      return new Response("{}");
    }) as typeof fetch);
    expect(n).toBe(0);
  });
  it("non-2xx throws", async () => {
    const f = (async () => new Response("bad", { status: 400 })) as typeof fetch;
    await expect(sendText(cfg, "9198", "hi", f)).rejects.toThrow();
  });
});
