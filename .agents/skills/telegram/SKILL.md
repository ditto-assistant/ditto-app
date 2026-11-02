---
name: telegram
description: Telegram ops for the Ditto team — export chats (group/channel/DM), send messages, and schedule messages. Use when interacting with Telegram, especially the "nerds" AMA chat or other group exports that feed into internal-docs PRs.
argument-hint: "[action] [target] [message]"
---

# Telegram (Ditto)

Helper for the Ditto team's Telegram workflow: export messages, send/schedule messages.

Common Ditto use cases:
- Export an AMA from "☝️🤓 τhe nerds 🧠🥼" and synthesize into an `internal-docs` PR (see [past example](https://github.com/ditto-assistant/internal-docs/pull/8)).
- Pull a few days of a partner / investor DM thread before a sync.
- Schedule reminders to `Saved Messages` ahead of a release.

**User Input**: $ARGUMENTS

---

## Phase 1: Check Credentials

Telegram credential status:
- !`if [ -n "${TELEGRAM_API_ID:-}" ]; then echo "TELEGRAM_API_ID=SET"; else echo "TELEGRAM_API_ID=NOT SET"; fi`
- !`if [ -n "${TELEGRAM_API_HASH:-}" ]; then echo "TELEGRAM_API_HASH=SET"; else echo "TELEGRAM_API_HASH=NOT SET"; fi`

If both show SET above, skip to Phase 2.

### If credentials are NOT set

Walk the user through setup (~2 minutes):

1. Open https://my.telegram.org/apps in the browser
2. Log in with their phone number (code comes via Telegram)
3. Click **"API development tools"**
4. Create a new application:
   - **App title**: anything (e.g., "Ditto Telegram Tools")
   - **Short name**: anything (e.g., "dittotg")
   - **Platform**: Desktop
5. Copy the **api_id** (a number) and **api_hash** (a hex string)
6. Set env vars:
   ```bash
   export TELEGRAM_API_ID="<api_id>"
   export TELEGRAM_API_HASH="<api_hash>"
   ```
7. Persist in `~/.zshrc` (or your shell rc)

**Wait for confirmation before proceeding.**

---

## Phase 2: Parse Intent

| Intent | Args |
|---|---|
| Export chat | chat name + days |
| Send message | chat + text |
| Schedule message | chat + text + when |
| List / cancel scheduled | (no args / scheduled-id) |
| List chats | (no args) |

If the chat name is missing or vague, list available chats:

```bash
uv run skills/telegram/telegram.py --list-chats
```

### Time-range mapping

| User says | `--days` |
|---|---|
| "today", "last 24 hours" | 1 |
| "last 2 days" | 2 |
| "last 3 days" | 3 |
| "this week", "last week" | 7 |
| "last 2 weeks" | 14 |
| "last month" | 30 |

Default to **3 days** if unspecified.

---

## Phase 3: First-Run Authentication

On the very first run, Telethon prompts in the terminal for:
1. Phone number (international format, e.g., `+1234567890`)
2. Login code (sent via Telegram)
3. 2FA password (if enabled)

Session is then cached at `~/.telegram-export/session.session` — subsequent runs skip the prompt.

Tell the user they'll see those prompts in the terminal and should answer there.

---

## Phase 3a: Execute Export

**Default is stdout** — messages print directly, truncated to 300 chars each.

### Chat export (stdout)

```bash
uv run skills/telegram/telegram.py --chat "<chat_name>" --days <N>
```

Examples:

```bash
# AMA-style group export
uv run skills/telegram/telegram.py --chat "nerds" --days 1

# DM with a specific person
uv run skills/telegram/telegram.py --chat "Omar" --days 7

# A channel
uv run skills/telegram/telegram.py --chat "Ditto Updates" --days 14
```

### Fetch a single message by ID (full content, no truncation)

If a message was truncated in stdout and you need the full text:

```bash
uv run skills/telegram/telegram.py --chat "<chat_name>" --message-id <id>
```

The message ID is shown in brackets at the start of each stdout line (e.g., `[16524]`).

### Truncation control

```bash
# default: truncate at 300 chars
uv run skills/telegram/telegram.py --chat "nerds" --days 3

# custom
uv run skills/telegram/telegram.py --chat "nerds" --days 3 --truncate 500

# none (full bodies — careful on large exports)
uv run skills/telegram/telegram.py --chat "nerds" --days 3 --no-truncate
```

### Save to file (opt-in)

```bash
# JSON
uv run skills/telegram/telegram.py --chat "<chat_name>" --days <N> --format json

# Markdown
uv run skills/telegram/telegram.py --chat "<chat_name>" --days <N> --format md

# Both
uv run skills/telegram/telegram.py --chat "<chat_name>" --days <N> --format both

# Custom output directory
uv run skills/telegram/telegram.py --chat "<chat_name>" --days <N> --format md --output exports/
```

For AMA-style writeups, save as `md`, drop into `internal-docs/product/YYYY-MM-DD-<topic>.md`, summarize, then PR.

---

## Phase 3b: Send or Schedule Messages

### Send immediately

```bash
uv run skills/telegram/telegram.py --send --chat "<chat_name>" --text "<message>"
```

### Schedule for later

The `--at` flag accepts ISO datetimes, relative times, and natural language:

```bash
uv run skills/telegram/telegram.py --schedule --chat "Saved Messages" --text "Cut backend release" --at "2026-06-01 09:00"
uv run skills/telegram/telegram.py --schedule --chat "Saved Messages" --text "Standup prep"        --at "tomorrow 9am"
uv run skills/telegram/telegram.py --schedule --chat "Saved Messages" --text "Check deploy"        --at "in 2 hours"
uv run skills/telegram/telegram.py --schedule --chat "Saved Messages" --text "Weekly sync notes"   --at "next Monday 10am"
```

### List scheduled messages

```bash
uv run skills/telegram/telegram.py --list-scheduled --chat "<chat_name>"
```

### Cancel a scheduled message

```bash
uv run skills/telegram/telegram.py --cancel-scheduled --chat "<chat_name>" --scheduled-id <id>
```

---

## Phase 4: Present Results

### After an export (stdout — default)

Each line is shaped like:

```
[<message_id>] YYYY-MM-DD HH:MM Sender: Message text…  [+N chars]
```

1. **Summarize** topics, participants, decisions, action items.
2. If something was truncated, use `--message-id <id>` to pull the full text.
3. Offer next steps:
   - "Fetch the full text of any message?"
   - "Search for a specific topic?"
   - "Export a different chat or time range?"
   - "Save to a file? (`--format json` / `md` / `both`)"
   - For AMAs: "Synthesize into an `internal-docs` PR?"

### After an export (file output)

If `--format json/md/both`:

1. Tell the user the file path(s).
2. Read the file if they want a summary or want to extract sections.

### After send/schedule

Confirm the chat + text. For scheduled, include the scheduled time and message id (needed for cancellation).

---

## Quick Reference

```bash
# List all chats
uv run skills/telegram/telegram.py --list-chats

# Export (stdout, truncated — default)
uv run skills/telegram/telegram.py --chat "nerds" --days 3

# Export with no truncation
uv run skills/telegram/telegram.py --chat "nerds" --days 3 --no-truncate

# Export with custom truncation
uv run skills/telegram/telegram.py --chat "nerds" --days 3 --truncate 500

# Fetch a single message by ID (full content)
uv run skills/telegram/telegram.py --chat "nerds" --message-id 12345

# Save to file
uv run skills/telegram/telegram.py --chat "nerds" --days 3 --format json
uv run skills/telegram/telegram.py --chat "nerds" --days 3 --format md --output exports/
uv run skills/telegram/telegram.py --chat "nerds" --days 3 --format both

# Export by chat ID
uv run skills/telegram/telegram.py --chat-id -1001234567890 --days 3

# Send a message
uv run skills/telegram/telegram.py --send --chat "Saved Messages" --text "Hello!"

# Schedule a message
uv run skills/telegram/telegram.py --schedule --chat "Saved Messages" --text "Reminder" --at "tomorrow 9am"

# List scheduled messages
uv run skills/telegram/telegram.py --list-scheduled --chat "Saved Messages"

# Cancel a scheduled message
uv run skills/telegram/telegram.py --cancel-scheduled --chat "Saved Messages" --scheduled-id 12345
```

---

## Related skills

- [`slack`](../slack/SKILL.md) — same export / send / schedule shape for the Ditto Slack workspace.
- [`github`](../github/SKILL.md) — open the PR to `internal-docs` after synthesizing an AMA export.
