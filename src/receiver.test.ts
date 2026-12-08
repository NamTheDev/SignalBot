import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountIds, incomingAlert, parseFrames, safeText, safeTitle } from "./receiver";
import { getLatest, latestMailbox } from "./latest";

const me = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const friend = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const self = accountIds([{ aci: me }]);
const event = (env: object) => ({ jsonrpc: "2.0", method: "receive", params: { subscription: 1, result: { envelope: env } } });

test("only messages, never self, receipts, sync, typing, reactions, or group updates", () => {
  const dataMessage = { message: "private fixture", timestamp: 50 };
  const received = { sourceUuid: friend, dataMessage };
  const digest = incomingAlert(event(received), self);
  expect(digest?.key).toMatch(/^[0-9a-f]{64}$/);
  expect(incomingAlert(event({ ...received, dataMessage: { ...dataMessage, message: "changed fixture" } }), self)?.key).toBe(digest?.key);
  expect(incomingAlert(event({ sourceUuid: friend, dataMessage: { timestamp: 51, attachments: [{}] } }), self)).toBeDefined();
  for (const envelope of [
    { ...received, sourceUuid: me },
    { ...received, syncMessage: {} },
    { ...received, typingMessage: {} },
    { ...received, receiptMessage: {} },
    { ...received, dataMessage: { ...dataMessage, reaction: {} } },
    { ...received, dataMessage: { ...dataMessage, groupInfo: { type: "UPDATE" } } },
    { ...received, dataMessage: { timestamp: 51 } },
    { dataMessage },
  ]) expect(incomingAlert(event(envelope), self)).toBeUndefined();
  expect(incomingAlert(event(received), new Set())).toBeUndefined();
  expect(incomingAlert({ jsonrpc: "2.0", method: "receive", params: { envelope: received } }, self)).toEqual(digest);
});

test("bounded line decoder survives fragmented and oversized frames, including split UTF-8", () => {
  const lines: string[] = [];
  const read = parseFrames(8, line => lines.push(line));
  const buff = Buffer.from("a🙂\n");
  read(buff.subarray(0, 3));
  read(buff.subarray(3));
  read(Buffer.from("012345"));
  read(Buffer.from("6789012345678\nok\n"));
  expect(lines).toEqual(["a🙂", "ok"]);
});

test("sanitizes private content and uses actual usernames or safe display names", () => {
  const text = safeText("Meet at 6. ＋８４ １２۳-۴۵۶७८; (202) 555.0123 " + String.fromCharCode(0x202e, 27) + "check");
  expect(text).toContain("Meet at 6.");
  expect(text.match(/\[number hidden\]/g)?.length).toBe(2);
  expect(text).not.toContain("555");
  expect(/[\p{Cc}\p{Cf}]/u.test(text)).toBe(false);
  expect(safeText("🙂".repeat(800)).length).toBe(1000);
  expect(safeTitle({sourceUsername:"example.01",sourceName:"Ignored"})).toBe("example.01");
  expect(safeTitle({sourceName:"123 456"})).toBe("Signal");
  expect(safeTitle({sourceName:"Friend 123"})).toBe("Friend •");
  expect(incomingAlert(event({ sourceUuid: friend, dataMessage: { message: "hello +84 555 1234", timestamp: 60 } }), self)?.text).toBe("hello [number hidden]");
});

test("receiver process subscribes over Unix and keeps only sanitized replies in its local mailbox", async () => {
  const dir = mkdtempSync(join(tmpdir(), "signalbot-receiver-test-"));
  const socket = join(dir, "rpc.sock"), latest = join(dir, "latest.sock");
  const at = Date.now();
  const rpc = createServer(client => {
    const send = (x: unknown) => client.write(JSON.stringify(x) + "\n");
    client.on("data", parseFrames(1024, line => {
      const request = JSON.parse(line) as {method: string; id: string};
      if (request.method === "listAccounts") {
        send({jsonrpc:"2.0", id: request.id, result: [{aci: me}]});
      } else if (request.method === "subscribeReceive") {
        send({jsonrpc:"2.0", id: request.id, result: 1});
        const envelope = {sourceUuid: friend, sourceName: "Bạn", dataMessage: {timestamp: at, message: "Meet at 6, then try +84 123 4567"}};
        send(event(envelope));
        send(event(envelope));
        send(event({...envelope, sourceUuid: me}));
        send(event({...envelope, dataMessage: {timestamp: at+1, attachments: [{}]}}));
      }
    }));
  });
  await new Promise<void>((resolve, reject) => { rpc.once("error", reject); rpc.listen(socket, resolve); });
  const proc = Bun.spawn([process.execPath, "src/receiver.ts"], {
    env: {...process.env, SIGNALBOT_SOCKET: socket, SIGNALBOT_LATEST_SOCKET: latest},
    stdout: "ignore", stderr: "ignore",
  });
  try {
    const deadline = Date.now() + 6000;

    let replies: string[] = [];
    while (Date.now() < deadline) {
      try { replies = await getLatest(latest); } catch { /* Wait for the socket. */ }
      if (replies.length === 2) break;
      await Bun.sleep(30);
    }
    expect(replies).toEqual(["Bạn\nNew Signal attachment. Open Signal to view it.", "Bạn\nMeet at 6, then try [number hidden]"]);
    expect(statSync(latest).mode & 0o777).toBe(0o600);
  } finally {
    proc.kill();
    await proc.exited;
    await new Promise<void>(resolve => rpc.close(() => resolve()));
    rmSync(dir, {recursive:true});
  }
}, 8000);

test("reply history is bounded, ordered, masked, and removes expired and deleted content", async () => {
  const dir = mkdtempSync(join(tmpdir(), "signalbot-latest-test-"));
  const at = Date.now(), day = 24 * 3600_000;
  let time = at;
  const socket = join(dir, "latest.sock"), mailbox = latestMailbox(() => time);
  const server = mailbox.listen(socket);
  const receive = (dataMessage: object, sourceUuid = friend) =>
    incomingAlert(event({sourceUuid, sourceName:"Friend", dataMessage}), self, mailbox);
  try {
    await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    expect(await getLatest(socket)).toEqual([]);
    for (let i=10; i>=0; i--) receive({timestamp: at-i, message: "Reply " + i});
    receive({ timestamp: at, message: "Duplicate" });
    receive({ timestamp: at+1, message: "Outgoing" }, me);
    receive({ timestamp: at+2, message: "Private", expiresInSeconds: 10 });
    receive({ timestamp: at+3, message: "View once", viewOnce: true });
    expect(await getLatest(socket)).toEqual(Array.from({length:10},(_,i)=> "Friend\nReply " + i));
    receive({ timestamp: at+4, remoteDelete: { targetSentTimestamp: at } });
    receive({ timestamp: at, message: "Replayed deletion" });
    receive({ timestamp: at+5, message: "New +84 123 4567" });
    expect(await getLatest(socket)).toEqual(["Friend\nNew [number hidden]", ...Array.from({length:9},(_,i)=>"Friend\nReply " + (i+1))]);
    time=at+day-4;
    expect(await getLatest(socket)).toEqual(["Friend\nNew [number hidden]", "Friend\nReply 1", "Friend\nReply 2", "Friend\nReply 3"]);
    time=at+day;
    expect(await getLatest(socket)).toEqual([]);
    receive({ timestamp: at-1, message: "Expired replay" });
    expect(await getLatest(socket)).toEqual([]);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(dir, {recursive: true});
  }
});
