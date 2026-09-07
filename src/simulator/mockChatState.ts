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
  ...Array.from(
    { length: 12 },
    (_, index): Session => ({
      id: `sim-archived-${index + 1}`,
      type: "chat",
      title: `Archive Audit ${String(index + 1).padStart(2, "0")}`,
      status: "archived",
      pinned: false,
      metadata: null,
      createdAt: `2026-04-${String(index + 1).padStart(2, "0")}T12:00:00.000Z`,
      updatedAt: `2026-04-${String(index + 1).padStart(2, "0")}T12:00:00.000Z`,
    })
  ),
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
  // Connector-backed external threads (chatconnect). These carry provider/logoKey
  // metadata, so the sidebar groups them under a collapsible per-service folder
  // with the brand logo — several here because the grouping only earns its keep
  // once one service contributes more than a couple of conversations. Kept ahead
  // of the 96 filler agents so they land on the first page of the paginated
  // session list (a freshly synced connector is recent anyway).
  // 12 threads: above FOLDER_AUTO_COLLAPSE_ABOVE (8), so the sidebar's
  // size-based default renders this folder COLLAPSED — the case that matters
  // once a real Telegram account contributes a hundred conversations.
  ...[
    "Ditto Execs",
    "Ditto Board",
    "omar peyton jared",
    "Jared <> Ditto",
    "Ditto <> Nomad",
    "Nomad <> Ditto",
    "Peyton & Seby, Omar",
    "Ditto Team",
    "Leadpoet <> Ditto",
    "Desearch <> Ditto",
    "Affine <> Ditto",
    "Stillcore <> Ditto",
  ].map(
    (chat, index): Session => ({
      id: `external:telegram-sim-${index + 1}`,
      type: "external",
      title: chat,
      status: "active",
      pinned: false,
      metadata: {
        source: "telegram",
        provider: "telegram",
        logoKey: "telegram",
        connector: "Telegram",
        chat,
      },
      createdAt: "2026-04-30T09:00:00.000Z",
      updatedAt: `2026-04-30T1${index}:30:00.000Z`,
    })
  ),
  // An external thread with NO connector origin (an MCP-saved source): stays a
  // loose row beneath the folders, since foldering a single thread adds nothing.
  {
    id: "external:claude-ai-sim",
    type: "external",
    title: "claude.ai",
    status: "active",
    pinned: false,
    metadata: { source: "claude.ai" },
    createdAt: "2026-04-30T08:00:00.000Z",
    updatedAt: "2026-04-30T08:30:00.000Z",
  },
  // An inference endpoint (the OpenAI/Anthropic-compatible gateway) with the
  // coding-agent sessions nested under it. Three title states the sidebar must
  // render as plain thread names: one the auto-titler has already named, one
  // still carrying the gateway's placeholder ("<harness> <tag>"), and one
  // written before the gateway dropped the "<slug> · " prefix — that prefix
  // must not show, since the row already sits under its endpoint.
  {
    id: "external:inference-sim-ep",
    type: "external",
    title: "inference:endpoint-2",
    status: "active",
    pinned: false,
    metadata: {
      kind: "inference_endpoint",
      source: "inference:endpoint-2",
      inference: {
        endpointId: "sim-endpoint-2",
        slug: "endpoint-2",
        model: "openai/gpt-5.6-luna",
        session: "",
      },
    },
    threadKind: "main",
    createdAt: "2026-04-30T07:00:00.000Z",
    updatedAt: "2026-04-30T09:45:00.000Z",
  },
  ...(
    [
      [
        "named",
        "Fix the login redirect loop",
        "9e9a93c3",
        "claude-code",
        "09:45",
      ],
      ["placeholder", "codex 5282a1f0", "5282a1f0", "codex", "09:20"],
      [
        "legacy",
        "endpoint-2 · claude-code 0badf00d",
        "0badf00d",
        "claude-code",
        "08:50",
      ],
    ] as const
  ).map(
    ([key, title, tag, harness, time]): Session => ({
      id: `external:inference-sim-${key}`,
      type: "external",
      title,
      status: "active",
      pinned: false,
      metadata: {
        kind: "inference_endpoint",
        source: "inference:endpoint-2",
        inference: {
          endpointId: "sim-endpoint-2",
          slug: "endpoint-2",
          model: "openai/gpt-5.6-luna",
          session: `${tag}-8886-4f4e-9462-ca5a0978cc5b`,
          harness,
          parentThreadId: "external:inference-sim-ep",
        },
      },
      agentId: "external:inference-sim-ep",
      threadKind: "normal",
      createdAt: "2026-04-30T07:30:00.000Z",
      updatedAt: `2026-04-30T${time}:00.000Z`,
    })
  ),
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

// A Claude Code question and the answers it collected, as an inference trace
// records them: the questions ride on the tool call, and the whole answer is
// one sentence of prose on the result.
const askUserQuestionParts: ContentV2[] = [
  makeText("Before I wire the preview, two calls are yours to make."),
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "ask-1",
      name: "AskUserQuestion",
      args: JSON.stringify({
        questions: [
          {
            question:
              "For a frontend-only PR, which backend should the preview point at so it can mint test accounts?",
            header: "Backend target",
            multiSelect: false,
            options: [
              {
                label: "Shared QA staging lane (Recommended)",
                description:
                  "Reserve one prod-2 compatibility lane tracking backend main. Zero backend changes; the database is a shared prod snapshot clone.",
              },
              {
                label: "Production, with guardrails",
                description:
                  "Highest fidelity, but reverses both prod locks and creates real users with real balances.",
              },
              {
                label: "Ephemeral backend per PR",
                description:
                  "No new code paths at all, but every preview clones the whole database.",
              },
            ],
          },
          {
            question: "Which harnesses should ship in the first cut?",
            header: "Harnesses",
            multiSelect: true,
            options: [
              { label: "Claude Code" },
              { label: "Codex" },
              { label: "opencode" },
            ],
          },
        ],
      }),
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "ask-1",
      output:
        'Your questions have been answered: "For a frontend-only PR, which backend should the preview point at so it can mint test accounts?"="Shared QA staging lane (Recommended)", "Which harnesses should ship in the first cut?"="Claude Code, opencode". You can now continue with these answers in mind.',
    },
  },
  makeText(
    "Going with the shared QA lane, and shipping Claude Code and opencode first."
  ),
]

/**
 * First-class agents (`GET /api/v5/chat-agents`) for the sessions above: the
 * Main Agent, three in-app chat agents, the inference endpoint, one MCP agent
 * and the twelve Telegram chats as connector agents. Ids match the sessions so
 * the sidebar renders the same folders with or without the agents API; the
 * agent picker (Settings → Models "Applies to", merge) gets a Telegram group.
 */
export const simulatorChatAgents = (() => {
  const base = {
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
    connections: [] as unknown[],
  }
  const chatAgent = (id: string, name: string, kind = "chat") => ({
    ...base,
    id,
    kind,
    name,
    mainThreadId: id,
    lastActivityAt: simulatorTimestamp,
    metadata: {},
  })
  const telegram = simulatorSessions
    .filter((session) => session.metadata?.provider === "telegram")
    .map((session) => ({
      ...chatAgent(session.id, session.title, "connector"),
      // The API coerces dates, so only a parseable timestamp may go here; a
      // couple of the Telegram sessions carry a non-ISO updatedAt.
      lastActivityAt: Number.isNaN(Date.parse(session.updatedAt))
        ? simulatorTimestamp
        : session.updatedAt,
      metadata: {
        source: "telegram",
        provider: "telegram",
        connector: "Telegram",
      },
    }))
  return [
    chatAgent("main", "", "main"),
    chatAgent("sim-images-gallery", "Image Gallery QA"),
    chatAgent("sim-history-long", "Launch"),
    chatAgent("sim-usage-footer-race", "Usage Footer Race QA"),
    {
      ...chatAgent(
        "external:inference-sim-ep",
        "endpoint-2",
        "inference_endpoint"
      ),
      connections: [
        {
          id: "sim-conn-endpoint-2",
          agentId: "external:inference-sim-ep",
          kind: "inference_endpoint",
          refId: "sim-endpoint-2",
          name: "endpoint-2",
          sessionCooldownSeconds: 600,
          createdAt: simulatorTimestamp,
          lastUsedAt: simulatorTimestamp,
          expiresAt: null,
          revokedAt: null,
        },
      ],
    },
    {
      ...chatAgent("external:claude-ai-sim", "claude.ai", "mcp"),
      metadata: { source: "claude.ai" },
    },
    ...telegram,
  ]
})()

export const simulatorConversationsBySession = new Map<string, Memory[]>([
  [
    "external:inference-sim-named",
    [
      {
        ...makeSimulatorMemory(
          "sim-inference-turn",
          "Find and fix the login redirect loop, then run the tests.",
          "The redirect now preserves the destination. All 12 authentication tests passed.",
          "2026-04-30T09:45:00.000Z"
        ),
        sourceContext: JSON.stringify({
          v: 1,
          kind: "tool_round",
          model: "Claude Sonnet",
          requestedModel: "claude-sonnet",
          api: "anthropic",
          traceId: "sim-trace-1",
          sessionId: "sim-session-1",
        }),
        output: [
          makeText("I’ll inspect the login callback and its tests."),
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "read-1",
              name: "Read",
              args: '{"file_path":"src/auth/callback.ts"}',
            },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "read-1",
              output:
                "The callback redirects before the authentication state is ready.",
            },
          },
          makeText(
            "The callback runs before the session is ready. I’ll wait for authentication before redirecting."
          ),
          ...askUserQuestionParts.slice(1, 3),
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "test-1",
              name: "Bash",
              args: '{"command":"bun test auth"}',
            },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: { id: "test-1", output: "12 tests passed" },
          },
          ...Array.from({ length: 998 }, (_, index): ContentV2[] => [
            {
              type: "tool_call",
              content: "",
              toolCall: {
                id: `perf-${index}`,
                name: index % 2 ? "Read" : "Bash",
                args: JSON.stringify({ command: `inspect fixture ${index}` }),
              },
            },
            {
              type: "tool_result",
              content: "",
              toolCallResponse: {
                id: `perf-${index}`,
                output:
                  `Fixture ${index} completed.\n` +
                  "Bounded trace result.\n".repeat(100),
              },
            },
          ]).flat(),
          makeText(
            "The redirect now preserves the destination. All 12 authentication tests passed."
          ),
        ],
      },
      {
        ...makeSimulatorPartsMemory(
          "sim-inference-ask-user",
          [
            makeText(
              "Set up preview test accounts for frontend PRs, asking me about anything ambiguous."
            ),
          ],
          askUserQuestionParts,
          "2026-04-30T09:44:00.000Z"
        ),
        sourceContext: JSON.stringify({
          v: 1,
          kind: "tool_round",
          model: "Claude Sonnet",
          requestedModel: "claude-sonnet",
          api: "anthropic",
          traceId: "sim-trace-3",
          sessionId: "sim-session-2",
        }),
      },
      {
        ...makeSimulatorMemory(
          "sim-inference-aside",
          "Generate a short session title",
          "Fix login redirect loop",
          "2026-04-30T09:46:00.000Z"
        ),
        sourceContext: JSON.stringify({
          v: 1,
          kind: "aside",
          model: "Claude Haiku",
          api: "anthropic",
          traceId: "sim-trace-2",
          sessionId: "sim-session-1",
        }),
      },
    ],
  ],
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
