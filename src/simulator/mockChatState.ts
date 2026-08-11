import type { PromptV2Content } from "@/api/LLM"
import type { Session } from "@/api/sessions"
import type { ContentV2, Memory } from "@/types/memory"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

export const simulatorTimestamp = "2026-04-30T00:00:00.000Z"

const makeText = (content: string): PromptV2Content => ({
  type: "text",
  content,
})

const makeImage = (content: string, alt: string): ContentV2 => ({
  type: "image",
  content,
  alt,
})

export const makeSimulatorMemory = (
  id: string,
  prompt: string,
  response: string,
  timestamp = simulatorTimestamp
): Memory => ({
  id,
  score: 1,
  timestamp: new Date(timestamp),
  vector_distance: 0.82,
  depth: 0,
  input: [makeText(prompt)],
  output: [makeText(response)],
})

const makeSimulatorPartsMemory = (
  id: string,
  input: ContentV2[],
  output: ContentV2[],
  timestamp = simulatorTimestamp
): Memory => ({
  id,
  score: 1,
  timestamp: new Date(timestamp),
  vector_distance: 0.82,
  depth: 0,
  input,
  output,
})

const usageFooterRaceResponse =
  "Hey Nick — good to hear from you again. Want another story tonight?"

const usageFooterRacePart: ContentV2 = {
  type: "token_usage",
  content: JSON.stringify({
    pairID: "sim-usage-footer-history",
    model: "simulator/usage-footer-race",
    agentTurns: 1,
    inputTokens: 17,
    outputTokens: 14,
    costCredits: 23,
    billed: true,
    costAvailable: true,
  }),
}

const automationProposal = {
  kind: "automation_proposal",
  status: "awaiting_confirmation",
  scheduleSummary: 'Runs on schedule "0 * * * *" (UTC)',
  implications: ["This automation will run save_artifact automatically."],
  spec: {
    enabled: null,
    name: "Hourly Market Prices Tracker",
    kgId: "",
    description: "Fetches current market prices every hour",
    status: "",
    triggerType: "cron",
    cronExpr: "0 * * * *",
    timezone: "UTC",
    runAt: null,
    executionMode: "agentic",
    goal: "Fetch market prices and append them to an artifact",
    script: "",
    model: "",
    recipeId: "",
    idempotencyKey: "",
    concurrencyPolicy: "",
    allowedTools: null,
    autoApproveTools: ["save_artifact"],
    maxCostMillicents: 0,
    budgetMillicents: 0,
    maxRuns: 0,
    disableOnFailureCount: 0,
    timeoutSeconds: 0,
    maxToolCalls: 0,
    maxTurns: 0,
    startAt: null,
    expiresAt: null,
  },
}

const automationProposalParts: ContentV2[] = [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-automation-proposal-call",
      name: "create_automation",
      args: "{}",
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "sim-automation-proposal-call",
      // Persisted tool output can retain a transport wrapper around the actual
      // proposal. This fixture guards the chat-rehydration path that previously
      // rendered the raw payload instead of the interactive card.
      output: JSON.stringify({ output: JSON.stringify(automationProposal) }),
    },
  },
]

const workflowProposal = {
  kind: "recipe_proposal",
  status: "awaiting_confirmation",
  spec: {
    name: "Morning News Digest",
    description:
      "Fetches the latest headlines each morning and writes a concise digest with direct links.",
    steps: [
      {
        name: "Build news search plan",
        kind: "script",
        script: "return { query: 'morning headlines' }",
      },
      {
        name: "Draft morning digest",
        kind: "agentic",
        goal: "Write a concise morning news digest with direct links.",
      },
    ],
    edges: [],
    inputSchema: [],
  },
  schedule: {
    runMode: "cron",
    cronExpr: "0 8 * * *",
    timezone: "America/Chicago",
    summary: 'Runs on schedule "0 8 * * *" (America/Chicago)',
  },
  stepSummary: [
    "1. Build news search plan (script)",
    "2. Draft morning digest (agentic)",
  ],
  implications: [],
}

const workflowProposalParts: ContentV2[] = [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-workflow-proposal-call",
      name: "create_workflow",
      args: "{}",
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "sim-workflow-proposal-call",
      output: JSON.stringify({ output: JSON.stringify(workflowProposal) }),
    },
  },
]

const slowImage = (name: string, variant: string) =>
  `/assets/simulator/${name}.svg?variant=${variant}`

export const simulatorSessions: Session[] = [
  {
    id: "main",
    type: "chat",
    title: "Founder Ops",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-images-gallery",
    type: "chat",
    title: "Image Gallery QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-29T19:00:00.000Z",
    updatedAt: "2026-04-30T01:10:00.000Z",
  },
  {
    id: "sim-history-long",
    type: "chat",
    title: "Launch",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-29T18:00:00.000Z",
    updatedAt: "2026-04-30T01:00:00.000Z",
  },
  {
    id: "sim-usage-footer-race",
    type: "chat",
    title: "Usage Footer Race QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:15:00.000Z",
    updatedAt: "2026-04-30T01:15:00.000Z",
  },
  ...genUIScenarios.map((scenario, index) => ({
    id: scenario.id,
    type: "chat" as const,
    title: scenario.title,
    status: "active" as const,
    pinned: false,
    metadata: null,
    createdAt: `2026-04-30T02:${String(index).padStart(2, "0")}:00.000Z`,
    updatedAt: `2026-04-30T02:${String(index).padStart(2, "0")}:00.000Z`,
  })),
  {
    id: "sim-automation-proposal",
    type: "chat",
    title: "Automation Proposal QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:20:00.000Z",
    updatedAt: "2026-04-30T01:20:00.000Z",
  },
  {
    id: "sim-workflow-proposal",
    type: "chat",
    title: "Workflow Proposal QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:25:00.000Z",
    updatedAt: "2026-04-30T01:25:00.000Z",
  },
  ...Array.from(
    { length: 96 },
    (_, index): Session => ({
      id: `sim-sidebar-agent-${index + 1}`,
      type: "chat",
      title: `Sidebar Agent ${String(index + 1).padStart(2, "0")}`,
      status: "active",
      pinned: false,
      metadata: null,
      createdAt: `2026-04-${String(28 - Math.floor(index / 12)).padStart(2, "0")}T12:00:00.000Z`,
      updatedAt: `2026-04-${String(28 - Math.floor(index / 12)).padStart(2, "0")}T12:${String(index % 60).padStart(2, "0")}:00.000Z`,
    })
  ),
]

export const simulatorConversationsBySession = new Map<string, Memory[]>([
  ...genUIScenarios.map(
    (scenario, index) =>
      [
        scenario.id,
        [
          makeSimulatorPartsMemory(
            `${scenario.id}-memory`,
            [makeText(scenario.prompt)],
            genUICardParts(scenario.card),
            `2026-04-30T02:${String(index).padStart(2, "0")}:00.000Z`
          ),
        ],
      ] as [string, Memory[]]
  ),
  [
    "sim-workflow-proposal",
    [
      makeSimulatorPartsMemory(
        "sim-workflow-proposal-memory",
        [
          makeText(
            "Create a morning news digest workflow that runs every day at 8 AM Central."
          ),
        ],
        workflowProposalParts,
        "2026-04-30T01:25:00.000Z"
      ),
    ],
  ],
  [
    "sim-automation-proposal",
    [
      makeSimulatorPartsMemory(
        "sim-automation-proposal-memory",
        [
          makeText(
            "Every hour, fetch market prices and append them to my artifact."
          ),
        ],
        automationProposalParts,
        "2026-04-30T01:20:00.000Z"
      ),
    ],
  ],
  [
    "sim-usage-footer-race",
    [
      makeSimulatorPartsMemory(
        "sim-usage-footer-history",
        [makeText("Show the persisted usage footer race fixture.")],
        [makeText(usageFooterRaceResponse), usageFooterRacePart],
        "2026-04-30T01:15:00.000Z"
      ),
    ],
  ],
  [
    "main",
    [
      // Agent-saved memory (MCP save_memory): the backend stamps agentSaved on
      // the v2 conversations feed — exercises the provenance banner on the
      // user bubble. Items are newest-first, so this renders at the bottom of
      // the feed.
      {
        id: "sim-main-mcp-memory",
        score: 1,
        timestamp: new Date("2026-04-30T00:40:00.000Z"),
        vector_distance: 0.82,
        depth: 0,
        source: "claude-code",
        agentSaved: true,
        input: [
          makeText(
            "Completed hourly GitHub triage for backend and ditto-app. No major newly opened issues; sent a digest covering high-impact stale and blocker issues."
          ),
        ],
        output: [],
      },
      makeSimulatorMemory(
        "sim-main-1",
        "Can you turn the Drive access research into a decision memo for tomorrow?",
        "Yes. I would frame it as a staged rollout: start with Picker and drive.file, reserve restricted scopes for the workflows where users expect Ditto to search across their full workspace, and list the CASA/security review as a planned milestone instead of a launch blocker.",
        "2026-04-30T00:10:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-2",
        "Pull the risks into a founder-friendly checklist.",
        "I found four buckets: scope justification, reviewer evidence, data-retention promises, and cost timing. The memo should show what we can ship now, what requires verification, and what we will not collect until the user explicitly connects a workspace.",
        "2026-04-30T00:20:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-3",
        "What should I tell the team about full Drive access?",
        "Tell them the product story is credible only if the UI proves restraint. We need a narrow default path, a visible reason when broader access is requested, and a clean artifact trail that shows why each file was used.",
        "2026-04-30T00:25:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-4",
        "I need the investor update to explain why full Drive access is a staged rollout, not a blocker.",
        "Use the current milestone language: Ditto already captures and reuses context from chats, files, and published artifacts. Workspace-wide Drive search is the next trust layer, gated behind verification, user intent, and a security budget we can schedule deliberately.",
        "2026-04-30T00:30:00.000Z"
      ),
    ],
  ],
  [
    "sim-images-gallery",
    [
      makeSimulatorPartsMemory(
        "sim-image-gallery-8",
        [
          makeText(
            "This gallery has three screenshots with different aspect ratios. Keep the message height fixed while they load."
          ),
          makeImage(
            slowImage("slow-wide", "gallery-8-a"),
            "Wide simulator screenshot"
          ),
          makeImage(
            slowImage("slow-portrait", "gallery-8-b"),
            "Portrait simulator screenshot"
          ),
          makeImage(
            slowImage("slow-square", "gallery-8-c"),
            "Square simulator screenshot"
          ),
        ],
        [
          makeText(
            "The gallery should reserve one stable attachment frame. The wide, portrait, and square images should fit inside it without changing the chat feed height."
          ),
        ],
        "2026-04-30T01:10:00.000Z"
      ),
      makeSimulatorPartsMemory(
        "sim-image-gallery-7",
        [
          makeText(
            "Here is a portrait reference that used to stretch the card after the resource finished loading."
          ),
          makeImage(
            slowImage("slow-portrait", "gallery-7"),
            "Tall portrait simulator reference"
          ),
        ],
        [
          makeText(
            "This portrait should letterbox inside the fixed attachment frame instead of changing the message height."
          ),
        ],
        "2026-04-30T01:08:00.000Z"
      ),
      makeSimulatorPartsMemory(
        "sim-image-gallery-6",
        [
          makeText(
            "A second gallery, again with mixed dimensions, so switching back to this thread exercises multiple pending image requests."
          ),
          makeImage(
            slowImage("slow-square", "gallery-6-a"),
            "Square simulator design tile"
          ),
          makeImage(
            slowImage("slow-wide", "gallery-6-b"),
            "Wide simulator design tile"
          ),
        ],
        [
          makeText(
            "Both attachments should share the same carousel footprint before and after the images decode."
          ),
        ],
        "2026-04-30T01:06:00.000Z"
      ),
      makeSimulatorPartsMemory(
        "sim-image-gallery-5",
        [
          makeText(
            "This single landscape reference should be stable even if it loads after we switch away and come back."
          ),
          makeImage(
            slowImage("slow-wide", "gallery-5"),
            "Wide simulator reference"
          ),
        ],
        [
          makeText(
            "The reserved width and aspect-ratio frame should be enough for the browser to lay out the bubble without waiting for natural dimensions."
          ),
        ],
        "2026-04-30T01:04:00.000Z"
      ),
      makeSimulatorPartsMemory(
        "sim-image-gallery-4",
        [
          makeText(
            "No attachment on this one; it keeps the thread long enough to verify mid-feed anchoring while nearby images are still loading."
          ),
        ],
        [
          makeText(
            "A pure text pair between image-heavy messages helps catch cases where the anchor shifts because neighboring bubbles changed height. ".repeat(
              3
            )
          ),
        ],
        "2026-04-30T01:02:00.000Z"
      ),
      makeSimulatorPartsMemory(
        "sim-image-gallery-3",
        [
          makeText("Another portrait image lower in the loaded page."),
          makeImage(
            slowImage("slow-portrait", "gallery-3"),
            "Lower portrait simulator reference"
          ),
        ],
        [
          makeText(
            "This one is deliberately lower in the feed so lazy loading and scroll position interact during the regression script."
          ),
        ],
        "2026-04-30T01:00:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-image-gallery-2",
        "Summarize what could go wrong if attachment geometry depends on image natural dimensions.",
        "The feed can appear stable until the resource decodes, then the bubble height changes, scrollHeight changes, and the user's visual anchor moves even though the data and DOM nodes were not recreated.",
        "2026-04-30T00:58:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-image-gallery-1",
        "Set up this thread as the slow-image regression case.",
        "Use mixed image dimensions, delayed resource responses, and a second long thread for switching. The expected behavior is no message-height change when image bytes arrive.",
        "2026-04-30T00:56:00.000Z"
      ),
    ],
  ],
  [
    "sim-history-long",
    Array.from({ length: 40 }, (_, index) => {
      const n = index + 1
      return makeSimulatorMemory(
        `sim-long-${n}`,
        `Follow-up ${n}: what should go into the partner launch tracker?`,
        `For partner ${n}, keep the note practical: owner, current ask, next proof point, and the blocker that would delay launch. If the ask depends on compliance or workspace access, link it back to the Drive access memo instead of repeating the policy details. ${"Capture the decision, the owner, and the next check-in. ".repeat(4)}`,
        `2026-04-29T18:${String(n).padStart(2, "0")}:00.000Z`
      )
    }).reverse(),
  ],
])

export const listSimulatorSessions = (params = new URLSearchParams()) => {
  const status = params.get("status") ?? "active"
  const limit = Math.max(Number(params.get("limit") ?? "50") || 50, 1)
  const cursor = Math.max(Number(params.get("cursor") ?? "0") || 0, 0)
  const items = simulatorSessions.filter((session) => session.status === status)
  const pageItems = items.slice(cursor, cursor + limit)
  const nextCursor =
    cursor + pageItems.length < items.length
      ? String(cursor + pageItems.length)
      : ""
  return { items: pageItems, nextCursor }
}

export const createSimulatorSession = (params: {
  title?: string
  thoughtTrainItems?: unknown[]
}) => {
  const now = new Date().toISOString()
  const session: Session = {
    id: `sim-thread-${Date.now()}`,
    type: "chat",
    title: params.title || "Untitled Agent",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: now,
    updatedAt: now,
  }
  simulatorSessions.unshift(session)
  simulatorConversationsBySession.set(session.id, [])
  return session
}

export const updateSimulatorSession = (
  sessionId: string,
  params: Partial<Session>
) => {
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx === -1) return null
  const updated = {
    ...simulatorSessions[idx]!,
    ...params,
    updatedAt: new Date().toISOString(),
  }
  simulatorSessions[idx] = updated
  return updated
}

export const deleteSimulatorSession = (sessionId: string) => {
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx === -1) return false
  simulatorSessions.splice(idx, 1)
  simulatorConversationsBySession.delete(sessionId)
  return true
}

export const listSimulatorConversations = (
  sessionId: string,
  params: URLSearchParams
) => {
  const limit = Math.max(Number(params.get("limit") ?? "5") || 5, 1)
  const cursor = Math.max(Number(params.get("cursor") ?? "0") || 0, 0)
  const items = simulatorConversationsBySession.get(sessionId) ?? []
  const pageItems = items.slice(cursor, cursor + limit)
  const nextCursor =
    cursor + pageItems.length < items.length
      ? String(cursor + pageItems.length)
      : ""
  return { items: pageItems, nextCursor }
}

export const deleteSimulatorConversation = (pairID: string) => {
  for (const [sessionID, conversations] of simulatorConversationsBySession) {
    const next = conversations.filter(
      (conversation) => conversation.id !== pairID
    )
    if (next.length === conversations.length) continue
    simulatorConversationsBySession.set(sessionID, next)
    updateSimulatorSession(sessionID, {})
    return true
  }
  return false
}

export const addSimulatorConversation = (
  sessionId: string | null | undefined,
  input: PromptV2Content[],
  response: string,
  pairId = `sim-pair-${Date.now()}`
) => {
  const targetSessionId = sessionId || "main"
  const memory = makeSimulatorMemory(
    pairId,
    input
      .map((item) => item.content)
      .filter(Boolean)
      .join("\n"),
    response,
    new Date().toISOString()
  )
  memory.input = input
  const list = simulatorConversationsBySession.get(targetSessionId) ?? []
  simulatorConversationsBySession.set(targetSessionId, [memory, ...list])
  updateSimulatorSession(targetSessionId, {})
  return memory
}

/**
 * Subjects the V2 "New agent" sheet offers as context seeds. Deliberately
 * small — enough to show the top-subject chips and to have search return a
 * subset, without standing up a whole simulated knowledge graph.
 */
const simulatorSubjects = [
  { id: "sim-subject-launch", subjectText: "Launch planning", pairCount: 12 },
  { id: "sim-subject-pricing", subjectText: "Pricing", pairCount: 8 },
  { id: "sim-subject-hiring", subjectText: "Hiring", pairCount: 5 },
  { id: "sim-subject-research", subjectText: "Market research", pairCount: 4 },
  { id: "sim-subject-support", subjectText: "Customer support", pairCount: 3 },
] as const

export const simulatorTopSubjects = () =>
  simulatorSubjects.map((subject) => ({ ...subject, isKeySubject: false }))

export const searchSimulatorSubjects = (query: string) => {
  const term = query.trim().toLowerCase()
  if (!term) return []
  return simulatorTopSubjects().filter((subject) =>
    subject.subjectText.toLowerCase().includes(term)
  )
}

export const simulatorRawResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  })

export const simulatorUserPathPattern = (suffix: string) =>
  new RegExp(`^/api/v\\d+/users/${SIMULATOR_USER_ID}/${suffix}`)

/**
 * A live gen_ui reply for the simulator's chat.
 *
 * The seeded "Gen UI · …" conversations are fixtures: they prove the renderer
 * works, but they never exercise the path that actually matters — a card
 * arriving as the ANSWER to something you just typed. backend#2125 is not
 * deployed, so without this the live flow can only ever return prose and gen UI
 * is invisible in normal use.
 *
 * Returns `null` for anything unrecognised, so the default long-paragraph
 * response (which the scroll harness depends on) is untouched.
 */
export const simulatorGenUIReply = (
  prompt: string
): { card: SimGenUICard; text: string } | null => {
  const text = prompt.toLowerCase()
  const has = (...words: string[]) => words.some((w) => text.includes(w))

  if (has("share", "send the", "launch brief")) {
    return {
      text: "Here's what sharing this would do.",
      card: makeGenUICard({
        uiId: `live-share-${Date.now()}`,
        presentation: "review",
        state: "approval",
        eyebrow: "Founder Ops",
        title: "Ready to share the launch brief?",
        summary: "Sharing notifies six people in Product and posts a link.",
        sections: [
          {
            type: "facts",
            title: "What will be shared",
            body: "",
            items: [
              simItem("f1", "File", { value: "Launch brief.pdf" }),
              simItem("f2", "Recipients", { value: "6 people in Product" }),
            ],
          },
          {
            type: "options",
            title: "Who should get it?",
            body: "You can change this later.",
            items: [
              simItem("o1", "Product team", { value: "6 people" }),
              simItem("o2", "Leads only", { value: "2 people" }),
              simItem("o3", "Whole workspace", { value: "24 people" }),
            ],
          },
        ],
        actions: [
          {
            id: "share",
            label: "Share it",
            kind: "respond",
            response: "Share the launch brief",
            style: "primary",
          },
          {
            id: "later",
            label: "Later",
            kind: "respond",
            response: "Not now",
            style: "secondary",
          },
        ],
      }),
    }
  }

  if (has("standup", "recording", "transcript", "summarise", "summarize")) {
    return {
      text: "Here's yesterday's standup.",
      card: makeGenUICard({
        uiId: `live-standup-${Date.now()}`,
        presentation: "receipt",
        state: "complete",
        eyebrow: "Standup digest",
        title: "Here's yesterday's standup",
        summary: "12 minutes, three decisions. Jump to any moment.",
        sections: [
          {
            type: "media",
            title: "Recording",
            body: "",
            items: [
              simItem("m1", "Standup recording", {
                fileId: "sim-audio-standup",
              }),
            ],
            transcript: [
              { timeMs: 0, text: "Kicking off — three things today." },
              { timeMs: 2_000, text: "Drive scope stays behind verification." },
              { timeMs: 5_000, text: "Launch brief goes out Thursday." },
            ],
          },
          {
            type: "links",
            title: "Sources",
            body: "",
            items: [
              simItem("l1", "Launch Partner Checklist", {
                fileId: "sim-artifact-short",
              }),
              simItem("l2", "A2UI specification", {
                href: "https://a2ui.org/specification/v0_9",
              }),
            ],
          },
        ],
        actions: [],
      }),
    }
  }

  if (has("clean up", "delete", "remove", "archive")) {
    return {
      text: "Here's what I'd remove.",
      card: makeGenUICard({
        uiId: `live-cleanup-${Date.now()}`,
        presentation: "review",
        state: "attention",
        eyebrow: "Workspace cleanup",
        title: "Remove 3 stale drafts?",
        summary: "None have been opened in 90 days. This cannot be undone.",
        sections: [
          {
            type: "checklist",
            title: "Would be removed",
            body: "",
            items: [
              simItem("c1", "Q1 pricing draft", {
                description: "Last opened ­­­­­­Feb 2",
              }),
              simItem("c2", "Old onboarding copy", {
                description: "Last opened Jan 14",
              }),
              simItem("c3", "Untitled note", { description: "Never opened" }),
            ],
          },
        ],
        actions: [
          {
            id: "remove",
            label: "Remove them",
            kind: "respond",
            response: "Remove the stale drafts",
            style: "destructive",
          },
          {
            id: "keep",
            label: "Keep everything",
            kind: "respond",
            response: "Keep them",
            style: "secondary",
          },
        ],
      }),
    }
  }

  if (has("gen ui", "genui", "card")) {
    return {
      text: "Here's a generated card.",
      card: makeGenUICard({ uiId: `live-demo-${Date.now()}` }),
    }
  }

  return null
}

/** The chat parts for a live gen_ui reply, in the shape the renderer expects. */
export const simulatorGenUIParts = (
  card: SimGenUICard,
  text: string
): ContentV2[] => [...genUICardParts(card), { type: "text", content: text }]
