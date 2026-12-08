import { createHmac } from "node:crypto";
import { keyPattern, loadWebhookKey } from "./webhook-secret";

export function createOutgoingWebhook(destination: string, key: string, post = fetch, now = Date.now) {
  const url = new URL(destination);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search ||
      !keyPattern.test(key)) throw Error("Invalid outgoing webhook configuration.");
  let active = 0;
  return async ({ title, text }: { title: string; text: string }) => {
    if (active >= 4) return;
    active++;
    try {
      const timestamp = String(Math.floor(now() / 1000));
      const body = JSON.stringify({ event: "signal.message", sender: title, text });
      const signature = createHmac("sha256", Buffer.from(key, "hex")).update(timestamp + "." + body).digest("hex");
      const response = await post(url.href, {
        method: "POST", headers: {
          "Content-Type": "application/json", "X-SignalBot-Timestamp": timestamp, "X-SignalBot-Signature": "sha256=" + signature,
        },
        body, redirect: "error", signal: AbortSignal.timeout(5_000),
      });
      await response.body?.cancel();
    } catch { /* Best effort; never log messages, endpoints or secrets. */ }
    finally { active--; }
  };
}

export function configuredOutgoingWebhook(env = process.env) {
  const url = env.SIGNALBOT_WEBHOOK_URL, secretPath = env.SIGNALBOT_WEBHOOK_KEY_FILE;
  if (!url && !secretPath) return undefined;
  if (!url || !secretPath) throw Error("Outgoing webhook requires both URL and key file.");
  return createOutgoingWebhook(url, loadWebhookKey(secretPath));
}
