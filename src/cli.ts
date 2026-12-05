import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const usage = "sigmsg link\nsigmsg send <+number|u:username.01> [message]";
export const MAX = 2000;

export function parse(args: readonly string[]) {
  if (!args.length || (args.length === 1 && ["help", "--help", "-h"].includes(args[0]!))) return { type: "help" } as const;
  if (args.length === 1 && args[0] === "link") return { type: "link" } as const;
  if (args[0] === "self") return { type: "send", recipient: null, text: args.slice(1).join(" ") } as const;
  if (args[0] !== "send" || !args[1]) throw new Error("Usage: " + usage);
  const recipient = args[1];
  if (!/^\+[1-9]\d{6,14}$/.test(recipient) && !/^u:[a-zA-Z0-9_]{3,32}\.[0-9]{2,9}$/.test(recipient)) {
    throw new Error("Use an international phone number or u:username.01.");
  }
  return { type: "send", recipient, text: args.slice(2).join(" ") } as const;
}

export function message(text: string) {
  if (!text.trim() || text.length > MAX || text.includes("\0")) throw new Error("Message must be 1–2,000 characters.");
  return text;
}

async function stdinText() {
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of Bun.stdin.stream()) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > MAX + 2) throw new Error("Message must be 1–2,000 characters.");
  }
  return (text + decoder.decode()).replace(/\r?\n$/, "");
}

async function run() {
  const req = parse(process.argv.slice(2));
  if (req.type === "help") { console.log(usage); return; }
  const data = join(homedir(), ".local", "state", "signalbot");
  const cli = join(homedir(), ".local", "opt", "signal-cli-0.14.10-jvm", "bin", "signal-cli");
  if (req.type === "link" && (!process.stdout.isTTY || !process.stdin.isTTY)) {
    throw new Error("Open an interactive SSH session to display the QR code.");
  }
  process.umask(0o077);
  mkdirSync(data, { recursive: true, mode: 0o700 });
  if (!lstatSync(data).isDirectory()) throw new Error("Unexpected account-data location.");
  chmodSync(data, 0o700);
  const base = [cli, "--data-dir", data];
  const env = { ...process.env, JAVA_HOME: join(homedir(), ".local", "opt", "signalbot-jre-25.0.5.1"), LC_ALL: "C.UTF-8" };
  if (req.type === "link") {
    const p = Bun.spawn([...base, "link", "--name", "Homeserver"], {
      env, stdin: "inherit", stdout: "inherit", stderr: "inherit",
    });
    if (await p.exited) throw new Error("Linking failed.");
    return;
  }
  if (!req.text && process.stdin.isTTY) console.error("Type, then Ctrl-D to send.");
  const body = message(req.text || await stdinText());
  const p = Bun.spawn([...base, "send", "--message-from-stdin", req.recipient ?? "--note-to-self"], {
    env, stdin: "pipe", stdout: "ignore", stderr: "ignore",
  });
  p.stdin.write(body);
  p.stdin.end();
  const code = await p.exited;
  if (code === 4) throw new Error("Recipient identity changed. Verify it in Signal.");
  if (code !== 0) throw new Error("Send not confirmed. Check Signal before retrying; use sigmsg link if this device isn't linked.");
  console.log("Sent.");
}

if (import.meta.main) {
  try { await run(); }
  catch (e) { console.error(e instanceof Error ? e.message : "Signal command failed."); process.exitCode = 1; }
}
