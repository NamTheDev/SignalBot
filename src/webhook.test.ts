import { createHmac } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { serveWebhookApi } from "./webhook-api";
import { createOutgoingWebhook, configuredOutgoingWebhook } from "./outgoing-webhook";
import { loadWebhookKey } from "./webhook-secret";
import { accountIds, incomingAlert } from "./receiver";
import { latestMailbox } from "./latest";

const key = "a1".repeat(32);
const account = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const contact = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("HTTP webhook verifies exact bearer auth and restricts sends to Note to Self", async () => {
  const calls: unknown[] = [];
  const server = serveWebhookApi(key, 0, async (method, params) => {
    calls.push([method, params]);
    return method === "listAccounts" ? [{ aci: account }] : { results: [{ type: "SUCCESS" }] };
  });
  const url = "http://127.0.0.1:" + server.port + "/v1/send";
  function post(body: string, authorization?: string, extra?: Record<string, string>) {
    return fetch(url, { method: "POST", body, headers: {
      "Content-Type": "application/json", ...(authorization && { Authorization: authorization }), ...extra,
    } });
  }
  try {
    expect(server.hostname).toBe("127.0.0.1");
    for (const auth of [undefined, "Bearer", "Bearer " + "b".repeat(64), "Bearer " + key + ", Bearer " + key]) {
      expect((await post('{"text":"ignored"}', auth)).status).toBe(401);
    }
    expect((await fetch(url)).status).toBe(405);
    expect((await post('{"text":"ignore"}', "Bearer " + key, { Origin: "https://example.invalid" })).status).toBe(403);
    expect((await post('{"text":"ignore"}', "Bearer " + key, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await post('{"text":"message","recipient":"other"}', "Bearer " + key)).status).toBe(400);
    expect((await post('{"text":" "}', "Bearer " + key)).status).toBe(400);
    expect((await post("not JSON", "Bearer " + key)).status).toBe(400);
    expect((await post(JSON.stringify({text: "x".repeat(25_000)}), "Bearer " + key)).status).toBe(413);
    expect(calls).toEqual([]);
    const ok = await post('{"text":"Test café"}', "Bearer " + key);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "accepted" });
    expect(calls).toEqual([["listAccounts", undefined], ["send", { account, message: "Test café", noteToSelf: true }]]);
  } finally { server.stop(true); }
});

test("HTTP sends do not auto-retry and serialize Signal sends", async () => {
  let count = 0;
  let started!: () => void;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const entered = new Promise<void>(resolve => { started = resolve; });
  const server = serveWebhookApi(key, 0, async (method) => {
    if (method === "listAccounts") return [{ aci: account }];
    count++;
    started();
    await pending;
    throw Error("private internal failure");
  });
  const post = () => fetch("http://127.0.0.1:" + server.port + "/v1/send", {
    method: "POST", body: '{"text":"hello"}', headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
  });
  try {
    const first = post();
    await entered;
    expect((await post()).status).toBe(429);
    finish();
    const result = await first;
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "send_not_confirmed", retry: "Check Signal before retrying." });
    expect(count).toBe(1);
  } finally { finish(); server.stop(true); }
});

test("outgoing HTTPS payload signs the raw body and excludes replay, self, groups, and restricted Signal events", async () => {
  const now = 1_800_000_000_000;
  const sent: { url: unknown; init: RequestInit | undefined }[] = [];
  const mock = (async (url: unknown, init?: RequestInit) => {
    sent.push({ url, init });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const destination = "https://example.invalid/signal";
  const send = createOutgoingWebhook(destination, key, mock, () => now);
  expect(() => createOutgoingWebhook("http://example.invalid/signal", key, mock)).toThrow();
  expect(() => createOutgoingWebhook("https://user:pass@example.invalid/signal", key, mock)).toThrow();
  expect(configuredOutgoingWebhook({})).toBeUndefined();
  expect(() => configuredOutgoingWebhook({ SIGNALBOT_WEBHOOK_URL: destination })).toThrow();

  const mailbox = latestMailbox(() => now);
  const self = accountIds([{ aci: account }]);
  const got = (dataMessage: object, sourceUuid = contact) =>
    incomingAlert({ jsonrpc: "2.0", method: "receive", params: { envelope: {
      sourceUuid, sourceName: "Sam", dataMessage,
    } } }, self, mailbox, send, () => now);
  got({ timestamp: now, message: "Hello +84 999 123 456" });
  got({ timestamp: now, message: "replay" });
  got({ timestamp: now - 1, message: "self" }, account);
  got({ timestamp: now - 2, message: "group", groupInfo: { type: "DELIVER" } });
  got({ timestamp: now - 3, message: "restricted", expiresInSeconds: 300 });
  got({ timestamp: now - 4, message: "view once", viewOnce: true });
  got({ timestamp: now - 5, attachments: [{}] });
  got({ timestamp: now - 60_001, message: "old" });
  expect(sent).toHaveLength(1);
  const req = sent[0]!;
  expect(req.url).toBe(destination);
  expect(req.init?.redirect).toBe("error");
  const payload = '{"event":"signal.message","sender":"Sam","text":"Hello [number hidden]"}';
  expect(req.init?.body).toBe(payload);
  const headers = new Headers(req.init?.headers);
  const ts = headers.get("X-SignalBot-Timestamp");
  expect(ts).toBe("1800000000");
  expect(headers.get("X-SignalBot-Signature")).toBe(
    "sha256=" + createHmac("sha256", Buffer.from(key, "hex")).update(ts + "." + payload).digest("hex"),
  );
});

test("a key must be a regular owner-only file; symlink and permissive mode are rejected", () => {
  const dir = mkdtempSync(join(tmpdir(), "signalbot-keys-"));
  try {
    const path = join(dir, "key");
    writeFileSync(path, key + "\n", { mode: 0o600 });
    expect(loadWebhookKey(path)).toBe(key);
    symlinkSync(path, join(dir, "alias"));
    expect(() => loadWebhookKey(join(dir, "alias"))).toThrow();
    chmodSync(path, 0o644);
    expect(() => loadWebhookKey(path)).toThrow();
  } finally { rmSync(dir, { recursive: true }); }
});
