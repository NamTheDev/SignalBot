# SignalBot

A terminal client with an optional local reply viewer for a linked Signal account, using the third-party [signal-cli](https://github.com/AsamK/signal-cli). It does not register or replace the primary phone.

## Link and send

Install the pinned Linux x86_64 runtime with `sh scripts/install-runtime.sh`, and install dependencies with `bun install --frozen-lockfile`. In a private interactive terminal on a separate screen, run `bun src/cli.ts link`, then scan its QR from Signal on your phone under Settings → Linked devices. Never share the QR or provisioning URI.

Install and start the example user units in `systemd/` after linking. Their working directory assumes `~/git/repos/SignalBot`; adjust it if needed. The daemon listens on a private Unix socket, not a network port. The optional receiver serves recent replies over a separate private Unix socket.

On an interactive SSH connection, run `bun src/cli.ts send` (or use a local shortcut such as `msg`). Type your draft, then press Enter. It is visible only in your own terminal. The picker shows a Signal username if available, otherwise a safe display name, and omits unnamed or ambiguous entries. Press **1–9** once to send; use **P/N** to page and **Q** or **Esc** to cancel. It never displays phone numbers or internal account IDs.

```sh
msg send
msg get
sigmsg self "Test to myself"
```

The send command is interactive only and accepts neither message arguments nor piped input. This keeps drafts out of shell history. Keep the linked-account data in `~/.local/state/signalbot` private; unlink the device on the phone to revoke it. Linking again requires stopping the daemon and receiver first.

## Recent replies

Run the receiver, then use **msg get** in an interactive terminal. It shows up to ten incoming messages newest first, with safe sender names and up to 500 characters per message, with phone-number-like text redacted. Each reply is held only in memory for up to 24 hours; a remote deletion removes it. Restarting the receiver clears it. Disappearing and view-once content is not cached. Attachments are shown as a notice, not fetched. This does not send a Signal message or mark one read.

Verification: `bun run check`, `bun test`, and `bun audit`. Tests use mock sockets and send nothing to Signal.

[AI usage notice](AI_DISCLAIMER.md) · [MIT License](LICENSE)
