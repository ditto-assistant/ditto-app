#!/usr/bin/env -S uv run

# /// script
# dependencies = ["telethon>=1.37", "cryptg>=0.4", "python-dateutil>=2.9"]
# requires-python = ">=3.13"
# ///

"""
Telegram tools: export messages, send messages, and schedule messages.

First-time setup:
    1. Go to https://my.telegram.org/apps
    2. Log in with your phone number
    3. Create a new application (any name/platform)
    4. Copy the api_id and api_hash
    5. Set them as environment variables:
         export TELEGRAM_API_ID="your_api_id"
         export TELEGRAM_API_HASH="your_api_hash"

Usage (export - stdout default):
    ./telegram.py --chat "Jack Krevitt" --days 3
    ./telegram.py --chat "Jack, Adi, Sasha, Peyton" --days 3 --no-truncate
    ./telegram.py --chat "Jack Krevitt" --days 3 --truncate 500

Usage (export - save to file):
    ./telegram.py --chat "Jack Krevitt" --days 3 --format json
    ./telegram.py --chat "Jack Krevitt" --days 3 --format md -o exports/

Usage (fetch single message):
    ./telegram.py --chat "Jack Krevitt" --message-id 12345

Usage (list):
    ./telegram.py --list-chats

Usage (send/schedule):
    ./telegram.py --send --chat "Saved Messages" --text "Hello!"
    ./telegram.py --schedule --chat "Saved Messages" --text "Reminder" --at "in 2 hours"
    ./telegram.py --list-scheduled --chat "Saved Messages"
    ./telegram.py --cancel-scheduled --chat "Saved Messages" --scheduled-id 12345

Exit codes:
    0 - Success
    1 - Error (missing credentials, chat not found, etc.)
"""

import argparse
import json
import os
import re
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

# Defer telethon import to after credential check for better error messages

DEFAULT_TRUNCATE = 300


def truncate_text(text: str, max_len: int) -> str:
    """Truncate text and show remaining char count. max_len <= 0 means no truncation."""
    if max_len <= 0 or len(text) <= max_len:
        return text
    return text[:max_len] + f"...  [+{len(text) - max_len} chars]"


def get_credentials() -> tuple[int, str] | None:
    api_id = os.environ.get("TELEGRAM_API_ID")
    api_hash = os.environ.get("TELEGRAM_API_HASH")

    if not api_id or not api_hash:
        return None

    try:
        return int(api_id), api_hash
    except ValueError:
        print("Error: TELEGRAM_API_ID must be a number", file=sys.stderr)
        return None


def print_setup_instructions():
    print(
        """
Telegram API credentials not found.

Setup (takes ~2 minutes):
  1. Go to https://my.telegram.org/apps
  2. Log in with your phone number
  3. Click "API development tools"
  4. Create a new application:
     - App title: anything (e.g., "My Export Tool")
     - Short name: anything (e.g., "myexport")
     - Platform: Desktop
  5. Copy the api_id (number) and api_hash (hex string)
  6. Set environment variables:

     export TELEGRAM_API_ID="your_api_id"
     export TELEGRAM_API_HASH="your_api_hash"

     Or add them to your shell profile (~/.zshrc or ~/.bashrc) for persistence.

Then re-run this script.
""",
        file=sys.stderr,
    )


def parse_datetime(s: str) -> datetime:
    """Parse a datetime string: ISO format, relative ('in 2 hours', 'tomorrow 9am'), or natural."""
    from dateutil import parser as dateutil_parser

    s = s.strip()
    now = datetime.now().astimezone()

    # "in N hours/minutes/days" or "N hours/minutes/days" (without "in")
    m = re.match(r"(?:in\s+)?(\d+)\s+(hour|minute|min|day|week)s?", s, re.IGNORECASE)
    if m:
        n, unit = int(m.group(1)), m.group(2).lower()
        if unit in ("min", "minute"):
            return now + timedelta(minutes=n)
        elif unit == "hour":
            return now + timedelta(hours=n)
        elif unit == "day":
            return now + timedelta(days=n)
        elif unit == "week":
            return now + timedelta(weeks=n)

    # "tomorrow [time]"
    m = re.match(r"tomorrow\s*(.*)", s, re.IGNORECASE)
    if m:
        tomorrow = now + timedelta(days=1)
        time_part = m.group(1).strip()
        if time_part:
            parsed_time = dateutil_parser.parse(time_part)
            return tomorrow.replace(hour=parsed_time.hour, minute=parsed_time.minute, second=0, microsecond=0)
        return tomorrow.replace(hour=9, minute=0, second=0, microsecond=0)

    # "next Monday [time]", "next Tuesday 10am", etc.
    m = re.match(r"next\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s*(.*)", s, re.IGNORECASE)
    if m:
        day_names = {"monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6}
        target_day = day_names[m.group(1).lower()]
        days_ahead = (target_day - now.weekday()) % 7 or 7
        target = now + timedelta(days=days_ahead)
        time_part = m.group(2).strip()
        if time_part:
            parsed_time = dateutil_parser.parse(time_part)
            return target.replace(hour=parsed_time.hour, minute=parsed_time.minute, second=0, microsecond=0)
        return target.replace(hour=9, minute=0, second=0, microsecond=0)

    # Try "YYYY-MM-DD HH:MM Timezone" (e.g. "2026-02-06 08:00 America/New_York")
    m = re.match(r"(\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}(?::\d{2})?)\s+([A-Za-z_/]+)$", s)
    if m:
        from zoneinfo import ZoneInfo
        naive = dateutil_parser.parse(m.group(1))
        try:
            tz = ZoneInfo(m.group(2))
        except KeyError:
            raise ValueError(f"Unknown timezone: {m.group(2)}")
        return naive.replace(tzinfo=tz)

    # Fall through to dateutil for ISO and other formats
    dt = dateutil_parser.parse(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=now.tzinfo)
    return dt


async def list_chats(client):
    from telethon.tl.types import Channel, Chat, User

    print("Your Telegram chats:\n")
    print(f"{'ID':<20} {'Type':<12} {'Name'}")
    print("-" * 70)

    async for dialog in client.iter_dialogs():
        entity = dialog.entity
        if isinstance(entity, User):
            chat_type = "User"
        elif isinstance(entity, Chat):
            chat_type = "Group"
        elif isinstance(entity, Channel):
            chat_type = "Supergroup" if entity.megagroup else "Channel"
        else:
            chat_type = "Unknown"

        name = dialog.name or "(unnamed)"
        print(f"{dialog.id:<20} {chat_type:<12} {name}")


async def resolve_chat(client, chat_identifier) -> tuple | None:
    """Resolve a chat by name (partial match) or integer ID. Returns (entity, display_name) or None."""
    from telethon.tl.types import Channel, Chat, User

    target = None

    if isinstance(chat_identifier, int):
        try:
            target = await client.get_entity(chat_identifier)
        except Exception as e:
            print(f"Error: Could not find chat with ID {chat_identifier}: {e}", file=sys.stderr)
            return None
    else:
        async for dialog in client.iter_dialogs():
            if dialog.name and chat_identifier.lower() in dialog.name.lower():
                target = dialog.entity
                print(f"Found chat: {dialog.name} (ID: {dialog.id})", file=sys.stderr)
                break

    if target is None:
        print(f"Error: Could not find chat matching '{chat_identifier}'", file=sys.stderr)
        print("Use --list-chats to see available chats.", file=sys.stderr)
        return None

    if isinstance(target, User):
        chat_name = f"{target.first_name or ''} {target.last_name or ''}".strip()
    elif isinstance(target, Chat | Channel):
        chat_name = target.title
    else:
        chat_name = str(chat_identifier)

    return target, chat_name


def format_message_md(msg, sender_name: str) -> str:
    timestamp = msg.date.strftime("%Y-%m-%d %H:%M:%S UTC")
    lines = [f"### [{timestamp}] {sender_name}"]

    if msg.reply_to:
        lines.append(f"> _(reply to message {msg.reply_to.reply_to_msg_id})_")

    if msg.message:
        lines.append(msg.message)

    if msg.media:
        media_type = type(msg.media).__name__.replace("MessageMedia", "")
        lines.append(f"_[{media_type} attachment]_")

    if msg.forward:
        lines.append("_(forwarded message)_")

    return "\n".join(lines)


def message_to_dict(msg, sender_name: str) -> dict:
    result = {
        "id": msg.id,
        "date": msg.date.isoformat(),
        "sender": sender_name,
        "sender_id": msg.sender_id,
        "text": msg.message or "",
    }

    if msg.reply_to:
        result["reply_to_msg_id"] = msg.reply_to.reply_to_msg_id

    if msg.media:
        result["media_type"] = type(msg.media).__name__.replace("MessageMedia", "")

    if msg.forward:
        result["forwarded"] = True

    if msg.reactions:
        result["reactions"] = [
            {"emoji": r.reaction.emoticon if hasattr(r.reaction, "emoticon") else str(r.reaction), "count": r.count}
            for r in msg.reactions.results
        ]

    return result


def print_single_message(msg, sender_name: str):
    """Print a single message with full details (no truncation)."""
    timestamp = msg.date.strftime("%Y-%m-%d %H:%M:%S UTC")

    print(f"\nMessage {msg.id} from {sender_name} at {timestamp}\n")

    if msg.message:
        print(msg.message)
        print()

    if msg.reply_to:
        print(f"Reply to: {msg.reply_to.reply_to_msg_id}")
    if msg.media:
        media_type = type(msg.media).__name__.replace("MessageMedia", "")
        print(f"Media: {media_type} attachment")
    if msg.forward:
        print("Forwarded message")
    if msg.reactions:
        rxns = ", ".join(
            f"{r.reaction.emoticon if hasattr(r.reaction, 'emoticon') else r.reaction} ({r.count})"
            for r in msg.reactions.results
        )
        print(f"Reactions: {rxns}")


def write_stdout(messages: list[tuple], chat_name: str, days: int, truncate_len: int):
    """Print messages to stdout in a compact, agent-friendly format. messages is list of (msg, sender_name) tuples."""
    if not messages:
        print(f"No messages found in the last {days} day(s).")
        return

    print(f"\n{chat_name} | {len(messages)} messages | Last {days} day(s)\n")

    for msg, sender_name in messages:
        timestamp = msg.date.strftime("%Y-%m-%d %H:%M")
        text = msg.message or ""
        text = text.replace("\n", " | ")
        text = truncate_text(text, truncate_len)

        extras = []
        if msg.reply_to:
            extras.append(f"reply to {msg.reply_to.reply_to_msg_id}")
        if msg.media:
            media_type = type(msg.media).__name__.replace("MessageMedia", "")
            extras.append(media_type.lower())
        if msg.forward:
            extras.append("fwd")
        if msg.reactions:
            total = sum(r.count for r in msg.reactions.results)
            extras.append(f"{total} reaction(s)")
        suffix = f"  [{', '.join(extras)}]" if extras else ""

        print(f"[{msg.id}] {timestamp} {sender_name}: {text}{suffix}")


async def export_chat(client, target, chat_name: str, days: int, output_dir: Path, limit: int, fmt: str = "stdout", truncate_len: int = DEFAULT_TRUNCATE):
    cutoff = datetime.now(UTC) - timedelta(days=days)
    messages = []
    sender_cache: dict[int, str] = {}

    print(f"Fetching messages from last {days} day(s)...", file=sys.stderr)

    from telethon.tl.types import User

    async for msg in client.iter_messages(target, limit=limit, offset_date=None):
        if msg.date < cutoff:
            break

        sender_id = msg.sender_id
        if sender_id and sender_id not in sender_cache:
            try:
                sender = await client.get_entity(sender_id)
                if isinstance(sender, User):
                    name = f"{sender.first_name or ''} {sender.last_name or ''}".strip()
                else:
                    name = getattr(sender, "title", str(sender_id))
                sender_cache[sender_id] = name
            except Exception:
                sender_cache[sender_id] = str(sender_id)

        sender_name = sender_cache.get(sender_id, "Unknown")
        messages.append((msg, sender_name))

    if not messages:
        print(f"No messages found in the last {days} day(s).")
        return True

    if len(messages) >= limit:
        print(f"WARNING: Hit message limit of {limit}. Export may be incomplete.", file=sys.stderr)
        print("Use --limit <N> to increase the limit.", file=sys.stderr)

    messages.reverse()

    # Stdout mode
    if fmt == "stdout":
        write_stdout(messages, chat_name, days, truncate_len)
        return True

    # File output mode
    print(f"Found {len(messages)} messages.", file=sys.stderr)

    output_dir.mkdir(parents=True, exist_ok=True)

    today = datetime.now().strftime("%Y-%m-%d")
    safe_chat_name = "".join(c if c.isalnum() or c in " -_" else "" for c in chat_name).strip().replace(" ", "-").lower()
    if not safe_chat_name:
        safe_chat_name = "unnamed-chat"
    base_name = f"telegram-{safe_chat_name}-{today}"

    if fmt in ("json", "both"):
        json_path = output_dir / f"{base_name}.json"
        json_data = {
            "chat_name": chat_name,
            "exported_at": datetime.now(UTC).isoformat(),
            "days": days,
            "message_count": len(messages),
            "messages": [message_to_dict(msg, name) for msg, name in messages],
        }
        json_path.write_text(json.dumps(json_data, indent=2, ensure_ascii=False))
        print(f"JSON: {json_path}")

    if fmt in ("md", "both"):
        md_path = output_dir / f"{base_name}.md"
        md_lines = [
            f"# Telegram Export: {chat_name}",
            "",
            f"**Exported**: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
            f"**Period**: Last {days} day(s)",
            f"**Messages**: {len(messages)}",
            "",
            "---",
            "",
        ]

        current_date = None
        for msg, sender_name in messages:
            msg_date = msg.date.strftime("%Y-%m-%d")
            if msg_date != current_date:
                current_date = msg_date
                md_lines.append(f"## {msg_date}")
                md_lines.append("")

            md_lines.append(format_message_md(msg, sender_name))
            md_lines.append("")

        md_path.write_text("\n".join(md_lines))
        print(f"Markdown: {md_path}")

    return True


async def fetch_message_by_id(client, target, msg_id: int):
    """Fetch a single message by its ID."""
    msg = await client.get_messages(target, ids=msg_id)
    if not msg:
        print(f"No message found with id={msg_id}", file=sys.stderr)
        return None
    return msg


async def send_message(client, target, text: str) -> bool:
    try:
        msg = await client.send_message(target, text)
        print(f"Message sent (id: {msg.id})")
        return True
    except Exception as e:
        print(f"Error sending message: {e}", file=sys.stderr)
        return False


async def schedule_message(client, target, text: str, send_at: datetime) -> bool:
    try:
        msg = await client.send_message(target, text, schedule=send_at)
        human_time = send_at.strftime("%Y-%m-%d %H:%M %Z")
        print(f"Message scheduled for {human_time} (id: {msg.id})")
        return True
    except Exception as e:
        print(f"Error scheduling message: {e}", file=sys.stderr)
        return False


async def list_scheduled_messages(client, target) -> bool:
    from telethon.tl.functions.messages import GetScheduledHistoryRequest

    try:
        peer = await client.get_input_entity(target)
        result = await client(GetScheduledHistoryRequest(peer=peer, hash=0))
        messages = result.messages

        if not messages:
            print("No scheduled messages.")
            return True

        print(f"{'ID':<12} {'Scheduled Time':<24} {'Text'}")
        print("-" * 70)
        for msg in messages:
            scheduled_time = msg.date.strftime("%Y-%m-%d %H:%M UTC") if msg.date else "unknown"
            text_preview = (msg.message or "")[:50]
            print(f"{msg.id:<12} {scheduled_time:<24} {text_preview}")

        return True
    except Exception as e:
        print(f"Error listing scheduled messages: {e}", file=sys.stderr)
        return False


async def cancel_scheduled_message(client, target, msg_id: int) -> bool:
    from telethon.tl.functions.messages import DeleteScheduledMessagesRequest

    try:
        peer = await client.get_input_entity(target)
        await client(DeleteScheduledMessagesRequest(peer=peer, id=[msg_id]))
        print(f"Cancelled scheduled message {msg_id}")
        return True
    except Exception as e:
        print(f"Error cancelling scheduled message: {e}", file=sys.stderr)
        return False


async def main_async(args):
    from telethon import TelegramClient
    from telethon.tl.types import User

    creds = get_credentials()
    if not creds:
        print_setup_instructions()
        return 1

    api_id, api_hash = creds

    session_dir = Path.home() / ".telegram-export"
    session_dir.mkdir(exist_ok=True)
    session_path = str(session_dir / "session")

    client = TelegramClient(session_path, api_id, api_hash)
    await client.start()

    truncate_len = 0 if args.no_truncate else args.truncate

    try:
        if args.list_chats:
            await list_chats(client)
            return 0

        chat_id = args.chat_id or args.chat
        if not chat_id:
            print("Error: Specify --chat or --chat-id (or use --list-chats)", file=sys.stderr)
            return 1

        resolved = await resolve_chat(client, chat_id)
        if not resolved:
            return 1
        target, chat_name = resolved

        if args.send:
            if not args.text:
                print("Error: --send requires --text", file=sys.stderr)
                return 1
            if args.at:
                print("Error: --send does not support --at. Did you mean --schedule?", file=sys.stderr)
                return 1
            return 0 if await send_message(client, target, args.text) else 1

        if args.schedule:
            if not args.text:
                print("Error: --schedule requires --text", file=sys.stderr)
                return 1
            if not args.at:
                print("Error: --schedule requires --at", file=sys.stderr)
                return 1
            try:
                send_at = parse_datetime(args.at)
            except ValueError as e:
                print(f"Error: invalid --at value: {e}", file=sys.stderr)
                return 1
            return 0 if await schedule_message(client, target, args.text, send_at) else 1

        if args.list_scheduled:
            return 0 if await list_scheduled_messages(client, target) else 1

        if args.cancel_scheduled:
            if not args.scheduled_id:
                print("Error: --cancel-scheduled requires --scheduled-id", file=sys.stderr)
                return 1
            return 0 if await cancel_scheduled_message(client, target, args.scheduled_id) else 1

        # Single message mode
        if args.message_id:
            msg = await fetch_message_by_id(client, target, args.message_id)
            if not msg:
                return 1
            sender_id = msg.sender_id
            sender_name = "Unknown"
            if sender_id:
                try:
                    sender = await client.get_entity(sender_id)
                    if isinstance(sender, User):
                        sender_name = f"{sender.first_name or ''} {sender.last_name or ''}".strip()
                    else:
                        sender_name = getattr(sender, "title", str(sender_id))
                except Exception:
                    sender_name = str(sender_id)
            print_single_message(msg, sender_name)
            return 0

        # Default: export
        output_dir = Path(args.output)
        success = await export_chat(client, target, chat_name, args.days, output_dir, args.limit, args.format, truncate_len)
        return 0 if success else 1
    finally:
        await client.disconnect()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Telegram tools: export messages, send messages, and schedule messages",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples (stdout - default):
    %(prog)s --chat "Jack Krevitt" --days 3
    %(prog)s --chat "Jack, Adi, Sasha, Peyton" --days 3 --no-truncate
    %(prog)s --chat "Jack Krevitt" --days 3 --truncate 500

Examples (save to file):
    %(prog)s --chat "Jack Krevitt" --days 3 --format json
    %(prog)s --chat "Jack Krevitt" --days 3 --format md -o exports/

Examples (fetch single message by ID):
    %(prog)s --chat "Jack Krevitt" --message-id 12345

Examples (list/send/schedule):
    %(prog)s --list-chats
    %(prog)s --send --chat "Saved Messages" --text "Hello!"
    %(prog)s --schedule --chat "Saved Messages" --text "Reminder" --at "in 2 hours"
    %(prog)s --list-scheduled --chat "Saved Messages"
    %(prog)s --cancel-scheduled --chat "Saved Messages" --scheduled-id 12345
        """,
    )

    # Target
    chat_group = parser.add_mutually_exclusive_group()
    chat_group.add_argument("--chat", "-c", type=str, help="Chat name (partial match, case-insensitive)")
    chat_group.add_argument("--chat-id", type=int, help="Chat ID (use --list-chats to find)")
    chat_group.add_argument("--list-chats", "-l", action="store_true", help="List all available chats and exit")

    # Actions
    action_group = parser.add_mutually_exclusive_group()
    action_group.add_argument("--send", action="store_true", help="Send a message immediately")
    action_group.add_argument("--schedule", action="store_true", help="Schedule a message for later")
    action_group.add_argument("--list-scheduled", action="store_true", help="List pending scheduled messages")
    action_group.add_argument("--cancel-scheduled", action="store_true", help="Cancel a scheduled message")

    # Export options
    parser.add_argument("--message-id", "--msg", type=int, help="Fetch a single message by ID (no truncation)")
    parser.add_argument("--days", "-d", type=int, default=3, help="Number of days to export (default: 3)")
    parser.add_argument("--output", "-o", type=str, default=".", help="Output directory for file formats (default: current directory)")
    parser.add_argument("--format", "-f", type=str, default="stdout", choices=["stdout", "json", "md", "both"], help="Output format (default: stdout)")
    parser.add_argument("--limit", type=int, default=10000, help="Max messages to fetch (default: 10000)")

    # Truncation options (stdout mode)
    parser.add_argument("--truncate", type=int, default=DEFAULT_TRUNCATE, help=f"Max chars per message in stdout mode (default: {DEFAULT_TRUNCATE})")
    parser.add_argument("--no-truncate", action="store_true", help="Disable message truncation in stdout mode")

    # Send/schedule options
    parser.add_argument("--text", type=str, help="Message content (for --send/--schedule)")
    parser.add_argument("--at", type=str, help="When to send: ISO '2026-02-06 09:00', relative 'tomorrow 9am', 'in 2 hours' (for --schedule)")
    parser.add_argument("--scheduled-id", type=int, help="Scheduled message ID (for --cancel-scheduled)")

    args = parser.parse_args()

    import asyncio

    return asyncio.run(main_async(args))


if __name__ == "__main__":
    sys.exit(main())
