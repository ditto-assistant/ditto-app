/**
 * Worst-case chat backends for the simulator.
 *
 * Real streams are not the smooth 32-character / 90 ms drip the legacy
 * fixture produces. Providers stall, burst kilobytes at once, take seconds to
 * send a first token, interleave reasoning and tools with text, and fail
 * half-way. Each script here reproduces one of those shapes on demand so the
 * chat feed and composer can be hardened (and recorded) against it.
 *
 * Select a script with `?stream=<name>` (remembered for the tab session) or by
 * putting `sim:<name>` anywhere in the prompt. `?stream=` with no value clears
 * the remembered choice.
 */
import type { ModelRouting, TokenUsage } from "@/api/LLM"
import { simulatorSeedMemories } from "@/simulator/mockChatState"
import type { addSimulatorConversation } from "@/simulator/mockChatState"
import { DittoHTTPError } from "@/types/errors"
import type { ContentV2 } from "@/types/memory"
import type { PromptOptions } from "./simulatePrompt"

type Step =
  | { kind: "wait"; ms: number }
  | { kind: "routing" }
  | { kind: "memories" }
  | { kind: "text"; text: string; split: Split; ms: number; jitter?: number }
  | { kind: "reasoning"; text: string; ms: number }
  | { kind: "tool"; name: string; args: string; result: string; ms: number }
  | { kind: "part"; part: ContentV2 }
  | { kind: "usage" }
  | { kind: "fail"; status: number; message: string }

/** How a text step is cut into deltas. */
type Split = "char" | "word" | "line" | "all" | { bytes: number }

export interface StreamScript {
  name: string
  description: string
  steps: Step[]
  /** Send usage only after this long once text is done (late usage race). */
  lateUsageMs?: number
  /**
   * Refuse the request before the stream opens, as a real backend's non-2xx
   * response does (the app then restores the prompt to the composer).
   */
  failBeforeOpen?: { status: number; message: string }
}

const STORAGE_KEY = "ditto-simulator-stream"

/**
 * A run_code result that drove the remote browser, in the backend's wire
 * shape (marshalCodeModeEnvelope): the live session sits beside
 * return/console/files. Nothing in it is meant for the person reading the
 * reply except the browser card it implies.
 */
function browserCodeEnvelope(consoleText: string): string {
  return JSON.stringify({
    browser: {
      id: "sim-browser-session",
      viewUrl:
        "/api/v5/browser/sessions/sim-browser-session/view/?ticket=sim-ticket",
      page: { title: "Example Domain", url: "https://example.com" },
    },
    console: consoleText,
    return: { files: ["/results/example-com.png"] },
    files: [{ path: "/results/example-com.html", bytes: 68000 }],
    tool_calls: 1,
  })
}

const ROUTING: ModelRouting = {
  mode: "auto",
  model: "openai/gpt-5.6-luna",
  effort: "low",
  level: "balanced",
  tier: "fast",
  reason: "simple",
  decisionMs: 140,
}

const MARKDOWN_ANSWER = `Here's a plan that should get the launch over the line without burning the team out.

## What to do this week

1. **Freeze the scope today.** Anything not merged by 5pm moves to the next release.
2. **Run the checklist with Maya** (she owns sign-off for billing and auth).
3. **Verify the release build** on a clean device before the store submission.

### Risks

- The signup email change touches DKIM; keep the old record live for 48 hours.
- Two flaky end-to-end tests still block the pipeline about once a day.
- Support has not seen the new onboarding yet.

| Area | Owner | Status |
| --- | --- | --- |
| Billing | Maya | Ready |
| Onboarding | Sam | Needs review |
| Notifications | Priya | In progress |

> If anything slips, slip notifications first; it is the least user-visible.

A small script to check the build number before you submit:

\`\`\`ts
import { readFileSync } from "node:fs"

const pkg = JSON.parse(readFileSync("package.json", "utf8"))
const [major, minor, patch] = pkg.version.split(".").map(Number)
if (!Number.isInteger(patch)) throw new Error(\`bad version \${pkg.version}\`)
console.log(\`Submitting \${major}.\${minor}.\${patch} (build \${process.env.BUILD_NUMBER})\`)
\`\`\`

Once that prints the build you expect, you're clear to submit. Want me to draft the release notes too?`

const CODE_HEAVY = `Here are both implementations side by side.

\`\`\`python
from dataclasses import dataclass, field
from typing import Iterable

@dataclass
class RateLimiter:
    capacity: int
    refill_per_second: float
    tokens: float = field(init=False)
    last: float = field(init=False, default=0.0)

    def __post_init__(self) -> None:
        self.tokens = float(self.capacity)

    def allow(self, now: float, cost: float = 1.0) -> bool:
        elapsed = max(0.0, now - self.last)
        self.last = now
        self.tokens = min(self.capacity, self.tokens + elapsed * self.refill_per_second)
        if self.tokens < cost:
            return False
        self.tokens -= cost
        return True

def drain(limiter: RateLimiter, timestamps: Iterable[float]) -> list[bool]:
    return [limiter.allow(t) for t in timestamps]
\`\`\`

And the same thing in Go, with a very long line to check horizontal overflow in code blocks:

\`\`\`go
package ratelimit

import "time"

type Limiter struct { capacity float64; refillPerSecond float64; tokens float64; last time.Time } // keep this on one line on purpose so the block must scroll sideways instead of stretching the page

func (l *Limiter) Allow(now time.Time, cost float64) bool {
	elapsed := now.Sub(l.last).Seconds()
	l.last = now
	l.tokens = min(l.capacity, l.tokens+elapsed*l.refillPerSecond)
	if l.tokens < cost {
		return false
	}
	l.tokens -= cost
	return true
}
\`\`\`

\`\`\`bash
go test ./... -run TestLimiter -count=1 -race
\`\`\`

The Python version is easier to read; the Go version is what you want on the hot path.`

const HOSTILE_TEXT = `Edge cases in one reply: a URL with no break points https://example.com/a/really/long/path/that/never/ends/and/keeps/going/forever/and/ever/until/the/layout/has/to/deal/with/it?with=query&params=everywhere&and=more, a word like Pneumonoultramicroscopicsilicovolcanoconiosis-and-then-some-more-glued-on, emoji 👩🏽‍💻🚀✨🧪, CJK 你好，这是一个很长的中文句子用来测试换行, RTL مرحبا بالعالم, and inline \`code with a very long identifier someFunctionNameThatIsWayTooLongForAnyReasonableCodebase()\`.`

const paragraphs = (count: number, seed = "") =>
  Array.from(
    { length: count },
    (_, i) =>
      `${seed}Paragraph ${i + 1}. A long reply has to stay readable while it grows: the reader may scroll up to re-read an earlier point, select text to copy it, or keep their eyes on the newest line. None of that should jump, flash or lose its place as more text arrives below.`
  ).join("\n\n")

const answer = (
  text: string,
  split: Split = "word",
  ms = 28,
  jitter = 22
): Step[] => [
  { kind: "routing" },
  { kind: "memories" },
  { kind: "text", text, split, ms, jitter },
  { kind: "usage" },
]

export const STREAM_SCRIPTS: StreamScript[] = [
  {
    name: "markdown",
    description: "A realistic formatted answer: headings, lists, table, code.",
    steps: answer(MARKDOWN_ANSWER),
  },
  {
    name: "slow-start",
    description: "Routing and memories land quickly; first token after 6 s.",
    steps: [
      { kind: "wait", ms: 300 },
      { kind: "routing" },
      { kind: "wait", ms: 900 },
      { kind: "memories" },
      { kind: "wait", ms: 4800 },
      {
        kind: "text",
        text: MARKDOWN_ANSWER,
        split: "word",
        ms: 26,
        jitter: 20,
      },
      { kind: "usage" },
    ],
  },
  {
    name: "bursty",
    description: "Kilobyte bursts separated by 1.5 s silences.",
    steps: [
      { kind: "routing" },
      { kind: "memories" },
      ...paragraphs(12)
        .split("\n\n")
        .reduce<string[]>((acc, p, i) => {
          if (i % 3 === 0) acc.push(p)
          else acc[acc.length - 1] += `\n\n${p}`
          return acc
        }, [])
        .flatMap((burst, i): Step[] => [
          ...(i ? [{ kind: "wait", ms: 1500 } as Step] : []),
          {
            kind: "text",
            text: (i ? "\n\n" : "") + burst,
            split: "all",
            ms: 0,
          },
        ]),
      { kind: "usage" },
    ],
  },
  {
    name: "firehose",
    description: "One character every 8 ms for ~4,000 characters.",
    steps: answer(paragraphs(10), "char", 8, 0),
  },
  {
    name: "stall",
    description: "Streams a third, stalls for 12 s, then finishes.",
    steps: [
      { kind: "routing" },
      { kind: "memories" },
      { kind: "text", text: paragraphs(4), split: "word", ms: 30, jitter: 20 },
      { kind: "wait", ms: 12_000 },
      {
        kind: "text",
        text: `\n\n${paragraphs(6, "After the stall. ")}`,
        split: "word",
        ms: 30,
        jitter: 20,
      },
      { kind: "usage" },
    ],
  },
  {
    name: "error-mid",
    description: "Streams 40% of a reply, then the connection fails (502).",
    steps: [
      { kind: "routing" },
      { kind: "memories" },
      { kind: "text", text: paragraphs(4), split: "word", ms: 30, jitter: 20 },
      { kind: "fail", status: 502, message: "upstream connection reset" },
    ],
  },
  {
    name: "error-start",
    description: "Refuses the request before the stream opens (503).",
    steps: [],
    failBeforeOpen: { status: 503, message: "provider overloaded" },
  },
  {
    name: "error-after-open",
    description: "Opens the stream, then fails before the first token.",
    steps: [
      { kind: "routing" },
      { kind: "wait", ms: 1200 },
      { kind: "fail", status: 503, message: "provider overloaded" },
    ],
  },
  {
    name: "reasoning",
    description: "Four seconds of streamed reasoning, then the answer.",
    steps: [
      { kind: "routing" },
      { kind: "memories" },
      {
        kind: "reasoning",
        text: "The user wants a launch plan. Key constraints: the scope freeze, Maya owning billing sign-off, and the DKIM change. I should lead with actions, then risks, then a table of owners, and offer release notes at the end. Keep it short enough to scan.",
        ms: 4000,
      },
      {
        kind: "text",
        text: MARKDOWN_ANSWER,
        split: "word",
        ms: 26,
        jitter: 20,
      },
      { kind: "usage" },
    ],
  },
  {
    name: "tools",
    description: "Text, a slow search, more text, code run, long answer.",
    steps: [
      { kind: "routing" },
      { kind: "memories" },
      {
        kind: "text",
        text: "Let me check the latest numbers first.",
        split: "word",
        ms: 30,
      },
      {
        kind: "tool",
        name: "search_web",
        args: '{"query":"app store review times october"}',
        result: '{"result":"Median review time is about 24 hours."}',
        ms: 2200,
      },
      {
        kind: "text",
        text: "\n\nReview is taking about a day right now. Let me check the build too.",
        split: "word",
        ms: 30,
      },
      {
        kind: "tool",
        name: "run_code",
        args: '{"code":"print(open(\\"VERSION\\").read())"}',
        result: '{"result":"2.13.4"}',
        ms: 1400,
      },
      {
        kind: "text",
        text: `\n\n${MARKDOWN_ANSWER}`,
        split: "word",
        ms: 24,
        jitter: 18,
      },
      { kind: "usage" },
    ],
  },
  {
    name: "invoice-open",
    description:
      "Invoice demo, turn 1: Ditto opens a vendor portal on its own computer and hits the sign-in page, so it hands the person the live view.",
    steps: [
      { kind: "routing" },
      {
        kind: "text",
        text: "Opening the Acme Supply portal on my computer.",
        split: "word",
        ms: 30,
      },
      {
        kind: "tool",
        name: "computer_browser",
        args: '{"action":"open","url":"https://billing.acmesupply.example/login"}',
        result: JSON.stringify({
          kind: "browser_login",
          status: "no_saved_login",
          host: "billing.acmesupply.example",
          url: "https://billing.acmesupply.example/login",
          id: "sim-invoice-browser",
          viewUrl:
            "/api/v5/browser/sessions/sim-invoice-browser/view/?ticket=sim-ticket",
          mode: "desktop",
          page: {
            title: "Sign in · Acme Supply",
            url: "https://billing.acmesupply.example/login",
          },
        }),
        ms: 900,
      },
      {
        kind: "text",
        text: "\n\nIt wants a sign-in. Tap Take control, sign in yourself, and hand it back to me.",
        split: "word",
        ms: 30,
      },
      { kind: "usage" },
    ],
  },
  {
    name: "invoice-done",
    description:
      "Invoice demo, turn 2: signed in, Ditto downloads the invoice PDF and drops it in chat.",
    steps: [
      { kind: "routing" },
      { kind: "text", text: "Thanks. Grabbing it now.", split: "word", ms: 30 },
      {
        kind: "tool",
        name: "computer_browser",
        args: '{"action":"navigate","url":"https://billing.acmesupply.example/invoices"}',
        result: JSON.stringify({
          id: "sim-invoice-browser",
          viewUrl:
            "/api/v5/browser/sessions/sim-invoice-browser/view/?ticket=sim-ticket",
          mode: "desktop",
          page: {
            title: "Invoices · Acme Supply",
            url: "https://billing.acmesupply.example/invoices",
          },
        }),
        ms: 900,
      },
      {
        kind: "text",
        text: "\n\nHere's the November invoice from Acme Supply. $1,284.50, due Dec 30.\n\n[Acme-Supply-Invoice-Nov-2026.pdf](ditto://artifact/main/sim-invoice-pdf)",
        split: "word",
        ms: 30,
      },
      { kind: "usage" },
    ],
  },
  {
    name: "browser-code",
    description:
      "Code Mode drives the remote browser: cold-start about:blank (rendered: false), then a small envelope and one at the 64 KiB output cap (FB-112, FB-113).",
    steps: [
      { kind: "routing" },
      {
        kind: "text",
        text: "Opening the page now.",
        split: "word",
        ms: 30,
      },
      {
        kind: "tool",
        name: "run_code",
        args: '{"code":"return mcp.computer_browser({action:\\"open\\"});"}',
        result: JSON.stringify({
          browser: {
            id: "sim-cold-blank",
            viewUrl:
              "/api/v5/browser/sessions/sim-cold-blank/view/?ticket=sim-cold-ticket",
            mode: "desktop",
            page: { title: "", url: "about:blank" },
          },
          console: "",
          return: { rendered: false, steps: [{ action: "open" }] },
          tool_calls: 1,
        }),
        ms: 400,
      },
      {
        kind: "tool",
        name: "run_code",
        args: '{"code":"const r = mcp.browser_navigate({url:\\"https://example.com\\"}); return r.page.title;"}',
        result: browserCodeEnvelope("navigated to example.com"),
        ms: 900,
      },
      {
        kind: "tool",
        name: "run_code",
        args: '{"code":"const shot = mcp.browser_observe({}); console.log(shot.html); return shot.files;"}',
        result: browserCodeEnvelope(
          `observed example.com\n${"<p>sim page body</p>".repeat(3275)}`
        ),
        ms: 900,
      },
      {
        kind: "text",
        text: "\n\nThe page is open: it is the Example Domain placeholder.",
        split: "word",
        ms: 30,
      },
      { kind: "usage" },
    ],
  },
  {
    name: "code-heavy",
    description: "Several large code blocks, one with a very long line.",
    steps: answer(CODE_HEAVY, "line", 60, 40),
  },
  {
    name: "hostile-text",
    description:
      "Unbreakable URLs and words, emoji, CJK, RTL, long inline code.",
    steps: answer(`${HOSTILE_TEXT}\n\n${HOSTILE_TEXT}`, "word", 30, 20),
  },
  {
    name: "huge",
    description: "Forty paragraphs, fast: a very tall reply.",
    steps: answer(paragraphs(40), { bytes: 120 }, 16, 10),
  },
  {
    name: "instant",
    description: "The whole reply in one chunk after 200 ms.",
    steps: [
      { kind: "wait", ms: 200 },
      { kind: "routing" },
      { kind: "text", text: MARKDOWN_ANSWER, split: "all", ms: 0 },
      { kind: "usage" },
    ],
  },
  {
    name: "late-usage",
    description: "Usage arrives 2.5 s after the last token.",
    steps: answer(MARKDOWN_ANSWER).filter((s) => s.kind !== "usage"),
    lateUsageMs: 2500,
  },
]

function rememberedStream(): string | null {
  if (typeof window === "undefined") return null
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.has("stream")) {
      const value = params.get("stream") || ""
      if (value) window.sessionStorage.setItem(STORAGE_KEY, value)
      else window.sessionStorage.removeItem(STORAGE_KEY)
    }
    return window.sessionStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function scriptedStreamFor(inputText: string): StreamScript | null {
  const inline = /(?:^|\s)sim:([a-z-]+)/.exec(inputText)?.[1]
  const name = inline ?? rememberedStream()
  return STREAM_SCRIPTS.find((script) => script.name === name) ?? null
}

function split(text: string, how: Split): string[] {
  if (how === "all") return [text]
  if (how === "char") return Array.from(text)
  if (how === "word") return text.match(/\S+\s*|\s+/g) ?? [text]
  if (how === "line") return text.match(/[^\n]*\n|[^\n]+/g) ?? [text]
  const out: string[] = []
  for (let i = 0; i < text.length; i += how.bytes)
    out.push(text.slice(i, i + how.bytes))
  return out
}

const sleep = (ms: number) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve()

export async function runScriptedStream(
  opts: PromptOptions,
  script: StreamScript,
  record: typeof addSimulatorConversation
): Promise<string> {
  let text = ""
  const output: ContentV2[] = []
  let toolIndex = 0
  const usage = (pairID: string): TokenUsage => ({
    pairID,
    model: ROUTING.model!,
    agentTurns: 1,
    inputTokens: 412,
    outputTokens: Math.ceil(text.length / 4),
    costCredits: 0,
    billed: false,
    costAvailable: false,
    execution: {
      routing: ROUTING,
      requestedModel: "ditto/auto",
      finalModel: ROUTING.model,
      totalAttempts: 1,
      attempts: [],
    },
  })
  if (script.failBeforeOpen) {
    await sleep(600)
    throw new DittoHTTPError(
      script.failBeforeOpen.status,
      script.failBeforeOpen.message
    )
  }
  opts.onOpen?.()
  let usageDue = false
  for (const step of script.steps) {
    switch (step.kind) {
      case "wait":
        await sleep(step.ms)
        break
      case "routing":
        opts.onModelRouting?.({
          ...ROUTING,
          candidates: [ROUTING.model!, "anthropic/claude-sonnet-5"],
        })
        break
      case "memories":
        opts.onSeedMemories?.({ memories: simulatorSeedMemories })
        break
      case "text":
        for (const delta of split(step.text, step.split)) {
          await sleep(step.ms + Math.random() * (step.jitter ?? 0))
          text += delta
          opts.textCallback?.(delta)
        }
        break
      case "reasoning": {
        const deltas = split(step.text, "word")
        for (const delta of deltas) {
          await sleep(step.ms / deltas.length)
          opts.onReasoningContent?.(delta)
        }
        opts.onReasoningComplete?.()
        break
      }
      case "tool": {
        const id = `sim-${script.name}-tool-${++toolIndex}`
        if (text) output.push({ type: "text", content: text })
        opts.onToolCallProgress?.({ id, name: step.name, arguments: step.args })
        await sleep(step.ms)
        opts.onToolCallCompleted?.(id, step.name)
        opts.onToolResult?.({ id, output: step.result })
        output.push(
          {
            type: "tool_call",
            content: "",
            toolCall: { id, name: step.name, args: step.args },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: { id, output: step.result },
          }
        )
        break
      }
      case "part":
        if (text) output.push({ type: "text", content: text })
        text = ""
        output.push(step.part)
        break
      case "usage":
        usageDue = true
        break
      case "fail":
        throw new DittoHTTPError(step.status, step.message)
    }
  }
  const memory = record(opts.sessionId, opts.input, text)
  memory.seedMemories = simulatorSeedMemories
  if (output.length) {
    const tail = text.slice(
      output
        .filter((part) => part.type === "text")
        .reduce((n, part) => n + String(part.content).length, 0)
    )
    memory.output = [
      ...output,
      ...(tail ? [{ type: "text" as const, content: tail }] : []),
    ]
  }
  memory.tokenUsage = usage(memory.id)
  if (script.lateUsageMs) {
    opts.onPairID?.(memory.id)
    await sleep(script.lateUsageMs)
    opts.onUsage?.(memory.tokenUsage)
  } else {
    if (usageDue) opts.onUsage?.(memory.tokenUsage)
    opts.onPairID?.(memory.id)
  }
  return text
}
