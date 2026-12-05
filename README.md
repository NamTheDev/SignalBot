# SignalBot

Send Signal messages from the Homeserver using the open-source, third-party [signal-cli](https://github.com/AsamK/signal-cli). No daemon, web server, Discord integration, or automatic messages.

## Install and link

From the checkout, run `sh scripts/install-runtime.sh` on Linux x86_64. Use `bun src/cli.ts` in place of `sigmsg` if you have not installed a shortcut.

Open a private interactive SSH terminal, preferably on a different screen from your phone. Run:

```sh
~/.local/bin/sigmsg link
```

On the primary phone, open Signal → Settings → Linked devices → Link new device. Scan the QR shown in the private terminal. Do not share the QR or provisioning URI. This adds a linked device named **Homeserver**; it does not register or replace the primary phone.

## Send

```sh
~/.local/bin/sigmsg send +12025550123
# Type your message, then Ctrl-D.
```

Replace the example number with the recipient’s number. Use `bun src/cli.ts self` for Signal’s Note to Self.

An exact Signal username works with the `u:` prefix, e.g. `u:friend.01`. The command also accepts a final quoted message or piped stdin. Omit the message argument to keep it out of shell history. Never retry an unconfirmed send without checking Signal first. Review recipients before sending.

Runtime: Bun and signal-cli v0.14.10 and a private Eclipse Temurin Java 25 runtime in `~/.local/opt`. No system Java install required. Cryptographic identity/account data stay in `~/.local/state/signalbot` (0700), outside Git. The server is a linked endpoint and holds device keys; keep its SSH access private. To revoke it, unlink **Homeserver** from Signal on the phone.

The existing ntfy publishing helper lives in `src/ntfy.ts`. It is dormant: no monitoring, notification trigger, or secrets in this repository. If reused later, it accepts a local publish URL and a separate auth-file path; keep publisher credentials in a protected file outside the repository.

`bun test` runs local tests with mock notifications and sends nothing.

[AI usage notice](AI_DISCLAIMER.md) · [MIT License](LICENSE)
