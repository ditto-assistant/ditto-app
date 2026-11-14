/**
 * GET /api/v5/home/since and POST /api/v5/home/since/seen for the simulator.
 *
 * Every cited item is a real simulator fixture, so each source chip opens
 * the same chat (mockChatState connector threads), task (simulatorAgentData)
 * or memory (memoryFixtures) the rest of the simulator serves. Marking the
 * card caught up moves the window forward, and the next read is empty, the
 * way the backend behaves.
 */
import { noContent, reply, route } from "./router"

// Kept for the tab's session, so a reload after "Mark caught up" still shows
// the folded card, as the backend's stored visit would.
const STORAGE_KEY = "ditto-sim-home-since-visits"
const visits = new Map<string, string>()
const loadVisits = () => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return
    for (const [scope, at] of Object.entries(
      JSON.parse(raw) as Record<string, string>
    ))
      visits.set(scope, at)
  } catch {
    // Storage blocked: the visit lasts until reload.
  }
}
const saveVisits = () => {
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(visits))
    )
  } catch {
    // Storage blocked: the visit lasts until reload.
  }
}
let loaded = false
const visitFor = (scope: string) => {
  if (!loaded) {
    loaded = true
    loadVisits()
  }
  return visits.get(scope)
}
const scopeOf = (graph: string | null) => graph || "main"

/** The default window starts two evenings ago, at 6:40 PM local time. */
const defaultSince = () => {
  const since = new Date()
  since.setDate(since.getDate() - 2)
  since.setHours(18, 40, 0, 0)
  return since.toISOString()
}

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString()

/** `?sinceReset` brings the card back after it was marked caught up. */
const resetRequested = () =>
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("sinceReset")

function digest(since: string) {
  const until = new Date().toISOString()
  const items = [
    {
      id: "c1",
      kind: "chat",
      ref: "external:telegram-sim-1",
      title: "Aurora Launch Crew",
      who: "Leo Park",
      provider: "telegram",
      excerpt: "launch review moved to 3pm tomorrow, calendar updated",
      at: ago(26 * 60),
    },
    {
      id: "c2",
      kind: "chat",
      ref: "external:slack-sim-frontend",
      title: "#launch-week",
      who: "Elena Sosa",
      provider: "slack",
      excerpt: "When can I screenshot it for the announcement thread?",
      at: ago(95),
    },
    {
      id: "t1",
      kind: "task",
      ref: "sim-code-backend-1",
      title: "Record the Ditto Code installation",
      provider: "codex",
      status: "awaiting_approval",
      at: ago(12),
    },
    {
      id: "t2",
      kind: "task",
      ref: "sim-job-004",
      title: "Draft release notes",
      provider: "antigravity",
      status: "completed",
      at: ago(5 * 60),
    },
    {
      id: "t3",
      kind: "task",
      ref: "sim-code-app-2",
      title: "Fix the flaky sidebar drag test",
      provider: "ditto-code",
      status: "completed",
      at: ago(95),
    },
    {
      id: "m1",
      kind: "memory",
      ref: "sim-memory-research-1",
      title: "Customer interviews on memory recall",
      provider: "chat",
      at: ago(20 * 60),
    },
    {
      id: "m2",
      kind: "memory",
      ref: "sim-memory-hiring-1",
      title: "Senior product designer interview loop",
      provider: "chat",
      at: ago(30 * 60),
    },
  ]
  return {
    since,
    until,
    generatedAt: until,
    headline:
      "Launch review moved to 3pm, and two things are waiting on you before it.",
    bullets: [
      {
        group: "waiting",
        text: "Elena wants to know when she can screenshot the launch banner for the announcement thread.",
        sources: ["c2"],
      },
      {
        group: "waiting",
        text: "The Ditto Code installation task is ready to start once you approve it.",
        sources: ["t1"],
      },
      {
        group: "decided",
        text: "The launch review moved to 3pm tomorrow, and Jordan confirmed it works.",
        sources: ["c1"],
      },
      {
        group: "decided",
        text: "Signup emails are out of spam: Riley fixed the DKIM typo and verified it, so the blocker list is empty.",
        sources: ["c1"],
      },
      {
        group: "new",
        text: "Interview notes saved: people trust recall more when Ditto cites the conversation it came from.",
        sources: ["m1", "m2"],
      },
      {
        group: "done",
        text: "Release notes are drafted from the last twelve merged PRs, and the flaky sidebar drag test now passes 50 runs in a row.",
        sources: ["t2", "t3"],
      },
    ],
    openDecisions: [
      {
        text: "Ship the banner with the dark mode contrast bug on the CTA, or hold the screenshot until it is fixed?",
        sources: ["c2"],
      },
      {
        text: "Keep the design take-home optional for candidates with full-time jobs?",
        sources: ["m2"],
      },
    ],
    nextSteps: [
      {
        text: "Give Elena a screenshot time in #launch-week.",
        sources: ["c2"],
      },
      {
        text: "Approve or decline the installation task before the review.",
        sources: ["t1"],
      },
    ],
    items,
    counts: { memories: 6, chats: 3, tasks: 4 },
    summarized: true,
    cached: false,
  }
}

function emptyDigest(since: string) {
  const until = new Date().toISOString()
  return {
    since,
    until,
    generatedAt: until,
    bullets: [],
    openDecisions: [],
    nextSteps: [],
    items: [],
    counts: { memories: 0, chats: 0, tasks: 0 },
    summarized: false,
    cached: false,
  }
}

export const homeSinceRoutes = [
  route("GET", "/api/v5/home/since", ({ query }) => {
    if (resetRequested()) {
      visitFor("")
      visits.clear()
      saveVisits()
    }
    const seen = visitFor(scopeOf(query.get("graph")))
    return reply(seen ? emptyDigest(seen) : digest(defaultSince()))
  }),
  route("POST", "/api/v5/home/since/seen", ({ query, body }) => {
    const until =
      typeof body.until === "string" ? body.until : new Date().toISOString()
    visitFor(scopeOf(query.get("graph")))
    visits.set(scopeOf(query.get("graph")), until)
    saveVisits()
    return noContent()
  }),
]
