/**
 * `?scenario=workflow-recommendations`: suggested workflows (DITTO-121 §10).
 *
 * Maya's usual account, plus the chats two suggestions were found in:
 *
 * - "Weekly backend PR digest": asked for on each of the last four Mondays,
 *   in native chats with tool activity. Confident (0.92), so it is also this
 *   week's empty-chat starter prompt; a weekly schedule is proposed.
 * - "Monthly investor update": drafted at the start of each month, twice in
 *   ChatGPT (imported chats) and once in Ditto, with no tools at all. Less
 *   sure (0.78): listed, never offered as a starter.
 *
 * The routes (src/simulator/routes/chatToWorkflow.ts) list the open ones,
 * record answers (statefully, for the tab's session, so a dismissed one stays
 * gone across reloads), and draft each into a workflow. Every occurrence is a
 * real seeded chat, so "See chats" opens it, imported ones included.
 */
import type { Session } from "@/api/sessions"
import type {
  WorkflowRecommendation,
  WorkflowRecommendationAnswer,
} from "@/api/workflowRecommendations"
import type { ContentV2, Memory } from "@/types/memory"
import {
  simulatorConversationsBySession,
  simulatorSessions,
} from "../mockChatState"
import { simulatorScenario } from "../simulatorScenario"
import {
  DIGEST_CRON,
  digestWorkflowSynthesis,
  WORKFLOW_FROM_CHAT_REPOSITORY,
} from "./workflowFromChat"

export const WORKFLOW_RECOMMENDATIONS_SCENARIO = "workflow-recommendations"
export const PR_DIGEST_RECOMMENDATION_ID = "rec-weekly-pr-digest"
export const INVESTOR_UPDATE_RECOMMENDATION_ID = "rec-monthly-investor-update"

export const isWorkflowRecommendationsScenario = () =>
  simulatorScenario() === WORKFLOW_RECOMMENDATIONS_SCENARIO

const DAY_MS = 24 * 60 * 60 * 1000
const text = (content: string): ContentV2 => ({ type: "text", content })

/** The `n`th most recent Monday at 9:12 local (0 = the latest, today counts). */
function monday(n: number, now: Date): Date {
  const back = (now.getDay() + 6) % 7
  const day = new Date(now.getTime() - (back + n * 7) * DAY_MS)
  day.setHours(9, 12, 0, 0)
  // Before 9:12 on a Monday, "today" hasn't happened yet.
  return day.getTime() > now.getTime() ? monday(n + 1, now) : day
}

/** The first of the month `n` months back, at 10:05 local. */
function firstOfMonth(n: number, now: Date): Date {
  const day = new Date(now.getFullYear(), now.getMonth() - n, 1, 10, 5)
  return day.getTime() > now.getTime() ? firstOfMonth(n + 1, now) : day
}

interface SeededChat {
  sessionId: string
  pairId: string
  title: string
  at: Date
  imported?: "chatgpt"
  prompt: string
  reply: string
}

function digestChats(now: Date): SeededChat[] {
  const titles = [
    "Backend PR digest",
    "What merged in backend this week",
    "PR digest for #eng-updates",
    "Merged PRs since last Monday",
  ]
  return titles.map((title, i) => ({
    sessionId: `sim-rec-digest-${i + 1}`,
    pairId: `sim-rec-digest-${i + 1}-pair`,
    title,
    at: monday(i, now),
    prompt: `What got merged in ${WORKFLOW_FROM_CHAT_REPOSITORY} since last Monday? Give me a short digest for #eng-updates, and flag any dependency bumps.`,
    reply:
      "**Features**\n- Stream tool arguments over the v5 chat socket (#2481)\n\n**Fixes**\n- Duplicate workflow runs after a scheduler restart (#2476)\n\n**Dependencies**\n- pgx 5.6.0 → 5.7.1: connection pool fix, no breaking changes.",
  }))
}

function investorChats(now: Date): SeededChat[] {
  const prompt =
    "Draft this month's investor update: revenue and runway, three wins, one ask. Keep it under 300 words and in the same voice as last month."
  const reply =
    "**Highlights**\n- MRR up 9% month over month\n- Runway: 21 months\n\n**Wins**\n1. Shipped workflows from chat\n2. Two design partners signed\n3. Support backlog cleared\n\n**Ask**\nIntros to data-platform leads at Series B companies."
  return [
    {
      sessionId: "sim-rec-investor-1",
      pairId: "sim-rec-investor-1-pair",
      title: "Investor update",
      at: firstOfMonth(0, now),
      prompt,
      reply,
    },
    {
      sessionId: "sim-rec-investor-2",
      pairId: "sim-rec-investor-2-pair",
      title: "August investor update draft",
      at: firstOfMonth(1, now),
      imported: "chatgpt",
      prompt,
      reply,
    },
    {
      sessionId: "sim-rec-investor-3",
      pairId: "sim-rec-investor-3-pair",
      title: "Monthly update to investors",
      at: firstOfMonth(2, now),
      imported: "chatgpt",
      prompt,
      reply,
    },
  ]
}

function occurrence(chat: SeededChat) {
  return {
    pairId: chat.pairId,
    sessionId: chat.sessionId,
    title: chat.title,
    at: chat.at.toISOString(),
    sourceKind: chat.imported ? ("imported" as const) : ("chat" as const),
  }
}

/** The two suggestions, open, best first (as the server sends them). */
export function seededRecommendations(
  now = new Date()
): WorkflowRecommendation[] {
  return [
    {
      id: PR_DIGEST_RECOMMENDATION_ID,
      title: "Weekly backend PR digest",
      summary: `Summarises what merged into ${WORKFLOW_FROM_CHAT_REPOSITORY} and flags dependency bumps for #eng-updates.`,
      why: "Every Monday you ask what merged in the backend and turn it into a digest for #eng-updates.",
      confidence: 0.92,
      cadence: { kind: "weekly", note: "Mondays" },
      suggestedSchedule: {
        runMode: "recurring",
        cron: DIGEST_CRON,
        timezone: "",
        note: "Mondays at 9:00",
      },
      occurrences: digestChats(now).map(occurrence),
      status: "open",
    },
    {
      id: INVESTOR_UPDATE_RECOMMENDATION_ID,
      title: "Monthly investor update",
      summary:
        "Drafts the month's investor update: revenue and runway, three wins, one ask.",
      why: "At the start of each month you draft an investor update, in ChatGPT before and now here.",
      confidence: 0.78,
      cadence: { kind: "monthly", note: "Start of the month" },
      suggestedSchedule: {
        runMode: "recurring",
        cron: "0 9 1 * *",
        timezone: "",
        note: "The 1st of each month at 9:00",
      },
      occurrences: investorChats(now).map(occurrence),
      status: "open",
    },
  ]
}

// ---------------------------------------------------------------------------
// Answers (stateful for the tab's session)
// ---------------------------------------------------------------------------

const STATUS_KEY = "ditto.simulator.workflowRecommendations.status"
const answered = new Map<string, WorkflowRecommendationAnswer>()
let hydrated = false

function hydrate() {
  if (hydrated) return
  hydrated = true
  try {
    const raw = window.sessionStorage.getItem(STATUS_KEY)
    const stored = raw ? (JSON.parse(raw) as Record<string, string>) : {}
    for (const [id, status] of Object.entries(stored))
      if (status === "accepted" || status === "dismissed" || status === "muted")
        answered.set(id, status)
  } catch {
    // No storage: answers last until the page reloads.
  }
}

function persist() {
  try {
    window.sessionStorage.setItem(
      STATUS_KEY,
      JSON.stringify(Object.fromEntries(answered))
    )
  } catch {
    // See hydrate.
  }
}

/** Open suggestions for this scenario; none anywhere else. */
export function openSimulatorRecommendations(
  now = new Date()
): WorkflowRecommendation[] {
  if (!isWorkflowRecommendationsScenario()) return []
  hydrate()
  return seededRecommendations(now).filter((r) => !answered.has(r.id))
}

/**
 * Record an answer. Mirrors the backend: only an open suggestion can be
 * answered, and the status on record comes back. Undefined when unknown.
 */
export function answerSimulatorRecommendation(
  id: string,
  status: WorkflowRecommendationAnswer
): { id: string; status: string } | undefined {
  hydrate()
  if (!seededRecommendations().some((r) => r.id === id)) return undefined
  const current = answered.get(id)
  if (current) return { id, status: current }
  answered.set(id, status)
  persist()
  return { id, status }
}

/** Test-only: every suggestion open again. */
export function resetSimulatorRecommendations() {
  answered.clear()
  hydrated = true
  persist()
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

const MONTHLY_CRON = "0 9 1 * *"

/** A workflow drafted from chats' text alone (no tools to replay). */
export function investorUpdateSynthesis(sessionId: string, pairIds: string[]) {
  const step = (name: string, key: string, goal: string, mapping?: string) => ({
    name,
    key,
    kind: "agentic",
    goal,
    script: "",
    outputKey: key,
    control: null,
    allowedTools: [],
    autoApproveTools: [],
    onError: "stop",
    inputMapping: mapping ? { [mapping]: mapping } : null,
    condition: null,
  })
  return {
    name: "Monthly investor update",
    description:
      "Drafts the month's investor update from what you saved this month: revenue and runway, three wins, one ask.",
    steps: [
      step(
        "Gather the month's numbers and wins",
        "facts",
        "From my memories of the past month, collect revenue, runway, notable wins and open asks. Note anything missing rather than guessing."
      ),
      step(
        "Draft the update",
        "draft",
        "Write this month's investor update from the facts: revenue and runway, three wins, one ask. Under 300 words, in the voice of last month's update.",
        "facts"
      ),
    ],
    edges: [],
    inputSchema: [],
    issues: null,
    model: "gpt-5.4-mini",
    attempts: 1,
    ok: true,
    source: { sessionId, pairIds },
    toolsNotInTrace: [],
    suggestedSchedule: {
      runMode: "recurring",
      cron: MONTHLY_CRON,
      timezone: "",
      note: "The 1st of each month at 9:00",
    },
  }
}

/** POST …/workflow-recommendations/:id/draft, from the newest occurrence. */
export function draftSimulatorRecommendation(id: string) {
  const rec = seededRecommendations().find((r) => r.id === id)
  const best = rec?.occurrences[0]
  if (!rec || !best) return undefined
  return id === PR_DIGEST_RECOMMENDATION_ID
    ? digestWorkflowSynthesis(best.sessionId, [best.pairId])
    : investorUpdateSynthesis(best.sessionId, [best.pairId])
}

// ---------------------------------------------------------------------------
// The seeded chats
// ---------------------------------------------------------------------------

function seededSession(chat: SeededChat): Session {
  const at = chat.at.toISOString()
  return {
    id: chat.sessionId,
    type: "chat",
    title: chat.title,
    status: "active",
    pinned: false,
    metadata: chat.imported
      ? { source: `import:${chat.imported}:conversation` }
      : null,
    createdAt: at,
    updatedAt: at,
  }
}

function seededHistory(chat: SeededChat): Memory[] {
  return [
    {
      id: chat.pairId,
      score: 1,
      timestamp: chat.at,
      vector_distance: 0.8,
      depth: 0,
      input: [text(chat.prompt)],
      output: [text(chat.reply)],
    },
  ]
}

/** The chats every suggestion came from, so "See chats" opens real ones. */
export function seedWorkflowRecommendationsScenario(now = new Date()) {
  for (const chat of [...digestChats(now), ...investorChats(now)]) {
    if (simulatorConversationsBySession.has(chat.sessionId)) continue
    simulatorSessions.push(seededSession(chat))
    simulatorConversationsBySession.set(chat.sessionId, seededHistory(chat))
  }
}

/** Is this one of the scenario's investor-update chats? */
export const isInvestorUpdateChat = (sessionId: string) =>
  sessionId.startsWith("sim-rec-investor-")

/** Is this one of the scenario's PR digest chats? */
export const isDigestChat = (sessionId: string) =>
  sessionId.startsWith("sim-rec-digest-")

if (
  import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  isWorkflowRecommendationsScenario()
)
  seedWorkflowRecommendationsScenario()
