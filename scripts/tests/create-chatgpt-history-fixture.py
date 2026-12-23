#!/usr/bin/env python3
"""Create a synthetic ChatGPT export for Passport preview, import and recall QA."""

import argparse
import hashlib
import io
import json
from datetime import datetime
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5
from zipfile import ZipFile, ZipInfo


def conversation(date, title, prompt, reply):
    created = datetime.fromisoformat(date).timestamp()
    chat = uuid5(NAMESPACE_URL, f"https://example.invalid/chats/{title}")
    root, user, assistant = (str(uuid5(chat, role)) for role in ("root", "user", "assistant"))

    def turn(key, parent, children, role, text, timestamp):
        return {
            "id": key,
            "parent": parent,
            "children": children,
            "message": {
                "id": key,
                "author": {"role": role, "name": None, "metadata": {}},
                "create_time": timestamp,
                "content": {"content_type": "text", "parts": [text]},
                "status": "finished_successfully",
                "metadata": {},
                "recipient": "all",
            },
        }

    return {
        "id": str(chat),
        "conversation_id": str(chat),
        "title": title,
        "create_time": created,
        "update_time": created + 4,
        "mapping": {
            root: {"id": root, "parent": None, "children": [user], "message": None},
            user: turn(user, root, [assistant], "user", prompt, created),
            assistant: turn(assistant, user, [], "assistant", reply, created + 4),
        },
        "current_node": assistant,
    }


def export_bytes():
    chats = [
        conversation(
            "2026-11-18T15:20:00+00:00",
            "Community garden plans",
            "I chose Lantern Finch 47 as the codename for my community garden project.",
            "That should be easy to spot on a box of seeds.",
        ),
        conversation(
            "2026-11-12T19:04:00+00:00",
            "Weekend train trip",
            "What can I pack for a picnic on the train?",
            "Try a focaccia sandwich, a pear and a small thermos of tea.",
        ),
        conversation(
            "2026-11-03T09:32:00+00:00",
            "Pottery class",
            "Which glaze brings out a carved pattern on a mug?",
            "A translucent glaze pools in the grooves and makes them stand out.",
        ),
    ]
    stream = io.BytesIO()
    # Fixed metadata and uncompressed entries give byte-identical reuploads.
    with ZipFile(stream, "w") as archive:
        for name, value in [
            ("conversations.json", chats),
            ("user.json", {"id": "user-synthetic", "email": "demo@example.invalid"}),
        ]:
            entry = ZipInfo(name, (2026, 11, 19, 12, 0, 0))
            entry.create_system = 3
            archive.writestr(entry, json.dumps(value).encode("utf-8"))
    return stream.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, default=Path(".tmp/chatgpt-history.zip"))
    output = parser.parse_args().output
    data = export_bytes()
    output.parent.mkdir(parents=True, exist_ok=True)
    try:
        with output.open("xb") as target:
            target.write(data)
    except FileExistsError:
        if output.stat().st_size != len(data) or output.read_bytes() != data:
            parser.error("Choose another output path to keep the existing file intact.")
    print(f"{hashlib.sha256(data).hexdigest()}  {output}")
