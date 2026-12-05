import { expect, test } from "bun:test";
import { parse, message, MAX } from "./cli";
import { publishNtfy } from "./ntfy";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("send accepts only interactive input; get takes no arguments", () => {
  expect(() => parse(["send", "$(no shell)"])).toThrow("Run msg send");
  expect(parse(["send"])).toEqual({type:"send",stdin:false,text:""});
  expect(() => parse(["send", "--stdin"])).toThrow("Run msg send");
  expect(parse(["get"])).toEqual({type:"get"});
  expect(() => parse(["get", "extra"])).toThrow();
  expect(parse(["self", "Hello"])).toEqual({type:"self",stdin:false,text:"Hello"});
  expect(parse(["link"])).toEqual({type:"link"});
  expect(() => parse(["--other", "Hello"])).toThrow();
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
