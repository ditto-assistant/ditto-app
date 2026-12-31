import { simulatorAwayEmails } from "./awayMail"
import {
  DISCORD_EVENTS_THREAD_ID,
  simulatorDiscordEvents,
} from "./discordEventsFixture"
import {
  AGENT_HANDOFF_THREAD_ID,
  agentHandoffConversation,
} from "./agentHandoffFixture"
import {
  CHAT_OVERFLOW_THREAD_ID,
  chatOverflowConversation,
} from "./chatOverflowFixture"
import { peerMessageFixture } from "./peerMessageFixture"
import { simulatorJSONResponse } from "./simulatorLatency"
import type { ChatAgent } from "@/api/chatAgents"
import { createdSessionIdFor } from "@/lib/optimisticAgentId"
import type { PromptV2Content } from "@/api/LLM"
import type { Session } from "@/api/sessions"
import type { ContentV2, Memory } from "@/types/memory"
import {
  SIMULATOR_RECIPE_SEED_TIME,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"
import {
  isEmptyAccountScenario,
  isNewUserScenario,
  simulatorDemoMode,
  simulatorScenario,
} from "./simulatorScenario"
import {
  LARGE_ACCOUNT_SCENARIO,
  largeAccountFixture,
} from "./scenarios/largeAccount"
import {
  CONNECTOR_HEAVY_ACCOUNT_SCENARIO,
  connectorHeavyAccountFixture,
  HEAVY_ACCOUNT_SCENARIO,
  HEAVY_ACCOUNT_TELEGRAM_CHATS,
  heavyAccountFixture,
  heavyTelegramChatId,
  heavyTelegramMessages,
} from "./scenarios/heavyAccount"
import {
  isLargeSpaceScenario,
  largeSpaceCompanyMains,
  largeSpaceFixture,
  largeSpaceHistoryPage,
  largeSpaceMemoryById,
} from "./scenarios/largeSpace"
import { persistSimulatorSessionTitle } from "./simulatorSessionTitles"
import { persistSimulatorSessionMemorySaving } from "./simulatorSessionMemorySaving"
import { persistSimulatorSessionMetadata } from "./simulatorSessionMetadata"
import {
  normalizeSimulatorPixelAvatar,
  persistSimulatorAgentCustomization,
} from "./simulatorAgentCustomizations"
import servedViews from "@/components/chat-message/served-views.json"

export const simulatorTimestamp = "2026-04-30T00:00:00.000Z"

/**
 * The memories a simulated turn recalls before its prompt goes out, as the
 * backend's `seed.memories` notice carries them.
 */
export const simulatorSeedMemories = [
  {
    pairID: "sim-memory-garden",
    preview: "User: Planning a raised-bed garden this spring",
    timestamp: "2026-04-12T15:04:00Z",
  },
  {
    pairID: "sim-memory-allergy",
    preview: "User: I'm allergic to tomato leaves",
    timestamp: "2026-03-30T09:12:00Z",
  },
  {
    pairID: "sim-memory-recipes",
    preview: "User: Save my favorite pasta sauce recipes",
    timestamp: "2026-02-02T18:40:00Z",
  },
]

const makeText = (content: string): PromptV2Content => ({
  type: "text",
  content,
})

// artifactId is what tells the transcript this image is a real file: clicking
// one opens the V2 file previewer, while an image without it opens the zoom
// lightbox. One fixture carries it so both paths are drivable.
const makeImage = (
  content: string,
  alt: string,
  artifactId?: string
): ContentV2 => ({
  type: "image",
  content,
  alt,
  ...(artifactId ? { artifactId } : {}),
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
  "Hey Nick, good to hear from you again. Want another story tonight?"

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

// FB-82: a follow-up drafted by send_feedback_followup on a submitted report,
// waiting for the user's Send.
export const SIMULATOR_FEEDBACK_FOLLOWUP_CALL_ID = "sim-feedback-followup-call"
const feedbackFollowUpParts: ContentV2[] = [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: SIMULATOR_FEEDBACK_FOLLOWUP_CALL_ID,
      name: "send_feedback_followup",
      args: "{}",
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: SIMULATOR_FEEDBACK_FOLLOWUP_CALL_ID,
      output: JSON.stringify({
        kind: "feedback_followup_proposal",
        status: "pending_approval",
        message:
          "Follow-up drafted but NOT sent. The user sees a card with a Send button.",
        reportId: "sim-feedback-1",
        ticketLabel: "FB-12",
        title: "Voice input stops after a few seconds",
        body: "It still stops after about three seconds on iOS 26.1, even with the screen awake.",
      }),
    },
  },
]

/**
 * Write a decision into a stored card, as the backend does (chat_card_status
 * / the follow-up send): every surface that reads the history afterwards sees
 * it. Applied is terminal.
 */
export const setSimulatorCardFields = (
  toolCallId: string,
  fields: Record<string, string>,
  kind = "feedback_followup_proposal"
) => {
  for (const memories of [
    ...simulatorConversationsBySession.values(),
    ...newUserConversations.values(),
  ]) {
    for (const memory of memories) {
      for (const part of memory.output ?? []) {
        const tcr = part.toolCallResponse
        if (!tcr || tcr.id !== toolCallId || !tcr.output) continue
        try {
          const env = JSON.parse(tcr.output) as Record<string, unknown>
          if (env.kind !== kind || env.status === "applied") continue
          tcr.output = JSON.stringify({ ...env, ...fields })
        } catch {
          // not a JSON card
        }
      }
    }
  }
}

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
        script:
          "const pages = await tools.read_links({ urls: ['https://news.example.com'] })\nreturn { query: 'morning headlines', pages }",
        allowedTools: ["read_links"],
        autoApproveTools: ["read_links"],
      },
      {
        // As the backend sends a card's step: the goal as written, and the
        // flag that it finishes with suggested next steps (no output schema,
        // no instruction on the end of the goal).
        name: "Draft morning digest",
        kind: "agentic",
        goal: "Write a concise morning news digest with direct links.",
        suggestNextSteps: true,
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
  // The current contract: each auto-run tool once, in plain words, and no
  // `implications` (that warning block is for automation cards).
  autoApprove: [
    { tool: "read_links", label: "reads web pages", effect: "read" },
  ],
  // The built workflow as the backend's compiler outlines it.
  outline: [
    {
      id: "get",
      kind: "get",
      step: "gather",
      stepNo: 1,
      detail: "",
      parts: [
        { text: "Read ", slot: "" },
        { text: "this morning's headlines", slot: "source" },
        { text: " from the web", slot: "" },
      ],
      children: [],
    },
    {
      id: "think",
      kind: "think",
      step: "reason",
      stepNo: 2,
      detail: "Write a concise morning news digest with direct links.",
      parts: [
        { text: "Write ", slot: "" },
        { text: "a short digest with links", slot: "instruction" },
      ],
      children: [],
    },
  ],
}

// An edit asked for in chat: the backend saved it before the card was drawn,
// so the card is the live workflow with what changed and Undo. It edits the
// workflow every simulator user starts with (see mockRecipes).
const workflowEditApplied = {
  kind: "recipe_update_proposal",
  status: "applied",
  recipeId: `sim-recipe-review-${SIMULATOR_USER_ID}`,
  appliedRecipeId: `sim-recipe-review-${SIMULATOR_USER_ID}`,
  // The seeded workflow's own updatedAt, so the edit still stands.
  appliedAt: SIMULATOR_RECIPE_SEED_TIME,
  scheduleAction: "",
  changeSummary: "The summary now leads with open questions.",
  spec: {
    name: "Review project updates",
    steps: [
      {
        name: "Summarize updates",
        kind: "agentic",
        goal: "Summarize project updates, leading with open questions.",
      },
    ],
  },
  previous: {
    spec: {
      name: "Review project updates",
      steps: [
        {
          name: "Summarize updates",
          kind: "agentic",
          goal: "Summarize project updates and open questions.",
        },
      ],
    },
  },
  stepSummary: ["1. Summarize updates (agentic)"],
  approvalTools: [],
}

const workflowEditParts: ContentV2[] = [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-workflow-edit-call",
      name: "update_workflow",
      args: "{}",
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "sim-workflow-edit-call",
      output: JSON.stringify(workflowEditApplied),
    },
  },
  {
    type: "text",
    content: "Done. The summary now leads with the open questions.",
  },
]

/**
 * One turn per served view (the backend's own show_<kind> output, from
 * served-views.json): a lead-in sentence, the call, and its result. The view
 * call rows should disappear and each card should stand as the reply.
 */
const viewTurnParts = (raw: unknown, i: number): ContentV2[] => {
  const view = raw as { type: string }
  const id = `sim-view-call-${i}`
  return [
    { type: "text", content: `Here is the ${view.type} view.` },
    {
      type: "tool_call",
      content: "",
      toolCall: { id, name: `show_${view.type}`, args: "{}" },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id, output: JSON.stringify(raw) },
    },
  ]
}

/**
 * DITTO-1229: a reply that ends on a show_* call the backend refused, with no
 * repaired card and no prose after it. The result is the backend's refusal
 * (pkg/api/v2/chatv2-views.go refusedViewResult): the model-facing repair
 * error and the turn's error reference.
 */
export const SIM_REFUSED_VIEW_REF = "sim1229refusedviewref"
const refusedViewParts: ContentV2[] = [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-view-refused-call",
      name: "show_table",
      args: JSON.stringify({ columns: [], rows: [] }),
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "sim-view-refused-call",
      output: JSON.stringify({
        error:
          "show_table was not shown: columns is empty; give at least one. Fix it and call show_table again, or answer in prose.",
        ref: SIM_REFUSED_VIEW_REF,
      }),
    },
  },
]

/** The workflow proposal card's tool call and result, under a call id. */
export const workflowProposalPartsFor = (callId: string): ContentV2[] => [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: callId,
      name: "create_workflow",
      args: "{}",
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: callId,
      // MCP-compatible tool results wrap JSON output in typed content blocks.
      // The approval card must survive that transport shape after rehydration.
      output: JSON.stringify({
        content: [{ type: "text", text: JSON.stringify(workflowProposal) }],
      }),
    },
  },
]

const workflowProposalParts = workflowProposalPartsFor(
  "sim-workflow-proposal-call"
)

// Every tool call status the unified row can show: MCP success (wrapped
// {result} envelope), MCP boolean-error envelope ({error:true,message} — the
// shape that used to render as "true"), a success payload that merely carries
// error:false, and a call whose result never arrived (interrupted turn).
const toolStatusParts: ContentV2[] = [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-tool-status-ok",
      name: "github__pull_request_read",
      args: JSON.stringify({ pullNumber: 42, method: "get" }),
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "sim-tool-status-ok",
      output: JSON.stringify({
        result: { number: 42, state: "open", title: "fix: stream statuses" },
      }),
    },
  },
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-tool-status-error",
      name: "github__pull_request_read",
      args: JSON.stringify({ pullNumber: 9000, method: "get" }),
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "sim-tool-status-error",
      output: JSON.stringify({
        error: true,
        message: "GitHub API rate limit exceeded for installation",
      }),
    },
  },
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-tool-status-error-false",
      name: "github__list_pull_requests",
      args: JSON.stringify({ state: "open" }),
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "sim-tool-status-error-false",
      output: JSON.stringify({
        result: { error: false, pullRequests: [{ number: 42 }] },
      }),
    },
  },
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: "sim-tool-status-no-result",
      name: "github__pull_request_read",
      args: JSON.stringify({ pullNumber: 43, method: "get" }),
    },
  },
  makeText(
    "PR #42 is open. I couldn't read PR #9000 (GitHub rate-limited the app), and the last read was interrupted."
  ),
]

const slowImage = (name: string, variant: string) =>
  `/assets/simulator/${name}.svg?variant=${variant}`

const makeGeneratedImageReaderMemory = (number: number) =>
  makeSimulatorMemory(
    `sim-generated-image-reader-${number}`,
    `Follow-up ${number}: review the generated memory map.`,
    `Keep the sketch in context while I read the notes below it. ${"This paragraph gives the reader a stable message anchor after the generated image. ".repeat(6)}`,
    `2026-04-30T01:${String(12 + number).padStart(2, "0")}:00.000Z`
  )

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
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-29T19:00:00.000Z",
    updatedAt: "2026-04-30T01:10:00.000Z",
  },
  {
    id: "sim-generated-image-qa",
    type: "chat",
    title: "Generated Image QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-29T19:10:00.000Z",
    updatedAt: "2026-04-30T01:12:00.000Z",
  },
  {
    id: "sim-history-long",
    type: "chat",
    title: "Launch",
    status: "active",
    pinned: false,
    metadata: null,
    // Legacy artifact ownership uses this same ID as its agent namespace.
    agentId: "sim-history-long",
    threadKind: "main",
    createdAt: "2026-04-29T18:00:00.000Z",
    updatedAt: "2026-04-30T01:00:00.000Z",
  },
  {
    id: "sim-agent-message-origin",
    type: "chat",
    title: "Agent Message QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-30T01:16:00.000Z",
    updatedAt: "2026-04-30T01:19:00.000Z",
  },
  {
    // An MCP exchange whose reply is a table card, opened in the audit
    // dialog (which portals outside `.product-shell`).
    id: "sim-agent-view-dialog",
    type: "chat",
    title: "Agent View Dialog QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-30T01:30:00.000Z",
    updatedAt: "2026-04-30T01:31:00.000Z",
  },
  {
    // Long T3 thread launch approval cards (long message, unbroken JSON
    // arguments, standing approval bar, decided expandable shell) used to
    // guard against narrow-column collapse and horizontal overflow.
    id: "sim-long-approval-card",
    type: "chat",
    title: "Long Approval Card QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-30T01:32:00.000Z",
    updatedAt: "2026-04-30T01:38:00.000Z",
  },
  {
    // DITTO-2489: a long run of agent traffic between two human turns,
    // which the feed collapses into one group row.
    id: "sim-agent-activity-run",
    type: "chat",
    title: "Agent Activity Run QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-30T02:00:00.000Z",
    updatedAt: "2026-04-30T02:30:00.000Z",
  },
  {
    // Bittensor Discord webhook batches and a watch alert, resting as Discord
    // event rows, beside a typed turn that only quotes their header.
    id: DISCORD_EVENTS_THREAD_ID,
    type: "chat",
    title: "Discord Events QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-30T03:00:00.000Z",
    updatedAt: "2026-04-30T03:30:00.000Z",
  },
  {
    // FB-128: Main Ditto hands work to other agents with message_agent; each
    // decided handoff renders as a thread under the turn that asked for it.
    id: AGENT_HANDOFF_THREAD_ID,
    type: "chat",
    title: "Agent Handoff QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-30T02:39:00.000Z",
    updatedAt: "2026-04-30T02:44:00.000Z",
  },
  {
    // Long URLs, file names, code and nested agent-message cards that must
    // never push the chat (or the MCP audit dialog) sideways.
    id: CHAT_OVERFLOW_THREAD_ID,
    type: "chat",
    title: "Source Checker QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "main",
    threadKind: "normal",
    createdAt: "2026-04-30T03:08:00.000Z",
    updatedAt: "2026-04-30T03:12:00.000Z",
  },
  {
    // FB-128: Travel chat with a Main Agent A2A mention handoff turn and a
    // direct human @Main Agent turn to verify collapse_cross_agent_messages.
    id: "sim-cross-agent-reply",
    type: "chat",
    title: "Travel Cross-Agent QA",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "sim-cross-agent-reply",
    threadKind: "main",
    createdAt: "2026-04-30T02:35:00.000Z",
    updatedAt: "2026-04-30T02:38:00.000Z",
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
    id: "sim-feedback-followup",
    type: "chat",
    title: "Feedback Follow-up QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:24:00.000Z",
    updatedAt: "2026-04-30T01:24:00.000Z",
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
  {
    id: "sim-views",
    type: "chat",
    title: "Views QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:27:00.000Z",
    updatedAt: "2026-04-30T01:27:00.000Z",
  },
  {
    id: "sim-view-refused",
    type: "chat",
    title: "Refused View QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:28:00.000Z",
    updatedAt: "2026-04-30T01:28:00.000Z",
  },
  {
    id: "sim-workflow-edit",
    type: "chat",
    title: "Workflow Edit QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:26:00.000Z",
    updatedAt: "2026-04-30T01:26:00.000Z",
  },
  {
    id: "sim-tool-status",
    type: "chat",
    title: "Tool Status QA",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-04-30T01:30:00.000Z",
    updatedAt: "2026-04-30T01:30:00.000Z",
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
    // Index 0 is load-bearing: the per-message fixtures below, the connector
    // chat unit tests, and the marketing screenshots all key on
    // "Aurora Launch Crew" as telegram-sim-1. "Beta Testers" is kept because
    // the simulated search card in src/api/LLM.ts cites it as a Telegram source.
    "Aurora Launch Crew",
    "Nova Robotics <> Ditto",
    "Halcyon Capital",
    "Beacon Studio <> Ditto",
    "Copperline Deal Room",
    "Juniper Analytics",
    "Design Sync",
    "Founders Circle",
    "Support Rotation",
    "Beta Testers",
    "Mira <> Ditto",
    "Atlas Partners",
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
        ...(index === 0 &&
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).has("telegramAvatarQA")
          ? { threadId: "chat:5152192324", threadKind: "group" }
          : {}),
        ...(index === 0 ? { connectorThreadKind: "group" } : {}),
      },
      // Every connected chat saves to Ditto memories unless turned off; one
      // starts off so the Chat details switch shows both states.
      memorySaving: index !== 1,
      createdAt: "2026-04-30T09:00:00.000Z",
      updatedAt: `2026-04-30T1${index}:30:00.000Z`,
    })
  ),
  // Slack + Discord connector threads with PER-MESSAGE rows (see
  // simulatorConnectorThreadMessages below): these open in the native 1:1
  // connector chat view. Only telegram-sim-1 of the Telegram folder has rows —
  // the other Telegram threads exercise the legacy batch-card fallback.
  {
    id: "external:slack-sim-frontend",
    type: "external",
    title: "#launch-week",
    status: "active",
    pinned: false,
    metadata: {
      source: "slack",
      provider: "slack",
      logoKey: "slack",
      connector: "Slack",
      chat: "#launch-week",
      connectorThreadKind: "channel",
    },
    createdAt: "2026-04-29T09:00:00.000Z",
    updatedAt: "2026-04-30T11:45:00.000Z",
  },
  {
    id: "external:discord-sim-general",
    type: "external",
    title: "#community",
    status: "active",
    pinned: false,
    metadata: {
      source: "discord",
      provider: "discord",
      logoKey: "discord",
      connector: "Discord",
      chat: "#community",
      connectorThreadKind: "channel",
    },
    createdAt: "2026-04-29T09:00:00.000Z",
    updatedAt: "2026-04-30T11:40:00.000Z",
  },
  // Bulk Slack/Discord folder fixtures. Together with the two per-message
  // threads above these folders stay at or below FOLDER_AUTO_COLLAPSE_ABOVE
  // (Slack 7, Discord 7 — the four same-name Discord threads below are part of
  // that count) so at least one connector folder renders expanded by default —
  // the sidebar must handle both states at once, and the same-name collision is
  // visible without opening a folder first.
  ...[
    "#launch-room",
    "#eng-frontend",
    "#support-triage",
    "#wins",
    "#general",
    "#random",
  ].map(
    (chat, index): Session => ({
      id: `external:slack-sim-${index + 1}`,
      type: "external",
      title: chat,
      status: "active",
      pinned: false,
      metadata: {
        source: "slack",
        provider: "slack",
        logoKey: "slack",
        connector: "Slack",
        chat,
      },
      createdAt: "2026-04-30T09:05:00.000Z",
      updatedAt: `2026-04-30T0${9 - index}:45:00.000Z`,
    })
  ),
  // Same-name conversations inside ONE connector folder — the real prod shape
  // the sidebar has to survive. "Ditto Board" exists as both a group and a
  // supergroup, and four DMs whose contact name never resolved all fall back to
  // the literal "Telegram user". Without disambiguation these render as six
  // identical rows over six different histories. Discord (not Telegram) so the
  // folder is small enough to render EXPANDED by default and the collision is
  // visible without a click.
  ...[
    {
      id: "external:discord-guild-4449218883-5b44c433",
      title: "Ditto Board",
      threadKind: "supergroup",
      threadId: "channel:4449218883",
    },
    {
      id: "external:discord-chat-5152192324-471157be",
      title: "Ditto Board",
      threadKind: "group",
      threadId: "chat:5152192324",
    },
    {
      id: "external:discord-user-8057484319-77fb6e1e",
      title: "Discord user",
      threadKind: "dm",
      threadId: "user:8057484319",
    },
    {
      id: "external:discord-user-8673243716-c6c05c50",
      title: "Discord user",
      threadKind: "dm",
      threadId: "user:8673243716",
    },
  ].map(
    (thread, index): Session => ({
      id: thread.id,
      type: "external",
      title: thread.title,
      status: "active",
      pinned: false,
      metadata: {
        source: "discord",
        provider: "discord",
        logoKey: "discord",
        connector: "Discord",
        chat: thread.title,
        threadKind: thread.threadKind,
        threadId: thread.threadId,
      },
      createdAt: "2026-04-30T09:10:00.000Z",
      updatedAt: `2026-04-30T07:${String(50 - index).padStart(2, "0")}:00.000Z`,
    })
  ),
  ...["announcements", "community-help"].map(
    (chat, index): Session => ({
      id: `external:discord-sim-${index + 1}`,
      type: "external",
      title: chat,
      status: "active",
      pinned: false,
      metadata: {
        source: "discord",
        provider: "discord",
        logoKey: "discord",
        connector: "Discord",
        chat,
      },
      createdAt: "2026-04-30T09:10:00.000Z",
      updatedAt: `2026-04-30T0${8 - index}:15:00.000Z`,
    })
  ),
  // External threads with NO connector origin (MCP-saved sources): one per
  // agent, listed under External agents rather than folded by service.
  ...["claude.ai", "cursor", "ditto-code", "mcp"].map(
    (source, index): Session => ({
      id: `external:${source}-sim`,
      type: "external",
      title: source,
      status: "active",
      pinned: false,
      metadata: { source },
      createdAt: "2026-04-30T08:00:00.000Z",
      updatedAt: `2026-04-30T0${8 - index}:30:00.000Z`,
    })
  ),
  // A second, quieter endpoint: with two, the V2 chats rail folds them into one
  // "Inference endpoints" contact whose detail sections them by endpoint.
  {
    id: "external:inference-sim-work",
    type: "external",
    title: "inference:work",
    status: "active",
    pinned: false,
    metadata: {
      kind: "inference_endpoint",
      source: "inference:work",
      inference: {
        endpointId: "sim-endpoint-work",
        slug: "work",
        model: "anthropic/claude-opus-5",
        session: "",
      },
    },
    createdAt: "2026-04-29T07:00:00.000Z",
    updatedAt: "2026-04-29T18:10:00.000Z",
  },
  {
    id: "external:inference-sim-work-s1",
    type: "external",
    title: "Wire the billing webhook retries",
    status: "active",
    pinned: false,
    metadata: {
      kind: "inference_endpoint",
      source: "inference:work",
      inference: {
        endpointId: "sim-endpoint-work",
        slug: "work",
        model: "anthropic/claude-opus-5",
        session: "c0ffee42-8886-4f4e-9462-ca5a0978cc5b",
        harness: "claude-code",
        parentThreadId: "external:inference-sim-work",
      },
    },
    createdAt: "2026-04-29T07:30:00.000Z",
    updatedAt: "2026-04-29T18:10:00.000Z",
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
        "offline",
        "Reconnect the checkout session",
        "deadbeef",
        "claude-code",
        "09:10",
      ],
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
  // --- Agent hierarchy fixtures --------------------------------------------
  // Threads belong to agents, and the Chats rail renders that as two layers.
  // These carry the real `agentId` / `threadKind` the backend sends, matched to
  // the three agents the /api/v5/chat-agents mock returns.
  //
  // Two of the ordinary chats below also claim `agentId: "main"`, so Main
  // Ditto's own thread list is genuinely non-empty rather than made up entirely
  // of threads that folded back into it for lack of an agent.
  {
    id: "sim-agent-research-main",
    type: "chat",
    title: "Research agent",
    status: "active",
    pinned: false,
    metadata: {
      description: "Synthesize research with primary-source evidence.",
      thought_train_id: 71001,
      allowed_tools: ["search_memory"],
      researchProtocol: "preserve-this-unrelated-metadata",
    },
    agentId: "sim-chat-agent",
    threadKind: "main",
    createdAt: "2026-04-26T09:00:00.000Z",
    updatedAt: "2026-04-30T16:10:00.000Z",
  },
  ...Array.from({ length: 3 }, (_, index): Session => {
    const n = index + 1
    return {
      id: `sim-agent-research-t${n}`,
      type: "chat",
      title: `Literature pass ${n}`,
      status: "active",
      pinned: false,
      metadata: null,
      agentId: "sim-chat-agent",
      threadKind: "normal",
      createdAt: "2026-04-26T09:00:00.000Z",
      updatedAt: `2026-04-30T1${5 - index}:00:00.000Z`,
    }
  }),
  {
    id: "sim-agent-ops-main",
    type: "chat",
    title: "Ops agent",
    status: "active",
    pinned: true,
    metadata: null,
    agentId: "sim-chat-agent-ops",
    threadKind: "main",
    createdAt: "2026-04-24T09:00:00.000Z",
    updatedAt: "2026-04-30T17:00:00.000Z",
  },
  // More than one 30-chat page exercises an agent that is both pinned and
  // busy, without letting its chats bury the rest of the directory.
  ...Array.from({ length: 37 }, (_, index): Session => {
    const n = index + 1
    return {
      id: `sim-agent-ops-t${n}`,
      type: "chat",
      title: `Incident ${String(n).padStart(2, "0")}`,
      status: "active",
      pinned: false,
      metadata: null,
      agentId: "sim-chat-agent-ops",
      threadKind: "normal",
      createdAt: "2026-04-24T09:00:00.000Z",
      updatedAt: new Date(
        Date.UTC(2026, 3, 29, 8) + index * 60_000
      ).toISOString(),
    }
  }),
  {
    id: "sim-agent-planning-main",
    type: "chat",
    title: "Weekly planning",
    status: "active",
    pinned: false,
    metadata: null,
    agentId: "sim-chat-agent-planning",
    threadKind: "main",
    createdAt: "2026-04-25T09:00:00.000Z",
    updatedAt: "2026-04-30T16:30:00.000Z",
  },
  {
    id: "sim-space-research-main",
    type: "chat",
    title: "Private space research",
    status: "active",
    pinned: false,
    metadata: { kgId: "app_sim_research" },
    agentId: "sim-space-research-agent",
    threadKind: "main",
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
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
      // Deliberately agent-less: these are the regression fixture proving that
      // a thread whose agent the API never returned folds back under Main
      // Ditto instead of minting 96 root "agent" rows.
      createdAt: `2026-04-${String(28 - Math.floor(index / 12)).padStart(2, "0")}T12:00:00.000Z`,
      updatedAt: `2026-04-${String(28 - Math.floor(index / 12)).padStart(2, "0")}T12:${String(index % 60).padStart(2, "0")}:00.000Z`,
    })
  ),
]

/**
 * The chat_agents rows behind the agent hierarchy fixtures, matching the
 * /api/v5/chat-agents mock in mockFetchDittoAPI.ts. Research and Ops own
 * sessions above. Scratch is standalone: it is discoverable in the directory
 * even when no chat from that agent appears in the recent page.
 */
export type SimulatorChatAgentRow = Pick<
  ChatAgent,
  "id" | "kind" | "name" | "mainThreadId" | "pinned"
> &
  Partial<
    Pick<
      ChatAgent,
      "kgId" | "metadata" | "connections" | "lastActivityAt" | "status"
    >
  >

/** Unread messages a scenario seeds per thread id (see mockChatSidebar). */
export const simulatorUnreadSeeds = new Map<string, number>()

export const simulatorChatAgentRows: SimulatorChatAgentRow[] = [
  // Quiet agents make the second directory page real without flooding Recents
  // with synthetic chats. Their main chats have not been opened in this run.
  ...Array.from(
    { length: simulatorDemoMode() ? 0 : 55 },
    (_, index): SimulatorChatAgentRow => ({
      id: `sim-archive-assistant-${index + 1}`,
      kind: "chat",
      name: `Archive assistant ${String(index + 1).padStart(2, "0")}`,
      mainThreadId: `sim-archive-assistant-${index + 1}-main`,
      pinned: false,
      lastActivityAt: new Date(Date.UTC(2020, 0, 1) + index * 60_000),
    })
  ),
  {
    id: "main",
    kind: "main",
    name: "Main Ditto",
    mainThreadId: "main",
    pinned: false,
  },
  {
    id: "sim-chat-agent",
    kind: "chat",
    name: "Research agent",
    mainThreadId: "sim-agent-research-main",
    pinned: false,
  },
  {
    id: "sim-chat-agent-ops",
    kind: "chat",
    name: "Ops agent",
    mainThreadId: "sim-agent-ops-main",
    pinned: true,
  },
  {
    id: "sim-chat-agent-empty",
    kind: "chat",
    name: "Scratch agent",
    mainThreadId: "sim-agent-empty-main",
    pinned: false,
  },
  {
    id: "sim-chat-agent-planning",
    kind: "chat",
    name: "Planning agent",
    mainThreadId: "sim-agent-planning-main",
    pinned: false,
  },
  {
    id: "sim-space-research-agent",
    kind: "chat",
    name: "Space research agent",
    mainThreadId: "sim-space-research-main",
    kgId: "app_sim_research",
    pinned: false,
  },
  {
    id: "external:inference-sim-ep",
    kind: "inference_endpoint",
    name: "Coding agent",
    mainThreadId: "external:inference-sim-ep",
    pinned: false,
    metadata: { description: "Development assistant connected to Claude Code" },
    connections: [
      {
        id: "sim-claude-code-connection",
        agentId: "external:inference-sim-ep",
        kind: "inference_endpoint",
        refId: "sim-endpoint-2",
        name: "Claude Code",
        sessionCooldownSeconds: 600,
        createdAt: new Date(simulatorTimestamp),
        lastUsedAt: new Date("2026-04-30T09:45:00.000Z"),
        expiresAt: null,
        revokedAt: null,
      },
    ],
  },
]

/**
 * The agent id the backend stores for a fixture session. Most fixtures predate
 * agents and omit `agentId`, so this fills it the way the agents backfill did:
 * an external (connector, MCP, endpoint) thread is its own agent, an endpoint
 * session belongs to its endpoint, and `main` is the Main Agent's thread. A
 * plain chat that never had an agent — the 96 "Sidebar Agent" rows — stays
 * agent-less and returns "".
 */
export function simulatorSessionAgentId(session: Session): string {
  if (session.agentId) return session.agentId
  const parent = session.metadata?.inference?.parentThreadId
  if (parent) return parent
  if (session.type === "external" || session.id === "main") return session.id
  return ""
}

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

export const simulatorConversationsBySession = new Map<string, Memory[]>([
  [
    "sim-tool-status",
    [
      makeSimulatorPartsMemory(
        "sim-tool-status-memory",
        [makeText("Check PRs #42, #9000, and #43 on the backend repo.")],
        toolStatusParts,
        "2026-04-30T01:30:00.000Z"
      ),
    ],
  ],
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
    "sim-feedback-followup",
    [
      makeSimulatorPartsMemory(
        "sim-feedback-followup-memory",
        [makeText("Tell the team the voice bug is still happening.")],
        feedbackFollowUpParts,
        "2026-04-30T01:24:00.000Z"
      ),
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
    "sim-views",
    // Newest-first like every feed here: the first page holds the last five
    // views, and scrolling up loads the rest.
    (servedViews as unknown[])
      .map((raw, i) =>
        makeSimulatorPartsMemory(
          `sim-views-memory-${i}`,
          [makeText(`Show me a ${(raw as { type: string }).type} view.`)],
          viewTurnParts(raw, i),
          `2026-04-30T01:27:${String(10 + i).padStart(2, "0")}.000Z`
        )
      )
      .reverse(),
  ],
  [
    "sim-view-refused",
    [
      makeSimulatorPartsMemory(
        "sim-view-refused-memory",
        [makeText("Put my flight options in a table.")],
        refusedViewParts,
        "2026-04-30T01:28:10.000Z"
      ),
    ],
  ],
  [
    "sim-workflow-edit",
    [
      makeSimulatorPartsMemory(
        "sim-workflow-edit-memory",
        [makeText("Make the project update lead with open questions.")],
        workflowEditParts,
        "2026-04-30T01:26:00.000Z"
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
    "sim-agent-message-origin",
    [
      {
        ...makeSimulatorMemory(
          "origin-agent-long",
          "I checked the release.\nThe provider model list now retains its last successful refresh through upstream failures.\nPlease review the remaining follow-up.",
          "Thanks. The follow-up stays in this conversation.",
          "2026-04-30T01:19:00Z"
        ),
        messageOrigin: "mcp",
      },
      makeSimulatorMemory(
        "origin-human-after",
        "Keep this in the same conversation.",
        "Understood.",
        "2026-04-30T01:18:00Z"
      ),
      {
        ...makeSimulatorMemory(
          "origin-agent-short",
          "The release is ready.",
          "I will review it.",
          "2026-04-30T01:17:00Z"
        ),
        messageOrigin: "mcp",
        messageContext: peerMessageFixture,
      },
      {
        ...makeSimulatorMemory(
          "origin-human-before",
          "[Agent message] via MCP is just text I typed.",
          "Text does not establish sender origin.",
          "2026-04-30T01:16:00Z"
        ),
        // Intentionally forged caller metadata: only the top-level server
        // field establishes delivery origin. This human row must stay plain.
        metadata: {
          sentFrom: { surface: "mcp", client: "Codex" },
          messageOrigin: "mcp",
        },
      },
    ],
  ],
  [
    "sim-agent-view-dialog",
    [
      {
        ...makeSimulatorPartsMemory(
          "agent-view-dialog-memory",
          [makeText("Put the comparison in a table.")],
          viewTurnParts(
            (servedViews as { type: string }[]).find(
              (view) => view.type === "table"
            ),
            0
          ),
          "2026-04-30T01:31:00.000Z"
        ),
        messageOrigin: "mcp",
        // The reply's recalled memories are read inside the audit dialog.
        seedMemories: simulatorSeedMemories,
      },
    ],
  ],
  [
    "sim-long-approval-card",
    [
      makeSimulatorPartsMemory(
        "sim-long-approval-pending-turn",
        [makeText("Launch a T3 Code thread to fix the approval card layout.")],
        [
          makeText(
            "I prepared the T3 Code thread launch request below for your approval."
          ),
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "sim-long-t3-call-pending",
              name: "mcp__t3-code__t3_thread_launch",
              args: "{}",
            },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "sim-long-t3-call-pending",
              output: JSON.stringify({
                kind: "tool_approval_proposal",
                approvalId: "sim-long-t3-launch-pending",
                status: "pending",
                spec: {
                  approvalId: "sim-long-t3-launch-pending",
                  toolName: "mcp__t3-code__t3_thread_launch",
                  toolTitle:
                    "Launch T3 Code thread. https://assistant.heyditto.ai/threads/t3_504641c562ab98ec3b9d0e26_unbroken_identifier_for_layout_check",
                  app: "T3 Code",
                  fields: [
                    { key: "message", label: "Message" },
                    { key: "workspaceStrategy", label: "Workspace Strategy" },
                    { key: "projectId", label: "Project Id" },
                    { key: "target", label: "Target" },
                  ],
                  arguments: {
                    message:
                      "Fix a layout bug in the chat approval cards when a T3 thread launch card contains a very long message or a large JSON arguments block. Reproduce the issue at desktop, tablet, and mobile viewports with a realistic long prompt and unbroken identifiers such as https://github.com/ditto-assistant/ditto-app/blob/main/src/components/chat-message/ToolApprovalCard.tsx?ref=68491e9b6103abcdef0123456789abcdef0123456789abcdef0123456789 and ensure the card stays bounded inside the chat column.\n\n" +
                      "Detailed checklist: ".repeat(35) +
                      "verify_no_single_character_column_collapse_and_keep_composer_and_jump_to_latest_anchored_in_place.",
                    workspaceStrategy: {
                      mode: "worktree",
                      baseBranch: "origin/main",
                      startFromOrigin: true,
                      branchName:
                        "task/fix-chat-approval-card-layout-overflow-very-long-branch-name-20261202",
                      worktreePath:
                        "/Users/peyton/.t3/worktrees/heyditto-stack/t3-504641c5-62ab98ec3b9d0e26/workspaces/approval-card-layout",
                    },
                    projectId:
                      "proj_t3_0123456789abcdef0123456789abcdef0123456789abcdef",
                    target: {
                      environmentId: "env_macbook_pro_m4_max_primary",
                      model: "gemini-4-neon",
                      options: {
                        reasoningEffort: "high",
                        tools: [
                          "read_file",
                          "edit_file",
                          "run_command",
                          "delegate_task",
                          "pull_request_create",
                        ],
                      },
                    },
                  },
                },
              }),
            },
          },
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "sim-long-t3-call-standing",
              name: "mcp__t3-code__t3_thread_launch",
              args: "{}",
            },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "sim-long-t3-call-standing",
              output: JSON.stringify({
                kind: "tool_approval_proposal",
                approvalId: "sim-long-t3-launch-standing",
                status: "failed",
                spec: {
                  approvalId: "sim-long-t3-launch-standing",
                  toolName: "mcp__t3-code__t3_thread_launch",
                  toolTitle: "Launch T3 Code thread (with standing bar)",
                  app: "T3 Code",
                  fields: [
                    { key: "message", label: "Message" },
                    { key: "workspaceStrategy", label: "Workspace Strategy" },
                  ],
                  arguments: {
                    message:
                      "Retry launching the T3 Code thread after transient failure with a long prompt and standing approval eligibility shown on the uncollapsed card.",
                    workspaceStrategy: {
                      mode: "worktree",
                      baseBranch: "origin/main",
                      worktreePath:
                        "/Users/peyton/.t3/worktrees/heyditto-stack/t3-504641c5-62ab98ec3b9d0e26",
                    },
                  },
                },
              }),
            },
          },
        ],
        "2026-04-30T01:38:00.000Z"
      ),
      makeSimulatorPartsMemory(
        "sim-long-approval-decided-turn",
        [makeText("Show the earlier approved T3 thread launch card too.")],
        [
          makeText("That earlier launch was approved and collapsed below."),
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "sim-long-t3-call-decided",
              name: "mcp__t3-code__t3_thread_launch",
              args: "{}",
            },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "sim-long-t3-call-decided",
              output: JSON.stringify({
                kind: "tool_approval_proposal",
                approvalId: "sim-long-t3-launch-decided",
                status: "applied",
                spec: {
                  approvalId: "sim-long-t3-launch-decided",
                  toolName: "mcp__t3-code__t3_thread_launch",
                  toolTitle:
                    "Launch T3 Code thread. https://assistant.heyditto.ai/threads/decided_long_unbroken_identifier_for_layout_check",
                  app: "T3 Code",
                  fields: [
                    { key: "message", label: "Message" },
                    { key: "workspaceStrategy", label: "Workspace Strategy" },
                  ],
                  arguments: {
                    message:
                      "Approved thread launch prompt with long unbroken token https://example.com/very/long/path/without/spaces/0123456789abcdef0123456789abcdef0123456789abcdef " +
                      "Follow-up verification step. ".repeat(30),
                    workspaceStrategy: {
                      mode: "worktree",
                      baseBranch: "origin/main",
                      branchName:
                        "task/decided-approval-card-layout-long-branch-name",
                    },
                  },
                },
              }),
            },
          },
        ],
        "2026-04-30T01:36:00.000Z"
      ),
      ...Array.from({ length: 8 }, (_, idx) =>
        makeSimulatorMemory(
          `sim-long-approval-history-${idx}`,
          `Earlier context turn ${idx + 1} before the approval cards.`,
          `Recorded earlier context note ${idx + 1} so the thread scrolls cleanly and Jump to latest can appear when scrolled up.`,
          `2026-04-30T01:${String(28 + idx).padStart(2, "0")}:00.000Z`
        )
      ).reverse(),
    ],
  ],
  ["sim-agent-activity-run", simulatorAgentActivityRun()],
  [DISCORD_EVENTS_THREAD_ID, simulatorDiscordEvents()],
  [AGENT_HANDOFF_THREAD_ID, agentHandoffConversation()],
  [CHAT_OVERFLOW_THREAD_ID, chatOverflowConversation()],
  [
    "sim-cross-agent-reply",
    [
      // Newest-first: direct human @Main Agent question (stays inline even when
      // collapse_cross_agent_messages is on).
      {
        ...makeSimulatorMemory(
          "sim-cross-agent-direct",
          "@Main Agent what gate does the return flight leave from?",
          "Your return flight departs from Terminal 1, Gate B14 at 6:40 PM.",
          "2026-04-30T02:38:00.000Z"
        ),
        respondingAgent: { id: "main", name: "Main Agent" },
      },
      // A2A mention handoff from Travel to Main Agent (collapses into a preview
      // with an expand control when collapse_cross_agent_messages is on).
      {
        ...makeSimulatorMemory(
          "sim-cross-agent-handoff",
          "[Travel mentioned @Main Agent]: check flight and hotel confirmation emails",
          "I checked your airline and hotel confirmation emails. Your outbound flight leaves at 8:15 AM from Terminal 2 (confirmation XY94K2) and your hotel check-in opens at 3:00 PM with early bag drop included.",
          "2026-04-30T02:36:30.000Z"
        ),
        respondingAgent: { id: "main", name: "Main Agent" },
        mentionChain: {
          originAgentID: "sim-cross-agent-reply",
          triggeredByAgentID: "sim-cross-agent-reply",
          triggeredByAgentName: "Travel",
          hop: 1,
          maxHops: 3,
        },
      },
      // Host Travel agent turn initiating the handoff.
      makeSimulatorMemory(
        "sim-cross-agent-ask",
        "Ask Main Agent to pull my flight and hotel confirmations.",
        "Checking with @Main Agent for your flight and hotel confirmation details.",
        "2026-04-30T02:35:00.000Z"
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
      ...(typeof window !== "undefined" &&
      ["actions", "empty"].includes(
        new URLSearchParams(window.location.search).get("awayDigest") ?? ""
      )
        ? [
            {
              ...makeSimulatorMemory(
                "sim-away-digest-1",
                "While you were away",
                new URLSearchParams(window.location.search).get(
                  "awayDigest"
                ) === "empty"
                  ? "While you were away, one message was sent on your behalf through Telegram. Nothing is waiting on you."
                  : "Two jobs needed your approval and a Telegram conversation was waiting for a reply.",
                new Date().toISOString()
              ),
              messageOrigin: "away_digest" as const,
              metadata: {
                awayDigest: {
                  awaySince: new Date(Date.now() - 3600000).toISOString(),
                  dismissed:
                    sessionStorage.getItem("sim-away-summary") === "dismiss",
                  actions: (new URLSearchParams(window.location.search).get(
                    "awayDigest"
                  ) === "empty"
                    ? []
                    : [
                        { kind: "approval", id: "sim-away-1" },
                        { kind: "approval", id: "sim-away-2" },
                        {
                          kind: "reply",
                          id: "external:whatsapp-away-1",
                          provider: "whatsapp",
                          label: "Dana Ellis",
                        },
                        {
                          kind: "reply",
                          id: "external:telegram-away-2",
                          provider: "telegram",
                          label: "Theo Marsh",
                        },
                        {
                          kind: "job",
                          id: "sim-job-001",
                          label: "Agent task updates",
                        },
                      ]
                  ).map((item, i) => ({
                    ...item,
                    state:
                      sessionStorage.getItem("sim-away-" + i) === "skip"
                        ? "skipped"
                        : sessionStorage.getItem("sim-away-" + i) === "open"
                          ? "opened"
                          : undefined,
                  })),
                  ...(new URLSearchParams(window.location.search).get(
                    "awayDigest"
                  ) === "empty"
                    ? {}
                    : {
                        counts: { agentSends: 2, waitingChats: 2 },
                        emails: simulatorAwayEmails().map((email, i) => ({
                          ...email,
                          state:
                            sessionStorage.getItem("sim-away-email-" + i) ===
                            "skip"
                              ? "skipped"
                              : undefined,
                        })),
                        workflows: [
                          {
                            recipeId: "sim-away-recipe",
                            runId: "sim-away-run",
                            name: "GitHub digest",
                            headline:
                              "One pull request was approved, and nine others had activity.",
                            runs: 1,
                          },
                        ],
                        updates: [
                          {
                            sessionId: "external:slack-away-3",
                            provider: "slack",
                            name: "#jira",
                            count: 12,
                          },
                        ],
                      }),
                },
              },
            },
          ]
        : []),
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
      // Chat-connector ingests: Slack and Telegram each fold a whole group of
      // platform messages into ONE pair, with the transcript on the assistant
      // side. These drive the bubble renderer (ConnectorTranscript) — including
      // a repeated speaker (grouping), Slack entity markup, and a message from
      // the reading user (right-aligned).
      {
        id: "sim-main-slack-connector",
        score: 1,
        timestamp: new Date("2026-04-30T00:22:00.000Z"),
        vector_distance: 0.82,
        depth: 0,
        source: "chat:slack:channel",
        sourceContext: "#launch-week",
        input: [
          makeText("[slack \u00b7 #launch-week \u00b7 2026-04-30 00:22]"),
        ],
        output: [
          makeText(
            [
              "Priya Raman: <@U0AV3JCSKGX> do you have a link for the launch page?",
              "Marcus Webb: <https://aurora-launch--pr42.web.app/|the preview build>",
              "Jordan Avery: It needs the launch-week banner variant",
              "Jordan Avery: It's still very much WIP. The layout is there, textures aren't.",
              "Elena Sosa: When can I screenshot it for the announcement?",
            ].join("\n")
          ),
        ],
      },
      {
        id: "sim-main-telegram-connector",
        score: 1,
        timestamp: new Date("2026-04-30T00:18:00.000Z"),
        vector_distance: 0.82,
        depth: 0,
        source: "chat:telegram:group",
        sourceContext: "Aurora Launch Crew",
        input: [
          makeText(
            "[telegram \u00b7 Aurora Launch Crew \u00b7 2026-04-30 00:18]"
          ),
        ],
        output: [
          makeText(
            [
              "Maya Chen: are we still on for the launch review Thursday?",
              "Jordan Avery: yes, checklist is 80% done",
              "Jordan Avery: I'll send it tonight for comments",
              "Leo Park: perfect, I'll add the infra checks",
            ].join("\n")
          ),
        ],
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
        "I need the investor update to explain that full Drive access is a staged rollout that does not block launch.",
        "Use the current milestone language: Ditto already captures and reuses context from chats, files, and published artifacts. Workspace-wide Drive search is the next trust layer, gated behind verification, user intent, and a security budget we can schedule deliberately.",
        "2026-04-30T00:30:00.000Z"
      ),
    ],
  ],
  [
    "sim-generated-image-qa",
    [
      ...[6, 5, 4].map(makeGeneratedImageReaderMemory),
      makeSimulatorPartsMemory(
        "sim-generated-image-qa-1",
        [makeText("Create a memory map sketch I can inspect in Files.")],
        [
          makeText(
            "Here is the [finished sketch](ditto://artifact/main/sim-generated-image)."
          ),
          {
            type: "tool_result_image",
            content: slowImage("slow-portrait", "generated-image-qa"),
            toolCallResponse: {
              id: "sim-generated-image-result",
              output: JSON.stringify({
                title: "Generated memory map sketch",
                artifactId: "sim-generated-image",
                agentId: "main",
              }),
            },
          },
        ],
        "2026-04-30T01:15:30.000Z"
      ),
      ...[3, 2, 1].map(makeGeneratedImageReaderMemory),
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
            "Tall portrait simulator reference",
            "sim-image-1"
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
        `Keep the partner note practical: owner, current ask, next proof point, and the blocker that would delay launch. If the ask depends on compliance or workspace access, link it back to the Drive access memo instead of repeating the policy details. ${"Capture the decision, the owner, and the next check-in. ".repeat(4)}`,
        `2026-04-29T18:${String(n).padStart(2, "0")}:00.000Z`
      )
    }).reverse(),
  ],
])

export const listSimulatorSessions = (params = new URLSearchParams()) => {
  listSimulatorMutedThreads()
  if (isNewUserScenario()) return { items: [], nextCursor: "" }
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

export const findSimulatorSession = (sessionId: string) =>
  simulatorSessions.find((session) => session.id === sessionId)

export const createSimulatorSession = (params: {
  title?: string
  thoughtTrainItems?: unknown[]
  metadata?: Record<string, unknown>
  clientRequestID?: string
  agentId?: string
  threadKind?: Session["threadKind"]
}) => {
  const now = new Date().toISOString()
  // Like the server: the request's id names the chat, and repeating it makes no
  // second one.
  const id = params.clientRequestID
    ? createdSessionIdFor(params.clientRequestID)
    : `sim-thread-${crypto.randomUUID()}`
  const existing = simulatorSessions.find((session) => session.id === id)
  if (existing) return existing
  // Like the server: a new thread's description only shapes its greeting, and a
  // later PATCH is what stores it.
  const { description: _greetingOnly, ...storedMetadata } =
    params.metadata ?? {}
  const session: Session = {
    id,
    type: "chat",
    title: params.title || "Untitled Agent",
    status: "active",
    pinned: false,
    metadata: Object.keys(storedMetadata).length > 0 ? storedMetadata : null,
    // The backend trigger creates an owning agent for legacy seeded sessions.
    agentId: params.agentId ?? id,
    threadKind: params.threadKind ?? "main",
    createdAt: now,
    updatedAt: now,
  }
  simulatorSessions.unshift(session)
  simulatorConversationsBySession.set(session.id, [])
  const initialAvatar = normalizeSimulatorPixelAvatar(params.metadata?.avatar)
  if (initialAvatar) {
    persistSimulatorAgentCustomization(session.agentId ?? session.id, {
      avatar: initialAvatar,
    })
  }
  return session
}

export const updateSimulatorSession = (
  sessionId: string,
  params: Partial<Session> & { allowedTools?: string[] }
) => {
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx === -1) return null
  const { allowedTools, ...sessionParams } = params
  const updated = {
    ...simulatorSessions[idx]!,
    ...sessionParams,
    updatedAt: new Date().toISOString(),
  }
  if (allowedTools !== undefined)
    updated.metadata = { ...updated.metadata, allowed_tools: allowedTools }
  simulatorSessions[idx] = updated
  if (typeof params.title === "string")
    persistSimulatorSessionTitle(sessionId, params.title)
  // Mirror chat_threads_sync_agent: only a main-thread title changes its
  // first-class agent name. Child renames must never rename their owner.
  if (updated.threadKind === "main" && params.title?.trim()) {
    const agent = simulatorChatAgentRows.find(
      (row) => row.mainThreadId === sessionId
    )
    if (agent) agent.name = params.title
  }
  if (params.metadata !== undefined || allowedTools !== undefined)
    persistSimulatorSessionMetadata(updated)
  return updated
}

/**
 * Mirrors PUT .../connector-threads/{id}/memory-saving. Only connected chats
 * qualify; turning saving back on queues a catch-up pass. Leaves updatedAt
 * alone: a settings change is not conversation activity.
 */
export const setSimulatorSessionMemorySaving = (
  sessionId: string,
  enabled: boolean
): {
  memorySaving: boolean
  catchUpQueued: boolean
  mutedConflict?: boolean
} | null => {
  listSimulatorMutedThreads()
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  const session = simulatorSessions[idx]
  if (!session || session.type !== "external" || !session.metadata?.provider)
    return null
  const activeMute = simulatorMutedThreads.get(sessionId)
  if (activeMute && activeMute.active && !activeMute.revokedAt) {
    if (enabled) {
      return {
        memorySaving: false,
        catchUpQueued: false,
        mutedConflict: true,
      }
    }
    simulatorPreMuteMemorySaving.set(sessionId, false)
    simulatorSessions[idx] = { ...session, memorySaving: false }
    persistSimulatorSessionMemorySaving(sessionId, false)
    return { memorySaving: false, catchUpQueued: false }
  }
  const wasOn = session.memorySaving ?? true
  simulatorSessions[idx] = { ...session, memorySaving: enabled }
  persistSimulatorSessionMemorySaving(sessionId, enabled)
  return { memorySaving: enabled, catchUpQueued: enabled && !wasOn }
}

/** Mirrors PUT .../connector-threads/{id}/notification-channel. */
export const setSimulatorNotificationChannel = (
  sessionId: string,
  enabled: boolean
): boolean => {
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  const session = simulatorSessions[idx]
  if (session?.type !== "external" || !session.metadata?.provider) return false
  simulatorSessions[idx] = { ...session, notificationChannel: enabled }
  return true
}

type SimulatorMutedThread = {
  sessionId: string
  source: string
  sourceThreadId?: string
  label: string
  reason?: string
  scope: "until_revoked" | "until_time"
  mutedUntil: string | null
  active: boolean
  mutedBy: string
  changedAt: string
  revokedAt?: string | null
}

type SimulatorMuteAuditEntry = {
  id: string
  sessionId: string
  source?: string
  sourceThreadId?: string
  label?: string
  action: "muted" | "snoozed" | "unmuted" | "expired"
  scope: "until_revoked" | "until_time"
  mutedUntil?: string | null
  reason?: string
  actor: "user" | "agent" | "system"
  createdAt: string
}

const simulatorMutedThreads = new Map<string, SimulatorMutedThread>()
const simulatorPreMuteMemorySaving = new Map<string, boolean | undefined>()
const simulatorMuteAudit: SimulatorMuteAuditEntry[] = []
let simulatorMuteAuditSeq = 0

export const listSimulatorMutedThreads = (options?: {
  source?: string
  includeExpired?: boolean
}): SimulatorMutedThread[] => {
  const now = Date.now()
  const rows: SimulatorMutedThread[] = []
  for (const [sessionId, row] of simulatorMutedThreads.entries()) {
    const expired =
      row.mutedUntil != null &&
      (Number.isNaN(Date.parse(row.mutedUntil)) ||
        Date.parse(row.mutedUntil) <= now)
    if (expired && row.active) {
      const updatedRow: SimulatorMutedThread = { ...row, active: false }
      simulatorMutedThreads.set(sessionId, updatedRow)
      const auditId = `sim-mute-audit-${++simulatorMuteAuditSeq}`
      simulatorMuteAudit.unshift({
        id: auditId,
        sessionId,
        source: row.source,
        sourceThreadId: row.sourceThreadId,
        label: row.label,
        action: "expired",
        scope: row.scope,
        mutedUntil: row.mutedUntil,
        reason: row.reason,
        actor: "system",
        createdAt: new Date(now).toISOString(),
      })
      const idx = simulatorSessions.findIndex((s) => s.id === sessionId)
      if (idx !== -1) {
        const restoredMemorySaving = simulatorPreMuteMemorySaving.has(sessionId)
          ? simulatorPreMuteMemorySaving.get(sessionId)
          : simulatorSessions[idx].memorySaving
        simulatorPreMuteMemorySaving.delete(sessionId)
        simulatorSessions[idx] = {
          ...simulatorSessions[idx],
          memorySaving: restoredMemorySaving,
          mutedUntil: null,
        }
      }
      if (
        options?.includeExpired &&
        (!options.source || updatedRow.source === options.source)
      ) {
        rows.push(updatedRow)
      }
      continue
    }
    const active = row.active && !expired && !row.revokedAt
    if (!options?.includeExpired && !active) continue
    if (options?.source && row.source !== options.source) continue
    rows.push({ ...row, active })
  }
  return rows
}

export const muteSimulatorThread = (input: {
  sessionId?: string
  source?: string
  sourceThreadId?: string
  scope?: "until_revoked" | "until_time"
  mutedUntil?: string
  durationMinutes?: number
  label?: string
  reason?: string
}): { mutedThread: SimulatorMutedThread; auditId: string } | null => {
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  const source = input.source?.trim().toLowerCase() || ""
  const sourceThreadId = input.sourceThreadId?.trim() || ""
  const sessionId =
    input.sessionId?.trim() ||
    `muted:${source || "external"}:${sourceThreadId || "thread"}`
  const scope = input.scope === "until_time" ? "until_time" : "until_revoked"
  let mutedUntil: string | null = null
  if (scope === "until_time") {
    if (input.mutedUntil?.trim()) {
      const parsed = Date.parse(input.mutedUntil.trim())
      if (Number.isNaN(parsed) || parsed <= nowMs) return null
      mutedUntil = new Date(parsed).toISOString()
    } else if (
      typeof input.durationMinutes === "number" &&
      input.durationMinutes > 0
    ) {
      mutedUntil = new Date(
        nowMs + input.durationMinutes * 60_000
      ).toISOString()
    } else {
      return null
    }
  }
  const label = input.label?.trim() || sourceThreadId || sessionId
  const record: SimulatorMutedThread = {
    sessionId,
    source,
    sourceThreadId,
    label,
    reason: input.reason?.trim() || "",
    scope,
    mutedUntil,
    active: true,
    mutedBy: "user",
    changedAt: now,
    revokedAt: null,
  }
  simulatorMutedThreads.set(sessionId, record)
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx !== -1) {
    if (!simulatorPreMuteMemorySaving.has(sessionId)) {
      simulatorPreMuteMemorySaving.set(
        sessionId,
        simulatorSessions[idx].memorySaving
      )
    }
    simulatorSessions[idx] = {
      ...simulatorSessions[idx],
      memorySaving: false,
      mutedUntil,
    }
  }
  const auditId = `sim-mute-audit-${++simulatorMuteAuditSeq}`
  simulatorMuteAudit.unshift({
    id: auditId,
    sessionId,
    source,
    sourceThreadId,
    label,
    action: scope === "until_time" ? "snoozed" : "muted",
    scope,
    mutedUntil,
    reason: record.reason,
    actor: "user",
    createdAt: now,
  })
  return { mutedThread: record, auditId }
}

export const unmuteSimulatorThread = (
  sessionId: string,
  reason?: string
): { sessionId: string; unmuted: boolean; auditId: string } | null => {
  const existing = simulatorMutedThreads.get(sessionId)
  if (!existing || !existing.active || existing.revokedAt) {
    return null
  }
  const now = new Date().toISOString()
  simulatorMutedThreads.set(sessionId, {
    ...existing,
    active: false,
    mutedUntil: null,
    revokedAt: now,
    changedAt: now,
  })
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx !== -1) {
    const restoredMemorySaving = simulatorPreMuteMemorySaving.has(sessionId)
      ? simulatorPreMuteMemorySaving.get(sessionId)
      : simulatorSessions[idx].memorySaving
    simulatorPreMuteMemorySaving.delete(sessionId)
    simulatorSessions[idx] = {
      ...simulatorSessions[idx],
      memorySaving: restoredMemorySaving,
      mutedUntil: null,
    }
  }
  const auditId = `sim-mute-audit-${++simulatorMuteAuditSeq}`
  simulatorMuteAudit.unshift({
    id: auditId,
    sessionId,
    source: existing.source,
    sourceThreadId: existing.sourceThreadId,
    label: existing.label,
    action: "unmuted",
    scope: "until_revoked",
    reason: reason?.trim() || "",
    actor: "user",
    createdAt: now,
  })
  return { sessionId, unmuted: true, auditId }
}

export const listSimulatorThreadMuteAudit = (options?: {
  sessionId?: string
  limit?: number
}): SimulatorMuteAuditEntry[] => {
  const filtered = options?.sessionId
    ? simulatorMuteAudit.filter((row) => row.sessionId === options.sessionId)
    : simulatorMuteAudit
  return filtered.slice(0, options?.limit ?? 50)
}

// State kept elsewhere per chat (a guide's questions left, in
// streams/guideInChat.ts) registers here to be cleared with the chat, so this
// module needs no import of it.
const sessionDeletedListeners = new Set<(sessionId: string) => void>()

/** Registers a listener; returns the call that removes it (for HMR dispose). */
export function onSimulatorSessionDeleted(
  listener: (sessionId: string) => void
): () => void {
  sessionDeletedListeners.add(listener)
  return () => {
    sessionDeletedListeners.delete(listener)
  }
}

export const deleteSimulatorSession = (sessionId: string) => {
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx === -1) return false
  simulatorSessions.splice(idx, 1)
  simulatorConversationsBySession.delete(sessionId)
  newUserConversations.delete(sessionId)
  for (const listener of sessionDeletedListeners) listener(sessionId)
  return true
}

/**
 * The new-user scenario starts every thread empty; turns the tester sends are
 * appended here so a fresh account can still hold a conversation.
 */
const newUserConversations = new Map<string, Memory[]>()

export const listSimulatorConversations = (
  sessionId: string,
  params: URLSearchParams
) => {
  const limit = Math.max(Number(params.get("limit") ?? "5") || 5, 1)
  const cursor = Math.max(Number(params.get("cursor") ?? "0") || 0, 0)
  // Large-space threads generate their history per page; turns sent in this
  // run are stored like any other thread's and sit in front of it.
  const large = largeSpaceHistoryPage(
    sessionId,
    simulatorConversationsBySession.get(sessionId) ?? [],
    cursor,
    limit
  )
  if (large) return large
  const items = isNewUserScenario()
    ? (newUserConversations.get(sessionId) ?? [])
    : (simulatorConversationsBySession.get(sessionId) ?? [])
  const pageItems = items.slice(cursor, cursor + limit)
  const nextCursor =
    cursor + pageItems.length < items.length
      ? String(cursor + pageItems.length)
      : ""
  return { items: pageItems, nextCursor }
}

/**
 * A saved pair by id, from the thread stores or the large-space corpus. Unlike
 * findSimulatorMemory it never synthesizes one: the v5 pair reads answer an
 * unknown id with 404, as the backend does.
 */
export const findSimulatorConversationPair = (
  pairID: string
): Memory | undefined => {
  for (const store of [newUserConversations, simulatorConversationsBySession])
    for (const conversations of store.values()) {
      const found = conversations.find((memory) => memory.id === pairID)
      if (found) return found
    }
  return largeSpaceMemoryById(pairID)
}

export const deleteSimulatorConversation = (pairID: string) => {
  for (const store of [newUserConversations, simulatorConversationsBySession]) {
    for (const [sessionID, conversations] of store) {
      const next = conversations.filter(
        (conversation) => conversation.id !== pairID
      )
      if (next.length === conversations.length) continue
      store.set(sessionID, next)
      updateSimulatorSession(sessionID, {})
      return true
    }
  }
  return false
}

/** Simulator-only probe for a saved exchange, independent of the query cache. */
export const hasSimulatorStoredExchange = (prompt: string, reply: string) => {
  const store = isNewUserScenario()
    ? newUserConversations
    : simulatorConversationsBySession
  return [...store.values()].some((conversations) =>
    conversations.some(
      (conversation) =>
        conversation.input?.some((part) => part.content === prompt) &&
        conversation.output?.some((part) => part.content === reply)
    )
  )
}

let simulatorPairCounter = 0
const simulatorPairID = () =>
  `sim-pair-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++simulatorPairCounter}`}`

/** Record a pair with structured parts (tool calls, results) on a thread. */
export const addSimulatorPartsConversation = (
  sessionId: string,
  input: ContentV2[],
  output: ContentV2[],
  pairId = simulatorPairID()
) => {
  const memory = makeSimulatorPartsMemory(
    pairId,
    input,
    output,
    new Date().toISOString()
  )
  const store = isNewUserScenario()
    ? newUserConversations
    : simulatorConversationsBySession
  const list = store.get(sessionId) ?? []
  store.set(sessionId, [memory, ...list])
  updateSimulatorSession(sessionId, {})
  return memory
}

export const addSimulatorConversation = (
  sessionId: string | null | undefined,
  input: PromptV2Content[],
  response: string,
  pairId = simulatorPairID()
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
  const store = isNewUserScenario()
    ? newUserConversations
    : simulatorConversationsBySession
  const list = store.get(targetSessionId) ?? []
  store.set(targetSessionId, [memory, ...list])
  updateSimulatorSession(targetSessionId, {})
  return memory
}

// ---------------------------------------------------------------------------
// Connector-thread per-message rows (native 1:1 connector chat view)
// ---------------------------------------------------------------------------

export type SimulatorConnectorAttachment = {
  type: "image" | "video" | "audio" | "file" | "poll" | "event" | "album"
  sourceId?: string
  name?: string
  url?: string
}

export type SimulatorConnectorReaction = {
  emoji: string
  count: number
  byMe: boolean
}

export type SimulatorConnectorMessage = {
  id: string
  messageId: string
  senderId: string
  senderName: string
  text: string
  sentAt: string
  isFromSelf: boolean
  attachments?: SimulatorConnectorAttachment[]
  /** Set on sent rows so the client can match its own local previews. */
  clientActionId?: string
  /** Present once someone edits the message. */
  editedAt?: string
  /** The message this one replies to. */
  replyToMessageId?: string
  reactions?: SimulatorConnectorReaction[]
}

// Self-contained inline image for the attachment fixtures — the simulator is
// offline, so the "image with a url" branch needs a data: URI.
const simulatorAttachmentImageURL =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d6df2"/><stop offset="1" stop-color="#9b59f6"/></linearGradient></defs><rect width="320" height="200" fill="url(#g)"/><text x="160" y="105" fill="#fff" font-family="sans-serif" font-size="18" text-anchor="middle">launch-hero.png</text></svg>'
  )

// Timestamps are RELATIVE to the wall clock so the day separators exercise
// their whole range ("Today", "Yesterday", a dated older day) no matter when
// the simulator runs.
const daysAgoAt = (days: number, hour: number, minute: number): string => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

/** Decorates a fixture message with reactions. */
const withReactions = (
  message: SimulatorConnectorMessage,
  reactions: SimulatorConnectorReaction[]
): SimulatorConnectorMessage => ({ ...message, reactions })

/** Marks a fixture message as a reply to another. */
const withReply = (
  message: SimulatorConnectorMessage,
  replyToMessageId: string
): SimulatorConnectorMessage => ({ ...message, replyToMessageId })

let simulatorConnectorMessageSeq = 0
const cm = (
  sessionKey: string,
  senderId: string,
  senderName: string,
  text: string,
  sentAt: string,
  isFromSelf = false,
  attachments?: SimulatorConnectorAttachment[]
): SimulatorConnectorMessage => ({
  id: `sim-cm-${sessionKey}-${++simulatorConnectorMessageSeq}`,
  messageId: `plat-${sessionKey}-${simulatorConnectorMessageSeq}`,
  senderId,
  senderName,
  text,
  sentAt,
  isFromSelf,
  ...(attachments ? { attachments } : {}),
})

/**
 * Per-message rows for the connector threads that open in the NATIVE chat
 * view, oldest→newest. Multi-sender, multi-day, own messages included, and
 * consecutive same-sender runs so continuation grouping renders. Threads
 * absent from this map (e.g. telegram-sim-2..12) return an empty page, which
 * is the legacy batch-card fallback path.
 */
export const simulatorConnectorThreadMessages = new Map<
  string,
  SimulatorConnectorMessage[]
>([
  [
    "external:telegram-sim-1",
    [
      cm(
        "tg",
        "U-maya",
        "Maya Chen",
        "ok launch checklist time: who owns the status page?",
        daysAgoAt(2, 9, 12)
      ),
      // A reply with reactions: the simulator has to exercise both, since they
      // are the two things a transcript cannot show.
      withReply(
        withReactions(
          cm(
            "tg",
            "U-jordan",
            "Jordan Avery",
            "me, draft's done, wiring the uptime widget now",
            daysAgoAt(2, 9, 14),
            true
          ),
          [
            { emoji: "👍", count: 2, byMe: false },
            { emoji: "🎉", count: 1, byMe: true },
          ]
        ),
        "plat-tg-1"
      ),
      cm(
        "tg",
        "U-jordan",
        "Jordan Avery",
        "preview link by lunch",
        daysAgoAt(2, 9, 15),
        true
      ),
      cm(
        "tg",
        "U-leo",
        "Leo Park",
        "billing webhooks all green on staging 🎉",
        daysAgoAt(2, 9, 20)
      ),
      cm(
        "tg",
        "U-riley",
        "Riley Novak",
        "heads up: signup emails are landing in spam on the test domain",
        daysAgoAt(2, 16, 40)
      ),
      cm(
        "tg",
        "U-maya",
        "Maya Chen",
        "yikes, that's a launch blocker",
        daysAgoAt(2, 16, 44)
      ),
      cm(
        "tg",
        "U-riley",
        "Riley Novak",
        "found it, dkim record had a typo. fixed and verified",
        daysAgoAt(1, 10, 2)
      ),
      cm(
        "tg",
        "U-maya",
        "Maya Chen",
        "legend. taking it off the blocker list",
        daysAgoAt(1, 10, 6)
      ),
      cm(
        "tg",
        "U-leo",
        "Leo Park",
        "launch review moved to 3pm tomorrow, calendar updated",
        daysAgoAt(1, 14, 30)
      ),
      cm(
        "tg",
        "U-jordan",
        "Jordan Avery",
        "works for me",
        daysAgoAt(1, 14, 41),
        true
      ),
      cm(
        "tg",
        "U-maya",
        "Maya Chen",
        "t-minus 2 hours. everyone good?",
        daysAgoAt(0, 9, 5)
      ),
      cm(
        "tg",
        "U-riley",
        "Riley Novak",
        "status page looks so clean btw",
        daysAgoAt(0, 9, 8)
      ),
      cm(
        "tg",
        "U-jordan",
        "Jordan Avery",
        "launch page is live, shipping the announcement now",
        daysAgoAt(0, 11, 2),
        true,
        // An own image catches channel layouts accidentally retaining the
        // direct-message attachment alignment, without changing row IDs.
        [
          {
            type: "image",
            name: "launch-preview.png",
            url: simulatorAttachmentImageURL,
          },
        ]
      ),
      // Attachment-only (text "") image with a url: the inline-image branch,
      // and the no-empty-bubble rule.
      cm("tg", "U-maya", "Maya Chen", "", daysAgoAt(0, 11, 3), false, [
        {
          type: "image",
          name: "launch-hero.png",
          url: simulatorAttachmentImageURL,
        },
      ]),
      cm("tg", "U-maya", "Maya Chen", "🚀🚀🚀", daysAgoAt(0, 11, 4)),
      cm(
        "tg",
        "U-maya",
        "Maya Chen",
        "Video update",
        daysAgoAt(0, 11, 5),
        false,
        [
          {
            type: "video",
            name: "telegram-demo.mp4",
            url: "/assets/simulator/telegram-demo.mp4",
          },
        ]
      ),
    ],
  ],
  [
    "external:slack-sim-frontend",
    [
      cm(
        "sl",
        "U-priya",
        "Priya Raman",
        "release branch is cut. launch-week freeze starts now",
        daysAgoAt(3, 21, 44)
      ),
      cm(
        "sl",
        "U-marcus",
        "Marcus Webb",
        "https://aurora-launch--pr42.web.app/",
        daysAgoAt(3, 21, 46)
      ),
      cm(
        "sl",
        "U-jordan",
        "Jordan Avery",
        "It needs the launch-week banner variant",
        daysAgoAt(3, 21, 50),
        true
      ),
      cm(
        "sl",
        "U-jordan",
        "Jordan Avery",
        "It's still very much WIP. The layout is there, textures aren't.",
        daysAgoAt(3, 21, 51),
        true
      ),
      cm(
        "sl",
        "U-elena",
        "Elena Sosa",
        "When can I screenshot it for the announcement thread?",
        daysAgoAt(3, 21, 55)
      ),
      cm(
        "sl",
        "U-marcus",
        "Marcus Webb",
        "banner variant shipped this morning",
        daysAgoAt(1, 10, 15)
      ),
      cm(
        "sl",
        "U-marcus",
        "Marcus Webb",
        "dark mode still has a contrast bug on the CTA",
        daysAgoAt(1, 10, 16)
      ),
      cm(
        "sl",
        "U-jordan",
        "Jordan Avery",
        "on it, tracked as #412",
        daysAgoAt(1, 10, 40),
        true
      ),
      cm(
        "sl",
        "U-elena",
        "Elena Sosa",
        "heads up: launch review moved to 3pm (decided in the Aurora Launch Crew group on Telegram",
        daysAgoAt(0, 9, 30)
      ),
      cm(
        "sl",
        "U-jordan",
        "Jordan Avery",
        "yep, updating the run of show now",
        daysAgoAt(0, 9, 34),
        true
      ),
      // Text + file chip: the compact-chip branch alongside a normal bubble.
      cm(
        "sl",
        "U-elena",
        "Elena Sosa",
        "final run of show attached",
        daysAgoAt(0, 9, 52),
        false,
        [{ type: "file", name: "launch-run-of-show.pdf" }]
      ),
      cm(
        "sl",
        "U-marcus",
        "Marcus Webb",
        "Here are the three crops",
        daysAgoAt(0, 9, 52),
        false,
        [
          {
            type: "image",
            name: "Wide launch artwork",
            url: "/assets/simulator/slow-wide.svg?gallery=wide",
          },
          {
            type: "image",
            name: "Portrait launch artwork",
            url: "/assets/simulator/slow-portrait.svg?gallery=portrait",
          },
          {
            type: "image",
            name: "Square launch artwork",
            url: "/assets/simulator/slow-square.svg?gallery=square",
          },
        ]
      ),
      cm(
        "sl",
        "U-marcus",
        "Marcus Webb",
        "Launch preview",
        daysAgoAt(0, 9, 53),
        false,
        [
          {
            type: "image",
            name: "launch-preview.svg",
            url: "/assets/simulator/slow-portrait.svg",
          },
        ]
      ),
    ],
  ],
  [
    "external:discord-sim-general",
    [
      cm(
        "dc",
        "U-starforge",
        "starforge",
        "is the beta waitlist still open? been refreshing all week",
        daysAgoAt(2, 19, 4)
      ),
      cm(
        "dc",
        "U-pixelfox",
        "pixelfox",
        "signed up day one, invite came through this morning",
        daysAgoAt(2, 19, 9)
      ),
      cm(
        "dc",
        "U-pixelfox",
        "pixelfox",
        "onboarding is smooth, the workflows tab is my favorite",
        daysAgoAt(2, 19, 10)
      ),
      cm(
        "dc",
        "U-jordan",
        "jordan_a",
        "waitlist's open! next invite wave goes out friday",
        daysAgoAt(2, 19, 22),
        true
      ),
      cm(
        "dc",
        "U-starforge",
        "starforge",
        "just got mine 🙌",
        daysAgoAt(1, 8, 40)
      ),
      cm(
        "dc",
        "U-jordan",
        "jordan_a",
        "welcome aboard! drop feedback in #bug-reports",
        daysAgoAt(1, 8, 55),
        true
      ),
      cm(
        "dc",
        "U-lunarbyte",
        "lunarbyte",
        "launch stream today right? what time?",
        daysAgoAt(0, 11, 12)
      ),
      cm(
        "dc",
        "U-jordan",
        "jordan_a",
        "11am PT, see you there",
        daysAgoAt(0, 11, 20),
        true
      ),
      // Attachment-only video chip (no url): nameless-fallback stays covered
      // by the unit tests; here the platform filename labels the chip.
      cm("dc", "U-lunarbyte", "lunarbyte", "", daysAgoAt(0, 11, 26), false, [
        { type: "video", name: "launch-teaser.mp4" },
      ]),
    ],
  ],
])

// ---------------------------------------------------------------------------
// GroupMe passthrough fixture is opt-in and never contacts a provider.
if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("groupmeQA")
) {
  simulatorSessions.push({
    id: "external:groupme-synthetic-1",
    type: "external",
    title: "Synthetic GroupMe group",
    status: "active",
    pinned: false,
    metadata: {
      source: "groupme",
      provider: "groupme",
      logoKey: "groupme",
      connector: "GroupMe",
      chat: "Synthetic GroupMe group",
      threadId: "personal:g1",
      threadKind: "group",
    },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  })
  simulatorConnectorThreadMessages.set("external:groupme-synthetic-1", [
    {
      id: "groupme-row-1",
      messageId: "groupme-message-1",
      senderId: "synthetic-peer",
      senderName: "Synthetic teammate",
      text: "Synthetic availability context from GroupMe",
      sentAt: simulatorTimestamp,
      isFromSelf: false,
      attachments: [
        { type: "poll", sourceId: "101", name: "Synthetic lunch poll" },
        { type: "event", sourceId: "201", name: "Synthetic planning event" },
        { type: "album", sourceId: "301", name: "Synthetic photos" },
      ],
    },
    {
      id: "groupme-own-row-1",
      messageId: "groupme-own-message-1",
      senderId: "U-self",
      senderName: "You",
      text: "Your synthetic message for reply, pin and edit checks",
      sentAt: new Date().toISOString(),
      isFromSelf: true,
    },
  ])
}

// Private "silent Ditto" exchanges on connector sessions
// ---------------------------------------------------------------------------
// Connector threads are ordinary sessions, so private Ditto turns are plain
// memory pairs on the SAME session id, served by the normal conversations
// endpoint. Aurora Launch Crew ships with two pre-existing exchanges so the
// private rail renders on load, plus one LEGACY batch-window pair (the
// `[provider · chat · time]` header shape) that the rail must EXCLUDE — the
// per-message stream already shows that synced content.
simulatorConversationsBySession.set("external:telegram-sim-1", [
  makeSimulatorMemory(
    "sim-private-tg-2",
    "What's still open before launch?",
    "Only two things: Jordan is shipping the announcement, and the launch review is at 3pm. The DKIM/spam issue Riley flagged is fixed and verified, so the blocker list is empty.",
    daysAgoAt(0, 9, 40)
  ),
  makeSimulatorMemory(
    "sim-private-tg-1",
    "Summarize where launch prep stands",
    "Launch prep is in good shape: the status page is done and Jordan wired the uptime widget, billing webhooks are green on staging, and the one blocker (signup emails landing in spam) turned out to be a DKIM typo that Riley fixed and verified.",
    daysAgoAt(1, 10, 15)
  ),
  makeSimulatorMemory(
    "sim-private-tg-batch",
    `[telegram · Aurora Launch Crew · 2026-04-28 09:12]\nMaya Chen: ok launch checklist time: who owns the status page?\nJordan Avery: me, draft's done`,
    "Synced 2 messages from Aurora Launch Crew.",
    daysAgoAt(2, 12, 0)
  ),
])

// The cursor is OPAQUE to the client (backend#2270): the simulator encodes the
// boundary row's sentAt so it can resume, but the frontend must round-trip it
// verbatim. base64 keeps it visibly not-a-timestamp in devtools.
const encodeSimulatorConnectorCursor = (sentAt: string): string =>
  btoa(`sim-cursor:${sentAt}`)
const decodeSimulatorConnectorCursor = (cursor: string): string | null => {
  try {
    const decoded = atob(cursor)
    return decoded.startsWith("sim-cursor:")
      ? decoded.slice("sim-cursor:".length)
      : null
  } catch {
    return null
  }
}

/**
 * Newest-first page over a thread's rows — the exact contract of
 * GET /api/v5/.../connector-threads/{id}/messages: `nextCursor` (opaque,
 * present while hasMore) pages older via `?cursor=`; the deprecated
 * `before=<RFC3339>` still works, mirroring the backend.
 */
export const listSimulatorConnectorMessages = (
  sessionId: string,
  params: URLSearchParams
) => {
  const limit = Math.max(Number(params.get("limit") ?? "50") || 50, 1)
  const cursor = params.get("cursor")
  const cursorSentAt = cursor ? decodeSimulatorConnectorCursor(cursor) : null
  const before = cursorSentAt ?? params.get("before")
  const beforeMs = before ? Date.parse(before) : NaN
  const all = simulatorConnectorThreadMessages.get(sessionId) ?? []
  const newestFirst = [...all].sort(
    (a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt)
  )
  const filtered = Number.isNaN(beforeMs)
    ? newestFirst
    : newestFirst.filter((m) => Date.parse(m.sentAt) < beforeMs)
  const page = filtered.slice(0, limit)
  const hasMore = filtered.length > page.length
  const oldest = page[page.length - 1]
  return {
    messages: page,
    hasMore,
    ...(hasMore && oldest
      ? { nextCursor: encodeSimulatorConnectorCursor(oldest.sentAt) }
      : {}),
  }
}

/**
 * Which agent sent the owner's messages in one thread, as
 * GET .../connector-threads/{id}/send-origins returns it. The first own message
 * was typed by hand; the rest take turns so every label can be seen.
 */
export const listSimulatorConnectorSendOrigins = (sessionId: string) => {
  const senders = [
    {
      kind: "agent",
      name: "Research agent",
      agentId: "sim-chat-agent",
      threadId: "sim-agent-research-main",
      authorization: "approved",
    },
    {
      kind: "workflow",
      name: "Launch updates",
      authorization: "always_allowed",
    },
    {
      kind: "agent",
      agentId: "main",
      threadId: "main",
      authorization: "not_held",
    },
  ]
  const own = (simulatorConnectorThreadMessages.get(sessionId) ?? []).filter(
    (message) => message.isFromSelf
  )
  return {
    origins: Object.fromEntries(
      own
        .slice(1)
        .map((message, index) => [
          message.messageId,
          senders[index % senders.length],
        ])
    ),
  }
}

/** Resolve selected rows in one loaded thread, independently of history pages. */
export const selectSimulatorConnectorMessages = (
  sessionId: string,
  messageIds: ReadonlySet<string>
): SimulatorConnectorMessage[] =>
  (simulatorConnectorThreadMessages.get(sessionId) ?? [])
    .filter((message) => messageIds.has(message.messageId))
    .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))

// Opt-in GroupMe fixture: listing exposes metadata, and only an explicit page
// action populates the normal connector-message store.
const groupMePages = new Map<
  string,
  ReturnType<typeof loadGroupMeFixturePage>
>()
const groupMeStats = { requests: 0, providerPages: 0 }
let groupMeHydrated = false
let groupMeNext = ""
const groupMeHistory = Array.from({ length: 230 }, (_, index) => ({
  ...cm(
    "groupme",
    index % 2 ? "peer-a" : "peer-b",
    index % 2 ? "Synthetic Alex" : "Synthetic Blair",
    `Synthetic old message ${index}: a deliberately long line that wraps across a narrow phone and gives the reader a stable position while older messages prepend.`,
    new Date(Date.UTC(2010, 0, 1) - index * 60_000).toISOString()
  ),
  senderAvatarUrl: `/api/v5/users/${SIMULATOR_USER_ID}/connectors/groupme/avatar?url=https%3A%2F%2Fi.groupme.com%2Fpeer-${index % 2}`,
}))
export const simulatorGroupMePageState = () => ({
  hydrated: groupMeHydrated,
  hasMore: !!groupMeNext,
  nextBeforeId: groupMeNext,
})
function loadGroupMeFixturePage(before: string) {
  const found = before
    ? groupMeHistory.findIndex((message) => message.messageId === before)
    : -1
  const index = !before ? 0 : found < 0 ? groupMeHistory.length : found + 1
  const messages = groupMeHistory.slice(index, index + 100)
  groupMeHydrated = true
  groupMeNext =
    index + 100 < groupMeHistory.length ? messages.at(-1)!.messageId : ""
  const existing =
    simulatorConnectorThreadMessages.get("external:groupme-qa-old") ?? []
  simulatorConnectorThreadMessages.set("external:groupme-qa-old", [
    ...new Map(
      [...existing, ...messages].map((message) => [message.messageId, message])
    ).values(),
  ])
  groupMeStats.providerPages++
  return { ...simulatorGroupMePageState(), messages }
}
export const loadSimulatorGroupMePage = (
  session: string,
  before: string,
  refresh = false
) => {
  groupMeStats.requests++
  if (session !== "external:groupme-qa-old")
    return { hydrated: true, hasMore: false, nextBeforeId: "", messages: [] }
  const cached = groupMePages.get(before)
  if (cached && !refresh) return cached
  const older = groupMeNext
  const page = loadGroupMeFixturePage(before)
  if (refresh && groupMePages.size > 1) groupMeNext = older
  groupMePages.set(before, page)
  return page
}
if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("groupmeQA")
) {
  Object.assign(window, { __dittoGroupMeQA: groupMeStats })
  simulatorSessions.unshift({
    id: "external:groupme-qa-old",
    type: "external",
    title: "Synthetic old GroupMe",
    status: "active",
    pinned: false,
    metadata: {
      provider: "groupme",
      source: "groupme",
      logoKey: "groupme",
      connector: "GroupMe",
      threadKind: "group",
      threadId: "fixture-account:fixture-group",
      avatarUrl: `/api/v5/users/${SIMULATOR_USER_ID}/connectors/groupme/avatar?url=https%3A%2F%2Fi.groupme.com%2Fgroup`,
    },
    createdAt: "2010-01-01T00:00:00.000Z",
    updatedAt: "2010-01-01T00:00:00.000Z",
  })
}

/**
 * Replaces one connector thread with a deterministic synthetic history.
 *
 * The hand-written fixture above is small on purpose so it stays readable, but
 * a real group runs to thousands of messages and that is the end of the range
 * where the surface's per-keystroke and per-update costs actually show up.
 * Same `count`, same rows every run: senders, reactions, replies, own messages
 * and day boundaries all fall at fixed positions, so two traces are comparable.
 *
 * Returns the number of rows now in the thread.
 */
export const seedSimulatorConnectorThread = (
  sessionId: string,
  count: number
): number => {
  const roster = [
    { id: "U-maya", name: "Maya Chen" },
    { id: "U-jordan", name: "Jordan Avery" },
    { id: "U-riley", name: "Riley Okafor" },
    { id: "U-sam", name: "Sam Delacroix" },
    { id: "U-self", name: "You" },
  ]
  const lines = [
    "pushing the build now",
    "can you take a look at the staging numbers when you get a sec?",
    "done, merged and deployed",
    "the retry path still drops the last event, filing it",
    "nice, that's the third one this week",
    "moving the review to 3pm so everyone can make it",
    "I rebased it, should be clean now",
    "confirmed on my side too",
  ]
  const rows: SimulatorConnectorMessage[] = []
  for (let index = 0; index < count; index += 1) {
    const person = roster[index % roster.length]
    // Oldest first, ~4 minutes apart, walking backwards over whole days so the
    // day separators and the sender-run grouping both get exercised.
    const age = count - index
    const day = Math.floor(age / 180)
    const minuteOfDay = 9 * 60 + (((age % 180) * 4) % (10 * 60))
    let row = cm(
      "seed",
      person.id,
      person.name,
      `${lines[index % lines.length]} (#${index + 1})`,
      daysAgoAt(day, Math.floor(minuteOfDay / 60), minuteOfDay % 60),
      person.id === "U-self"
    )
    // Every 7th row carries reactions and every 11th is a reply, so the
    // transcript has the same decorated-row mix a real thread does.
    if (index % 7 === 3) {
      row = withReactions(row, [
        { emoji: "👍", count: 2, byMe: index % 14 === 3 },
        { emoji: "🎉", count: 1, byMe: false },
      ])
    }
    if (index % 11 === 5 && rows.length > 0) {
      row = withReply(row, rows[rows.length - 1].messageId)
    }
    rows.push(row)
  }
  simulatorConnectorThreadMessages.set(sessionId, rows)
  updateSimulatorSession(sessionId, {})
  return rows.length
}

// Loose echo of the backend's actionId dedup: the same actionId returns the
// SAME stored message (same id) instead of appending a duplicate row.
const simulatorConnectorSendsByActionId = new Map<
  string,
  SimulatorConnectorMessage
>()

/** POST send: append an own-message row and echo it back (the `{message}` envelope). */
export const appendSimulatorConnectorMessage = (
  sessionId: string,
  text: string,
  actionId?: string,
  attachments?: SimulatorConnectorAttachment[],
  replyToMessageId?: string
): SimulatorConnectorMessage => {
  if (actionId) {
    const existing = simulatorConnectorSendsByActionId.get(actionId)
    if (existing) return existing
  }
  const message = cm(
    "sent",
    "U-self",
    "You",
    text,
    new Date().toISOString(),
    true,
    attachments
  )
  // The client keys its local previews by action id, exactly as it does
  // against the real backend, so a just-sent file renders without a media
  // route the simulator does not serve.
  if (actionId) message.clientActionId = actionId
  // The reply pointer is part of the stored row at the real backend too; a
  // mock that drops it would show the reply losing its quote on reconcile.
  if (replyToMessageId) message.replyToMessageId = replyToMessageId
  if (actionId) simulatorConnectorSendsByActionId.set(actionId, message)
  const list = simulatorConnectorThreadMessages.get(sessionId) ?? []
  simulatorConnectorThreadMessages.set(sessionId, [...list, message])
  updateSimulatorSession(sessionId, {})
  return message
}

/**
 * Outbound typing pings the composer has sent, per thread.
 *
 * The simulator answers these before they become network requests, so there is
 * nothing for a harness to observe otherwise — and "does the composer actually
 * tell the platform" is exactly what an end-to-end check is for.
 */
const simulatorTypingPings = new Map<
  string,
  { typing: number; cancel: number }
>()

export const recordSimulatorTypingPing = (
  sessionId: string,
  action: string
): void => {
  const current = simulatorTypingPings.get(sessionId) ?? {
    typing: 0,
    cancel: 0,
  }
  if (action === "cancel") current.cancel += 1
  else current.typing += 1
  simulatorTypingPings.set(sessionId, current)
}

export const simulatorTypingPingsFor = (
  sessionId: string
): { typing: number; cancel: number } =>
  simulatorTypingPings.get(sessionId) ?? { typing: 0, cancel: 0 }

/**
 * How many reaction calls a thread has received, and the last emoji sent.
 *
 * Same reason as the typing pings above: the simulator answers a reaction
 * before it becomes a network request, so a harness watching the network sees
 * NOTHING — it cannot tell one reaction from two, and "a double tap must not
 * send two reactions" is exactly the kind of claim that needs counting rather
 * than eyeballing a pill that looks identical either way.
 */
const simulatorConnectorReactionCalls = new Map<
  string,
  { calls: number; lastEmoji: string; emojis: string[] }
>()

export const simulatorConnectorReactionsFor = (
  sessionId: string
): { calls: number; lastEmoji: string; emojis: string[] } =>
  simulatorConnectorReactionCalls.get(sessionId) ?? {
    calls: 0,
    lastEmoji: "",
    emojis: [],
  }

/** Finds one message in a simulated thread, with the list it belongs to. */
const findSimulatorConnectorMessage = (
  sessionId: string,
  messageId: string
): { list: SimulatorConnectorMessage[]; index: number } | null => {
  const list = simulatorConnectorThreadMessages.get(sessionId)
  if (!list) return null
  const index = list.findIndex((message) => message.messageId === messageId)
  return index < 0 ? null : { list, index }
}

/**
 * Sets or clears this account's reaction, the way the real backend does:
 * an empty emoji removes mine, and the response carries the message's totals
 * as they now stand.
 */
export const reactToSimulatorConnectorMessage = (
  sessionId: string,
  messageId: string,
  emoji: string
): SimulatorConnectorMessage | null => {
  // Counted BEFORE the lookup, and before any early return: this exists to
  // detect duplicate reaction calls, and the duplicate most worth catching is
  // a second call fired against a stale or optimistic message id — exactly the
  // one that misses the lookup. Counting after it reported "exactly 1" while
  // two calls had been made.
  const calls = simulatorConnectorReactionCalls.get(sessionId) ?? {
    calls: 0,
    lastEmoji: "",
    emojis: [] as string[],
  }
  // The SEQUENCE, not just the count: "👍 then 👍" is a double send, while
  // "👍 then empty" is a reaction immediately toggled back off. They produce
  // the same count and very different bugs.
  simulatorConnectorReactionCalls.set(sessionId, {
    calls: calls.calls + 1,
    lastEmoji: emoji,
    emojis: [...calls.emojis, emoji].slice(-20),
  })
  const found = findSimulatorConnectorMessage(sessionId, messageId)
  if (!found) return null
  const current = found.list[found.index]
  const reactions = [...(current.reactions ?? [])]
  const mineIndex = reactions.findIndex((reaction) => reaction.byMe)
  if (mineIndex >= 0) {
    const mine = reactions[mineIndex]
    if (mine.count <= 1) reactions.splice(mineIndex, 1)
    else reactions[mineIndex] = { ...mine, count: mine.count - 1, byMe: false }
  }
  if (emoji) {
    const existing = reactions.findIndex((reaction) => reaction.emoji === emoji)
    if (existing >= 0) {
      reactions[existing] = {
        ...reactions[existing],
        count: reactions[existing].count + 1,
        byMe: true,
      }
    } else {
      reactions.push({ emoji, count: 1, byMe: true })
    }
  }
  const updated = { ...current, reactions }
  found.list[found.index] = updated
  simulatorConnectorThreadMessages.set(sessionId, [...found.list])
  return updated
}

/** Rewrites one of the user's own messages and stamps it as edited. */
export const editSimulatorConnectorMessage = (
  sessionId: string,
  messageId: string,
  text: string
): SimulatorConnectorMessage | null => {
  const found = findSimulatorConnectorMessage(sessionId, messageId)
  if (!found) return null
  const current = found.list[found.index]
  // Same refusal the platform gives: you cannot rewrite someone else's words.
  if (!current.isFromSelf) return null
  const updated = { ...current, text, editedAt: new Date().toISOString() }
  found.list[found.index] = updated
  simulatorConnectorThreadMessages.set(sessionId, [...found.list])
  return updated
}

export const deleteSimulatorConnectorMessage = (
  sessionId: string,
  messageId: string
): void => {
  const found = findSimulatorConnectorMessage(sessionId, messageId)
  if (!found) return
  found.list.splice(found.index, 1)
  simulatorConnectorThreadMessages.set(sessionId, [...found.list])
}

/**
 * Who can be @mentioned in a simulated thread: everyone who has spoken in it,
 * which is exactly how the backend derives its list.
 */
export const simulatorConnectorParticipants = (
  sessionId: string
): Array<{
  id: string
  name: string
  username: string
  isSelf: boolean
  isBot: boolean
}> => {
  const list = simulatorConnectorThreadMessages.get(sessionId) ?? []
  const seen = new Map<string, { name: string; isSelf: boolean }>()
  for (const message of [...list].reverse()) {
    if (!message.senderId || seen.has(message.senderId)) continue
    seen.set(message.senderId, {
      name: message.senderName,
      isSelf: message.isFromSelf,
    })
  }
  return [...seen.entries()].map(([id, person]) => ({
    id,
    name: person.name,
    // Half the fixture speakers get a handle so both mention paths (link by
    // @handle, link by id) are exercisable in the simulator.
    username: person.name.toLowerCase().startsWith("m")
      ? person.name.split(" ")[0].toLowerCase()
      : "",
    isSelf: person.isSelf,
    isBot: simulatorBotSenderIds.has(id),
  }))
}

/** Speakers the simulated provider reports as bots (`?botQA=1`). */
const simulatorBotSenderIds = new Set<string>()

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

/** Renames made through the Memories surface (routes/memoryFixtures.ts). */
const simulatorSubjectRenames = new Map<string, string>()

export function renameSimulatorContextSubject(id: string, subjectText: string) {
  simulatorSubjectRenames.set(id, subjectText)
}

export const simulatorTopSubjects = () =>
  simulatorSubjects.map((subject) => ({
    ...subject,
    subjectText: simulatorSubjectRenames.get(subject.id) ?? subject.subjectText,
    isKeySubject: false,
  }))

export const searchSimulatorSubjects = (query: string) => {
  const term = query.trim().toLowerCase()
  if (!term) return []
  return simulatorTopSubjects().filter((subject) =>
    subject.subjectText.toLowerCase().includes(term)
  )
}

export const simulatorRawResponse = simulatorJSONResponse

export const simulatorUserPathPattern = (suffix: string) =>
  new RegExp(`^/api/v\\d+/users/${SIMULATOR_USER_ID}/${suffix}`)

// Opt-in browser QA fixture. Default simulator accounts stay unchanged, while
// `?whatsappQA=1` can exercise an empty WhatsApp DM, a populated WhatsApp
// group, and a Google Messages DM without linking real accounts.
if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("whatsappQA") &&
  !simulatorSessions.some(
    (session) => session.id === "external:whatsapp-qa-empty"
  )
) {
  const now = new Date().toISOString()
  const metadata = (threadId: string, threadKind: string) => ({
    source: "whatsapp",
    provider: "whatsapp",
    logoKey: "whatsapp",
    connector: "WhatsApp",
    threadId,
    threadKind,
  })
  simulatorSessions.unshift(
    {
      id: "external:whatsapp-qa-empty",
      type: "external",
      title: "Old WhatsApp DM",
      status: "active",
      pinned: false,
      metadata: metadata("15551234567@s.whatsapp.net", "dm"),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "external:whatsapp-qa-group",
      type: "external",
      title: "Project WhatsApp Group",
      status: "active",
      pinned: false,
      metadata: metadata("123456789@g.us", "group"),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "external:googlemessages-qa-dm",
      type: "external",
      title: "Google Messages DM",
      status: "active",
      pinned: false,
      metadata: {
        source: "googlemessages",
        provider: "googlemessages",
        logoKey: "googlemessages",
        connector: "Google Messages",
        chat: "Google Messages DM",
      },
      createdAt: now,
      updatedAt: now,
    }
  )
  simulatorConnectorThreadMessages.set(
    "external:whatsapp-qa-group",
    simulatorConnectorThreadMessages
      .get("external:telegram-sim-1")
      ?.slice(0, 2) ?? []
  )
  simulatorConnectorThreadMessages.set(
    "external:googlemessages-qa-dm",
    simulatorConnectorThreadMessages
      .get("external:telegram-sim-1")
      ?.slice(0, 2) ?? []
  )
}

// Opt-in browser QA fixture for FB-116: `?botQA=1` adds a Telegram DM with a
// bot (an OpenClaw-style agent) so the "Waiting for <bot> to reply…" line can
// be exercised without a real bot account.
if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("botQA") &&
  !simulatorSessions.some(
    (session) => session.id === "external:telegram-bot-qa"
  )
) {
  const now = new Date().toISOString()
  simulatorSessions.unshift({
    id: "external:telegram-bot-qa",
    type: "external",
    title: "OpenClaw",
    status: "active",
    pinned: false,
    metadata: {
      source: "telegram",
      provider: "telegram",
      logoKey: "telegram",
      connector: "Telegram",
      chat: "OpenClaw",
      threadId: "user:900100",
      threadKind: "dm",
    },
    createdAt: now,
    updatedAt: now,
  })
  simulatorBotSenderIds.add("900100")
  simulatorConnectorThreadMessages.set("external:telegram-bot-qa", [
    cm(
      "tgbot",
      "900100",
      "OpenClaw",
      "Hi! I'm your OpenClaw agent. What should I work on?",
      // Relative to now, so it is always before the user's send.
      new Date(Date.now() - 60 * 60 * 1000).toISOString()
    ),
  ])
}

// ?awayDigest=actions: two people waiting on a reply (docs/away-actions.md).
if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("awayDigest") === "actions"
) {
  for (const [id, provider, connector, name, text, minutes] of [
    [
      "external:whatsapp-away-1",
      "whatsapp",
      "WhatsApp",
      "Dana Ellis",
      "Are we still good for 10 tomorrow? I can move it if not.",
      25,
    ],
    [
      "external:telegram-away-2",
      "telegram",
      "Telegram",
      "Theo Marsh",
      "Which venue did you pick for the offsite?",
      40,
    ],
    [
      "external:slack-away-3",
      "slack",
      "Slack",
      "#jira",
      "Omar created a Bug: Notifications panel stays in English in other languages",
      15,
    ],
  ] as const) {
    const at = new Date(Date.now() - minutes * 60_000).toISOString()
    simulatorSessions.push({
      id,
      type: "chat",
      title: name,
      status: "active",
      pinned: false,
      metadata: {
        source: provider,
        provider,
        logoKey: provider,
        connector,
        chat: name,
        threadId: `user:${id}`,
        threadKind: "dm",
      },
      createdAt: at,
      updatedAt: at,
    })
    simulatorConnectorThreadMessages.set(id, [
      cm(id, `U-${id}`, name, text, at),
    ])
  }
}

// ?scenario=large-account: a heavy user's directory (scenarios/largeAccount.ts).
if (simulatorScenario() === LARGE_ACCOUNT_SCENARIO) {
  const large = largeAccountFixture()
  simulatorChatAgentRows.push(...large.agents)
  simulatorSessions.push(...large.sessions)
}

// ?scenario=heavy-account: the heaviest real account's shape
// (scenarios/heavyAccount.ts). Telegram messages are built on first read.
// The large-space scenarios sit on the same account: the people who own
// Router-heavy spaces are the ones with the heaviest personal directories.
if (
  simulatorScenario() === HEAVY_ACCOUNT_SCENARIO ||
  simulatorScenario() === CONNECTOR_HEAVY_ACCOUNT_SCENARIO ||
  isLargeSpaceScenario(simulatorScenario())
) {
  const heavy =
    simulatorScenario() === CONNECTOR_HEAVY_ACCOUNT_SCENARIO
      ? connectorHeavyAccountFixture()
      : heavyAccountFixture()
  simulatorChatAgentRows.push(...heavy.agents)
  simulatorSessions.push(...heavy.sessions)
  const lazy = new Map<string, number>()
  for (let i = 0; i < HEAVY_ACCOUNT_TELEGRAM_CHATS; i++)
    lazy.set(heavyTelegramChatId(i), i)
  const map = simulatorConnectorThreadMessages
  const read = Map.prototype.get
  map.get = (key: string) => {
    const index = lazy.get(key)
    if (index !== undefined && !Map.prototype.has.call(map, key)) {
      lazy.delete(key)
      map.set(key, heavyTelegramMessages(index))
    }
    return read.call(map, key)
  }
}

// ?scenario=large-space-subnet / large-space-ditto: a company space full of
// Ditto Router data (scenarios/largeSpace.ts). Turns are built per page.
{
  const scenario = simulatorScenario()
  if (isLargeSpaceScenario(scenario)) {
    const space = largeSpaceFixture(scenario)
    simulatorChatAgentRows.push(...space.agents)
    simulatorSessions.push(...space.sessions)
    for (const [id, count] of space.unread) simulatorUnreadSeeds.set(id, count)
    const mains = largeSpaceCompanyMains()
    simulatorChatAgentRows.push(...mains.agents)
    simulatorSessions.push(...mains.sessions)
    for (const main of mains.sessions)
      simulatorConversationsBySession.set(main.id, [])
  }
}

// ?scenario=empty: a real signup has no agents and no threads, Main included.
// The backend writes Main on the first explicit write (the first message), so
// until then the agent directory lists nothing (DITTO-2145).
if (isEmptyAccountScenario()) {
  simulatorChatAgentRows.length = 0
  simulatorSessions.length = 0
}

/**
 * DITTO-2489 fixture, newest first: a trailing saved memory (the latest turn,
 * which stays outside any group), a human turn, then twelve agent rows
 * (connection-named saves, client-named MCP exchanges and one peer message),
 * then the human turn that opened the thread.
 */
function simulatorAgentActivityRun(): Memory[] {
  const at = (minute: number) =>
    `2026-04-30T02:${String(minute).padStart(2, "0")}:00.000Z`
  const saved = (
    id: string,
    minute: number,
    connection: string,
    text: string
  ): Memory => ({
    id,
    score: 1,
    timestamp: new Date(at(minute)),
    vector_distance: 0.82,
    depth: 0,
    source: "mcp",
    agentSaved: true,
    metadata: { _dittoMCPConnection: { name: connection } },
    input: [makeText(text)],
    output: [],
  })
  const exchange = (
    id: string,
    minute: number,
    harness: string,
    ask: string
  ): Memory => ({
    ...makeSimulatorMemory(id, ask, "Done.", at(minute)),
    messageOrigin: "mcp",
    metadata: { _dittoMCPSender: { harness } },
  })
  const run: Memory[] = [
    saved(
      "run-12",
      25,
      "Claude",
      "Decided to ship the consent change after QA."
    ),
    exchange("run-11", 24, "codex", "Which PRs are still waiting on review?"),
    saved(
      "run-10",
      22,
      "Gmail Desk",
      "Filed the vendor invoice thread under finance."
    ),
    exchange("run-09", 21, "cursor", "Summarize the auth refactor plan."),
    saved(
      "run-08",
      19,
      "Claude",
      "The lifetime doc now covers upstream expiry."
    ),
    {
      ...makeSimulatorMemory(
        "run-07",
        "The release is ready.",
        "I will review it.",
        at(18)
      ),
      messageOrigin: "mcp",
      messageContext: peerMessageFixture,
    },
    saved("run-06", 16, "Codex", "Completed hourly GitHub triage."),
    exchange(
      "run-05",
      15,
      "claude-code",
      "What did we decide about forever grants?"
    ),
    saved("run-04", 13, "Grok Bot", "Reviewer roundtrip marker recorded."),
    saved("run-03", 12, "Gmail Desk", "Archived three newsletters."),
    exchange("run-02", 11, "codex", "List the open DITTO-2489 PRs."),
    saved("run-01", 9, "Claude", "Started the named-connection work."),
  ]
  return [
    saved(
      "run-latest",
      29,
      "Claude",
      "Latest save stays visible below the group."
    ),
    makeSimulatorMemory(
      "run-human-after",
      "Thanks, what is left?",
      "Browser QA and the article.",
      at(27)
    ),
    ...run,
    makeSimulatorMemory(
      "run-human-before",
      "Track agent activity here.",
      "Will do.",
      at(5)
    ),
  ]
}
