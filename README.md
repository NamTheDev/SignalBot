# SignalBot

A terminal client and optional notification bridge for a linked Signal account, using the third-party [signal-cli](https://github.com/AsamK/signal-cli). It does not register or replace the primary phone.

## Link and send

Install the pinned Linux x86_64 runtime with `sh scripts/install-runtime.sh`, and install dependencies with `bun install --frozen-lockfile`. In a private interactive terminal on a separate screen, run `bun src/cli.ts link`, then scan its QR from Signal on your phone under Settings → Linked devices. Never share the QR or provisioning URI.

Install and start the example user units in `systemd/` after linking. Their working directory assumes `~/git/repos/SignalBot`; adjust it if needed. The daemon listens on a private Unix socket, not a network port. The optional receiver also requires an authenticated loopback ntfy instance and a protected publisher credential file; adjust its two ntfy environment settings for your setup, then enable its unit.

On an interactive SSH connection, run `bun src/cli.ts send` (or use a local shortcut such as `msg`). Type your draft, then press Enter. It is visible only in your own terminal. The picker shows a Signal username if available, otherwise a safe display name, and omits unnamed or ambiguous entries. Press **1–9** once to send; use **P/N** to page and **Q** or **Esc** to cancel. It never displays phone numbers or internal account IDs.

```sh
msg send
msg get
sigmsg self "Test to myself"
```

The send command is interactive only and accepts neither message arguments nor piped input. This keeps drafts out of shell history. Keep the linked-account data in `~/.local/state/signalbot` private; unlink the device on the phone to revoke it. Linking again requires stopping the daemon and receiver first.

## Latest reply

Run the receiver, then use **msg get** in an interactive terminal. It shows the newest incoming message since the receiver started: a safe sender name and up to 500 characters, with phone-number-like text redacted. The receiver keeps one reply in memory for up to 24 hours, not a history. Restarting the receiver clears it. Disappearing and view-once content is not cached. Attachments are shown as a notice, not fetched. This does not send a Signal message or mark one read.

## Notifications

The receiver handles new incoming messages across the linked account. It excludes self-sends and Signal protocol events such as typing and receipts. ntfy alert titles prefer a username only if the upstream event provides one, otherwise a sanitized display name. Alerts include a short, phone-number-redacted excerpt; attachment-only alerts do not download media. The receiver does not log or write excerpts to disk, and requests no server-side cache. Your phone may still show and retain notifications outside Signal, including on its lock screen. A disconnected phone can miss an uncached alert.

Use a dedicated private ntfy instance and write-only publisher credential file. Do not commit account data, credentials, or actual messages.

## Private ntfy contact routes

Use two authenticated topics for each alias: ALIAS (outbox) and ALIAS-replies (inbox).
Grant your ntfy client read/write on the outbox and read-only on the inbox. Grant
the existing SignalBot publisher account read-only on the outbox and write-only
on the inbox. Keep anonymous access denied and the ntfy server private. The
bridge uses the same localhost ntfy instance as the receiver, on port 8793.

Run **msg route ALIAS** on the homeserver and pick a contact from the name-only
list. The selection does not send a message. Mapping files contain only local
Signal identifiers and stay outside the repository. Use your ntfy client's
publish box in the outbox for text only; use the inbox for replies. A post
accepted by ntfy is not proof of Signal delivery. No reposts are attempted
after an uncertain send, and a post made while the relay is offline is not
replayed. Group, disappearing, and view-once replies are excluded from this
route. Individual reply excerpts are uncached and have phone-like numbers
redacted. No Signal history is fetched or sent.

ntfy is not Signal end-to-end encryption: the homeserver and your ntfy device
can see the text, and ordinary ntfy outbox messages follow the server's cache
policy. Mute the outbox in the app to avoid notifications for your own posts.
Do not use its test-notification button after a live contact is configured.

Verification: `bun run check`, `bun test`, and `bun audit`. Tests use mock sockets and notifications and send nothing to Signal.

[AI usage notice](AI_DISCLAIMER.md) · [MIT License](LICENSE)
