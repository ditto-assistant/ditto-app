/**
 * Markdown fixtures for the DITTO-3034 renderer experiment: parity cases that
 * cover what chat replies contain, and long replies for streaming benchmarks.
 * All content is synthetic.
 */

const tsBlock = `\`\`\`ts
import { createSignal } from "solid-js"

export interface Reminder {
  id: string
  title: string
  dueAt: number
  done: boolean
}

export function createReminders(initial: Reminder[] = []) {
  const [items, setItems] = createSignal(initial)
  const add = (title: string, dueAt: number) =>
    setItems((list) => [...list, { id: crypto.randomUUID(), title, dueAt, done: false }])
  const toggle = (id: string) =>
    setItems((list) => list.map((item) => (item.id === id ? { ...item, done: !item.done } : item)))
  const overdue = () => items().filter((item) => !item.done && item.dueAt < Date.now())
  return { items, add, toggle, overdue }
}
\`\`\``

const pyBlock = `\`\`\`python
from dataclasses import dataclass
from statistics import median


@dataclass
class Sample:
    name: str
    millis: float


def summarize(samples: list[Sample]) -> dict[str, float]:
    by_name: dict[str, list[float]] = {}
    for sample in samples:
        by_name.setdefault(sample.name, []).append(sample.millis)
    return {name: median(values) for name, values in by_name.items()}


if __name__ == "__main__":
    print(summarize([Sample("parse", 1.2), Sample("parse", 1.4), Sample("paint", 3.1)]))
\`\`\``

const bashBlock = `\`\`\`bash
set -euo pipefail
for file in reports/*.json; do
  jq -r '.runs[] | [.engine, .median] | @tsv' "$file"
done | sort | uniq -c
\`\`\``

const table = (rows: number) => {
  const header =
    "| Region | Q1 | Q2 | Q3 | Q4 | Trend |\n|:--|--:|--:|--:|--:|:-:|\n"
  let body = ""
  for (let row = 1; row <= rows; row++)
    body += `| Region ${row} | ${(row * 13) % 97} | ${(row * 29) % 89} | ${(row * 7) % 71} | ${(row * 17) % 83} | ${row % 3 === 0 ? "**up**" : row % 3 === 1 ? "_flat_" : "\`down\`"} |\n`
  return header + body
}

const section = (index: number) => `## ${index}. Planning the week

Here is a summary of what I found, with **bold points**, _italic asides_, \`inline code\`, and a [reference link](https://example.com/docs/${index}). I also checked @app:gmail and your notes in [the doc](ditto://artifact/art-${index}).

1. Review the open items from Monday
2. Draft the agenda for the **planning sync**
   - confirm the room
   - share the doc ahead of time
3. Follow up on the budget numbers

> The fastest path is usually the one with the fewest handoffs.
> Keep the review loop short.

The growth rate is \\(r = \\frac{x_{t+1} - x_t}{x_t}\\) and the compounded value is $V = P(1 + r)^n$. For the full year:

$$\\sum_{m=1}^{12} V_m = P \\sum_{m=1}^{12} (1+r)^m$$

${table(8)}
${index % 2 === 0 ? tsBlock : pyBlock}

- [x] Collected the numbers
- [ ] Sent the summary
- [ ] Booked the follow-up

---
`

/** ~20k characters of mixed chat content. */
export const longMixed = Array.from({ length: 9 }, (_, i) => section(i + 1))
  .join("\n")
  .concat(`\n${bashBlock}\n\nThat's everything for this week.\n`)

/** One long code block, the worst case for an unclosed streaming fence. */
export const longCode = `Here is the full module:\n\n\`\`\`ts\n${Array.from(
  { length: 600 },
  (_, line) =>
    `export const value${line} = compute(${line}, "${"x".repeat(line % 23)}") // line ${line}`
).join("\n")}\n\`\`\`\n\nLet me know if you want it split up.\n`

/** A typical short reply. */
export const shortReply = `Sure! Here's a quick plan for **tomorrow**:

1. Morning: finish the draft and send it to the team.
2. Afternoon: review feedback, then update the [tracker](https://example.com/tracker).
3. Evening: prep slides.

Want me to set reminders for each step?
`

/** A big table, which renders as one block. */
export const bigTable = `Quarterly numbers by region:\n\n${table(60)}\nTotals are in the last column.\n`

export const streamFixtures = { longMixed, longCode, shortReply, bigTable }
export type StreamFixtureName = keyof typeof streamFixtures

/** Parity cases: final text, plus streaming cut points (rendered with streaming on). */
export const parityFixtures: Record<
  string,
  { source: string; streaming?: boolean }
> = {
  "basic-inline": {
    source:
      "Plain, **bold**, *italic*, ***both***, ~~strike~~, `code`, and a hard\nline break.",
  },
  headings: { source: "# H1\n\n## H2\n\n### H3\n\nText under H3." },
  lists: {
    source:
      "- one\n- two\n  - nested a\n  - nested b\n- three\n\n3. starts at three\n4. four\n\n- [x] done\n- [ ] todo",
  },
  "code-block": { source: tsBlock },
  "code-no-lang": { source: "```\nplain fence\n  indented\n```" },
  "long-code": { source: longCode },
  "inline-code-copy": { source: "Run `bun install` then `bun run build`." },
  table: { source: table(5) },
  "table-br-cell": {
    source: "| a | b |\n|---|---|\n| line one<br>line two | x |",
  },
  blockquote: { source: "> quoted **text**\n>\n> > nested quote" },
  links: {
    source:
      '[https](https://example.com) [relative](/settings) [mailto](mailto:a@example.com) <https://auto.example.com> www.example.org [titled](https://example.com "Title here")',
  },
  "links-unsafe": {
    source:
      "[js](javascript:alert(1)) [data](data:text/html,hi) [vb](vbscript:x) [tel](tel:+15555550100)",
  },
  "ditto-links": {
    source:
      "[Open plan](ditto://artifact/art-123) [the memory](ditto://memory/pair-9) [Subject](ditto://subject/sub-4) [agent file](ditto://artifact/agent-7/art-8)",
  },
  mentions: {
    source:
      "Ask @app:gmail and @mcp:linear about @omniaura/ditto-app, see @file:notes.md and @workflow:daily-digest.",
  },
  images: {
    source:
      '![A chart](https://example.com/chart.png "Chart")\n\n![bad](javascript:alert(1))',
  },
  "math-inline": {
    source:
      "Dollar $e^{i\\pi} + 1 = 0$, paren \\(a^2 + b^2 = c^2\\), and $5 and $10 stay prose.",
  },
  "math-block": {
    source:
      "$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$\n\n\\[\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}\\]",
  },
  "styled-html": {
    source:
      'Status: <span style="color: #c00">blocked</span> and <b>bold html</b>.\n\n<div style="text-align: center">Centered block</div>',
  },
  footnote: { source: "A claim.[^1]\n\n[^1]: The source." },
  "partial-emphasis": {
    source: "Some **bold and `code and [link](https://exa",
    streaming: true,
  },
  "partial-fence": {
    source: "Text before\n\n```python\ndef f():\n    return 1",
    streaming: true,
  },
  "partial-table": {
    source: "Numbers:\n\n| a | b |\n|--",
    streaming: true,
  },
  "partial-table-row": {
    source: "| a | b |\n|---|---|\n| 1 |",
    streaming: true,
  },
  "partial-math": {
    source: "Inline $x^2 + y and display \\[ \\frac{1}{2",
    streaming: true,
  },
  "partial-list": { source: "Steps:\n\n1. first\n2.", streaming: true },
}

/** XSS payloads: neither engine may produce script, handlers or unsafe URLs. */
export const xssFixtures: Record<string, string> = {
  "script-tag": "<script>window.__xss=1</script>",
  "img-onerror": '<img src=x onerror="window.__xss=1">',
  "svg-onload": '<svg onload="window.__xss=1"></svg>',
  "iframe-srcdoc": '<iframe srcdoc="<script>window.__xss=1</script>"></iframe>',
  "js-link": "[x](javascript:window.__xss=1)",
  "js-link-entity": "[x](jav&#x09;ascript:window.__xss=1)",
  "js-link-tab": "[x](jav\tascript:window.__xss=1)",
  "data-link": "[x](data:text/html;base64,PHNjcmlwdD4=)",
  "js-image": "![x](javascript:window.__xss=1)",
  "title-breakout": '[x](https://e.com "a\\" onmouseover=\\"window.__xss=1")',
  "styled-span-handler":
    '<span style="color:red" onclick="window.__xss=1">x</span>',
  "styled-url": '<span style="background:url(javascript:alert(1))">x</span>',
  "ditto-link-breakout":
    '[x"><img src=x onerror=window.__xss=1>](ditto://memory/a)',
  "mention-breakout": '@app:x"><img/src=x/onerror=window.__xss=1>',
  "code-lang-breakout": '```"><img src=x onerror=window.__xss=1>\ncode\n```',
  "math-breakout": "$\\text{<img src=x onerror=window.__xss=1>}$",
  "autolink-js": "<javascript:window.__xss=1>",
  "html-entity-script": "&lt;script&gt;window.__xss=1&lt;/script&gt;",
  "form-action":
    '<form action="javascript:window.__xss=1"><button>go</button></form>',
  "a-html": '<a href="javascript:window.__xss=1">x</a>',
}
