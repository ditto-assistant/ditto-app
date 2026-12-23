/**
 * `?scenario=workflow-from-chat`: "save what you did in chat as a workflow".
 *
 * Maya's usual account, plus one thread ("Weekly backend PR digest") opened on
 * launch. Its last turn is a long multi-step task (GitHub, web search, reading
 * release notes, a written digest) whose pair carries an OPEN end-of-turn
 * suggestion (`metadata.workflowSuggestion`), so the chip shows straight away.
 * Any prompt sent in that thread (or anywhere, mentioning "PR digest") runs a
 * live turn with tool calls that ends with the `workflow.suggestion` event,
 * after the pair id and before the stream finishes, the order the backend uses.
 *
 * The REST side (src/simulator/routes/chatToWorkflow.ts) answers
 * synthesize-from-thread with a 3-step draft (a script that pre-authorizes
 * read_links, then two AI steps; the last posts to Slack on its own, which
 * the chat never did), two labelled inputs, one relative ("Days to look
 * back"), and a suggested weekly schedule; records suggestion answers for the
 * tab's session, and
 * mockRecipes.ts keeps the created workflow (with its source) in the list.
 */
import type { PromptV2Content } from "@/api/LLM"
import type { Session } from "@/api/sessions"
import type {
  WorkflowSuggestion,
  WorkflowSuggestionEvent,
} from "@/api/workflowSuggestions"
import type { ContentV2, Memory } from "@/types/memory"
import {
  simulatorConversationsBySession,
  simulatorSessions,
  workflowProposalPartsFor,
} from "../mockChatState"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { simulatorScenario } from "../simulatorScenario"

export const WORKFLOW_FROM_CHAT_SCENARIO = "workflow-from-chat"
export const WORKFLOW_FROM_CHAT_SESSION_ID = "sim-workflow-from-chat"
export const WORKFLOW_FROM_CHAT_PAIR_ID = "sim-workflow-from-chat-digest"
export const WORKFLOW_FROM_CHAT_REPOSITORY = "ditto-assistant/backend"

export const isWorkflowFromChatScenario = () =>
  simulatorScenario() === WORKFLOW_FROM_CHAT_SCENARIO

const DAY_MS = 24 * 60 * 60 * 1000
const isoDate = (d: Date) => d.toISOString().slice(0, 10)

/** The most recent Monday before today (a Monday gives the one before it). */
export function lastMondayISO(now = new Date()): string {
  const back = (now.getUTCDay() + 6) % 7 || 7
  return isoDate(new Date(now.getTime() - back * DAY_MS))
}

// ---------------------------------------------------------------------------
// The turn's tools, as the chat ran them
// ---------------------------------------------------------------------------

const DIGEST_TOOLS = [
  "github__list_pull_requests",
  "github__pull_request_read",
  "search_web",
  "read_links",
] as const

/** The turn's tool fingerprint; what "Don't suggest this" mutes. */
export const DIGEST_SIGNATURE = [...DIGEST_TOOLS].sort().join(",")

interface ScriptedCall {
  id: string
  name: string
  args: Record<string, unknown>
  output: unknown
}

function mergedPullRequests(repository: string, since: string) {
  const day = (offset: number) =>
    new Date(Date.parse(`${since}T15:00:00Z`) + offset * DAY_MS).toISOString()
  const [owner, repo] = repository.split("/")
  return [
    {
      number: 2481,
      title: "Stream tool arguments over the v5 chat socket",
      user: "nickanderson",
      merged_at: day(0),
      labels: ["feature"],
    },
    {
      number: 2479,
      title: "Bump github.com/jackc/pgx/v5 from 5.6.0 to 5.7.1",
      user: "dependabot[bot]",
      merged_at: day(0),
      labels: ["dependencies"],
    },
    {
      number: 2476,
      title: "Fix duplicate workflow runs after a scheduler restart",
      user: "maya-chen",
      merged_at: day(1),
      labels: ["bug"],
    },
    {
      number: 2474,
      title: "Bump github.com/openai/openai-go from 1.8.2 to 1.12.0",
      user: "dependabot[bot]",
      merged_at: day(1),
      labels: ["dependencies"],
    },
    {
      number: 2470,
      title: "Record end-of-turn workflow suggestions on chat pairs",
      user: "nickanderson",
      merged_at: day(1),
      labels: ["feature"],
    },
  ].map((pr) => ({
    ...pr,
    state: "closed",
    html_url: `https://github.com/${owner}/${repo}/pull/${pr.number}`,
  }))
}

function digestCalls(
  repository: string,
  since: string,
  idPrefix: string
): ScriptedCall[] {
  const [owner, repo] = repository.split("/")
  const prs = mergedPullRequests(repository, since)
  return [
    {
      id: `${idPrefix}-list`,
      name: "github__list_pull_requests",
      args: { owner, repo, state: "closed", base: "main", perPage: 50 },
      output: { result: { pullRequests: prs, mergedSince: since } },
    },
    {
      id: `${idPrefix}-read-2479`,
      name: "github__pull_request_read",
      args: { owner, repo, pullNumber: 2479, method: "get" },
      output: {
        result: {
          number: 2479,
          body: "Bumps pgx from 5.6.0 to 5.7.1. Release notes: https://github.com/jackc/pgx/releases/tag/v5.7.1",
        },
      },
    },
    {
      id: `${idPrefix}-read-2474`,
      name: "github__pull_request_read",
      args: { owner, repo, pullNumber: 2474, method: "get" },
      output: {
        result: {
          number: 2474,
          body: "Bumps openai-go from 1.8.2 to 1.12.0. Changelog: https://github.com/openai/openai-go/blob/main/CHANGELOG.md",
        },
      },
    },
    {
      id: `${idPrefix}-search-pgx`,
      name: "search_web",
      args: { query: "pgx v5.7.1 release notes breaking changes" },
      output: {
        results: [
          {
            title: "Release v5.7.1 · jackc/pgx",
            url: "https://github.com/jackc/pgx/releases/tag/v5.7.1",
            snippet:
              "Fix connection leak when a context is cancelled during Prepare…",
          },
        ],
      },
    },
    {
      id: `${idPrefix}-search-openai`,
      name: "search_web",
      args: { query: "openai-go 1.12.0 changelog" },
      output: {
        results: [
          {
            title: "openai-go CHANGELOG.md",
            url: "https://github.com/openai/openai-go/blob/main/CHANGELOG.md",
            snippet:
              "1.12.0: Responses API streaming helpers; deprecates ChatCompletionNewParams.Functions…",
          },
        ],
      },
    },
    {
      id: `${idPrefix}-read-links`,
      name: "read_links",
      args: {
        urls: [
          "https://github.com/jackc/pgx/releases/tag/v5.7.1",
          "https://github.com/openai/openai-go/blob/main/CHANGELOG.md",
        ],
      },
      output: {
        pages: [
          {
            url: "https://github.com/jackc/pgx/releases/tag/v5.7.1",
            text: "v5.7.1: fixes a connection leak on cancelled Prepare and a race in pgxpool health checks. No breaking changes.",
          },
          {
            url: "https://github.com/openai/openai-go/blob/main/CHANGELOG.md",
            text: "1.12.0: adds Responses API streaming helpers. Deprecates the Functions field on chat completions (use Tools).",
          },
        ],
      },
    },
  ]
}

function digestSummary(repository: string, since: string) {
  return [
    `**${repository}: merged since ${since}** (5 pull requests)`,
    "",
    "**Features**",
    "- #2481 Tool arguments now stream over the v5 chat socket.",
    "- #2470 Chat turns record an end-of-turn workflow suggestion.",
    "",
    "**Fixes**",
    "- #2476 No more duplicate workflow runs after a scheduler restart.",
    "",
    "**Dependencies**",
    "- #2479 pgx 5.6.0 → 5.7.1: fixes a connection leak on cancelled Prepare. No breaking changes.",
    "- #2474 openai-go 1.8.2 → 1.12.0: the `Functions` field is deprecated; we still use it in `llm/openai.go`, worth a follow-up.",
    "",
    "Ready to paste into #eng-updates.",
  ].join("\n")
}

const text = (content: string): ContentV2 => ({ type: "text", content })

function callParts(calls: ScriptedCall[]): ContentV2[] {
  return calls.flatMap((call): ContentV2[] => [
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: call.id,
        name: call.name,
        args: JSON.stringify(call.args),
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id: call.id, output: JSON.stringify(call.output) },
    },
  ])
}

const OPENING =
  "I'll pull the merged pull requests first, then check the release notes for the two dependency bumps."

export function digestSuggestion(
  status: WorkflowSuggestion["status"] = "open"
): WorkflowSuggestion {
  return {
    version: 1,
    status,
    stepCount: 7,
    toolCount: DIGEST_TOOLS.length,
    integrations: ["github"],
    title: "Weekly merged-PR digest",
    signature: DIGEST_SIGNATURE,
  }
}

// ---------------------------------------------------------------------------
// Suggestion answers and mutes, kept for the tab's session
// ---------------------------------------------------------------------------

const STATUS_KEY = "ditto.simulator.workflow-suggestions"
const MUTED_KEY = "ditto.simulator.workflow-suggestion-muted"
const answered = new Map<string, WorkflowSuggestion>()
const mutedSignatures = new Set<string>()
let hydrated = false

function hydrate() {
  if (hydrated || typeof window === "undefined") return
  hydrated = true
  try {
    const saved: unknown = JSON.parse(
      window.sessionStorage.getItem(STATUS_KEY) || "{}"
    )
    if (saved && typeof saved === "object")
      for (const [pairId, value] of Object.entries(saved))
        answered.set(pairId, value as WorkflowSuggestion)
    const muted: unknown = JSON.parse(
      window.sessionStorage.getItem(MUTED_KEY) || "[]"
    )
    if (Array.isArray(muted))
      for (const sig of muted)
        if (typeof sig === "string") mutedSignatures.add(sig)
  } catch {
    // Session persistence is optional; the in-memory state still works.
  }
}

function persist() {
  try {
    window.sessionStorage.setItem(
      STATUS_KEY,
      JSON.stringify(Object.fromEntries(answered))
    )
    window.sessionStorage.setItem(
      MUTED_KEY,
      JSON.stringify([...mutedSignatures])
    )
  } catch {
    // See hydrate.
  }
}

/** Test-only: forget every answer and mute, and reopen the seeded offer. */
export function resetWorkflowSuggestionState() {
  answered.clear()
  mutedSignatures.clear()
  hydrated = true
  const seeded = findSimulatorPair(WORKFLOW_FROM_CHAT_PAIR_ID)
  if (seeded)
    seeded.pair.metadata = {
      ...seeded.pair.metadata,
      workflowSuggestion: digestSuggestion(),
    }
}

export function findSimulatorPair(
  pairId: string
): { sessionId: string; pair: Memory } | undefined {
  for (const [sessionId, pairs] of simulatorConversationsBySession) {
    const pair = pairs.find((candidate) => candidate.id === pairId)
    if (pair) return { sessionId, pair }
  }
  return undefined
}

export function simulatorWorkflowSuggestion(
  pairId: string
): WorkflowSuggestion | undefined {
  hydrate()
  return (
    answered.get(pairId) ??
    findSimulatorPair(pairId)?.pair.metadata?.workflowSuggestion
  )
}

// Mirrors the backend: `open` can take any answer; `dismissed` ("Not now")
// can still be accepted or muted later, and a muted one accepted (creating
// the workflow after all); `accepted` is final. The status on record is
// always returned.
const ALLOWED: Record<WorkflowSuggestion["status"], string[]> = {
  open: ["accepted", "dismissed", "muted"],
  dismissed: ["accepted", "muted"],
  accepted: [],
  muted: ["accepted"],
}

export function answerSimulatorWorkflowSuggestion(
  pairId: string,
  status: WorkflowSuggestion["status"]
): WorkflowSuggestionEvent | undefined {
  const current = simulatorWorkflowSuggestion(pairId)
  if (!current) return undefined
  const next: WorkflowSuggestion = ALLOWED[current.status].includes(status)
    ? { ...current, status }
    : current
  answered.set(pairId, next)
  if (next.status === "muted" && next.signature)
    mutedSignatures.add(next.signature)
  const found = findSimulatorPair(pairId)
  if (found)
    found.pair.metadata = { ...found.pair.metadata, workflowSuggestion: next }
  persist()
  return { pairId, suggestion: next }
}

const isMuted = (signature: string) => {
  hydrate()
  return mutedSignatures.has(signature)
}

// ---------------------------------------------------------------------------
// The seeded thread
// ---------------------------------------------------------------------------

const SEED_PROMPT = `Can you pull together what got merged in ${WORKFLOW_FROM_CHAT_REPOSITORY} since Monday? Check the release notes for anything that bumps a dependency, and give me a short digest I can paste into #eng-updates. I do this every Monday morning.`

export function workflowFromChatSession(now = new Date()): Session {
  const at = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString()
  return {
    id: WORKFLOW_FROM_CHAT_SESSION_ID,
    type: "chat",
    title: "Weekly backend PR digest",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: at,
    updatedAt: at,
  }
}

export function workflowFromChatHistory(now = new Date()): Memory[] {
  const since = lastMondayISO(now)
  const suggestion = simulatorWorkflowSuggestion(WORKFLOW_FROM_CHAT_PAIR_ID)
  return [
    {
      id: WORKFLOW_FROM_CHAT_PAIR_ID,
      score: 1,
      timestamp: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      vector_distance: 0.82,
      depth: 0,
      input: [text(SEED_PROMPT)],
      output: [
        text(OPENING),
        ...callParts(
          digestCalls(WORKFLOW_FROM_CHAT_REPOSITORY, since, "sim-wfc")
        ),
        text(digestSummary(WORKFLOW_FROM_CHAT_REPOSITORY, since)),
      ],
      metadata: { workflowSuggestion: suggestion ?? digestSuggestion() },
    },
  ]
}

/**
 * A longer chat whose middle turn is a workflow proposal card (the
 * `autoApprove` contract): Create must leave the card where it was, with no
 * toast, while the card turns into the live workflow card.
 */
export const WORKFLOW_PROPOSAL_SESSION_ID = "sim-workflow-proposal-long"
export const WORKFLOW_PROPOSAL_PAIR_ID = "sim-workflow-proposal-long-card"

export function workflowProposalHistory(now = new Date()): Memory[] {
  const at = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * 60 * 1000)
  const filler = (i: number): Memory => ({
    id: `sim-workflow-proposal-long-${i}`,
    score: 1,
    // The last filler follows the proposal card (60 minutes ago).
    timestamp: at(i === 4 ? 55 : 90 - i * 5),
    vector_distance: 0.82,
    depth: 0,
    input: [text(`Where did we land on headline sources, part ${i + 1}?`)],
    output: [
      text(
        [
          `Part ${i + 1}: the wire services cover breaking news fastest, and the`,
          "weekly roundups catch what the wires miss. For a morning digest the",
          "useful mix is two wires, one tech outlet and one roundup, read in",
          "that order, with duplicates dropped by headline.",
        ].join(" ")
      ),
    ],
  })
  return [
    ...[0, 1, 2, 3].map(filler),
    {
      id: WORKFLOW_PROPOSAL_PAIR_ID,
      score: 1,
      timestamp: at(60),
      vector_distance: 0.82,
      depth: 0,
      input: [
        text(
          "Make that a workflow: every morning at 8, read those sources and write me the digest."
        ),
      ],
      // The reply closes with prose after the card: the only part of the
      // turn in a chat bubble, below the card (DITTO-2635).
      output: [
        ...workflowProposalPartsFor("sim-workflow-proposal-long-call"),
        text(
          "I built a workflow that runs every morning at 8. Want me to keep it?"
        ),
      ],
    },
    filler(4),
  ]
}

/** Put the thread first in Maya's account (scenario only). */
export function seedWorkflowFromChatScenario() {
  if (simulatorConversationsBySession.has(WORKFLOW_FROM_CHAT_SESSION_ID)) return
  hydrate()
  const at = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
  simulatorSessions.unshift({
    ...workflowFromChatSession(),
    id: WORKFLOW_PROPOSAL_SESSION_ID,
    title: "Morning news sources",
    createdAt: at,
    updatedAt: at,
  })
  simulatorConversationsBySession.set(
    WORKFLOW_PROPOSAL_SESSION_ID,
    workflowProposalHistory()
  )
  simulatorSessions.unshift(workflowFromChatSession())
  simulatorConversationsBySession.set(
    WORKFLOW_FROM_CHAT_SESSION_ID,
    workflowFromChatHistory()
  )
}

if (
  import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  isWorkflowFromChatScenario()
)
  seedWorkflowFromChatScenario()

// ---------------------------------------------------------------------------
// The live turn (LLM.ts simulator branch)
// ---------------------------------------------------------------------------

export interface WorkflowTurnCallbacks {
  sessionId?: string | null
  input: PromptV2Content[]
  textCallback?: ((text: string) => void) | null
  onToolCallProgress?: (data: {
    id: string
    name: string
    arguments: string
  }) => void
  onToolCallCompleted?: (id: string, name: string) => void
  onToolResult?: (result: { id: string; output: string }) => void
  onPairID?: (pairID: string) => void
}

/** Whether a prompt runs the scripted multi-step turn. */
export function isWorkflowFromChatPrompt(
  sessionId: string | null | undefined,
  inputText: string
): boolean {
  return (
    sessionId === WORKFLOW_FROM_CHAT_SESSION_ID ||
    /\bpr digest\b/i.test(inputText)
  )
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Pauses for the scripted turn, in ms; roughly 5 s end to end. */
export interface WorkflowTurnPace {
  chunkMs: number
  argMs: number
  toolMs: number
  // How long after the turn its suggestion arrives (the judge job's delay).
  suggestionMs: number
}

const HUMAN_PACE: WorkflowTurnPace = {
  chunkMs: 35,
  argMs: 30,
  toolMs: 450,
  suggestionMs: 3_000,
}

/**
 * The `workflow.suggestion` frame as the backend's judge job publishes it: on
 * the author's own user stream, with no streamID or seq (the turn is over),
 * keyed by the pair.
 */
export function workflowSuggestionFrame(
  event: WorkflowSuggestionEvent,
  sessionId: string,
  authorUID = SIMULATOR_USER_ID
): Record<string, unknown> {
  return {
    type: "workflow.suggestion",
    topic: `userstream:${authorUID}`,
    id: event.pairId,
    threadID: sessionId,
    agentID: sessionId,
    graphID: "",
    authorUID,
    data: event,
  }
}

/** Publish a frame on the simulator's chat socket (loaded lazily: no cycle). */
function publishOnUserStream(frame: Record<string, unknown>) {
  void import("@/api/chatSocket").then(({ emitSimulatorChatFrame }) =>
    emitSimulatorChatFrame(frame)
  )
}

async function streamText(
  value: string,
  chunkMs: number,
  cb?: ((text: string) => void) | null
) {
  for (const chunk of value.match(/.{1,48}(?:\s|$)/gs) ?? [value]) {
    await wait(chunkMs)
    cb?.(chunk)
  }
}

/**
 * A long multi-step turn: tool calls with results, a written digest, the saved
 * pair, then done. A few seconds later (unless this kind of task was muted
 * with "Don't suggest this") the suggestion is written onto the pair and
 * arrives as a `workflow.suggestion` frame on the user stream, as the
 * backend's judge job sends it after the turn.
 */
export async function runWorkflowFromChatTurn(
  opts: WorkflowTurnCallbacks,
  inputText: string,
  addConversation: (
    sessionId: string | null | undefined,
    input: PromptV2Content[],
    response: string,
    pairId?: string
  ) => Memory,
  pace: WorkflowTurnPace = HUMAN_PACE,
  publish: (frame: Record<string, unknown>) => void = publishOnUserStream
): Promise<string> {
  const repository =
    inputText.match(/\b([\w.-]+\/[\w.-]+)\b/)?.[1] ??
    WORKFLOW_FROM_CHAT_REPOSITORY
  const since = lastMondayISO()
  const pairId = `sim-wfc-live-${Date.now()}`
  const calls = digestCalls(repository, since, pairId)

  await streamText(`${OPENING}\n\n`, pace.chunkMs, opts.textCallback)
  for (const call of calls) {
    const args = JSON.stringify(call.args)
    for (const delta of args.match(/.{1,24}/gs) ?? [args]) {
      await wait(pace.argMs)
      opts.onToolCallProgress?.({
        id: call.id,
        name: call.name,
        arguments: delta,
      })
    }
    await wait(pace.toolMs)
    opts.onToolCallCompleted?.(call.id, call.name)
    opts.onToolResult?.({ id: call.id, output: JSON.stringify(call.output) })
  }
  const summary = digestSummary(repository, since)
  await streamText(summary, pace.chunkMs, opts.textCallback)

  const memory = addConversation(opts.sessionId, opts.input, summary, pairId)
  memory.output = [text(OPENING), ...callParts(calls), text(summary)]
  opts.onPairID?.(memory.id)
  const sessionId = opts.sessionId || "main"
  // Decided after the turn: nothing about it rides the turn's own stream.
  setTimeout(() => {
    if (isMuted(DIGEST_SIGNATURE)) return
    const suggestion = digestSuggestion()
    memory.metadata = { ...memory.metadata, workflowSuggestion: suggestion }
    publish(workflowSuggestionFrame({ pairId, suggestion }, sessionId))
  }, pace.suggestionMs)
  return summary
}

// ---------------------------------------------------------------------------
// The draft synthesize-from-thread returns for this turn
// ---------------------------------------------------------------------------

/** "Weekly backend PR digest" for ditto-assistant/backend. */
export const digestWorkflowName = (repository: string) =>
  `Weekly ${repository.split("/").pop() || repository} PR digest`

/** Every Monday at 9:00, as the chat asked for it. */
export const DIGEST_CRON = "0 9 * * 1"

/** The draft's first step: a script that reads GitHub and the release notes. */
export const DIGEST_COLLECT_STEP = "Collect merged pull requests"

// Code Mode: the merged pull requests, and the release notes linked from any
// dependency bump. read_links needs approval, and a script cannot stop to ask,
// so the draft proposes it in autoApproveTools (the person agrees on Create).
const COLLECT_SCRIPT = [
  'const [owner, repo] = inputs.repository.split("/")',
  "const since = Date.now() - inputs.days_back * 24 * 60 * 60 * 1000",
  "const { pullRequests } = await tools.github.list_pull_requests({",
  '  owner, repo, state: "closed", base: "main", perPage: 50,',
  "})",
  "const merged = pullRequests.filter(",
  "  (pr) => pr.merged_at && Date.parse(pr.merged_at) >= since",
  ")",
  "const links = merged",
  '  .filter((pr) => pr.labels.includes("dependencies"))',
  "  .flatMap((pr) => pr.body?.match(/https:\\/\\/\\S+/g) ?? [])",
  "const notes = links.length",
  "  ? await tools.read_links({ urls: links })",
  "  : { pages: [] }",
  "return { merged, releaseNotes: notes.pages }",
].join("\n")

export function digestWorkflowSynthesis(
  sessionId: string,
  pairIds: string[],
  repository = WORKFLOW_FROM_CHAT_REPOSITORY
) {
  const step = (
    fields: Partial<Record<string, unknown>> & {
      name: string
      key: string
      allowedTools: string[]
    }
  ) => ({
    kind: "agentic",
    goal: "",
    script: "",
    outputKey: fields.key,
    control: null,
    autoApproveTools: [],
    onError: "stop",
    inputMapping: null,
    condition: null,
    ...fields,
  })
  return {
    name: digestWorkflowName(repository),
    description:
      "Lists what was merged into a repository in the last few days, checks release notes for dependency bumps, and posts a short digest to #eng-updates.",
    steps: [
      step({
        name: DIGEST_COLLECT_STEP,
        key: "merged",
        kind: "script",
        script: COLLECT_SCRIPT,
        allowedTools: ["github__list_pull_requests", "read_links"],
        autoApproveTools: ["read_links"],
      }),
      step({
        name: "Check what the updates change",
        key: "releaseNotes",
        goal: "For each dependency bump in the merged pull requests, read its release notes and search the web for anything they leave unclear. Note what affects us: breaking changes, deprecations, security fixes.",
        allowedTools: ["search_web"],
        inputMapping: { merged: "merged" },
        // As the compiler's draft comes back: the goal as written, with the
        // flag that this step finishes with suggested next steps.
        suggestNextSteps: true,
      }),
      step({
        name: "Write and post the digest",
        key: "digest",
        goal: "Write a short digest of what was merged into inputs.repository, grouped into Features, Fixes and Dependencies, under 200 words, and post it to #eng-updates in Slack.",
        allowedTools: ["slack__send_message"],
        // A weekly digest nobody is there to approve: posting is proposed
        // to run on its own, and Create is the person's agreement.
        autoApproveTools: ["slack__send_message"],
        inputMapping: { merged: "merged", releaseNotes: "releaseNotes" },
      }),
    ],
    edges: [],
    inputSchema: [
      {
        name: "repository",
        label: "Repository",
        type: "string",
        required: true,
        default: repository,
        description: "The GitHub repository, as owner/name.",
      },
      {
        name: "days_back",
        label: "Days to look back",
        type: "number",
        required: true,
        default: 7,
        description: "Include pull requests merged in this many past days.",
      },
    ],
    issues: null,
    model: "gpt-5.4-mini",
    attempts: 1,
    ok: true,
    source: { sessionId, pairIds },
    // The chat only produced the digest; posting it is new.
    toolsNotInTrace: ["slack__send_message"],
    // "I do this every Monday morning": the chat said how often. No
    // timezone, so the editor uses the browser's.
    suggestedSchedule: {
      runMode: "recurring",
      cron: DIGEST_CRON,
      timezone: "",
      note: "Mondays at 9:00",
    },
  }
}
