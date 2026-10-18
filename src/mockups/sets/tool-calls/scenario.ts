import { createSignal } from "solid-js"
import { createStore, produce } from "solid-js/store"
import type { ContentV2 } from "@/api/getMemories"
import { setSimulatorOverride } from "@/simulator/simulatorOverrides"
import {
  createTimeline,
  streamEnd,
  streamText,
  type TimelineStep,
} from "../../timeline"

// One scripted assistant turn replayed by every version. Parts are pushed and
// mutated the way useConversationHistory does it while a real stream arrives,
// so the real MessagePartsRenderer sees the same shapes it sees in the app.

export const USER_PROMPT =
  "How does our Pro plan compare with Mem0, Letta and Zep? Post a short summary to #launch in Slack, and if anything on our pricing page looks broken, file it."

export const APPROVAL_ID = "mockup-approval-slack-1"

/** How much a step matters to someone reading the answer. */
export type StepTier = "quiet" | "notable" | "needs-you"

export type StepInfo = {
  id: string
  name: string
  label: string
  detail: string
  tier: StepTier
  /** Agent-phase this step belongs to (for grouped versions). */
  phase: string
  durationMs: number
}

type ScriptedCall = StepInfo & {
  args: Record<string, unknown>
  /** Raw JSON output; undefined = the call never returns in this scenario. */
  output: unknown
}

const searchWeb = (query: string, hits: [string, string, string][]) => ({
  queries: [
    {
      query,
      results: hits.map(([title, url, content]) => ({ title, url, content })),
    },
  ],
})

let n = 0
const call = (
  phase: string,
  name: string,
  label: string,
  detail: string,
  args: Record<string, unknown>,
  output: unknown,
  durationMs: number,
  tier: StepTier = "quiet"
): ScriptedCall => ({
  id: `mock-call-${++n}`,
  phase,
  name,
  label,
  detail,
  args,
  output,
  durationMs,
  tier,
})

const RESEARCH = "Researched competitor pricing"
const OURS = "Checked our own plans"
const COMPARE = "Built the comparison"
const PAGE = "Checked heyditto.ai/pricing"
const DELIVER = "Prepared the Slack post and bug report"

const calls: ScriptedCall[] = [
  call(
    OURS,
    "discover_capabilities",
    "Looked up Ditto features",
    "plans, credits, retrieval limits",
    { query: "plans pricing credits limits" },
    {
      entries: [
        { id: "plans.pro", summary: "Pro: $20/mo, 2,000 credits, 5 seats" },
        { id: "plans.plus", summary: "Plus: $10/mo, 800 credits" },
        { id: "plans.flex", summary: "Flex: pay as you go from $5" },
      ],
      total: 3,
    },
    900
  ),
  call(
    OURS,
    "search_memories",
    "Searched memories",
    "pricing launch decisions",
    { queries: ["pricing launch decisions", "Pro plan seats"] },
    {
      matches: 4,
      top: [
        "2026-10-13 Pro organizations: owner pays, per-seat caps",
        "2026-10-15 Pricing iteration closed (DITTO-823)",
      ],
    },
    700
  ),
  ...(
    [
      [
        "mem0 pricing 2026",
        [
          [
            "Mem0 Pricing",
            "https://mem0.ai/pricing",
            "Starter $19/mo · Pro $249/mo · Enterprise custom",
          ],
        ],
      ],
      [
        "letta cloud pricing",
        [
          [
            "Letta Cloud plans",
            "https://letta.com/pricing",
            "Free tier · Pro $20/mo · Scale usage-based",
          ],
        ],
      ],
      [
        "zep memory pricing",
        [
          [
            "Zep pricing",
            "https://getzep.com/pricing",
            "Flex $25/mo + usage · Enterprise",
          ],
        ],
      ],
      [
        "ai memory api pricing comparison",
        [
          [
            "Comparing memory layers for agents",
            "https://example.dev/memory-layers",
            "Mem0, Zep and Letta price on episodes, not seats",
          ],
        ],
      ],
    ] as [string, [string, string, string][]][]
  ).map(([q, hits], i) =>
    call(
      RESEARCH,
      "search_web",
      "Searched the web",
      q,
      { queries: [q] },
      searchWeb(q, hits),
      1100 + i * 150
    )
  ),
  call(
    RESEARCH,
    "read_links",
    "Read a page",
    "mem0.ai/pricing",
    { urls: ["https://mem0.ai/pricing"] },
    { pages: 1, words: 1420, title: "Mem0 Pricing" },
    1300
  ),
  call(
    RESEARCH,
    "read_links",
    "Read a page",
    "letta.com/pricing",
    { urls: ["https://letta.com/pricing"] },
    { pages: 1, words: 980, title: "Letta Cloud plans" },
    1200
  ),
  call(
    RESEARCH,
    "read_links",
    "Read a page",
    "getzep.com/pricing",
    { urls: ["https://getzep.com/pricing"] },
    { error: true, message: "403 Forbidden from getzep.com" },
    600,
    "notable"
  ),
  call(
    RESEARCH,
    "search_web",
    "Searched the web",
    "zep flex plan price per episode",
    { queries: ["zep flex plan price per episode"] },
    searchWeb("zep flex plan price per episode", [
      [
        "Zep Flex plan",
        "https://help.getzep.com/billing",
        "Flex: $25/mo includes 20k episodes, then $1.25 per 1k",
      ],
    ]),
    1000
  ),
  call(
    RESEARCH,
    "search_memories",
    "Searched memories",
    "competitor notes from Discord",
    { queries: ["mem0 letta zep competitor"] },
    { matches: 2, top: ["2026-09-30 Nina: Zep charges per episode"] },
    650
  ),
  call(
    COMPARE,
    "run_code",
    "Ran a script",
    "normalise prices to $/month at 2k retrievals",
    {
      code: [
        "const plans = await tools.read_links({ urls: sources })",
        "const rows = plans.map(normaliseToMonthly)",
        "return table(rows, ['Plan', '$/mo', 'Seats', 'Unit'])",
      ].join("\n"),
    },
    {
      output: {
        rows: [
          ["Ditto Pro", 20, 5, "credits"],
          ["Mem0 Starter", 19, 1, "memories"],
          ["Letta Pro", 20, 1, "agents"],
          ["Zep Flex", 25, 1, "episodes"],
        ],
      },
      console: ["normalised 4 plans", "zep: used help-center price"],
    },
    1600,
    "notable"
  ),
  call(
    PAGE,
    "read_links",
    "Read a page",
    "heyditto.ai/pricing",
    { urls: ["https://heyditto.ai/pricing"] },
    {
      pages: 1,
      title: "Ditto pricing",
      warnings: ["Annual toggle shows monthly prices ×12 without discount"],
    },
    1100
  ),
  call(
    PAGE,
    "browser_screenshot",
    "Took a screenshot",
    "pricing page, annual toggle on",
    { url: "https://heyditto.ai/pricing", action: "click #annual" },
    { ok: true, width: 1280, height: 2400 },
    1800
  ),
  call(
    PAGE,
    "github__search_issues",
    "GitHub: search issues",
    "annual toggle pricing",
    { repo: "ditto-assistant/landing-astro", q: "annual toggle" },
    { result: { total_count: 0, items: [] } },
    800
  ),
  call(
    DELIVER,
    "file_feedback_for_team",
    "Drafted a bug report",
    "Annual toggle shows undiscounted prices",
    { title: "Annual toggle shows undiscounted prices" },
    {
      kind: "feedback_proposal",
      status: "draft",
      message: "Review the report before it is sent to the team.",
      spec: {
        category: "bug",
        title: "Annual toggle shows undiscounted prices",
        summary:
          "On heyditto.ai/pricing, switching to Annual multiplies the monthly price by 12 instead of applying the annual discount.",
        userMessageQuote:
          "if anything on our pricing page looks broken, file it",
        expectedBehavior: "Annual prices show the discounted yearly total.",
        actualBehavior: "Pro shows $240/yr; the plan page says $192/yr.",
        reproductionSteps: [
          "Open heyditto.ai/pricing",
          "Switch the billing toggle to Annual",
          "Compare Pro with the plan page",
        ],
      },
    },
    900,
    "needs-you"
  ),
  call(
    DELIVER,
    "slack__send_message",
    "Slack: send message",
    "#launch",
    { channel: "#launch", text: "Pricing check: …" },
    {
      kind: "tool_approval_proposal",
      approvalId: APPROVAL_ID,
      status: "pending",
      spec: {
        approvalId: APPROVAL_ID,
        toolName: "slack__send_message",
        toolTitle: "Slack: send message",
        summary: "Post the pricing comparison to #launch",
        arguments: {
          channel: "#launch",
          text: "Pricing check: Ditto Pro ($20, 5 seats) is the only plan with seats included. Mem0 Starter $19, Letta Pro $20, Zep Flex $25 + usage. Annual toggle bug filed.",
        },
      },
    },
    500,
    "needs-you"
  ),
]

export const STEPS: StepInfo[] = calls.map(
  ({ args: _a, output: _o, ...info }) => info
)
export const stepById = new Map(STEPS.map((s) => [s.id, s]))

const INTRO =
  "I'll check our current plans first, then read the three competitors' pricing pages."

const TABLE = `Here's how Pro compares, normalised to a month at about 2,000 retrievals:

| Plan | $/month | Seats | Billed by |
| --- | --- | --- | --- |
| **Ditto Pro** | $20 | 5 | credits |
| Mem0 Starter | $19 | 1 | memories |
| Letta Pro | $20 | 1 | agents |
| Zep Flex | $25 + usage | 1 | episodes |

Pro is the only plan that includes seats, so for a team of three it's about a third of the price of the others. Zep blocked the page read, so its row comes from their help centre.`

const PAGE_NOTE =
  "While checking our own pricing page I found the Annual toggle multiplying the monthly price instead of applying the discount."

const OUTRO =
  "The Slack post and the bug report are ready above. Approve the post to send it, and review the report before it goes to the team."

export type TurnStore = {
  parts: ContentV2[]
  streaming: boolean
  /** call id → ms when it started / finished, for live labels and timings. */
  started: Record<string, number>
  finished: Record<string, number>
}

export const EMPTY_TURN: TurnStore = {
  parts: [],
  streaming: false,
  started: {},
  finished: {},
}

/** Serve the held approval row the real ToolApprovalCard loads. */
function mockApprovalRow() {
  const approval = calls.find((c) => c.name === "slack__send_message")!
  const spec = (approval.output as { spec: Record<string, unknown> }).spec
  setSimulatorOverride(new RegExp(`/api/v5/tool-approvals/${APPROVAL_ID}$`), {
    method: "GET",
    status: 200,
    body: {
      id: APPROVAL_ID,
      status: "pending",
      toolName: spec.toolName,
      toolTitle: spec.toolTitle,
      summary: spec.summary,
      arguments: spec.arguments,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
  })
}

/**
 * The shared turn: a store the versions render from, plus the timeline that
 * streams it. Each version calls this once and passes `timeline` to
 * usePlayback.
 */
export function createTurn() {
  mockApprovalRow()
  const [turn, setTurn] = createStore<TurnStore>(structuredClone(EMPTY_TURN))
  const [streamingArgs, setStreamingArgs] = createSignal(
    new Map<string, string>()
  )
  const [now, setNow] = createSignal(0)

  const appendText = (chunk: string) =>
    setTurn(
      produce((t) => {
        const last = t.parts.at(-1)
        if (last?.type === "text") last.content += chunk
        else t.parts.push({ type: "text", content: chunk })
      })
    )

  const breakText = () =>
    setTurn(
      produce((t) => {
        // A text part after tools starts fresh, like a new chat.content run.
        if (t.parts.at(-1)?.type === "text")
          t.parts.push({ type: "text", content: "" })
      })
    )

  const startCall = (c: ScriptedCall, at: number) =>
    setTurn(
      produce((t) => {
        t.started[c.id] = at
        t.parts.push({
          type: "tool_call",
          content: "",
          toolCall: { id: c.id, name: c.name, args: JSON.stringify(c.args) },
        })
      })
    )

  const finishCall = (c: ScriptedCall, at: number) =>
    setTurn(
      produce((t) => {
        t.finished[c.id] = at
        t.parts.push({
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: c.id,
            output: JSON.stringify(c.output),
            originToolName: c.name,
          },
        })
      })
    )

  const steps: TimelineStep[] = []
  let at = 150
  steps.push({ at: 0, run: () => setTurn("streaming", true) })
  steps.push(...streamText(at, INTRO, appendText))
  at = streamEnd(at, INTRO) + 250

  // Calls overlap a little within a phase, the way parallel tool calls land.
  const schedule = (list: ScriptedCall[], gap = 380) => {
    let lastEnd = at
    for (const c of list) {
      const start = at
      const end = start + c.durationMs
      steps.push({ at: start, run: () => startCall(c, start) })
      steps.push({ at: end, run: () => finishCall(c, end) })
      at += gap
      lastEnd = Math.max(lastEnd, end)
    }
    at = lastEnd + 200
  }

  const byPhase = (phase: string) => calls.filter((c) => c.phase === phase)
  schedule(byPhase(OURS), 500)
  schedule(byPhase(RESEARCH), 330)
  schedule(byPhase(COMPARE))
  steps.push({ at, run: breakText })
  steps.push(...streamText(at, TABLE, appendText, { chunk: 7, every: 22 }))
  at = streamEnd(at, TABLE, { chunk: 7, every: 22 }) + 300
  schedule(byPhase(PAGE), 600)
  steps.push({ at, run: breakText })
  steps.push(...streamText(at, PAGE_NOTE, appendText))
  at = streamEnd(at, PAGE_NOTE) + 250
  schedule(byPhase(DELIVER), 700)
  steps.push({ at, run: breakText })
  steps.push(...streamText(at, OUTRO, appendText))
  at = streamEnd(at, OUTRO) + 200
  steps.push({
    at,
    run: () =>
      setTurn(
        produce((t) => {
          t.streaming = false
          t.parts.push({
            type: "token_usage",
            content: JSON.stringify({
              input_tokens: 48210,
              output_tokens: 2140,
              total_tokens: 50350,
              model: "claude-sonnet-5-5",
            }),
          })
        })
      ),
  })

  // A clock for "12.4s" style live timings.
  const clock: TimelineStep[] = []
  for (let ms = 0; ms <= at; ms += 100)
    clock.push({ at: ms, run: () => setNow(ms) })

  const timeline = createTimeline({
    reset: () => {
      setTurn(structuredClone(EMPTY_TURN))
      setStreamingArgs(new Map())
      setNow(0)
    },
    steps: [...steps, ...clock],
    tail: 400,
  })

  return { turn, streamingArgs, now, timeline }
}

export type Turn = ReturnType<typeof createTurn>

/** Steps (in order) that have started, with their call/result parts. */
export function stepsSoFar(turn: TurnStore) {
  const results = new Map<string, ContentV2>()
  const callParts: ContentV2[] = []
  for (const part of turn.parts) {
    if (part.type === "tool_call" && part.toolCall) callParts.push(part)
    if (part.type === "tool_result" && part.toolCallResponse)
      results.set(part.toolCallResponse.id, part)
  }
  return callParts.map((part) => {
    const id = part.toolCall!.id
    const result = results.get(id)
    const info = stepById.get(id)!
    let status: "running" | "done" | "error" = result ? "done" : "running"
    if (result) {
      try {
        const parsed = JSON.parse(result.toolCallResponse!.output)
        if (parsed && parsed.error) status = "error"
      } catch {
        // Plain-text output is a successful result.
      }
    }
    return { info, call: part, result, status }
  })
}

export type StepState = ReturnType<typeof stepsSoFar>[number]

/**
 * The turn as an ordered list of segments: answer text, runs of steps, and
 * the steps that need the user, in the order they arrived.
 */
export type Segment =
  | { kind: "text"; key: string; part: ContentV2 }
  | { kind: "steps"; key: string; steps: StepState[] }
  | { kind: "needs-you"; key: string; step: StepState }

export function segmentsOf(turn: TurnStore): Segment[] {
  const steps = new Map(stepsSoFar(turn).map((s) => [s.info.id, s]))
  const out: Segment[] = []
  let run: StepState[] | null = null
  turn.parts.forEach((part, index) => {
    if (part.type === "text") {
      if (!part.content.trim()) return
      run = null
      out.push({ kind: "text", key: `text-${index}`, part })
      return
    }
    if (part.type !== "tool_call" || !part.toolCall) return
    const step = steps.get(part.toolCall.id)!
    if (step.info.tier === "needs-you") {
      run = null
      out.push({ kind: "needs-you", key: step.info.id, step })
      return
    }
    if (!run) {
      run = []
      out.push({ kind: "steps", key: `steps-${step.info.id}`, steps: run })
    }
    run.push(step)
  })
  return out
}

export const formatMs = (ms: number) =>
  ms < 1000 ? `${Math.max(0, Math.round(ms))}ms` : `${(ms / 1000).toFixed(1)}s`

export type TextSegment = Extract<Segment, { kind: "text" }>
export type StepsSegment = Extract<Segment, { kind: "steps" }>
export type NeedsYouSegment = Extract<Segment, { kind: "needs-you" }>
