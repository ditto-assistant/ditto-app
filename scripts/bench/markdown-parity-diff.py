"""DITTO-3034: compare the marked and Words DOM for each parity fixture.

    python3 scripts/bench/markdown-parity-diff.py <parity-<browser>.json>

Normalizes away what is expected to differ and carries no meaning (Words'
data-markdown attributes, its generated ids, whitespace between tags), then
reports per fixture whether the visible text and the normalized markup match,
with the first differing stretch of each.
"""

import difflib
import json
import re
import sys

data = json.load(open(sys.argv[1]))
marked = data["marked"]["fixtures"]
words = data["words"]["fixtures"]


def normalize(html: str) -> str:
    html = re.sub(r' data-markdown(?:-[a-z-]+)?(?:="[^"]*")?', "", html)
    html = re.sub(r' (?:id|dir)="[^"]*"', "", html)
    html = re.sub(r">\s+<", "><", html)
    html = re.sub(r"\s+", " ", html)
    return html.strip()


def first_difference(a: str, b: str, context: int = 70) -> str:
    matcher = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag != "equal":
            return (
                f"    marked: …{a[max(0, i1 - 20):i2 + context]}…\n"
                f"    words:  …{b[max(0, j1 - 20):j2 + context]}…"
            )
    return ""


summary = {"text_equal": 0, "markup_equal": 0, "total": 0}
for name in marked:
    summary["total"] += 1
    m, w = marked[name], words.get(name, {"html": "", "text": ""})
    text_equal = m["text"] == w["text"]
    markup_equal = normalize(m["html"]) == normalize(w["html"])
    summary["text_equal"] += text_equal
    summary["markup_equal"] += markup_equal
    status = "SAME" if markup_equal else ("TEXT-SAME" if text_equal else "DIFF")
    print(f"{status:9} {name}")
    if not text_equal:
        print("  text:\n" + first_difference(m["text"], w["text"]))
    elif not markup_equal:
        print("  markup:\n" + first_difference(normalize(m["html"]), normalize(w["html"])))
print(json.dumps(summary))
