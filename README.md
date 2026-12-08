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

## Optional webhooks

SignalBot uses only Signal. The webhook API and outgoing message delivery are **off by default**. These are separate opt-ins and use different keys. Neither is needed for the interactive CLI or Note to Self reminders.

### Send into Signal

Start a loopback-only HTTP endpoint that sends **only to your own Note to Self**. It requires one linked Signal account and rejects recipient fields. Keep the endpoint local; for remote callers, use an explicitly configured private HTTPS proxy with restricted access. Do not publish it through a public tunnel or put keys in application logs.

Generate the API key once and protect it (stop if the file already exists):

```sh
install -d -m 700 "$HOME/.config/signalbot"
(umask 077; set -C; openssl rand -hex 32 > "$HOME/.config/signalbot/api-key")
```

Start manually from the repository, or install the example user unit in `systemd/` and start it explicitly:

```sh
SIGNALBOT_API_KEY_FILE="$HOME/.config/signalbot/api-key" bun src/webhook-api.ts
```

After starting it, a real request sends a real Note to Self message. Example without putting the key in curl's argument list:

```sh
printf 'Authorization: Bearer %s\n' "$(cat "$HOME/.config/signalbot/api-key")" |
  curl --fail-with-body --header @- --header 'Content-Type: application/json' \
    --data '{"text":"Hello from my private webhook"}' http://127.0.0.1:8794/v1/send
```

`200` means signal-cli returned a successful send result. If a send is uncertain, check Signal before retrying. The API does not auto-retry; callers should not blindly retry requests either. Supported local port override: `SIGNALBOT_API_PORT`.

### Receive at your own HTTPS endpoint

To opt in, give the separate, normally stopped receiver service `SIGNALBOT_WEBHOOK_URL` (an HTTPS URL with no embedded credentials, query, or fragment) and `SIGNALBOT_WEBHOOK_KEY_FILE` (generate a **different** owner-only random key using the same method). Set these in a user-service drop-in, explicitly start the receiver, and remove the drop-in or stop the receiver to disable delivery. Only use a destination you control and trust: it will receive private message text.

SignalBot sends a best-effort `POST` for fresh direct text messages with JSON `{"event":"signal.message","sender":"safe name","text":"sanitized excerpt"}`. It does not forward groups, Signal protocol events, self messages, disappearing/view-once content, or attachments. It strips phone-like sequences but cannot scrub every kind of private information. Requests have a five-second timeout, never follow redirects, are capped at four in flight, and are not retried. Deduplication is in-memory; the receiver may see a fresh event again after a restart. The local recent-replies mailbox is unchanged and delivery is not guaranteed.

Verify `X-SignalBot-Signature` against `"sha256=" + hex(HMAC-SHA256(hexDecode(key), timestamp + "." + raw_request_body))` with a constant-time comparison before processing. Use the UNIX seconds in `X-SignalBot-Timestamp`; reject stale requests and deduplicate recent signatures at your endpoint.
