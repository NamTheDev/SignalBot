import { lstatSync, chmodSync, unlinkSync } from "node:fs";
import { createServer, connect } from "node:net";
import { dirname, join } from "node:path";
import { socketPath } from "./signal-rpc";

const TTL = 24 * 3600_000;
const unavailable = "Latest reply unavailable. Check the SignalBot receiver.";
export const latestPath = () => process.env.SIGNALBOT_LATEST_SOCKET ?? join(dirname(dirname(socketPath())), "signalbot-latest.sock");

export function latestMailbox(now = Date.now) {
  let newest = 0, key: string | undefined, body: string | undefined;
  let expires: ReturnType<typeof setTimeout> | undefined;
  function clear() { clearTimeout(expires); body = undefined; }
  return {
    record(alert: {key:string; title:string; text:string}, timestamp: number, restricted: boolean) {
      if (timestamp <= newest) return;
      newest = timestamp;
      key = alert.key;
      clear();
      if (restricted) return;
      const duration = Math.min(TTL, timestamp + TTL - now());
      if (duration <= 0) return;
      body = alert.title + "\n" + alert.text;
      expires = setTimeout(clear, duration);
      expires.unref();
    },
    remove(target: string) { if (key === target) clear(); },
    listen(path = latestPath()) {
      try {
        if (!lstatSync(path).isSocket()) throw Error("Unexpected reply socket path.");
        unlinkSync(path);
      } catch(e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
      const server = createServer(peer => {
        peer.on("error", () => {}); // No user data or errors in the journal.
        peer.setTimeout(2000, () => peer.destroy());
        peer.once("data", () => peer.end(JSON.stringify(body ?? null) + "\n"));
      });
      server.listen(path, () => chmodSync(path, 0o600));
      return server;
    },
  };
}

export function getLatest(path = latestPath()): Promise<string | null> {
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
      if (data.length > 8192) return fail();
      const end = data.indexOf("\n");
      if (end === -1) return;
      try {
        const value: unknown = JSON.parse(data.slice(0, end));
        if (value !== null && typeof value !== "string") return fail();
        resolve(value);
        peer.destroy();
      } catch { fail(); }
    });
    peer.on("close", () => reject(Error(unavailable)));
  });
}
