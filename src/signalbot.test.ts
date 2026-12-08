import { expect, test } from "bun:test";
import { parse, message, MAX } from "./cli";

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
