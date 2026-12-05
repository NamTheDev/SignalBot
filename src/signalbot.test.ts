import { expect, test } from "bun:test";
import { parse, message, MAX } from "./cli";
import { publishNtfy } from "./ntfy";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("accepts an explicit recipient and treats shell metacharacters as text", () => {
  expect(parse(["send", "+12025550123", "$(no shell)"])).toEqual({type:"send",recipient:"+12025550123",text:"$(no shell)"});
  expect(parse(["send","u:friend.01"])).toEqual({type:"send",recipient:"u:friend.01",text:""});
  expect(parse(["self", "Hello"])).toEqual({type:"send",recipient:null,text:"Hello"});
  expect(parse(["link"])).toEqual({type:"link"});
  for(const x of ["--help","-a","+12025550123,+84912345679",""]) expect(() => parse(["send", x, "hello"])).toThrow();
});
test("checks size and preserves Unicode text", () => {
  expect(message("Chào! ☕\nsecond")).toBe("Chào! ☕\nsecond");
  for(const x of [" ", "a\0b", "a".repeat(MAX+1)]) expect(() => message(x)).toThrow();
});
test("ntfy authenticates only to loopback and posts the requested alert", async () => {
  const dir = mkdtempSync(join(tmpdir(), "signal-notify-"));
  const auth = join(dir, "auth");
  const key = "nambot:" + "a".repeat(32);
  writeFileSync(auth, key, {mode:0o600});
  try {
    let calls = 0;
    const request = async (url: string, options: Parameters<typeof fetch>[1]) => {
      calls++;
      expect(url).toBe("http://127.0.0.1:8793/nambot-replies");
      expect(new Headers(options?.headers).get("Authorization")).toBe("Basic " + Buffer.from(key).toString("base64"));
      expect(options?.body).toBe("New alert");
      expect(options?.redirect).toBe("error");
      return new Response("{}");
    };
    const alert={title:"Test",text:"New alert"};
    await publishNtfy("http://127.0.0.1:8793/nambot-replies",auth,alert,request);
    await expect(publishNtfy("https://example.invalid/nambot-replies",auth,alert,request)).rejects.toThrow("Invalid");
    expect(calls).toBe(1);
  } finally { rmSync(dir,{recursive:true}); }
});
