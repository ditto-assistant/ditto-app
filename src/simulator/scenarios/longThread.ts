/**
 * `?scenario=long-thread&turns=500`: Maya's account plus one very long chat,
 * for measuring the chat feed on a thread far longer than any other fixture
 * (the scroll harness's `sim-history-long` has 40 short turns).
 *
 * `turns` (default LONG_THREAD_DEFAULT_TURNS, at most LONG_THREAD_MAX_TURNS)
 * sets the size. Every turn is built from its index, so the same size is the
 * same thread on every build, and the content cycles through what a real
 * long chat holds: long markdown with headings and lists, fenced code,
 * tables, images of four shapes (on prompts and replies), tool-call rows and
 * recalled-memory chips. Turn `sim-lt-<N>` is the newest.
 *
 * The thread opens on launch. History still pages through the app's own
 * `limit=5` requests; `?ltPage=100`, or `window.__dittoLongThreadPage = 100`
 * at runtime, makes the mock answer bigger pages so a benchmark can load a
 * 2,000-turn thread without 400 round trips (set it back to 0 to measure a
 * normal 5-turn prepend).
 */
import type { Session } from "@/api/sessions"
import type { ContentV2, Memory } from "@/types/memory"

export const LONG_THREAD_SCENARIO = "long-thread"
export const LONG_THREAD_SESSION_ID = "sim-long-thread"
export const LONG_THREAD_DEFAULT_TURNS = 500
export const LONG_THREAD_MAX_TURNS = 5000

const TURNS_STORAGE_KEY = "ditto.simulator.longThreadTurns"
const MINUTE_MS = 60 * 1000

declare global {
  interface Window {
    /** Mock page size for the long thread; 0 or unset keeps the app's own. */
    __dittoLongThreadPage?: number
  }
}

const clampTurns = (value: number) =>
  Math.min(Math.max(Math.floor(value), 1), LONG_THREAD_MAX_TURNS)

/** The requested size, kept across reloads in the tab like the scenario. */
export function longThreadTurns(): number {
  if (typeof window === "undefined") return LONG_THREAD_DEFAULT_TURNS
  const fromQuery = Number(
    new URLSearchParams(window.location.search).get("turns")
  )
  if (Number.isFinite(fromQuery) && fromQuery > 0) {
    try {
      window.sessionStorage.setItem(TURNS_STORAGE_KEY, String(fromQuery))
    } catch {
      // Storage failures only lose the size on reload.
    }
    return clampTurns(fromQuery)
  }
  try {
    const stored = Number(window.sessionStorage.getItem(TURNS_STORAGE_KEY))
    if (Number.isFinite(stored) && stored > 0) return clampTurns(stored)
  } catch {
    // Fall through to the default.
  }
  return LONG_THREAD_DEFAULT_TURNS
}

/** The page size the mock answers with for this thread, or null for the app's. */
export function longThreadPageSize(): number | null {
  if (typeof window === "undefined") return null
  const runtime = window.__dittoLongThreadPage
  if (typeof runtime === "number") return runtime > 0 ? runtime : null
  const fromQuery = Number(
    new URLSearchParams(window.location.search).get("ltPage")
  )
  return Number.isFinite(fromQuery) && fromQuery > 0 ? fromQuery : null
}

const text = (content: string): ContentV2 => ({ type: "text", content })

const IMAGES = [
  "/assets/simulator/slow-wide.svg",
  "/assets/simulator/slow-square.svg",
  "/assets/simulator/slow-portrait.svg",
  "/assets/simulator/memory-map-sketch.png",
]

const image = (n: number, alt: string): ContentV2 => {
  const src = IMAGES[n % IMAGES.length]
  return {
    type: "image",
    // A distinct URL per turn, so every image is its own request and decode.
    content: `${src}?variant=lt-${n}`,
    alt,
  }
}

const TOPICS = [
  "partner launch tracker",
  "billing migration",
  "onboarding email sequence",
  "Q4 hiring plan",
  "search ranking experiment",
  "mobile release checklist",
  "data retention policy",
  "customer interview notes",
]

const topicOf = (n: number) => TOPICS[n % TOPICS.length]

const prose = (n: number, sentences: number) =>
  Array.from(
    { length: sentences },
    (_, i) =>
      [
        `Turn ${n} keeps the ${topicOf(n + i)} moving without reopening settled decisions.`,
        "The owner confirms the next proof point before anyone schedules a review.",
        "Anything that depends on legal sign-off waits for the written answer, not a hallway yes.",
        "We record the blocker, who can clear it, and the date we will check again.",
        "If the numbers disagree with last week, the newer export wins and the gap is noted.",
      ][(n + i) % 5]
  ).join(" ")

const markdown = (n: number) =>
  [
    `### ${topicOf(n)}: step ${n}`,
    prose(n, 3),
    "",
    `- **Owner:** ${["Maya", "Jordan", "Priya", "Sam"][n % 4]}`,
    `- **Next check:** day ${(n % 28) + 1}`,
    `- **Risk:** ${n % 3 === 0 ? "high" : n % 3 === 1 ? "medium" : "low"}`,
    "",
    prose(n + 1, 4),
  ].join("\n")

const codeBlock = (n: number) =>
  [
    "```ts",
    `export function rollout${n}(users: string[], percent = ${(n % 9) + 1}0) {`,
    "  const cutoff = Math.floor((users.length * percent) / 100)",
    "  return users",
    "    .toSorted((a, b) => a.localeCompare(b))",
    "    .slice(0, cutoff)",
    `    .map((id) => ({ id, cohort: "turn-${n}" }))`,
    "}",
    "```",
  ].join("\n")

const table = (n: number) =>
  [
    "| Metric | Last week | This week | Change |",
    "| --- | ---: | ---: | ---: |",
    ...Array.from({ length: 5 }, (_, i) => {
      const before = 100 + ((n * 7 + i * 13) % 90)
      const after = before + ((n + i) % 11) - 5
      return `| ${["Signups", "Activation", "Retention", "Tickets", "Revenue"][i]} | ${before} | ${after} | ${after - before >= 0 ? "+" : ""}${after - before} |`
    }),
  ].join("\n")

const tools = (n: number): ContentV2[] =>
  Array.from({ length: (n % 3) + 1 }, (_, i): ContentV2[] => {
    const id = `lt-${n}-tool-${i}`
    const name = ["search_memories", "web_search", "read_links"][i % 3]
    return [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id,
          name,
          args: JSON.stringify({ query: `${topicOf(n)} ${i}` }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id,
          output: `Found ${(n + i) % 7} results for ${topicOf(n)}.\n${prose(n, 2)}`,
        },
      },
    ]
  }).flat()

const recalled = (n: number): ContentV2 => ({
  type: "seed_memories",
  content: JSON.stringify({
    memories: Array.from({ length: (n % 3) + 1 }, (_, i) => ({
      pairID: `sim-lt-${Math.max(1, n - 1 - i * 3)}`,
      preview: `User: ${topicOf(n + i)} follow-up`,
      timestamp: new Date(Date.UTC(2026, 9, 1) + i * MINUTE_MS).toISOString(),
    })),
  }),
})

/** One turn, mixed by index so every row kind recurs throughout the thread. */
export function longThreadTurn(n: number, at: Date): Memory {
  const input: ContentV2[] = [
    text(
      n % 4 === 0
        ? `${prose(n, 3)} What should we change for the ${topicOf(n)}?`
        : `Next on the ${topicOf(n)}: what is item ${n}?`
    ),
  ]
  if (n % 9 === 0) input.push(image(n + 1, `Screenshot attached to turn ${n}`))

  const output: ContentV2[] = []
  if (n % 3 === 0) output.push(recalled(n))
  if (n % 4 === 1) output.push(...tools(n))
  output.push(text(markdown(n)))
  if (n % 2 === 0) output.push(text(codeBlock(n)))
  if (n % 5 === 0) output.push(text(table(n)))
  if (n % 6 === 0) output.push(image(n, `Chart for turn ${n}`))
  if (n % 10 === 0) output.push(text(prose(n, 24)))

  return {
    id: `sim-lt-${n}`,
    score: 1,
    timestamp: at,
    vector_distance: 0.82,
    depth: 0,
    input,
    output,
  }
}

/** The session row and its history, newest first as the API returns it. */
export function longThreadFixture(
  turns = longThreadTurns(),
  now = Date.now()
): { session: Session; history: Memory[] } {
  const count = clampTurns(turns)
  const history = Array.from({ length: count }, (_, index) => {
    const n = count - index
    return longThreadTurn(n, new Date(now - index * 7 * MINUTE_MS))
  })
  const updatedAt = new Date(now).toISOString()
  return {
    session: {
      id: LONG_THREAD_SESSION_ID,
      type: "chat",
      title: `Long thread (${count} turns)`,
      status: "active",
      pinned: true,
      metadata: null,
      agentId: "main",
      threadKind: "normal",
      createdAt: new Date(now - count * 7 * MINUTE_MS).toISOString(),
      updatedAt,
    },
    history,
  }
}
