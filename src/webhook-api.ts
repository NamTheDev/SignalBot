import { createHash, timingSafeEqual } from "node:crypto";
import { message } from "./cli";
import { onlyAccount, rpc, sendText, type Rpc } from "./signal-rpc";
import { keyPattern, loadWebhookKey } from "./webhook-secret";

const MAX_BODY = 16 * 1024;
const digest = (value: string) => createHash("sha256").update(value).digest();
const json = (data: object, status: number, extra: Record<string, string> = {}) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra },
});

export function serveWebhookApi(key: string, port: number, call: Rpc = rpc) {
  if (!keyPattern.test(key) || !Number.isInteger(port) || port < 0 || port > 65535)
    throw Error("Invalid webhook API configuration.");
  const expected = digest(key);
  let sending = false;
  return Bun.serve({
    hostname: "127.0.0.1", port, maxRequestBodySize: MAX_BODY, idleTimeout: 10,
    async fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname !== "/v1/send" || url.search) return json({ error: "not_found" }, 404);
      if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const authorization = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/);
      if (!authorization || !timingSafeEqual(digest(authorization[1]!), expected))
        return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
      if (req.headers.has("origin")) return json({ error: "browser_origins_not_allowed" }, 403);
      if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
        return json({ error: "expected_json" }, 415);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let body: string;
      try {
        const data: unknown = await Promise.race([req.json(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("Body timeout.")), 5_000);
        })]);
        if (!data || typeof data !== "object" || Array.isArray(data) ||
            Object.keys(data).length !== 1 || !("text" in data) || typeof data.text !== "string")
          return json({ error: "expected_text_only" }, 400);
        body = message(data.text);
      } catch {
        return json({ error: "invalid_body" }, 400);
      } finally { clearTimeout(timer); }
      if (sending) return json({ error: "send_in_progress" }, 429);
      sending = true;
      server.timeout(req, 80);
      try {
        const account = await onlyAccount(call);
        await sendText(call, account, body);
        return json({ status: "accepted" }, 200);
      } catch {
        return json({ error: "send_not_confirmed", retry: "Check Signal before retrying." }, 503);
      } finally { sending = false; }
    },
  });
}

if (import.meta.main) {
  try {
    const path = Bun.env.SIGNALBOT_API_KEY_FILE;
    const port = Number(Bun.env.SIGNALBOT_API_PORT ?? "8794");
    if (!path || !port) throw Error("Missing or invalid webhook API configuration.");
    serveWebhookApi(loadWebhookKey(path), port);
    console.log("SignalBot webhook API is listening on loopback.");
  } catch {
    console.error("SignalBot webhook API could not start; check its key file and port.");
    process.exitCode = 1;
  }
}
