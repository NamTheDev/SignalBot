import { createHash } from "node:crypto";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { connect } from "node:net";
import { join } from "node:path";
import { publishNtfy } from "./ntfy";
import { latestMailbox } from "./latest";
import { startBridge } from "./bridge";

const path = process.env.SIGNALBOT_SOCKET ?? join(process.env.XDG_RUNTIME_DIR ?? "/run/user/" + process.getuid!(), "signalbot", "rpc.sock");
const topic = process.env.SIGNALBOT_NTFY_URL ?? "http://127.0.0.1:8793/nambot-replies";
const credential = process.env.SIGNALBOT_NTFY_AUTH_FILE ?? join(homedir(), ".config", "nambot-ntfy", "publisher-auth");
const readiness = process.env.SIGNALBOT_READY_FILE;
const setReady = (active: boolean) => {
  if (!readiness) return;
  if (active) writeFileSync(readiness, "ready\n", { mode: 0o600 });
  else try { unlinkSync(readiness); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
};
const attachmentAlert = "New Signal attachment. Open Signal to view it.";
const cap = 1024 * 1024;
const aci = /^(?:aci:)?([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i;
const obj = (x: unknown): Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {};
const uuid = (x: unknown) => typeof x === "string" ? aci.exec(x)?.[1]?.toLowerCase() : undefined;

export function accountIds(result: unknown): Set<string> {
  return new Set((Array.isArray(result) ? result : []).map(x => uuid(obj(x).aci)).filter((x): x is string => x !== undefined));
}

export function safeText(text: string): string {
  const cleaned = text.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\+?\p{Nd}(?:[\s().\-‐‑‒–—−]*\p{Nd}){6,}/gu, "[number hidden]").trim();
  return Array.from(cleaned).slice(0, 500).join("");
}
export function safeTitle(env: Record<string, unknown>): string {
  const username = env.sourceUsername;
  if (typeof username === "string" && /^[A-Za-z_][A-Za-z0-9_]{2,31}\.[0-9]{2,9}$/.test(username)) return username;
  if (typeof env.sourceName !== "string") return "Signal";
  const name = Array.from(safeText(env.sourceName).replace(/\p{N}+/gu, "•")).slice(0, 70).join("");
  return /[A-Za-z\p{L}]/u.test(name.replaceAll("[number hidden]", "")) ? name : "Signal";
}

export function incomingAlert(payload: unknown, self: ReadonlySet<string>, mailbox?: ReturnType<typeof latestMailbox>, bridge?: ReturnType<typeof startBridge>): { key: string; title: string; text: string } | undefined {
  const event = obj(payload);
  if (event.jsonrpc !== "2.0" || event.method !== "receive" || self.size === 0) return;
  const params = obj(event.params);
  const env = obj(obj(params.result).envelope ?? params.envelope);
  const data = obj(env.dataMessage);
  const sender = uuid(env.sourceUuid);
  if (!sender || self.has(sender) || env.syncMessage || env.receiptMessage || env.typingMessage) return;
  const keyFor = (ts: number) => createHash("sha256").update(sender + ":" + ts).digest("hex");
  const deleted = obj(data.remoteDelete);
  const target = deleted.targetSentTimestamp ?? deleted.timestamp;
  if (typeof target === "number" && Number.isSafeInteger(target)) mailbox?.remove(keyFor(target));
  if (data.reaction || data.remoteDelete || data.isEndSession || data.endSession || data.isExpirationUpdate ||
      data.expirationUpdate || data.profileKeyUpdate || data.isProfileKeyUpdate) return;
  const group = obj(data.groupInfo);
  if (typeof group.type === "string" && group.type !== "DELIVER") return;
  const content = (typeof data.message === "string" && data.message.length > 0) ||
    (Array.isArray(data.attachments) && data.attachments.length > 0) || data.sticker != null ||
    (Array.isArray(data.contacts) && data.contacts.length > 0);
  const timestamp = data.timestamp ?? env.timestamp;
  if (!content || typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0) return;
  const key = keyFor(timestamp);
  const text = typeof data.message === "string" ? safeText(data.message) : "";
  const alert = { key, title: safeTitle(env), text: text || attachmentAlert };
  const restricted = data.viewOnce === true || (typeof data.expiresInSeconds === "number" && data.expiresInSeconds > 0);
  mailbox?.record(alert, timestamp, restricted);
  bridge?.(sender, data, alert);
  return alert;
}

export function parseFrames(limit: number, callback: (line: string) => void) {
  let pending = Buffer.alloc(0), skip = false;
  return (chunk: Buffer) => {
    let offset = 0;
    while (offset < chunk.length) {
      const newline = chunk.indexOf(10, offset), end = newline < 0 ? chunk.length : newline;
      if (!skip && pending.length + end - offset > limit) {
        skip = true;
        pending = Buffer.alloc(0);
      }
      if (!skip) {
        const part = chunk.subarray(offset, end);
        pending = Buffer.concat([pending, part]);
      }
      if (newline < 0) return;
      if (!skip && pending.length) callback(pending.toString("utf8"));
      pending = Buffer.alloc(0);
      skip = false;
      offset = newline + 1;
    }
  };
}

export function newAlerts(publish: (alert: { title: string; text: string }) => Promise<void>, schedule = setTimeout, now = Date.now) {
  const seen = new Map<string, number>();
  const pending: { title: string; text: string; at: number; tries: number }[] = [];
  let scheduled = false, active = false;
  const queue = (delay: number) => {
    if (scheduled || active) return;
    scheduled = true;
    schedule(() => { scheduled = false; void flush(); }, delay);
  };
  async function flush() {
    if (active) return;
    while (pending.length && now() - pending[0]!.at > 30 * 60000) pending.shift();
    const item = pending[0];
    if (!item) return;
    active = true;
    let next = 1000;
    try {
      await publish({title: item.title, text: item.text});
      pending.shift();
    } catch {
      item.tries++;
      if (item.tries >= 7) pending.shift();
      next = Math.min(120000, 5000 * 2 ** item.tries);
    } finally {
      active = false;
      if (pending.length > 0) queue(next);
    }
  }
  return ({ key, title, text }: { key: string; title: string; text: string }) => {
    const t = now(), prior = seen.get(key);
    if (prior !== undefined && t - prior < 24 * 3600000) return;
    if (pending.length >= 100) return;
    seen.delete(key);
    while (seen.size >= 4096) {
      const oldest = seen.keys().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    seen.set(key, t);
    pending.push({ title, text, at: t, tries: 0 });
    queue(1000);
  };
}

function watch() {
  setReady(false);
  if (!existsSync(credential)) throw new Error("Missing notification credential.");
  const enqueue = newAlerts(alert => publishNtfy(topic, credential, alert));
  const mailbox = latestMailbox();
  mailbox.listen();
  const bridge = startBridge(credential);
  const routed = new Map<string, number>();
  const notifyRoute: typeof bridge = (sender, data, alert) => {
    const { key } = alert;
    const ts = Date.now();
    if ((routed.get(key) ?? 0) > ts - 86_400_000) return;
    routed.delete(key);
    while (routed.size >= 4096) routed.delete(routed.keys().next().value!);
    routed.set(key, ts);
    bridge(sender, data, alert);
  };
  let wait = 1000;
  function open() {
    const sock = connect(path);
    let phase: "accounts" | "subscribing" | "subscribed" = "accounts";
    let self: Set<string> = new Set();
    const expire = setTimeout(() => sock.destroy(), 20000);
    const rpc = (id: string, method: string) => sock.write(JSON.stringify({ jsonrpc: "2.0", id, method }) + "\n");
    sock.once("connect", () => rpc("accounts", "listAccounts"));
    sock.on("data", parseFrames(cap, line => {
      try {
        const msg = obj(JSON.parse(line));
        if (msg.id === "accounts" && phase === "accounts") {
          self = accountIds(msg.result);
          if (self.size === 0) { sock.destroy(); return; }
          phase = "subscribing";
          rpc("subscription", "subscribeReceive");
        } else if (msg.id === "subscription" && phase === "subscribing") {
          if (typeof msg.result !== "number") { sock.destroy(); return; }
          setReady(true);
          phase = "subscribed";
          clearTimeout(expire);
          wait = 1000;
        } else if (phase !== "accounts") {
          const alert = incomingAlert(msg, self, mailbox, notifyRoute);
          if (alert) enqueue(alert);
        }
      } catch { /* Never reflect raw envelopes or errors. */ }
    }));
    sock.on("error", () => { /* Retried after close. */ });
    sock.once("close", () => {
      setReady(false);
      clearTimeout(expire);
      setTimeout(open, wait);
      wait = Math.min(wait * 2, 15000);
    });
  }
  open();
}

if (import.meta.main) {
  try { watch(); }
  catch { console.error("Signal receiver could not start."); process.exitCode = 1; }
}
