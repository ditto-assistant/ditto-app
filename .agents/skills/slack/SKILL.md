---
name: slack
description: Slack ops for the Ditto team — export channels/DMs, send messages, schedule reminders, look up team members. Use when interacting with the Ditto Slack workspace.
argument-hint: "[action] [target] [message]"
---

# Slack (Ditto)

Helper for the Ditto team's Slack workspace: export messages, send/schedule messages, look up team members.

**User Input**: $ARGUMENTS

> **Note**: The script wrapper `slack.py` is **not yet shipped in this skill** — see the "Adding the slack.py wrapper" section at the bottom for how to add it on first use. Until then, this skill documents the intended UX so future PRs can fill it in.

---

## Phase 1: Check Credentials

```bash
echo "SLACK_USER_TOKEN=${SLACK_USER_TOKEN:+SET (${#SLACK_USER_TOKEN} chars)}"
```

If the token is **not** set, walk the user through getting one.

### Getting a `SLACK_USER_TOKEN`

The Ditto team uses a shared Slack app (workspace admin needed for first install — ask Peyton):

1. Go to https://api.slack.com/apps and select the Ditto Slack Tools app
2. Click **"OAuth & Permissions"** → **"Install to Workspace"** (or "Reinstall")
3. Copy the **User OAuth Token** (starts with `xoxp-` or `xoxe.xoxp-`)
4. Set the env var:
   ```bash
   export SLACK_USER_TOKEN="xoxp-…"
   ```
5. Persist in `~/.zshrc` (or your shell rc)

Required user scopes:
- `channels:history`, `channels:read`, `chat:write`, `files:read`
- `groups:history`, `groups:read`
- `im:history`, `im:read`, `im:write`
- `mpim:history`, `mpim:read`
- `users:read`, `search:read`

**Wait for confirmation before proceeding.**

---

## Phase 2: Parse Intent

| Intent | Args |
|---|---|
| Export channel | channel name + days |
| Export DM | person's name + days |
| Send message | channel-or-person + text |
| Schedule message | channel-or-person + text + when |
| Search | query + days |
| List scheduled / cancel | (no args / scheduled-id) |

If the target is missing or vague, list options:

```bash
uv run skills/slack/slack.py --list-channels
uv run skills/slack/slack.py --list-dms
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

## Phase 3: Execute

### Export channel (default: stdout, truncated to 300 chars)

```bash
uv run skills/slack/slack.py --channel "<channel>" --days <N>
```

### Export DM

```bash
uv run skills/slack/slack.py --dm "<person>" --days <N>
```

### Search

```bash
uv run skills/slack/slack.py --search "<query>" --days <N>
```

### Send

```bash
uv run skills/slack/slack.py --send --channel "<channel>" --text "<msg>"
uv run skills/slack/slack.py --send --dm "<person>"      --text "<msg>"
```

### Schedule

```bash
uv run skills/slack/slack.py --schedule --channel "<channel>" --text "<msg>" --at "tomorrow 9am"
uv run skills/slack/slack.py --schedule --dm "<person>"      --text "<msg>" --at "in 2 hours"
```

The `--at` flag accepts ISO datetimes, relatives ("in 2 hours"), and natural language ("next Monday 10am").

### Truncation control

```bash
# default truncation
uv run skills/slack/slack.py --channel "general" --days 3
# custom
uv run skills/slack/slack.py --channel "general" --days 3 --truncate 500
# none (full bodies — careful on big exports)
uv run skills/slack/slack.py --channel "general" --days 3 --no-truncate
```

### Fetch a single message in full

The `[<ts>]` prefix on stdout lines is the message timestamp:

```bash
uv run skills/slack/slack.py --channel "general" --message-id <ts>
uv run skills/slack/slack.py --dm "Peyton"       --message-id <ts>
```

### Save to file

```bash
uv run skills/slack/slack.py --channel "general" --days 7 --format json
uv run skills/slack/slack.py --channel "general" --days 7 --format md
uv run skills/slack/slack.py --channel "general" --days 7 --format both --output exports/
```

---

## Team Directory

Slack IDs **TO BE FILLED IN** on first use — ping each teammate to grab their member ID (Slack → click profile → "Copy member ID").

| Name | GitHub | Slack ID | Slack display |
|---|---|---|---|
| Peyton Spencer | `Peyton-Spencer` | `TBD` | `@Peyton` |
| Omar Barazanji | `omarzanji` | `TBD` | `@Omar` |
| Alan G | `AlanGOmniAura` | `TBD` | `@Alan` |
| Nick Allen | `nicktallen` | `TBD` | `@Nick` |

When the [`github`](../github/SKILL.md) skill assigns someone, offer to notify them via Slack DM.

---

## Phase 4: Present Results

### After an export (stdout)

The output is in the conversation. Each line:

```text
[<ts>] YYYY-MM-DD HH:MM Sender: Message text…  [+N chars]
```

1. **Summarize** key topics, participants, action items
2. If a message was truncated and you need full text, use `--message-id <ts>`
3. Offer next steps: "fetch full text?", "save to file?", "search a different topic?"

### After send/schedule

Confirm with the channel/person and (for scheduled) the time + scheduled-id.

---

## Adding the `slack.py` wrapper

This skill currently documents the intended UX. To make it executable, port `slack.py` from the zenrock skills repo or write a fresh wrapper around the Slack SDK. Suggested layout when added:

```text
skills/slack/
├── SKILL.md
├── slack.py                  # uv-runnable Slack wrapper
└── slack-app-manifest.json   # the shared app's manifest for reinstalls
```

When that lands, update this section to a one-liner pointing at `slack.py`.
