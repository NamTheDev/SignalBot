import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

export const keyPattern = /^[a-f0-9]{64}$/;

export function loadWebhookKey(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid!() || (stat.mode & 0o077) !== 0 || stat.size > 65)
      throw Error("Use an owner-only regular file for the webhook key.");
    const bytes = Buffer.alloc(66);
    let count = 0;
    while (count < bytes.length) {
      const read = readSync(fd, bytes, count, bytes.length - count, null);
      if (read === 0) break;
      count += read;
    }
    const key = bytes.subarray(0, count).toString("utf8").replace(/\n$/, "");
    if (!keyPattern.test(key)) throw Error("Webhook key must contain 32 random bytes in lowercase hex.");
    return key;
  } finally {
    closeSync(fd);
  }
}
