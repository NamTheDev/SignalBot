import { lstatSync, chmodSync, unlinkSync } from "node:fs";
import { createServer, connect } from "node:net";
import { dirname, join } from "node:path";
import { socketPath } from "./signal-rpc";

export const LIMIT = 10;
const TTL = 24 * 3600_000;
const MAX_RESPONSE = 32768;
const unavailable = "Recent replies unavailable. Check the SignalBot receiver.";
export const latestPath = () => process.env.SIGNALBOT_LATEST_SOCKET ?? join(dirname(dirname(socketPath())), "signalbot-latest.sock");
type Entry = { key: string; timestamp: number; expires: number; body: string };

export function latestMailbox(now = Date.now) {
  let entries: Entry[] = [];
  const removed = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function clean() {
    clearTimeout(timer);
    const time = now();
    entries = entries.filter(e => e.expires > time);
    for (const [key, expires] of removed) if (expires <= time) removed.delete(key);
    const next = Math.min(...entries.map(e => e.expires), ...removed.values());
    if (next < Infinity) { timer = setTimeout(clean, Math.max(1, next - time)); timer.unref(); }
  }
  function redact(key: string) {
    entries = entries.filter(e => e.key !== key);
    removed.delete(key);
    removed.set(key, now() + TTL);
    while (removed.size > 4096) removed.delete(removed.keys().next().value!);
    clean();
  }
  return {
    record(alert: {key:string; title:string; text:string}, timestamp: number, restricted: boolean) {
      if (restricted) { redact(alert.key); return false; }
      clean();
      if (removed.has(alert.key) || entries.some(e => e.key === alert.key)) return false;
      const time = now();
      const expires = Math.min(time, timestamp) + TTL;
      if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || expires <= time) return false;
      entries.push({key: alert.key, timestamp, expires, body: alert.title + "\n" + alert.text});
      entries.sort((a, b) => b.timestamp - a.timestamp || a.key.localeCompare(b.key));
      entries.length = Math.min(entries.length, LIMIT);
      clean();
      return entries.some(e => e.key === alert.key);
    },
    remove: redact,
    listen(path = latestPath()) {
      try {
        if (!lstatSync(path).isSocket()) throw Error("Unexpected reply socket path.");
        unlinkSync(path);
      } catch(e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
      const server = createServer(peer => {
        peer.on("error", () => {}); // No user data or errors in the journal.
        peer.setTimeout(2000, () => peer.destroy());
        peer.once("data", chunk => {
          if (chunk.toString("utf8") !== "get\n") { peer.destroy(); return; }
          clean();
          peer.end(JSON.stringify(entries.map(e => e.body)) + "\n");
        });
      });
      server.listen(path, () => chmodSync(path, 0o600));
      return server;
    },
  };
}

export function getLatest(path = latestPath()): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const peer = connect({ path });
    let data = "";
    const fail = () => { peer.destroy(); reject(Error(unavailable)); };
    peer.setTimeout(2500, fail);
    peer.setEncoding("utf8");
    peer.on("error", fail);
    peer.once("connect", () => peer.write("get\n"));
    peer.on("data", chunk => {
      data += chunk;
      if (data.length > MAX_RESPONSE) return fail();
      const end = data.indexOf("\n");
      if (end === -1) return;
      try {
        const value: unknown = JSON.parse(data.slice(0, end));
        // Gracefully tolerate the one-message receiver during a rolling upgrade.
        if (value === null) resolve([]);
        else if (typeof value === "string") resolve([value]);
        else if (Array.isArray(value) && value.length <= LIMIT && value.every(x => typeof x === "string")) resolve(value);
        else return fail();
        peer.destroy();
      } catch { fail(); }
    });
    peer.on("close", () => reject(Error(unavailable)));
  });
}
