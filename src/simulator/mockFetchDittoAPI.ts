/**
 * Simulator-mode replacement for @/lib/fetchDittoAPI.
 * Uses mockFetch directly — no Firebase, no BASE_URL from firebaseConfig.
 */

import { z, ZodType } from "zod"
import { Result } from "@/types/common"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  isBackendErrorPayload,
  isProblemDetail,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"
import { fetchWithDittoHeaders } from "./mockFetch"
import {
  clearSimulatorProfileAvatar,
  getSimulatorProfileAvatarURL,
} from "./mockProfileState"
import { SIMULATOR_EMAIL, SIMULATOR_USER_ID } from "./simulatorConfig"
import {
  deleteSimulatorConversation,
  listSimulatorConversations,
  listSimulatorSessions,
  makeSimulatorMemory,
  simulatorTimestamp,
} from "./mockChatState"
import { matchSimulatorOverride } from "./simulatorOverrides"
import {
  simulatorAgentJobById,
  simulatorAgentJobEvents,
  simulatorAgentJobList,
  simulatorAgentWorkflowById,
  simulatorAgentWorkflowList,
} from "./simulatorAgentData"
import { getSimulatorGoogleStatus } from "./mockGoogleState"

export interface FetchDittoAPIOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  headers?: Record<string, string>
}

type SimulatorArtifact = {
  id: string
  userId: string
  agentId: string
  path: string
  title: string
  artifactType: string
  fileType: string
  contentType: string
  content: string
  downloadURL: string
  fileURL: string
  previewURL: string
  storageKey: string
  fileID: string
  originalFilename: string
  sourcePairID: string
  messageRole: string
  contentIndex: number | null
  metadata: Record<string, unknown>
  revision: number
  editable: boolean
  sizeBytes: number
  totalLines: number
  createdAt: string
  updatedAt: string
}

type SimulatorArtifactShare = {
  artifactId: string
  agentId: string
  shareId: string
  published: boolean
  visibility: string
  publicUrl: string
  username: string
  handle?: string
  ownerType?: "user" | "company"
  ownerId?: string
  ownerName?: string
  kgId?: string
  title: string
  contentType: string
  createdAt: string
  updatedAt: string
}

type SimulatorResponse =
  | { handled: true; status: number; body?: unknown; delayMs?: number }
  | { handled: false }

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

const simulatorArtifactContent = `# Google Drive Access Rollout Memo

## Recommendation

Ship workspace import in stages. Start with Picker and file-scoped access for the first customer workflows, then request restricted Drive scopes once the product has a clear review packet and a security budget attached.

## Why This Matters

Customers want Ditto to remember the files, notes, and decisions around their work. They do not need broad Drive access on day one. We can earn trust by showing exactly when a file is used, keeping artifacts attached to the right agent, and delaying broad scopes until the workflow requires them.

## Rollout

| Phase | Scope | Proof needed |
| --- | --- | --- |
| 1 | User-selected files | Picker flow, artifact trail, file delete path |
| 2 | Workspace folders | Admin consent language, retention controls |
| 3 | Full Drive search | Restricted-scope verification and CASA budget |

## Open Questions

- Which launch partners actually need folder-wide search?
- What evidence should we collect before submitting restricted-scope verification?
- Which data-retention promises are product behavior today, and which need backend work?
- Should the investor update treat CASA as a compliance milestone or an enterprise-readiness milestone?

## Draft Investor Language

Ditto already gives users a durable memory layer across chats, artifacts, and published work. Workspace-wide Drive search is a staged trust layer: useful, but not required for initial value. We will start with user-selected files, preserve a visible artifact trail, and pursue broader scopes only when launch-partner workflows prove the need.

${Array.from({ length: 36 }, (_, index) => {
  const section = index + 1
  return `## Partner Note ${section}

This note belongs in the launch tracker once a partner asks for workspace memory. Keep the answer grounded in the exact workflow: what the user selected, what Ditto remembered, and what would require broader access.

1. Owner: Partnerships.
2. Next proof: record the file-selection flow during onboarding.
3. Risk: do not request broad scopes until the review packet is ready.
4. Follow-up: attach this note to the investor update if the partner becomes a pilot.

> Decision log ${section}: keep broad access opt-in, explainable, and tied to a specific customer job.`
}).join("\n\n")}`

const lineCount = (content: string) => content.split(/\r?\n/).length

const makeArtifact = (
  id: string,
  path: string,
  title: string,
  content: string,
  overrides: Partial<SimulatorArtifact> = {}
): SimulatorArtifact => ({
  id,
  userId: SIMULATOR_USER_ID,
  agentId: "main",
  path,
  title,
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown; charset=utf-8",
  content,
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: path,
  sourcePairID: "simulator-pair-1",
  messageRole: "assistant",
  contentIndex: 0,
  metadata: { source: "simulator" },
  revision: 1,
  editable: true,
  sizeBytes: new TextEncoder().encode(content).length,
  totalLines: lineCount(content),
  createdAt: simulatorTimestamp,
  updatedAt: simulatorTimestamp,
  ...overrides,
})

let simulatorArtifacts = [
  makeArtifact(
    "sim-artifact-markdown",
    "reports/google-drive-access-rollout.md",
    "Google Drive Access Rollout Memo",
    simulatorArtifactContent
  ),
  makeArtifact(
    "sim-artifact-short",
    "plans/launch-partner-checklist.md",
    "Launch Partner Checklist",
    "# Launch Partner Checklist\n\n- Confirm the exact workspace-memory workflow.\n- Capture screenshots for the verification packet.\n- Assign one owner for compliance follow-up.\n- Decide whether the ask belongs in the investor update."
  ),
  makeArtifact(
    "sim-bookmark-1",
    "bookmarks/sim-pair-1-drive-scope-decision.bookmark",
    "Drive scope decision",
    "",
    {
      artifactType: "bookmark",
      fileType: "bookmark",
      contentType: "application/vnd.ditto.bookmark+json",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      metadata: {
        conversationId: "sim-pair-1",
        userMessage: "Drive scope decision",
        assistantMessage:
          "Collect launch-partner evidence first: selected-file workflows, retention controls, deletion behavior, and the exact product moments where folder-wide search becomes necessary.",
        source: "simulator",
      },
    }
  ),
  makeArtifact(
    "sim-image-1",
    "uploads/memory-map-sketch.png",
    "Memory map sketch",
    "",
    {
      artifactType: "attachment",
      fileType: "png",
      contentType: "image/png",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      downloadURL: "/assets/simulator/memory-map-sketch.png",
      fileURL: "/assets/simulator/memory-map-sketch.png",
      previewURL: "/assets/simulator/memory-map-sketch.png",
      originalFilename: "memory-map-sketch.png",
      messageRole: "input",
      metadata: { source: "simulator", kind: "image" },
    }
  ),
  makeArtifact(
    "78de8810-a4a9-4022-b6fc-2a27f88635bc",
    "uploads/attachment-preview.png",
    "Attachment preview image",
    "",
    {
      artifactType: "attachment",
      fileType: "png",
      contentType: "image/png",
      editable: false,
      originalFilename: "attachment-preview.png",
      fileURL: "/assets/simulator/memory-map-sketch.png",
      previewURL: "/assets/simulator/memory-map-sketch.png",
    }
  ),
  makeArtifact(
    "1126babb-9f20-4128-95d3-3fa464c94b28",
    "notes/attachment-preview.md",
    "Attachment preview note",
    "# Attachment preview\n\nThis note verifies that file mentions open the original artifact."
  ),
  // A DittoCode app project (mirrors real runner output: .md-wrapped files
  // sharing metadata.projectDir), so the Files → Projects grid and the
  // open-project flow are exercisable in the simulator.
  ...[
    [
      "index.html",
      "<!doctype html><html><body><h1>Sim Chat Agent</h1></body></html>",
    ],
    ["app.js", "console.log('sim chat agent')"],
    ["server.py", "print('sim chat agent')"],
    ["requirements.txt", "flask"],
    ["start.sh", "python server.py"],
    ["README.md", "# Sim Chat Agent"],
  ].map(([file, content]) =>
    makeArtifact(
      `sim-project-${file.replace(/[^a-z0-9]+/gi, "-")}`,
      file === "README.md"
        ? `sim-chat-agent/${file}`
        : `sim-chat-agent/${file}.md`,
      `sim-chat-agent/${file}`,
      content,
      {
        metadata: {
          source: "simulator",
          project: "Sim Chat Agent",
          projectDescription: "Simulator seed for the Projects grid",
          projectDir: "sim-chat-agent",
          projectType: "app",
          entrypoint: "index.html",
          serviceUrl: "https://sim-chat-agent.example.test",
        },
      }
    )
  ),
]

let simulatorArtifactShares = new Map<string, SimulatorArtifactShare>()
let simulatorTOSAccepted = true
const simulatorAIDataConsentVersion = "2026-05-apple-ai-data-sharing"

// A demo inference endpoint so Settings → Inference endpoints renders its
// cards in the simulator. `both` billing showcases lowest-cost routing across
// the caller's keys and Ditto's providers.
const simInferenceEndpoint = {
  id: "sim-endpoint-coding",
  slug: "coding",
  name: "Coding harness",
  model: "anthropic/claude-sonnet-5",
  kgId: "",
  ownerUid: SIMULATOR_USER_ID,
  systemPrompt: "",
  streamGranularity: "tool",
  spendPeriod: "monthly",
  spendLimitTokens: null,
  spentTokens: 0,
  tools: [],
  aliases: {},
  modelRoutes: {},
  modelMode: "default",
  billingMode: "both",
  routingMode: "cheap",
  // Keep this company-owned so the expanded Developer settings scenario
  // exercises the permission query that formerly collapsed the editor.
  companyId: "sim-company",
  createdByUid: SIMULATOR_USER_ID,
  accessPolicy: null,
  kindRoutes: {},
  contextCompaction: "balanced",
  providerOptions: {},
  memoryDepth: 8,
  maxToolRounds: 8,
  recallEnabled: true,
  recordEnabled: true,
  recordTrace: true,
  recordAttachments: true,
  traceRetentionDays: 30,
  toolCompression: true,
  precompactAtTokens: 0,
  resultCompression: "grouped",
  status: "active",
  activation: null,
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-09-06T00:00:00.000Z",
}

// A realistic non-zero savings summary so the SavingsCard shows the difference
// the gateway makes. The card splits the wholesale provider_discount out of the
// optimization headline (reroute, tool/context compression, memory ledger) and
// shows it on its own line, so the headline % reflects only Ditto's work.
const simInferenceSavings = {
  windowDays: 30,
  requests: 128,
  tokensSaved: 1_842_000,
  usdSaved: 6.94,
  usdBilled: 11.42,
  savedShare: 0.378,
  byStrategy: [
    {
      strategy: "kind_route",
      requests: 34,
      tokensSaved: 612_000,
      usdSaved: 2.71,
    },
    {
      strategy: "provider_discount",
      requests: 128,
      tokensSaved: 0,
      usdSaved: 1.86,
    },
    {
      strategy: "tool_compression",
      requests: 96,
      tokensSaved: 720_000,
      usdSaved: 1.12,
    },
    {
      strategy: "context_compaction",
      requests: 22,
      tokensSaved: 340_000,
      usdSaved: 0.68,
    },
    {
      strategy: "memory_ledger",
      requests: 71,
      tokensSaved: 170_000,
      usdSaved: 0.57,
    },
  ],
}
let simulatorUserAcknowledgements: Array<{
  acknowledgementKey: string
  metadata?: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
}> = [
  {
    acknowledgementKey: `ai-data-sharing-consent:${simulatorAIDataConsentVersion}`,
    metadata: {
      version: simulatorAIDataConsentVersion,
      acceptedAt: simulatorTimestamp,
      surface: "simulator",
    },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

let simulatorBookmarks = [
  {
    id: "sim-bookmark-1",
    user_id: SIMULATOR_USER_ID,
    collection_id: "sim-collection-1",
    conversation_id: "sim-pair-1",
    bookmarked_at: simulatorTimestamp,
    user_message: "Drive scope decision",
    assistant_message:
      "Collect launch-partner evidence first: selected-file workflows, retention controls, deletion behavior, and the exact product moments where folder-wide search becomes necessary.",
  },
]

let simulatorGraphPublic = false
let simulatorGraphShareCounter = 2
let simulatorGraphShares = [
  {
    id: "sim-guest-share-1",
    subjectType: "user",
    subjectId: "sim-external-guest",
    role: "viewer",
    subjectEmail: "maya@example.com",
    subjectUsername: "maya",
    subjectName: "Maya Rivera",
  },
]

type SimulatorFeatureFlag = {
  key: string
  description: string
  enabled: boolean
  rolloutPct: number
  minPlanTier: number
  overrides: Array<{
    subjectType: string
    subjectId: string
    state: boolean
    email?: string
    username?: string
    slug?: string
    name?: string
  }>
}

const simulatorFeatureFlagSeedKeys = [
  "apps",
  "companies",
  "dedicated_graphs",
  "graph_sharing",
  "company_group_chat",
  "automation_recipes",
  "code_mode",
  "native_billing",
  "mcp_tool_scopes",
  "agent_read_scopes",
  "artifact_merge_suggestions",
  "folder_graph_search",
  "voice_input",
  "model_fusion",
  "public_app_store",
  "company_graph_transfers",
  "ditto_code",
  "memory_insights",
  "multi_harness",
]

let simulatorFeatureFlags: SimulatorFeatureFlag[] =
  simulatorFeatureFlagSeedKeys.map((key, index) => ({
    key,
    description: `Simulator rollout flag ${index + 1}`,
    enabled: true,
    rolloutPct: index % 3 === 0 ? 100 : 75,
    minPlanTier: -1,
    overrides:
      index % 4 === 0
        ? [
            {
              subjectType: "user",
              subjectId: SIMULATOR_USER_ID,
              state: true,
              email: SIMULATOR_EMAIL,
              username: "maya",
            },
          ]
        : [],
  }))

const resolvedSimulatorFeatures = () =>
  Object.fromEntries(simulatorFeatureFlags.map((flag) => [flag.key, true]))

const cloneSimulatorFeatureFlags = () =>
  simulatorFeatureFlags.map((flag) => ({
    ...flag,
    overrides: flag.overrides.map((override) => ({ ...override })),
  }))

const simulatorCollections = [
  {
    id: "sim-collection-1",
    user_id: SIMULATOR_USER_ID,
    title: "Bookmarked",
    description: "Launch decisions and saved research",
    created_at: simulatorTimestamp,
    updated_at: simulatorTimestamp,
  },
]

const simulatorUser = {
  balance: 2500,
  email: SIMULATOR_EMAIL,
  firstName: "Maya",
  lastName: "Rivera",
  username: "mayarivera",
  profileDescription:
    "Product-minded founder using Ditto to keep launch decisions and research connected.",
  profileLinks: [
    { title: "Website", url: "https://heyditto.ai" },
    { title: "Demo notes", url: "https://example.com/ditto-demo" },
  ],
  subscriptionStatus: "active",
  cancelAtPeriodEnd: false,
  planTier: 2,
  openRouterKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-or-...demo",
  },
  gmKey: {
    configured: true,
    enabled: true,
    keyHint: "gm_...demo",
  },
  openAIKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-...demo",
  },
  claudeKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-ant-...demo",
  },
  chutesKey: {
    configured: true,
    enabled: true,
    keyHint: "cpk_...demo",
  },
  engyKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-engy-...demo",
  },
  preferences: {
    preferredModels: {
      mainModel: "openai/gpt-5.6-luna",
      programmerModel: "gpt-5.4-mini",
      imageModel: "gpt-image-1",
      imageModelSize: "1024x1024",
    },
    theme: "dark",
    tools: {
      imageGeneration: true,
      googleSearch: true,
      readLinks: true,
    },
    enterKeyBehavior: "send",
    voice: {
      readAloudVoice: "en-US-Chirp3-HD-Charon",
      realtimeModel: "smart",
    },
    reasoningEffort: "medium",
  },
}

const simulatorUserResponse = () => ({
  ...simulatorUser,
  avatarURL: getSimulatorProfileAvatarURL(),
})

let simulatorFusionSelection = {
  models: [] as string[],
  enabled: false,
}

// --- Per-agent model policies (CONTRACT §1). Main mirrors the user columns;
// other agents inherit Main until they store an override here. ---
type SimulatorModelPolicy = {
  mode: "single" | "fusion"
  model: string
  fusionModels: string[]
  reasoningEffort: string
  routingMode: "cheap" | "balanced" | "fast"
  keyMode: "all" | "custom"
  keyProviders: string[]
}
const simulatorAgentModelPolicies = new Map<string, SimulatorModelPolicy>()
let simulatorMainRoutingMode: SimulatorModelPolicy["routingMode"] = "balanced"
let simulatorMainKeyMode: SimulatorModelPolicy["keyMode"] = "all"
let simulatorMainKeyProviders: string[] = []

const simulatorMainModelPolicy = (): SimulatorModelPolicy => ({
  mode: simulatorFusionSelection.enabled ? "fusion" : "single",
  model: simulatorUser.preferences.preferredModels.mainModel,
  fusionModels: [...simulatorFusionSelection.models],
  reasoningEffort: simulatorUser.preferences.reasoningEffort,
  routingMode: simulatorMainRoutingMode,
  keyMode: simulatorMainKeyMode,
  keyProviders: [...simulatorMainKeyProviders],
})

const normalizeSimulatorModelPolicy = (
  input: Partial<SimulatorModelPolicy> | undefined,
  base: SimulatorModelPolicy
): SimulatorModelPolicy => {
  const model =
    typeof input?.model === "string" && input.model.trim()
      ? input.model.trim()
      : base.model
  const fusionModels = Array.isArray(input?.fusionModels)
    ? input.fusionModels
        .filter((slug): slug is string => typeof slug === "string")
        .filter(
          (slug, index, all) => slug !== model && all.indexOf(slug) === index
        )
        .slice(0, 5)
    : base.fusionModels
  const keyMode = input?.keyMode === "custom" ? "custom" : "all"
  return {
    mode: input?.mode === "fusion" ? "fusion" : "single",
    model,
    fusionModels,
    reasoningEffort:
      typeof input?.reasoningEffort === "string"
        ? input.reasoningEffort
        : base.reasoningEffort,
    routingMode:
      input?.routingMode === "cheap" ||
      input?.routingMode === "fast" ||
      input?.routingMode === "balanced"
        ? input.routingMode
        : base.routingMode,
    keyMode,
    keyProviders:
      keyMode === "custom" && Array.isArray(input?.keyProviders)
        ? input.keyProviders.filter(
            (provider): provider is string => typeof provider === "string"
          )
        : [],
  }
}

const simulatorModelPolicyResponse = (agentId: string) => {
  if (agentId === "main") {
    return {
      agentId,
      policy: simulatorMainModelPolicy(),
      inherited: false,
      source: "main",
    }
  }
  const override = simulatorAgentModelPolicies.get(agentId)
  return {
    agentId,
    policy: override ?? simulatorMainModelPolicy(),
    inherited: !override,
    source: override ? "agent" : "main",
  }
}

// Deterministic per-slug provider quotes so the picker can show a best price
// and provider count without a backend (CONTRACT §3).
const simulatorProviderQuotes = (slug: string) => {
  let hash = 0
  for (const char of slug) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const free = slug.endsWith(":free") || slug.includes("gpt-5.6-luna")
  const base = free ? 0 : 0.2 + (hash % 90) / 10
  const quote = (
    provider: string,
    factor: number,
    extra: Partial<Record<string, unknown>> = {}
  ) => ({
    provider,
    providerModel: slug,
    inputPerMillion: Math.round(base * factor * 100) / 100,
    outputPerMillion: Math.round(base * factor * 4 * 100) / 100,
    unpriced: false,
    byok: simulatorKeyStorage.some(
      (entry) => entry.provider === provider && entry.enabled
    ),
    platform: true,
    p50TtftMs: 400 + (hash % 900),
    tokensPerSecond: 40 + (hash % 120),
    errorRate: 0,
    ...extra,
  })
  const quotes = [quote("openrouter", 1)]
  if (hash % 3 !== 0) quotes.push(quote("gm", 0.8))
  const vendor = slug.split("/")[0]
  if (vendor === "openai" || vendor === "anthropic" || vendor === "google") {
    quotes.push(quote(vendor === "google" ? "google-ai" : vendor, 1.1))
  }
  return quotes
}

// --- Friends + user search (Settings → Friends, share visibility) ---

type SimulatorFriendUser = {
  uid: string
  username: string
  firstName: string
  lastName: string
}

const simulatorFriendDirectory: Array<SimulatorFriendUser & { email: string }> =
  [
    {
      uid: "sim-friend-1",
      username: "jordanlee",
      firstName: "Jordan",
      lastName: "Lee",
      email: "jordan@example.com",
    },
    {
      uid: "sim-friend-2",
      username: "sampatel",
      firstName: "Sam",
      lastName: "Patel",
      email: "sam@example.com",
    },
    {
      uid: "sim-friend-3",
      username: "rivertan",
      firstName: "River",
      lastName: "Tan",
      email: "river@example.com",
    },
  ]

const toSimulatorFriendUser = (user: {
  uid: string
  username: string
  firstName: string
  lastName: string
}): SimulatorFriendUser => ({
  uid: user.uid,
  username: user.username,
  firstName: user.firstName,
  lastName: user.lastName,
})

const simulatorSelfFriendUser: SimulatorFriendUser = {
  uid: SIMULATOR_USER_ID,
  username: simulatorUser.username,
  firstName: simulatorUser.firstName,
  lastName: simulatorUser.lastName,
}

type SimulatorFriendship = {
  id: number
  status: string
  direction: string
  requester: SimulatorFriendUser
  recipient: SimulatorFriendUser | null
  friend: SimulatorFriendUser | null
  friendEmail: string | null
  createdAt: string
  updatedAt: string
}

let simulatorFriendshipIdCounter = 2
let simulatorFriendships: SimulatorFriendship[] = [
  {
    id: 1,
    status: "accepted",
    direction: "outgoing",
    requester: simulatorSelfFriendUser,
    recipient: toSimulatorFriendUser(simulatorFriendDirectory[0]),
    friend: toSimulatorFriendUser(simulatorFriendDirectory[0]),
    friendEmail: null,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: 2,
    status: "pending",
    direction: "incoming",
    requester: toSimulatorFriendUser(simulatorFriendDirectory[1]),
    recipient: simulatorSelfFriendUser,
    friend: toSimulatorFriendUser(simulatorFriendDirectory[1]),
    friendEmail: null,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

type SimulatorShareAccessGrant = {
  id: string
  share_id: string
  granted_to_user_id: string | null
  granted_to_email: string | null
  permission: string
  created_at: string
}

let simulatorShareAccessGrants: SimulatorShareAccessGrant[] = []
let simulatorShareAccessIdCounter = 0

const simulatorKeyStorageProviders = [
  {
    id: "openrouter",
    displayName: "OpenRouter",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://openrouter.ai/keys",
  },
  {
    id: "gm",
    displayName: "GM",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://saygm.com",
  },
  {
    id: "openai",
    displayName: "OpenAI",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "openai-compatible",
    displayName: "OpenAI-compatible",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://heyditto.ai/docs",
    acceptsBaseUrl: true,
  },
  {
    id: "claude",
    displayName: "Claude",
    category: "llm",
    keyType: "x-api-key",
    docsUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "nvidia",
    displayName: "NVIDIA",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://build.nvidia.com/",
  },
  {
    id: "cerebras",
    displayName: "Cerebras",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://cloud.cerebras.ai/platform/",
  },
  {
    id: "chutes",
    displayName: "Chutes",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://chutes.ai/app/api",
  },
  {
    id: "engy",
    displayName: "Engy",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://engy.ai/docs",
  },
  {
    id: "google-ai",
    displayName: "Google AI Studio",
    category: "llm",
    keyType: "api-key",
    docsUrl: "https://aistudio.google.com/app/apikey",
  },
  {
    id: "desearch",
    displayName: "Desearch",
    category: "search",
    keyType: "authorization",
    docsUrl: "https://www.desearch.ai/docs/guide/apis/api-keys",
  },
  {
    id: "brave-search",
    displayName: "Brave Search",
    category: "search",
    keyType: "x-subscription-token",
    docsUrl: "https://api.search.brave.com/app/keys",
  },
  {
    id: "perplexity",
    displayName: "Perplexity",
    category: "search",
    keyType: "bearer",
    docsUrl: "https://www.perplexity.ai/settings/api",
  },
  {
    id: "google-search",
    displayName: "Google Search",
    category: "search",
    keyType: "api-key",
    docsUrl: "https://console.cloud.google.com/apis/credentials",
  },
  {
    id: "parallel",
    displayName: "Parallel",
    category: "search",
    keyType: "x-api-key",
    docsUrl: "https://platform.parallel.ai/settings/api-keys",
  },
  {
    id: "exa",
    displayName: "Exa",
    category: "search",
    keyType: "x-api-key",
    docsUrl: "https://dashboard.exa.ai/api-keys",
  },
  {
    id: "jina",
    displayName: "Jina",
    category: "link-reader",
    keyType: "bearer",
    docsUrl: "https://jina.ai/api-dashboard/",
  },
  {
    id: "firecrawl",
    displayName: "Firecrawl",
    category: "link-reader",
    keyType: "bearer",
    docsUrl: "https://www.firecrawl.dev/app/api-keys",
  },
  {
    id: "cursor",
    displayName: "Cursor",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://cursor.com/settings",
  },
]

const simulatorKeyStorage = [
  {
    configured: true,
    provider: "openrouter",
    enabled: true,
    keyHint: "sk-or-...demo",
    keyType: "bearer",
  },
  // Connected Anthropic key so the Claude Code harness (#1962) is selectable
  // on the approval card / settings in the simulator; Codex + Cursor stay
  // unconnected to exercise the disabled state.
  {
    configured: true,
    provider: "claude",
    enabled: true,
    keyHint: "sk-ant-...demo",
    keyType: "x-api-key",
  },
]

const simulatorHippiusStorageStatus = {
  configured: false,
  enabled: false,
  buckets: [],
}

const simulatorOpenRouterModels = [
  {
    id: "openai/gpt-5.6-luna",
    canonicalSlug: "openai/gpt-5.6-luna",
    name: "GPT-5.6 Luna",
    created: 1800000000,
    description: "Fast tool-capable simulator model.",
    contextLength: 256000,
    maxCompletionTokens: 16000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "temperature"],
    pricing: { prompt: "0.000001", completion: "0.000006", request: "0" },
    free: false,
    recommended: true,
    zeroDataRetentionSupported: true,
  },
  {
    id: "openai/gpt-5.5",
    canonicalSlug: "openai/gpt-5.5",
    name: "GPT-5.5",
    created: 1810000000,
    description: "High capability OpenRouter simulator model.",
    contextLength: 1050000,
    maxCompletionTokens: 128000,
    inputModalities: ["text", "image", "audio", "file"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.00003", completion: "0.00018", request: "0" },
    free: false,
    recommended: true,
    zeroDataRetentionSupported: false,
  },
  {
    id: "google/gemma-3n-e2b-it:free",
    canonicalSlug: "google/gemma-3n-e2b-it",
    name: "Gemma 3n E2B Free",
    created: 1790000000,
    description: "Free OpenRouter model with tool support.",
    contextLength: 32000,
    maxCompletionTokens: 4096,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "0", completion: "0", request: "0" },
    free: true,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "anthropic/claude-sonnet-4",
    canonicalSlug: "anthropic/claude-sonnet-4",
    name: "Claude Sonnet 4",
    created: 1785000000,
    description: "Broad OpenRouter catalog entry for simulator testing.",
    contextLength: 200000,
    maxCompletionTokens: 64000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.000003", completion: "0.000015", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "meta-llama/llama-4-maverick",
    canonicalSlug: "meta-llama/llama-4-maverick",
    name: "Llama 4 Maverick",
    created: 1770000000,
    description: "Additional non-curated model for settings browser checks.",
    contextLength: 1000000,
    maxCompletionTokens: 32000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["temperature"],
    pricing: { prompt: "0.000001", completion: "0.000003", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  // Keep Settings -> Models vertically scrollable in the simulator. The
  // stability harness needs a real catalog-sized list to detect reset-induced
  // loss of the nested list position.
  ...Array.from({ length: 32 }, (_, index) => ({
    id: `simulator/catalog-${index + 1}`,
    canonicalSlug: `simulator/catalog-${index + 1}`,
    name: `Simulator Catalog ${index + 1}`,
    created: 1760000000 - index,
    description: "Catalog-sized simulator entry for scroll stability coverage.",
    contextLength: 128000,
    maxCompletionTokens: 16000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "0.000001", completion: "0.000003", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  })),
  {
    id: "openai/gpt-6-astra",
    canonicalSlug: "openai/gpt-6-astra",
    name: "GPT-6 Astra",
    created: 1820000000,
    description: "Newest simulator GPT family, top tier.",
    contextLength: 1000000,
    maxCompletionTokens: 128000,
    inputModalities: ["text", "image", "file"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.00002", completion: "0.0001", request: "0" },
    free: false,
    recommended: true,
    zeroDataRetentionSupported: false,
  },
  {
    id: "openai/gpt-6-astra-pro",
    canonicalSlug: "openai/gpt-6-astra-pro",
    name: "GPT-6 Astra Pro",
    created: 1820000000,
    description: "Stacked Pro variant of the newest simulator GPT tier.",
    contextLength: 1000000,
    maxCompletionTokens: 128000,
    inputModalities: ["text", "image", "file"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.00006", completion: "0.0003", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "openai/gpt-5.6-terra",
    canonicalSlug: "openai/gpt-5.6-terra",
    name: "GPT-5.6 Terra",
    created: 1800000000,
    description: "Mid tier of the GPT-5.6 simulator family.",
    contextLength: 400000,
    maxCompletionTokens: 32000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.000004", completion: "0.00002", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: true,
  },
  {
    id: "openai/gpt-5.5-pro-2026-04-23",
    canonicalSlug: "openai/gpt-5.5-pro-2026-04-23",
    name: "GPT-5.5 Pro (2026-04-23)",
    created: 1810000000,
    description: "Dated snapshot; folds into GPT-5.5 Pro in the picker.",
    contextLength: 1050000,
    maxCompletionTokens: 128000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.00006", completion: "0.00036", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "anthropic/claude-opus-5",
    canonicalSlug: "anthropic/claude-opus-5",
    name: "Claude Opus 5",
    created: 1815000000,
    description: "Newest simulator Claude family.",
    contextLength: 1000000,
    maxCompletionTokens: 64000,
    inputModalities: ["text", "image", "file"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.000015", completion: "0.000075", request: "0" },
    free: false,
    recommended: true,
    zeroDataRetentionSupported: false,
  },
  {
    id: "anthropic/claude-haiku-4.5",
    canonicalSlug: "anthropic/claude-haiku-4.5",
    name: "Claude Haiku 4.5",
    created: 1795000000,
    description: "Small tier of the Claude 4.5 simulator family.",
    contextLength: 200000,
    maxCompletionTokens: 32000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.000001", completion: "0.000005", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "deepseek/deepseek-v4",
    canonicalSlug: "deepseek/deepseek-v4",
    name: "DeepSeek V4",
    created: 1805000000,
    description: "Open-weights simulator model.",
    contextLength: 128000,
    maxCompletionTokens: 32000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.0000005", completion: "0.0000015", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
]

const simulatorGMModels = [
  {
    id: "gm/gpt-5.4-nano",
    canonicalSlug: "gpt-5.4-nano",
    name: "GPT-5.4 Nano",
    created: 1704067200,
    description: "GM frontier simulator model.",
    contextLength: 128000,
    maxCompletionTokens: 16000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "", completion: "", request: "" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "gm/moonshotai/Kimi-K2.6-TEE",
    canonicalSlug: "moonshotai/Kimi-K2.6-TEE",
    name: "Kimi K2.6",
    created: 1704067200,
    description: "GM confidential simulator model served through a TEE.",
    contextLength: 128000,
    maxCompletionTokens: 16000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "", completion: "", request: "" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: true,
  },
]

const simulatorNativeProviderModels = {
  openai: [
    {
      id: "openai/gpt-5.6-luna",
      canonicalSlug: "gpt-5.6-luna",
      name: "GPT-5.6 Luna",
      created: 1800000000,
      description: "OpenAI simulator model available through BYOK.",
      contextLength: 128000,
      maxCompletionTokens: 32000,
      inputModalities: ["text", "image", "file"],
      outputModalities: ["text"],
      supportedParameters: ["tools", "reasoning"],
      pricing: { prompt: "", completion: "", request: "" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    },
  ],
  anthropic: [
    {
      id: "anthropic/claude-sonnet-4.6",
      canonicalSlug: "claude-sonnet-4.6",
      name: "Claude Sonnet 4.6",
      created: 1800000000,
      description: "Anthropic simulator model available through BYOK.",
      contextLength: 200000,
      maxCompletionTokens: 32000,
      inputModalities: ["text", "image", "file"],
      outputModalities: ["text"],
      supportedParameters: ["tools", "reasoning"],
      pricing: { prompt: "", completion: "", request: "" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    },
  ],
  chutes: [
    {
      id: "chutes/Qwen/Qwen3-32B-TEE",
      canonicalSlug: "Qwen/Qwen3-32B-TEE",
      name: "Qwen3 32B",
      created: 1800000000,
      description: "Chutes simulator model available through BYOK.",
      contextLength: 128000,
      maxCompletionTokens: 32000,
      inputModalities: ["text"],
      outputModalities: ["text"],
      supportedParameters: ["tools"],
      pricing: { prompt: "", completion: "", request: "" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    },
  ],
  engy: [
    {
      id: "engy/glm-5.2",
      canonicalSlug: "glm-5.2",
      name: "GLM 5.2",
      created: 1800000000,
      description:
        "Engy simulator model available through Ditto billing or BYOK.",
      contextLength: 208192,
      maxCompletionTokens: 32000,
      inputModalities: ["text"],
      outputModalities: ["text"],
      supportedParameters: ["tools", "reasoning_effort"],
      pricing: { prompt: "0.00000068", completion: "0.0000015", request: "" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    },
    {
      id: "engy/qwen3.8-27b",
      canonicalSlug: "qwen3.8-27b",
      name: "Qwen3.8 27B",
      created: 1800000000,
      description: "Engy vision-capable simulator model.",
      contextLength: 1000000,
      maxCompletionTokens: 32000,
      inputModalities: ["text", "image"],
      outputModalities: ["text"],
      supportedParameters: ["tools", "reasoning_effort"],
      pricing: { prompt: "0.000000045", completion: "0.00000032", request: "" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    },
  ],
  "google-ai": [
    {
      id: "google-ai/gemini-2.5-flash",
      canonicalSlug: "gemini-2.5-flash",
      name: "Gemini 2.5 Flash",
      created: 1800000000,
      description: "Google AI Studio simulator model available through BYOK.",
      contextLength: 1048576,
      maxCompletionTokens: 65536,
      inputModalities: ["text", "image", "file"],
      outputModalities: ["text"],
      supportedParameters: ["tools", "reasoning_effort"],
      pricing: { prompt: "", completion: "", request: "" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    },
  ],
}

const simulatorMainModel = {
  name: simulatorUser.preferences.preferredModels.mainModel,
  openrouterName: "openai/gpt-5.6-luna",
  displayName: "GPT-5.6 Luna",
  description: "Cost-effective frontier simulator model for local UI checks.",
  version: "simulator",
  provider: "openai",
  modelFamily: "gpt-5.6",
  modelFamilyDisplayName: "GPT-5.6",
  modelFlavor: "Luna",
  speedLevel: 8,
  intelligenceLevel: 7,
  creativityLevel: 6,
  staminaLevel: 7,
  characterClass: "Balanced",
  personality: "Responsive",
  specialAbility: "Local simulator responses",
  strengths: "Quick UI feedback",
  weaknesses: "Fixture data only",
  avatarStyle: "paper",
  minimumTier: 0,
  supportsTools: true,
  isDateTagged: false,
  attachableImageCount: 4,
  attachableAudioFiles: 0,
  costPerMillionInputTokens: 0,
  costPerMillionOutputTokens: 0,
  maxReasoningLevel: 3,
  zeroDataRetentionSupported: true,
}

// ---------------------------------------------------------------------------
// Model index fixtures (CONTRACT R2.1). A deterministic table keyed by the
// canonical id every fixture row resolves to; the same shape the backend
// `pkg/services/modelindex` attaches as `index` on every catalog model.
// ---------------------------------------------------------------------------

type SimulatorIndexSeed = {
  vendor: string
  line: string
  generation: string
  familyLabel: string
  tier?: string
  tierLabel?: string
  tierRank?: number
  variants?: string[]
  size?: string
  openWeights?: boolean
  displayName: string
}

const SIMULATOR_INDEX_SEEDS: Record<string, SimulatorIndexSeed> = {
  "openai/gpt-6-astra": {
    vendor: "openai",
    line: "GPT",
    generation: "6",
    familyLabel: "GPT-6",
    tier: "astra",
    tierLabel: "Astra",
    tierRank: 4,
    displayName: "GPT-6 Astra",
  },
  "openai/gpt-6-astra-pro": {
    vendor: "openai",
    line: "GPT",
    generation: "6",
    familyLabel: "GPT-6",
    tier: "astra",
    tierLabel: "Astra",
    tierRank: 4,
    variants: ["pro"],
    displayName: "GPT-6 Astra Pro",
  },
  "openai/gpt-5.6-luna": {
    vendor: "openai",
    line: "GPT",
    generation: "5.6",
    familyLabel: "GPT-5.6",
    tier: "luna",
    tierLabel: "Luna",
    tierRank: 1,
    displayName: "GPT-5.6 Luna",
  },
  "openai/gpt-5.6-terra": {
    vendor: "openai",
    line: "GPT",
    generation: "5.6",
    familyLabel: "GPT-5.6",
    tier: "terra",
    tierLabel: "Terra",
    tierRank: 2,
    displayName: "GPT-5.6 Terra",
  },
  "openai/gpt-5.5": {
    vendor: "openai",
    line: "GPT",
    generation: "5.5",
    familyLabel: "GPT-5.5",
    tierRank: 3,
    displayName: "GPT-5.5",
  },
  "openai/gpt-5.5-pro": {
    vendor: "openai",
    line: "GPT",
    generation: "5.5",
    familyLabel: "GPT-5.5",
    tier: "pro",
    tierLabel: "Pro",
    tierRank: 4,
    displayName: "GPT-5.5 Pro",
  },
  "openai/gpt-5.4-nano": {
    vendor: "openai",
    line: "GPT",
    generation: "5.4",
    familyLabel: "GPT-5.4",
    tier: "nano",
    tierLabel: "Nano",
    tierRank: 1,
    displayName: "GPT-5.4 Nano",
  },
  "anthropic/claude-opus-5": {
    vendor: "anthropic",
    line: "Claude",
    generation: "5",
    familyLabel: "Claude 5",
    tier: "opus",
    tierLabel: "Opus",
    tierRank: 3,
    displayName: "Claude Opus 5",
  },
  "anthropic/claude-sonnet-4.6": {
    vendor: "anthropic",
    line: "Claude",
    generation: "4.6",
    familyLabel: "Claude 4.6",
    tier: "sonnet",
    tierLabel: "Sonnet",
    tierRank: 2,
    displayName: "Claude Sonnet 4.6",
  },
  "anthropic/claude-haiku-4.5": {
    vendor: "anthropic",
    line: "Claude",
    generation: "4.5",
    familyLabel: "Claude 4.5",
    tier: "haiku",
    tierLabel: "Haiku",
    tierRank: 1,
    displayName: "Claude Haiku 4.5",
  },
  "anthropic/claude-sonnet-4": {
    vendor: "anthropic",
    line: "Claude",
    generation: "4",
    familyLabel: "Claude 4",
    tier: "sonnet",
    tierLabel: "Sonnet",
    tierRank: 2,
    displayName: "Claude Sonnet 4",
  },
  "google/gemini-3.1-flash-lite": {
    vendor: "google",
    line: "Gemini",
    generation: "3.1",
    familyLabel: "Gemini 3.1",
    tier: "flash-lite",
    tierLabel: "Flash Lite",
    tierRank: 1,
    displayName: "Gemini 3.1 Flash Lite",
  },
  "google/gemini-2.5-flash": {
    vendor: "google",
    line: "Gemini",
    generation: "2.5",
    familyLabel: "Gemini 2.5",
    tier: "flash",
    tierLabel: "Flash",
    tierRank: 2,
    displayName: "Gemini 2.5 Flash",
  },
  "google/gemma-3n-e2b-it": {
    vendor: "google",
    line: "Gemma",
    generation: "3n",
    familyLabel: "Gemma 3n",
    size: "e2b",
    variants: ["instruct"],
    openWeights: true,
    displayName: "Gemma 3n E2B",
  },
  "deepseek/deepseek-v4": {
    vendor: "deepseek",
    line: "DeepSeek",
    generation: "v4",
    familyLabel: "DeepSeek V4",
    tierRank: 3,
    openWeights: true,
    displayName: "DeepSeek V4",
  },
  "moonshotai/kimi-k2.6": {
    vendor: "moonshotai",
    line: "Kimi",
    generation: "k2.6",
    familyLabel: "Kimi K2.6",
    tierRank: 3,
    openWeights: true,
    displayName: "Kimi K2.6",
  },
  "z-ai/glm-5.2": {
    vendor: "z-ai",
    line: "GLM",
    generation: "5.2",
    familyLabel: "GLM 5.2",
    tierRank: 3,
    openWeights: true,
    displayName: "GLM 5.2",
  },
  "qwen/qwen3-32b": {
    vendor: "qwen",
    line: "Qwen",
    generation: "3",
    familyLabel: "Qwen3",
    size: "32b",
    openWeights: true,
    displayName: "Qwen3 32B",
  },
  "qwen/qwen3.8-27b": {
    vendor: "qwen",
    line: "Qwen",
    generation: "3.8",
    familyLabel: "Qwen3.8",
    size: "27b",
    openWeights: true,
    displayName: "Qwen3.8 27B",
  },
  "meta/llama-4-maverick": {
    vendor: "meta",
    line: "Llama",
    generation: "4",
    familyLabel: "Llama 4",
    tier: "maverick",
    tierLabel: "Maverick",
    tierRank: 2,
    openWeights: true,
    displayName: "Llama 4 Maverick",
  },
}

/** Provider-prefixed / dated / TEE ids -> canonical id (mirrors the backend). */
const SIMULATOR_INDEX_ALIASES: Record<string, string> = {
  "gm/gpt-5.4-nano": "openai/gpt-5.4-nano",
  "gm/moonshotai/Kimi-K2.6-TEE": "moonshotai/kimi-k2.6",
  "chutes/Qwen/Qwen3-32B-TEE": "qwen/qwen3-32b",
  "engy/glm-5.2": "z-ai/glm-5.2",
  "engy/qwen3.8-27b": "qwen/qwen3.8-27b",
  "google-ai/gemini-2.5-flash": "google/gemini-2.5-flash",
  "google/gemma-3n-e2b-it:free": "google/gemma-3n-e2b-it",
  "meta-llama/llama-4-maverick": "meta/llama-4-maverick",
  "openai/gpt-5.5-pro-2026-04-23": "openai/gpt-5.5-pro",
}

function simulatorCanonicalId(id: string) {
  return SIMULATOR_INDEX_ALIASES[id] ?? id.toLowerCase()
}

function simulatorModelIndex(id: string) {
  const canonicalId = simulatorCanonicalId(id)
  const seed = SIMULATOR_INDEX_SEEDS[canonicalId]
  if (!seed) return undefined
  const snapshot = /(\d{4}-\d{2}-\d{2})$/.exec(id)?.[1] ?? ""
  return {
    canonicalId,
    vendor: seed.vendor,
    line: seed.line,
    familyKey: `${seed.vendor}/${seed.line.toLowerCase()}-${seed.generation}`,
    familyLabel: seed.familyLabel,
    generation: seed.generation,
    tier: seed.tier ?? "",
    tierLabel: seed.tierLabel ?? "",
    tierRank: seed.tierRank ?? 0,
    variants: seed.variants ?? [],
    size: seed.size ?? "",
    snapshot,
    confidential: /-tee$/i.test(id),
    openWeights: seed.openWeights ?? false,
    displayName: seed.displayName,
  }
}

function withSimulatorIndex<T extends { id?: string; name?: string }>(
  model: T
): T & { index?: ReturnType<typeof simulatorModelIndex> } {
  const id = model.id ?? model.name ?? ""
  const index = simulatorModelIndex(id)
  return index ? { ...model, index } : model
}

type SimulatorIndexTreeModel = {
  canonicalId: string
  displayName: string
  tier: string
  tierLabel: string
  tierRank: number
  variants: string[]
  size: string
  confidential: boolean
  releaseTimestamp: number | null
  providers: Array<{ provider: string; id: string }>
}

type SimulatorIndexTreeFamily = {
  familyKey: string
  familyLabel: string
  generation: string
  latestRelease: number | null
  models: Map<string, SimulatorIndexTreeModel>
}

type SimulatorIndexTreeLine = {
  line: string
  vendor: string
  openWeights: boolean
  latestRelease: number | null
  families: Map<string, SimulatorIndexTreeFamily>
}

/** `GET /api/v5/models/index`: lines -> families -> canonical models. */
function simulatorModelIndexTree() {
  const rows: Array<{ id: string; created: number; provider: string }> = [
    ...simulatorOpenRouterModels.map((model) => ({
      id: model.id,
      created: model.created,
      provider: "openrouter",
    })),
    ...simulatorGMModels.map((model) => ({
      id: model.id,
      created: model.created,
      provider: "gm",
    })),
    ...Object.entries(simulatorNativeProviderModels).flatMap(
      ([provider, models]) =>
        models.map((model) => ({
          id: model.id,
          created: model.created,
          provider,
        }))
    ),
    {
      id: "google/gemini-3.1-flash-lite",
      created: 1812000000,
      provider: "openrouter",
    },
  ]
  const lines = new Map<string, SimulatorIndexTreeLine>()
  for (const row of rows) {
    const index = simulatorModelIndex(row.id)
    if (!index) continue
    const line = lines.get(index.line) ?? {
      line: index.line,
      vendor: index.vendor,
      openWeights: index.openWeights,
      latestRelease: null,
      families: new Map(),
    }
    lines.set(index.line, line)
    line.latestRelease = Math.max(line.latestRelease ?? 0, row.created)
    const family = line.families.get(index.familyKey) ?? {
      familyKey: index.familyKey,
      familyLabel: index.familyLabel,
      generation: index.generation,
      latestRelease: null,
      models: new Map(),
    }
    line.families.set(index.familyKey, family)
    family.latestRelease = Math.max(family.latestRelease ?? 0, row.created)
    const model = family.models.get(index.canonicalId) ?? {
      canonicalId: index.canonicalId,
      displayName: index.displayName,
      tier: index.tier,
      tierLabel: index.tierLabel,
      tierRank: index.tierRank,
      variants: index.variants,
      size: index.size,
      confidential: false,
      releaseTimestamp: null,
      providers: [],
    }
    family.models.set(index.canonicalId, model)
    model.confidential = model.confidential || index.confidential
    model.releaseTimestamp = Math.max(model.releaseTimestamp ?? 0, row.created)
    model.providers.push({ provider: row.provider, id: row.id })
  }
  const pinned = ["GPT", "Claude", "Gemini"]
  const pinRank = (line: string) => {
    const rank = pinned.indexOf(line)
    return rank === -1 ? pinned.length : rank
  }
  return {
    lines: [...lines.values()]
      .sort(
        (a, b) =>
          pinRank(a.line) - pinRank(b.line) ||
          (b.latestRelease ?? 0) - (a.latestRelease ?? 0)
      )
      .map((line) => ({
        ...line,
        families: [...line.families.values()]
          .sort((a, b) => (b.latestRelease ?? 0) - (a.latestRelease ?? 0))
          .map((family) => ({
            ...family,
            models: [...family.models.values()].sort(
              (a, b) =>
                b.tierRank - a.tierRank || a.variants.length - b.variants.length
            ),
          })),
      })),
  }
}

const simulatorPassportVendors = [
  { id: "paste", label: "Paste into any LLM" },
  { id: "chatgpt", label: "ChatGPT export (.zip)" },
  { id: "claude", label: "Claude export (.zip)" },
  { id: "gemini", label: "Gemini (Google Takeout)" },
  { id: "perplexity", label: "Perplexity (threads .json)" },
  { id: "ditto", label: "Ditto passport" },
  { id: "obsidian", label: "Obsidian vault (folder)" },
  { id: "joplin", label: "Joplin (.jex or folder)" },
  { id: "markdown", label: "Markdown / notes (.zip)" },
  { id: "google_keep", label: "Google Keep (Google Takeout)" },
  { id: "apple_notes", label: "Apple Notes (folder)" },
]

const requestPathFor = (url: string | ((userId: string) => string)) => {
  const rawURL = typeof url === "function" ? url(SIMULATOR_USER_ID) : url
  if (rawURL.startsWith("http")) {
    return new URL(rawURL).pathname + new URL(rawURL).search
  }
  return rawURL
}

const getArtifactIdFromPath = (path: string) => {
  const match = path.match(/^\/api\/v5\/agents\/[^/]+\/artifacts\/([^/?]+)/)
  return match ? decodeURIComponent(match[1]) : ""
}

const handlePattern = /^[a-zA-Z0-9_]{3,20}$/

const reservedSimulatorHandles = new Set([
  "admin",
  "api",
  "ditto",
  "help",
  "share",
  "support",
])

const getSimulatorShareKey = (agentId: string, artifactId: string) =>
  `${agentId}:${artifactId}`

const getSimulatorShareId = (artifactId: string) =>
  `sim-${artifactId.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")}`

const canPublishSimulatorArtifact = (artifact: SimulatorArtifact) =>
  artifact.artifactType === "markdown" ||
  artifact.contentType.startsWith("image/")

const makeUnpublishedSimulatorShare = (
  agentId: string,
  artifact: SimulatorArtifact
): SimulatorArtifactShare => ({
  artifactId: artifact.id,
  agentId,
  shareId: "",
  published: false,
  visibility: "",
  publicUrl: "",
  username: simulatorUser.username,
  title: artifact.title,
  contentType: artifact.contentType,
  createdAt: "",
  updatedAt: "",
})

const makePublishedSimulatorShare = (
  agentId: string,
  artifact: SimulatorArtifact,
  existing?: SimulatorArtifactShare,
  visibility = "public"
): SimulatorArtifactShare => {
  const now = new Date().toISOString()
  const shareId = existing?.shareId || getSimulatorShareId(artifact.id)
  return {
    artifactId: artifact.id,
    agentId,
    shareId,
    published: true,
    visibility,
    publicUrl: `https://share.heyditto.ai/s/${shareId}`,
    username: simulatorUser.username,
    title: artifact.title,
    contentType: artifact.contentType,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  }
}

const getSourcePairIdFromPath = (path: string) => {
  const match = path.match(/^\/api\/v5\/memories\/([^?]+)/)
  return match ? decodeURIComponent(match[1]) : ""
}

const simulatorMemoryForSourcePairID = (sourcePairID: string) => ({
  id: sourcePairID,
  timestamp: simulatorTimestamp,
  input: [
    {
      type: "text",
      content: "Draft the Drive access rollout memo from the launch notes.",
    },
  ],
  output: [
    {
      type: "text",
      content:
        "I created the rollout memo and attached it to the Founder Ops thread so the team can reuse it in the investor update.",
    },
  ],
})

const simulatorTopSubjectMemories = [
  makeSimulatorMemory(
    "sim-memory-graph-1",
    "What should we do before requesting restricted Drive scopes?",
    "Collect launch-partner evidence first: selected-file workflows, retention controls, deletion behavior, and the exact product moments where folder-wide search becomes necessary."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-2",
    "Create a one-page investor note about Ditto's memory layer.",
    "I drafted a concise memo around capture, connect, recall, and share, with the Drive rollout framed as the next trust milestone."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-3",
    "Summarize the latest backend capacity report.",
    "The active backend is healthy. The remaining noise comes from passive blue/green slots that are intentionally offline during deploy rotation."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-4",
    "Turn the partner calls into a launch checklist.",
    "I grouped the work by owner, proof point, blocker, and follow-up date so the launch review can stay operational."
  ),
]

const simulatorTopSubjectDetails = {
  "sim-memory-graph-1": {
    id: "sim-memory-graph-1",
    firestorePairId: "sim-memory-graph-1",
    title: "Drive scope decision",
    description: "Restricted-scope rollout planning.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-artifacts",
        subjectText: "Drive Access",
        description: "Workspace import and scope planning.",
        pairCount: 6,
        isKeySubject: true,
      },
      {
        id: "sim-subject-mobile",
        subjectText: "Compliance",
        description: "Verification and CASA readiness.",
        pairCount: 4,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-2": {
    id: "sim-memory-graph-2",
    firestorePairId: "sim-memory-graph-2",
    title: "Investor one-pager",
    description: "Public-facing Ditto positioning.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-artifacts",
        subjectText: "Artifacts",
        description: "Published docs and reusable files.",
        pairCount: 6,
        isKeySubject: true,
      },
      {
        id: "sim-subject-writing",
        subjectText: "Fundraising",
        description: "Investor notes and updates.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-3": {
    id: "sim-memory-graph-3",
    firestorePairId: "sim-memory-graph-3",
    title: "Backend capacity",
    description: "Healthcheck and deploy readiness.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-ops",
        subjectText: "Operations",
        description: "Health reports and deploy notes.",
        pairCount: 5,
        isKeySubject: true,
      },
      {
        id: "sim-subject-qa",
        subjectText: "Infrastructure",
        description: "Backend capacity and routing.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-4": {
    id: "sim-memory-graph-4",
    firestorePairId: "sim-memory-graph-4",
    title: "Launch checklist",
    description: "Partner onboarding follow-ups.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-launch",
        subjectText: "Launch",
        description: "Partner review and next actions.",
        pairCount: 4,
        isKeySubject: true,
      },
      {
        id: "sim-subject-qa",
        subjectText: "Artifacts",
        description: "Published docs and reusable files.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
}

const simulatorTopSubjects = [
  {
    id: "sim-subject-top",
    title: "Top Subjects",
    pairCount: 18,
    description: "Simulator graph root subject.",
  },
  {
    id: "sim-subject-artifacts",
    title: "Drive Access",
    pairCount: 6,
    description: "Workspace import and scope planning.",
  },
  {
    id: "sim-subject-ops",
    title: "Operations",
    pairCount: 5,
    description: "Health reports and deploy notes.",
  },
  {
    id: "sim-subject-launch",
    title: "Launch",
    pairCount: 4,
    description: "Partner review and next actions.",
  },
]

// Whole-graph insight report served by GET /insights/latest and an unscoped
// POST /insights/generate.
const simulatorInsightReport = {
  id: "sim-insight-1",
  kind: "periodic",
  title: "Your memory map is taking shape",
  summary:
    "Most of your memories cluster around Drive access rollout and operations, with launch planning bridging the two.",
  highlights: {
    stats: {
      memories: 33,
      subjects: simulatorTopSubjects.length,
      sources: 2,
      mergedSubjects: 2,
      mergedConcepts: 4,
    },
    themes: [
      {
        label: "Drive access rollout",
        blurb: "Scope planning and staged import work.",
        subjectIds: ["sim-subject-artifacts", "sim-subject-ops"],
        subjectTexts: ["Drive Access", "Operations"],
        pairCount: 11,
      },
    ],
    bridges: [
      {
        subjectId: "sim-subject-launch",
        subject: "Launch",
        sources: ["Ditto", "ChatGPT"],
        pairCount: 4,
        blurb: "Launch planning shows up across both your tools.",
      },
    ],
    sourceMix: [
      { source: "Ditto", pairs: 20 },
      { source: "ChatGPT", pairs: 13 },
    ],
    timeline: [
      { month: "2026-04", pairs: 12 },
      { month: "2026-05", pairs: 21 },
    ],
  },
  citations: [],
  createdAt: simulatorTimestamp,
}

// A scoped report (time window + topic group) returned by a scoped
// POST /insights/generate and surfaced in the history list.
const simulatorScopedInsightReport = {
  id: "sim-insight-2",
  kind: "timeframe",
  title: "Your memories, early 2026",
  summary:
    "In this window, your notes centered on the Drive access rollout, with a few launch-planning threads.",
  scope: {
    start: "2026-01-01T00:00:00Z",
    end: "2026-04-01T00:00:00Z",
    label: "Q1 2026",
  },
  highlights: {
    stats: {
      memories: 12,
      subjects: 4,
      sources: 1,
      mergedSubjects: 0,
      mergedConcepts: 1,
    },
    themes: [
      {
        label: "Drive access rollout",
        blurb: "Early scope planning.",
        subjectIds: ["sim-subject-artifacts"],
        subjectTexts: ["Drive Access"],
        pairCount: 6,
      },
    ],
    bridges: [],
    sourceMix: [{ source: "Ditto", pairs: 12 }],
    timeline: [
      { month: "2026-01", pairs: 3 },
      { month: "2026-02", pairs: 4 },
      { month: "2026-03", pairs: 5 },
    ],
  },
  citations: [],
  createdAt: simulatorTimestamp,
}

const simulatorStoreApps = [
  {
    appId: "sim-research-assistant",
    name: "Research Assistant",
    tagline: "Keep research organized across projects.",
    description: "A simulator app with an isolated research workspace.",
    iconUrl: "",
    approvedAt: simulatorTimestamp,
  },
  {
    appId: "sim-project-planner",
    name: "Project Planner",
    tagline: "Turn project context into clear next steps.",
    description: "A simulator app with an isolated planning workspace.",
    iconUrl: "",
    approvedAt: simulatorTimestamp,
  },
]

type SimulatorCrossAppGrant = {
  id: number
  granteeAppID: string
  granterAppID: string
  allowAll: boolean
  scope: string
  status: string
  grantedAt: string
  revokedAt: string | null
}

let simulatorCrossAppGrantCounter = 0
let simulatorCrossAppGrants: SimulatorCrossAppGrant[] = []

const handleSimulatorRequest = (
  path: string,
  options: FetchDittoAPIOptions
): SimulatorResponse => {
  const method = options.method ?? "GET"

  // Injected failure scenarios win over everything — including endpoints that
  // would otherwise fall through to the network — so a test has total control
  // over what any endpoint returns. See simulatorOverrides.ts.
  const override = matchSimulatorOverride(path, method)
  if (override) {
    return {
      handled: true,
      status: override.status,
      body: override.body,
      delayMs: override.delayMs,
    }
  }

  // --- Agent chat realtime (chatSocket.ts) ---
  // The simulator websocket client is a local stub, but the ticket mint and
  // REST fallbacks still need routes so nothing falls through to the network.
  if (
    method === "POST" &&
    /\/api\/v5\/agents\/chat\/ws-session(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { ticket: "simulator-ws-ticket", expiresAt: simulatorTimestamp },
    }
  }
  if (
    method === "GET" &&
    /\/api\/v5\/agents\/chat\/queue-summary(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { items: [] } }
  }
  // Thread compaction history (useThreadCompactions). Empty by default so the
  // scroll and stability harnesses see the same feed as before; inject a frame
  // with window.__dittoSimulator.emitChatFrame({type:"compaction.status", ...})
  // to exercise the live indicator, marker and dialog.
  {
    const historyMatch = path.match(
      /\/api\/v5\/threads\/([^/?]+)\/compactions(?:\?|$)/
    )
    if (method === "GET" && historyMatch) {
      return {
        handled: true,
        status: 200,
        body: { threadID: decodeURIComponent(historyMatch[1]), items: [] },
      }
    }
    const compactionMatch = path.match(
      /\/api\/v5\/threads\/([^/?]+)\/compaction(?:\?|$)/
    )
    if (method === "GET" && compactionMatch) {
      return {
        handled: true,
        status: 200,
        body: {
          threadID: decodeURIComponent(compactionMatch[1]),
          status: "idle",
          rawBufferCount: 0,
          triggerThreshold: 12,
          keepCount: 5,
          lastCompactedAt: null,
          compactedState: null,
        },
      }
    }
  }
  if (
    method === "GET" &&
    /\/api\/v5\/artifact-folder-suggestions(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { suggestions: [] } }
  }
  if (
    method === "GET" &&
    /\/api\/v2\/users\/[^/?]+\/automation-by-key\/[^/?]+(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 404,
      body: { error: "automation not found" },
    }
  }
  if (
    method === "GET" &&
    /\/api\/v2\/users\/[^/?]+\/recipe-by-key\/[^/?]+(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 404,
      body: { error: "workflow not found" },
    }
  }
  if (
    method === "POST" &&
    /\/api\/v5\/agents\/[^/?]+\/chat\/messages\/claim(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 404,
      body: { error: "no queued messages" },
    }
  }
  const chatSteerMatch = path.match(
    /\/api\/v5\/agents\/([^/?]+)\/chat\/messages\/steer(?:\?|$)/
  )
  if (method === "POST" && chatSteerMatch) {
    const body = (options.body ?? {}) as { messageID?: string }
    const messageID = body.messageID || "sim-chat-message-1"
    return {
      handled: true,
      status: 200,
      body: {
        type: "message",
        id: messageID,
        messageID,
        agentID: decodeURIComponent(chatSteerMatch[1]),
        role: "user",
        status: "running",
        content: "",
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }
  const chatMessagesMatch = path.match(
    /\/api\/v5\/agents\/([^/?]+)\/chat\/messages(?:\?|$)/
  )
  if (method === "GET" && chatMessagesMatch) {
    return { handled: true, status: 200, body: { items: [] } }
  }
  if (method === "POST" && chatMessagesMatch) {
    const body = (options.body ?? {}) as {
      clientMessageID?: string
      content?: string
      metadata?: Record<string, unknown>
    }
    const messageID = body.clientMessageID || "sim-chat-message-1"
    return {
      handled: true,
      status: 200,
      body: {
        type: "message",
        id: messageID,
        messageID,
        clientMessageID: body.clientMessageID ?? "",
        agentID: decodeURIComponent(chatMessagesMatch[1]),
        role: "user",
        status: "queued",
        content: body.content ?? "",
        metadata: body.metadata,
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }
  const chatMessageDetailMatch = path.match(
    /\/api\/v5\/agents\/([^/?]+)\/chat\/messages\/([^/?]+)(?:\?|$)/
  )
  if (method === "PATCH" && chatMessageDetailMatch) {
    const body = (options.body ?? {}) as {
      content?: string
      status?: string
      metadata?: Record<string, unknown>
    }
    const messageID = decodeURIComponent(chatMessageDetailMatch[2])
    return {
      handled: true,
      status: 200,
      body: {
        type: "message",
        id: messageID,
        messageID,
        agentID: decodeURIComponent(chatMessageDetailMatch[1]),
        role: "user",
        status: body.status ?? "queued",
        content: body.content ?? "",
        metadata: body.metadata,
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }

  // --- Agent composer drafts (usePromptStorage) ---
  // Per-agent draft storage: GET returns an empty draft (nothing in progress in
  // the simulator); PATCH/DELETE ack with no content. Keyed by agent id so a
  // switch re-fetches the right agent's draft.
  const agentDraftMatch = path.match(/\/api\/v5\/agents\/[^/?]+\/draft(?:\?|$)/)
  if (agentDraftMatch) {
    if (method === "PATCH" || method === "DELETE") {
      return { handled: true, status: 204 }
    }
    return { handled: true, status: 200, body: { prompt: "" } }
  }

  // --- Notifications (useNotifications red Files badge) ---
  // The shell reads the unread count on every render (MenuPanelContent), so
  // without these mocks each scenario makes an unmocked local request and the
  // stability harness fails. unread-count is matched before the bare list path.
  if (
    method === "GET" &&
    path.startsWith("/api/v5/notifications/unread-count")
  ) {
    return { handled: true, status: 200, body: { count: 0 } }
  }
  if (method === "POST" && path.startsWith("/api/v5/notifications/read-all")) {
    return { handled: true, status: 200, body: { ok: true } }
  }
  const notificationReadMatch = path.match(
    /\/api\/v5\/notifications\/([^/?]+)\/read(?:\?|$)/
  )
  if (method === "POST" && notificationReadMatch) {
    return {
      handled: true,
      status: 200,
      body: { id: decodeURIComponent(notificationReadMatch[1]), read: true },
    }
  }
  if (method === "GET" && path.startsWith("/api/v5/notifications")) {
    return { handled: true, status: 200, body: { items: [] } }
  }

  // --- Agent tasks (jobs + workflows) success scenario ---
  // Order matters: list/events patterns are checked before the bare-id detail
  // pattern so `/agent/jobs` and `/agent/jobs/{id}/events` aren't swallowed.
  if (method === "GET" && /\/agent\/jobs(?:\?|$)/.test(path)) {
    return { handled: true, status: 200, body: simulatorAgentJobList() }
  }
  const agentJobEventsMatch = path.match(
    /\/agent\/jobs\/([^/?]+)\/events(?:\?|$)/
  )
  if (method === "GET" && agentJobEventsMatch) {
    return {
      handled: true,
      status: 200,
      body: {
        events: simulatorAgentJobEvents(
          decodeURIComponent(agentJobEventsMatch[1])
        ),
      },
    }
  }
  const agentJobDetailMatch = path.match(/\/agent\/jobs\/([^/?]+)(?:\?|$)/)
  if (method === "GET" && agentJobDetailMatch) {
    const job = simulatorAgentJobById(
      decodeURIComponent(agentJobDetailMatch[1])
    )
    return job
      ? { handled: true, status: 200, body: job }
      : { handled: true, status: 404, body: { error: "job not found" } }
  }
  if (method === "GET" && /\/agent\/workflows(?:\?|$)/.test(path)) {
    return { handled: true, status: 200, body: simulatorAgentWorkflowList() }
  }
  const agentWorkflowDetailMatch = path.match(
    /\/agent\/workflows\/([^/?]+)(?:\?|$)/
  )
  if (method === "GET" && agentWorkflowDetailMatch) {
    const workflow = simulatorAgentWorkflowById(
      decodeURIComponent(agentWorkflowDetailMatch[1])
    )
    return workflow
      ? { handled: true, status: 200, body: workflow }
      : { handled: true, status: 404, body: { error: "workflow not found" } }
  }

  const modelDetailsMatch = path.match(
    /^\/api\/v5\/models\/prompt\?modelId=([^&]+)/
  )
  if (method === "GET" && modelDetailsMatch) {
    const modelId = decodeURIComponent(modelDetailsMatch[1])
    const openRouterModel = simulatorOpenRouterModels.find(
      (model) => model.id === modelId
    )
    // Models outside the OpenRouter fixture (prompt-catalog / gm rows) get a
    // slug-derived name so the composer chip never falls back to the main
    // model's label after the picker selects them.
    const fallbackName =
      modelId === simulatorMainModel.name
        ? simulatorMainModel.displayName
        : (modelId.split("/").pop() ?? modelId)
            .replace(/:free$/, "")
            .split(/[-_]/)
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join(" ")
    return {
      handled: true,
      status: 200,
      body: {
        ...simulatorMainModel,
        name: modelId,
        openrouterName: modelId.includes("/") ? modelId : undefined,
        displayName: openRouterModel?.name ?? fallbackName,
        description:
          openRouterModel?.description ??
          (modelId === simulatorMainModel.name
            ? simulatorMainModel.description
            : `Simulator fixture for ${modelId}.`),
        provider: modelId.includes("/")
          ? modelId.split("/")[0]
          : simulatorMainModel.provider,
        modelFamilyDisplayName:
          openRouterModel?.name ??
          (modelId === simulatorMainModel.name
            ? simulatorMainModel.modelFamilyDisplayName
            : fallbackName),
        modelFlavor: openRouterModel?.free ? "Free" : "Mini",
        minimumTier: modelId.includes("/") ? 1 : simulatorMainModel.minimumTier,
        zeroDataRetentionSupported:
          openRouterModel?.zeroDataRetentionSupported ??
          simulatorMainModel.zeroDataRetentionSupported,
        attachableImageCount: openRouterModel
          ? openRouterModel.inputModalities.includes("image")
            ? 5
            : 0
          : simulatorMainModel.attachableImageCount,
        attachableAudioFiles: openRouterModel
          ? openRouterModel.inputModalities.includes("audio")
            ? 5
            : 0
          : simulatorMainModel.attachableAudioFiles,
        contextLength: openRouterModel?.contextLength,
      },
    }
  }

  if (method === "GET" && path.startsWith("/api/v5/models/prompt-catalog")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const includeLegacy = params.get("includeLegacy") === "true"
    const page = Number(params.get("page") || "1")
    const pageSize = Number(params.get("pageSize") || "50")
    const catalogModels = [
      simulatorMainModel,
      {
        ...simulatorMainModel,
        name: "google/gemini-3.1-flash-lite",
        openrouterName: "google/gemini-3.1-flash-lite",
        displayName: "Gemini 3.1 Lite",
        provider: "google",
        modelFamily: "gemini-3",
        modelFamilyDisplayName: "Gemini 3.1",
        modelFlavor: "Lite",
        speedLevel: 10,
        intelligenceLevel: 7,
        minimumTier: 0,
        zeroDataRetentionSupported: true,
      },
      {
        ...simulatorMainModel,
        name: "google/gemma-3n-e2b-it:free",
        openrouterName: "google/gemma-3n-e2b-it:free",
        displayName: "Gemma 3n E2B Free",
        provider: "google",
        modelFamily: "gemma",
        modelFamilyDisplayName: "Gemma",
        modelFlavor: "Free",
        speedLevel: 4,
        intelligenceLevel: 4,
        minimumTier: 1,
        costPerMillionInputTokens: 0,
        costPerMillionOutputTokens: 0,
        zeroDataRetentionSupported: false,
      },
    ]
    const models = catalogModels
    const offset = Math.max(page - 1, 0) * pageSize
    const pageModels = models.slice(offset, offset + pageSize)
    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels.map(withSimulatorIndex),
        page,
        nextPage: offset + pageSize < models.length ? page + 1 : 0,
        prevPage: page > 1 ? page - 1 : 0,
        pageSize,
        releaseWindowMonths: includeLegacy ? undefined : 12,
      },
    }
  }

  if (path === "/api/v4/models") {
    return {
      handled: true,
      status: 200,
      body: { families: [] },
    }
  }

  if (method === "GET" && path === "/api/v5/key-storage/providers") {
    return {
      handled: true,
      status: 200,
      body: { providers: simulatorKeyStorageProviders },
    }
  }

  if (method === "GET" && path.startsWith("/api/v5/models/openrouter")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = params.get("q")?.toLowerCase() ?? ""
    const includeLegacy = params.get("includeLegacy") === "true"
    const pricing = params.get("pricing")
    const zdrOnly = params.get("zdr") === "true"
    const inputModality = params.get("inputModality")
    const minContextLength = Number(params.get("minContextLength") || "0")
    const sort = params.get("sort") || "release_desc"
    const page = Number(params.get("page") || "1")
    const pageSize = Number(params.get("pageSize") || "50")
    const filteredModels = simulatorOpenRouterModels.filter((model) => {
      if (
        query &&
        !(
          model.id.toLowerCase().includes(query) ||
          model.name.toLowerCase().includes(query) ||
          model.description.toLowerCase().includes(query)
        )
      ) {
        return false
      }
      if (pricing === "free" && !model.free) return false
      if (pricing === "paid" && model.free) return false
      if (zdrOnly && !model.zeroDataRetentionSupported) return false
      if (inputModality && !model.inputModalities.includes(inputModality)) {
        return false
      }
      if (minContextLength > 0 && model.contextLength < minContextLength) {
        return false
      }
      return true
    })
    const models = [...filteredModels].sort((a, b) => {
      if (sort === "release_asc") return a.created - b.created
      return b.created - a.created
    })
    const offset = Math.max(page - 1, 0) * pageSize
    const pageModels = models.slice(offset, offset + pageSize)

    // Compute filter options dynamically from the full catalog
    const catalog = simulatorOpenRouterModels
    const providerCounts = new Map<string, number>()
    const modalityCounts = new Map<string, number>()
    const parameterCounts = new Map<string, number>()
    let recommendedCount = 0
    let imageCount = 0
    let audioCount = 0
    let freeCount = 0
    let reasoningCount = 0
    let zdrCount = 0

    for (const model of catalog) {
      const provider = model.id.split("/")[0] ?? "unknown"
      providerCounts.set(provider, (providerCounts.get(provider) ?? 0) + 1)

      for (const modality of model.inputModalities) {
        modalityCounts.set(modality, (modalityCounts.get(modality) ?? 0) + 1)
      }

      for (const param of model.supportedParameters) {
        parameterCounts.set(param, (parameterCounts.get(param) ?? 0) + 1)
      }

      if (model.recommended) recommendedCount++
      if (model.inputModalities.includes("image")) imageCount++
      if (model.inputModalities.includes("audio")) audioCount++
      if (model.free) freeCount++
      if (model.supportedParameters.includes("reasoning")) reasoningCount++
      if (model.zeroDataRetentionSupported) zdrCount++
    }

    const providerLabels: Record<string, string> = {
      openai: "OpenAI",
      google: "Google",
      anthropic: "Anthropic",
      meta: "Meta",
      "meta-llama": "Meta",
    }

    const providers = Array.from(providerCounts.entries()).map(
      ([id, count]) => ({
        id,
        label: providerLabels[id] ?? id,
        count,
      })
    )

    const modalityLabels: Record<string, string> = {
      text: "Text",
      image: "Image",
      audio: "Audio",
      file: "File",
    }

    const inputModalities = Array.from(modalityCounts.entries()).map(
      ([id, count]) => ({
        id,
        label: modalityLabels[id] ?? id,
        count,
      })
    )

    const parameterLabels: Record<string, string> = {
      tools: "Tools",
      reasoning: "Reasoning",
      temperature: "Temperature",
    }

    const supportedParameters = Array.from(parameterCounts.entries()).map(
      ([id, count]) => ({
        id,
        label: parameterLabels[id] ?? id,
        count,
      })
    )

    const flags = [
      { id: "recommended", label: "Ditto picks", count: recommendedCount },
      { id: "image", label: "Image input", count: imageCount },
      { id: "audio", label: "Audio input", count: audioCount },
      { id: "free", label: "Free", count: freeCount },
      { id: "reasoning", label: "Reasoning", count: reasoningCount },
      {
        id: "zero_data_retention",
        label: "Zero data retention",
        count: zdrCount,
      },
    ].filter((flag) => flag.count > 0)

    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels.map(withSimulatorIndex),
        recommendedModelIds: ["openai/gpt-5.6-luna"],
        filterOptions: {
          providers,
          inputModalities,
          supportedParameters,
          flags,
        },
        page,
        nextPage: offset + pageSize < models.length ? page + 1 : 0,
        prevPage: page > 1 ? page - 1 : 0,
        pageSize,
        releaseWindowMonths: includeLegacy ? undefined : 12,
      },
    }
  }

  if (method === "GET" && path.startsWith("/api/v5/models/gm")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = params.get("q")?.toLowerCase() ?? ""
    const page = Number(params.get("page") || "1")
    const pageSize = Number(params.get("pageSize") || "50")
    const zdrOnly = params.get("zdr") === "true"
    const filteredModels = simulatorGMModels.filter((model) => {
      if (
        query &&
        !(
          model.id.toLowerCase().includes(query) ||
          model.name.toLowerCase().includes(query) ||
          model.description.toLowerCase().includes(query)
        )
      ) {
        return false
      }
      if (zdrOnly && !model.zeroDataRetentionSupported) return false
      return true
    })
    const offset = (page - 1) * pageSize
    const pageModels = filteredModels.slice(offset, offset + pageSize)
    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels.map(withSimulatorIndex),
        recommendedModelIds: [],
        filterOptions: {
          providers: [{ id: "gm", label: "GM", count: filteredModels.length }],
          inputModalities: [
            { id: "text", label: "Text", count: filteredModels.length },
          ],
          supportedParameters: [
            { id: "tools", label: "Tools", count: filteredModels.length },
          ],
          flags: [
            {
              id: "zero_data_retention",
              label: "Zero data retention",
              count: filteredModels.filter(
                (model) => model.zeroDataRetentionSupported
              ).length,
            },
          ].filter((flag) => flag.count > 0),
        },
        page,
        nextPage: offset + pageSize < filteredModels.length ? page + 1 : 0,
        prevPage: page > 1 ? page - 1 : 0,
        pageSize,
      },
    }
  }

  const nativeProviderMatch = path.match(
    /^\/api\/v5\/models\/(openai|anthropic|chutes|engy|google-ai)(?:\?|$)/
  )
  if (method === "GET" && nativeProviderMatch) {
    const provider = nativeProviderMatch[1] as
      | "openai"
      | "anthropic"
      | "chutes"
      | "engy"
      | "google-ai"
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = params.get("q")?.toLowerCase() ?? ""
    const page = Number(params.get("page") || "1")
    const pageSize = Number(params.get("pageSize") || "50")
    const inputModality = params.get("inputModality")
    const filteredModels = simulatorNativeProviderModels[provider].filter(
      (model) => {
        if (
          query &&
          !(
            model.id.toLowerCase().includes(query) ||
            model.name.toLowerCase().includes(query) ||
            model.description.toLowerCase().includes(query)
          )
        ) {
          return false
        }
        if (inputModality && !model.inputModalities.includes(inputModality)) {
          return false
        }
        return true
      }
    )
    const offset = (page - 1) * pageSize
    const pageModels = filteredModels.slice(offset, offset + pageSize)
    const label =
      provider === "openai"
        ? "OpenAI"
        : provider === "anthropic"
          ? "Anthropic"
          : provider === "google-ai"
            ? "Google AI Studio"
            : provider === "engy"
              ? "Engy"
              : "Chutes"
    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels.map(withSimulatorIndex),
        recommendedModelIds: [],
        filterOptions: {
          providers: [{ id: provider, label, count: filteredModels.length }],
          inputModalities: [
            { id: "text", label: "Text", count: filteredModels.length },
            {
              id: "image",
              label: "Image",
              count: filteredModels.filter((model) =>
                model.inputModalities.includes("image")
              ).length,
            },
            {
              id: "file",
              label: "File",
              count: filteredModels.filter((model) =>
                model.inputModalities.includes("file")
              ).length,
            },
          ].filter((option) => option.count > 0),
          supportedParameters: [
            { id: "tools", label: "Tools", count: filteredModels.length },
          ],
          flags: [
            {
              id: "image",
              label: "Image input",
              count: filteredModels.filter((model) =>
                model.inputModalities.includes("image")
              ).length,
            },
            {
              id: "reasoning",
              label: "Reasoning",
              count: filteredModels.filter((model) =>
                model.supportedParameters.includes("reasoning")
              ).length,
            },
          ].filter((flag) => flag.count > 0),
        },
        page,
        nextPage: offset + pageSize < filteredModels.length ? page + 1 : 0,
        prevPage: page > 1 ? page - 1 : 0,
        pageSize,
      },
    }
  }

  if (method === "GET" && path === "/api/v5/models/index") {
    return { handled: true, status: 200, body: simulatorModelIndexTree() }
  }

  if (method === "GET" && path === "/api/v5/models/preferences") {
    return {
      handled: true,
      status: 200,
      body: {
        dittoPicks: [
          {
            modelId: "google/gemini-3.1-flash-lite",
            rank: 10,
            label: "Fast default",
            metadata: { reason: "Simulator pick" },
          },
          {
            modelId: "google/gemini-3.1-pro-preview-customtools",
            rank: 15,
            label: "Gemini frontier",
            metadata: { reason: "Simulator pick" },
          },
          {
            modelId: "openai/gpt-5.4-mini",
            rank: 20,
            label: "Balanced",
            metadata: { reason: "Simulator pick" },
          },
          {
            modelId: "openai/gpt-5.5",
            rank: 60,
            label: "Deep work",
            metadata: { reason: "Simulator pick" },
          },
        ],
        starredModelIds: ["google/gemma-3n-e2b-it:free"],
      },
    }
  }

  if (path === "/api/v5/models/fusion") {
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: simulatorFusionSelection,
      }
    }

    if (method === "PUT") {
      const selection =
        (options.body as { models?: unknown; enabled?: unknown } | undefined) ??
        {}
      simulatorFusionSelection = {
        models: Array.isArray(selection.models)
          ? selection.models
              .filter((model): model is string => typeof model === "string")
              .slice(0, 5)
          : [],
        enabled:
          typeof selection.enabled === "boolean" ? selection.enabled : false,
      }
      return {
        handled: true,
        status: 200,
        body: simulatorFusionSelection,
      }
    }

    return { handled: true, status: 405 }
  }

  if (
    (method === "PUT" || method === "DELETE") &&
    path.startsWith("/api/v5/models/stars")
  ) {
    const modelId =
      method === "DELETE"
        ? new URLSearchParams(path.split("?")[1] ?? "").get("modelId") || ""
        : ((options.body as { modelId?: string } | undefined)?.modelId ?? "")
    return {
      handled: true,
      status: 200,
      body: { modelId },
    }
  }

  // Memories-tab KG selector data source. Nested company fixtures keep the
  // picker hierarchy and graph-alias pending -> resolved transition testable.
  if (method === "GET" && path === "/api/v5/knowledge-graphs") {
    return {
      handled: true,
      status: 200,
      body: {
        knowledgeGraphs: [
          {
            alias: "main",
            kgID: "user_memories_simulator",
            isMain: true,
            isCompanyMain: false,
            appID: "",
            graphSlug: "",
            graphPath: "",
            mode: "personal",
            role: "owner",
            owned: true,
            canRead: true,
            canWrite: true,
          },
          {
            alias: "omniaura",
            kgID: "app_omniaura_simulator",
            isMain: false,
            isCompanyMain: true,
            appID: "omniaura",
            graphSlug: "",
            graphPath: "",
            mode: "company",
            role: "owner",
            owned: true,
            name: "Omni Aura graph",
            canRead: true,
            canWrite: true,
            companyID: "sim-company",
            companySlug: "omniaura",
            companyName: "Omni Aura",
          },
          {
            alias: "omniaura/ditto",
            kgID: "app_ditto_simulator",
            isMain: false,
            isCompanyMain: false,
            appID: "ditto",
            graphSlug: "ditto",
            graphPath: "ditto",
            mode: "company",
            role: "owner",
            owned: true,
            name: "ditto",
            canRead: true,
            canWrite: true,
            companyID: "sim-company",
            companySlug: "omniaura",
            companyName: "Omni Aura",
          },
          {
            alias: "omniaura/ditto/subnet",
            kgID: "app_subnet_simulator",
            isMain: false,
            isCompanyMain: false,
            appID: "subnet",
            graphSlug: "subnet",
            graphPath: "ditto/subnet",
            mode: "company",
            role: "owner",
            owned: true,
            name: "subnet",
            canRead: true,
            canWrite: true,
            companyID: "sim-company",
            companySlug: "omniaura",
            companyName: "Omni Aura",
          },
          {
            alias: "weather-app",
            kgID: "app_weather_simulator",
            isMain: false,
            appID: "weather-app",
            graphSlug: "",
            mode: "personal",
            role: "viewer",
            owned: false,
            name: "Weather app",
            canRead: true,
            canWrite: false,
          },
        ],
      },
    }
  }

  if (method === "GET" && path === "/api/v5/passport/vendors") {
    return {
      handled: true,
      status: 200,
      body: simulatorPassportVendors,
    }
  }

  // Group sharing fixture: a company-owned group with one external guest. This
  // keeps Settings -> Groups testable without Firebase or a staging backend.
  if (/^\/api\/v4\/users\/[^/]+\/kg\/sharing-settings/.test(path)) {
    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        publicSubscriptionsEnabled?: boolean
      }
      simulatorGraphPublic = body.publicSubscriptionsEnabled === true
    }
    return {
      handled: true,
      status: 200,
      body: {
        userId: SIMULATOR_USER_ID,
        publicSubscriptionsEnabled: simulatorGraphPublic,
        title: "Omni Aura graph",
        description: "",
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }
  if (/^\/api\/v4\/users\/[^/]+\/kg\/(friend-shares|subscribers)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: path.includes("subscribers")
        ? [
            {
              id: 71,
              subscriberUserId: "sim-subscriber",
              subscriberUsername: "atlas",
              subscriberFirstName: "Atlas",
              subscriberLastName: "Tester",
              createdAt: simulatorTimestamp,
              updatedAt: simulatorTimestamp,
            },
          ]
        : [
            {
              id: 61,
              ownerUserId: SIMULATOR_USER_ID,
              friendUserId: "sim-friend",
              friendUsername: "peyton",
              friendFirstName: "Peyton",
              friendLastName: "Tester",
              status: "active",
              createdAt: simulatorTimestamp,
              updatedAt: simulatorTimestamp,
            },
          ],
    }
  }
  if (/^\/api\/v4\/users\/[^/]+\/kg\/shared-with-me/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: [
        {
          id: 91,
          graphUserId: "sim-sharer",
          kgId: "shared_graph",
          graphUsername: "ariadne",
          graphFirstName: "Ariadne",
          graphLastName: "Tester",
          graphTitle: "Shared research",
          graphDescription: "Simulator invitation",
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
        },
      ],
    }
  }
  if (
    method === "GET" &&
    /^\/api\/v4\/users\/[^/]+\/kg\/subscriptions/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: [
        {
          id: 81,
          subscriberUserId: SIMULATOR_USER_ID,
          graphUserId: "sim-graph-owner",
          graphUsername: "minos",
          graphFirstName: "Minos",
          graphLastName: "Tester",
          graphTitle: "Research workspace",
          graphDescription: "Simulator subscription",
          graphEnabled: true,
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
        },
      ],
    }
  }
  if (path === "/api/v5/graphs/omniaura/shares") {
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: { shares: simulatorGraphShares },
      }
    }
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        userUid?: string
        userEmail?: string
        userUsername?: string
        role?: string
      }
      const existing = body.userUid
        ? simulatorGraphShares.find((share) => share.subjectId === body.userUid)
        : undefined
      const next = {
        id: existing?.id ?? `sim-guest-share-${simulatorGraphShareCounter++}`,
        subjectType: "user",
        subjectId: body.userUid ?? `sim-guest-${simulatorGraphShareCounter}`,
        role: body.role ?? "viewer",
        subjectEmail: body.userEmail ?? existing?.subjectEmail ?? "",
        subjectUsername: body.userUsername ?? existing?.subjectUsername ?? "",
        subjectName: existing?.subjectName ?? "Simulator guest",
      }
      simulatorGraphShares = [
        ...simulatorGraphShares.filter((share) => share.id !== next.id),
        next,
      ]
      return { handled: true, status: 200, body: next }
    }
  }
  if (method === "GET" && /^\/api\/v5\/graphs\/[^/]+\/shares$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { shares: simulatorGraphShares },
    }
  }
  const graphShareDelete = path.match(
    /^\/api\/v5\/graphs\/omniaura\/shares\/([^/?]+)$/
  )
  if (method === "DELETE" && graphShareDelete) {
    simulatorGraphShares = simulatorGraphShares.filter(
      (share) => share.id !== decodeURIComponent(graphShareDelete[1] ?? "")
    )
    return { handled: true, status: 204 }
  }

  // Workflows — enough scheduled rows to exercise the nested Settings scroller
  // and real TanStack reset behavior without a backend.
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/automations(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        automations: Array.from({ length: 18 }, (_, index) => ({
          id: `sim-workflow-${index + 1}`,
          userId: SIMULATOR_USER_ID,
          kgId: "",
          name: `Simulator workflow ${String(index + 1).padStart(2, "0")}`,
          description: `Stable scheduled workflow row ${index + 1}`,
          enabled: true,
          status: "active",
          triggerType: "cron",
          cronExpr: `${index % 60} 9 * * *`,
          timezone: "America/New_York",
          executionMode: "agentic",
          goal: `Summarize simulator project ${index + 1}`,
          script: "",
          model: "",
          recipeId: "",
          allowedTools: [],
          autoApproveTools: [],
          maxCostMillicents: 0,
          timeoutSeconds: 180,
          maxToolCalls: 64,
          maxTurns: 8,
          budgetMillicents: 0,
          spentMillicents: 0,
          maxRuns: 0,
          runCount: index,
          consecutiveFailures: 0,
          disableOnFailureCount: 0,
          concurrencyPolicy: "skip",
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
        })),
      },
    }
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/recipes(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { recipes: [] } }
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/recipe-actions(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { actions: [] } }
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/automation-tools$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        tools: Array.from({ length: 80 }, (_, index) => ({
          name: `simulator_tool_${String(index + 1).padStart(2, "0")}`,
          label: `Simulator tool ${index + 1}`,
          group: index < 40 ? "built-in" : "settings",
          description: `Deterministic simulator tool ${index + 1} for Code Mode reference stability.`,
          parameters: {
            type: "object",
            properties: {
              query: {
                type: "string",
                description: "The input to process.",
              },
            },
            required: ["query"],
          },
          returns: "A deterministic simulator result.",
          requiresApproval: false,
        })),
        defaultModel: "",
        limits: {
          minCronIntervalSeconds: 600,
          maxAutomationsPerUser: 100,
          maxTimeoutSeconds: 1800,
          maxToolCalls: 200,
          maxTurns: 30,
        },
      },
    }
  }

  // Companies + member roster — the chat feed's sender-tag resolver (group-chat
  // attribution on shared graphs) mounts these on the chat hot path. The
  // simulator user has no companies, so sender tags stay off and the scroll
  // harness never escapes to a real backend. MOST-SPECIFIC FIRST: members
  // before any future bare /companies handlers.
  if (method === "GET" && /^\/api\/v5\/companies\/[^/]+\/members$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        members:
          path === "/api/v5/companies/sim-company/members"
            ? [
                {
                  id: "sim-member-owner",
                  userUid: SIMULATOR_USER_ID,
                  email: "owner@example.com",
                  name: "Peyton",
                  handle: "peyton",
                  role: "owner",
                  status: "active",
                  createdAt: simulatorTimestamp,
                },
                {
                  id: "sim-member-2",
                  userUid: "sim-member-2",
                  email: "maya@example.com",
                  name: "Maya Chen",
                  handle: "maya",
                  role: "member",
                  status: "active",
                  createdAt: simulatorTimestamp,
                },
              ]
            : [],
      },
    }
  }
  // Org inference (backend#2443): credits/usage cards on Settings → Usage and
  // the per-key share list mount for the simulator's one company.
  if (method === "GET" && /^\/api\/v5\/companies\/[^/]+\/credits$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        balanceTokens: 0,
        balanceMillicents: 0,
        allowances: [],
        purchases: [],
        canManage: true,
      },
    }
  }
  if (
    method === "GET" &&
    /^\/api\/v5\/companies\/[^/]+\/usage(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { rows: [] } }
  }
  if (method === "GET" && /^\/api\/v5\/keys\/[^/]+\/shares$/.test(path)) {
    return { handled: true, status: 200, body: { shares: [] } }
  }
  if (method === "GET" && path === "/api/v5/companies") {
    return {
      handled: true,
      status: 200,
      body: {
        companies: [
          {
            id: "sim-company",
            slug: "omniaura",
            name: "Omni Aura",
            description: "",
            createdAt: simulatorTimestamp,
            kind: "company",
            mainKgID: "app_omniaura_simulator",
            role: "owner",
          },
        ],
      },
    }
  }
  if (method === "GET" && path === "/api/v5/company-invitations") {
    return {
      handled: true,
      status: 200,
      body: {
        invitations: [
          {
            companyID: "sim-invited-company",
            companySlug: "northstar",
            companyName: "Northstar Labs",
            role: "member",
            inviterUsername: "alex",
            inviterEmail: "alex@example.com",
            createdAt: simulatorTimestamp,
          },
        ],
      },
    }
  }
  if (method === "GET" && path === "/api/v5/company-join-options") {
    return {
      handled: true,
      status: 200,
      body: {
        companies: [
          {
            id: "sim-join-company",
            slug: "example-team",
            name: "Example Team",
            description: "Available through your verified domain",
            autoJoinRole: "member",
          },
        ],
      },
    }
  }
  if (method === "GET" && path === "/api/v5/companies/sim-company/domains") {
    return {
      handled: true,
      status: 200,
      body: {
        domains: [
          { id: "sim-domain-1", domain: "example.com", autoJoinRole: "member" },
        ],
      },
    }
  }
  if (method === "GET" && path === "/api/v5/companies/sim-company/invites") {
    return {
      handled: true,
      status: 200,
      body: {
        invites: [
          {
            id: "sim-invite-1",
            email: "pending@example.com",
            role: "member",
            status: "pending",
            expiresAt: "2026-12-01T00:00:00.000Z",
            acceptURL: "/companies/join/sim-pending",
          },
        ],
      },
    }
  }
  if (
    method === "GET" &&
    path === "/api/v5/companies/sim-company/mcp-connection-requests"
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        requests: [
          {
            id: "sim-mcp-request-1",
            userUid: "sim-member-2",
            requesterName: "Maya Chen",
            requesterEmail: "maya@example.com",
            mcpServerId: "sim-mcp",
            mcpServerName: "Company Search",
            mcpServerDescription: "Search shared memories",
            status: "pending",
            requestedAt: simulatorTimestamp,
          },
        ],
      },
    }
  }
  if (
    method === "GET" &&
    path === "/api/v5/companies/sim-company/invite-links"
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        links: [
          {
            id: "sim-link-1",
            url: "/companies/join/sim-link",
            token: "sim-link",
            audience: "anyone",
            allowedDomains: [],
            allowedEmails: [],
            role: "member",
            useCount: 2,
            createdAt: simulatorTimestamp,
            expiresAt: "",
            revokedAt: "",
            active: true,
          },
        ],
      },
    }
  }
  if (
    method === "GET" &&
    path === "/api/v5/companies/sim-company/metrics/subscribers"
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        kgID: "app_omniaura_simulator",
        currentSubscribers: 7,
        series: [
          { date: "2026-04-01", new: 2, cumulative: 2 },
          { date: "2026-04-02", new: 5, cumulative: 7 },
        ],
      },
    }
  }
  if (method === "GET" && path === "/api/v5/companies/sim-company/lifecycle") {
    return {
      handled: true,
      status: 200,
      body: { apps: 1, graphs: 1, keys: 0, members: 2, domains: 1 },
    }
  }
  if (method === "GET" && path === "/api/v5/companies/sim-company/graphs") {
    return {
      handled: true,
      status: 200,
      body: {
        graphs: [
          {
            appID: "omniaura",
            kgID: "app_omniaura_simulator",
            name: "Omni Aura graph",
            kind: "graph",
            role: "owner",
            slug: "",
            path: "",
            isMain: true,
          },
        ],
      },
    }
  }

  if (method === "GET" && path === "/api/v5/graphs") {
    return {
      handled: true,
      status: 200,
      body: {
        graphs: [
          {
            appID: "sim-research",
            kgID: "app_sim_research",
            name: "Research",
            kind: "graph",
            role: "owner",
            slug: "research",
            path: "research",
            isMain: false,
          },
          {
            appID: "sim-writing",
            kgID: "app_sim_writing",
            name: "Writing",
            kind: "graph",
            role: "owner",
            slug: "writing",
            path: "writing",
            isMain: false,
          },
        ],
      },
    }
  }
  if (method === "GET" && path === "/api/v5/graph-transfers/incoming") {
    return { handled: true, status: 200, body: { transfers: [] } }
  }
  if (method === "GET" && path === "/api/v5/agent-transfers/incoming") {
    return { handled: true, status: 200, body: { transfers: [] } }
  }
  if (method === "GET" && path === "/api/v5/mcp/tools") {
    return { handled: true, status: 200, body: { tools: [] } }
  }
  if (method === "GET" && path === "/api/v5/entitlements") {
    return {
      handled: true,
      status: 200,
      body: {
        tier: 3,
        entitlements: [
          { resource: "dedicated_graph", limit: 10, used: 1 },
          { resource: "company", limit: 1, used: 1 },
          { resource: "app", limit: 10, used: 0 },
        ],
      },
    }
  }

  // App Store surfaces. Two approved apps keep the cross-app workspace picker
  // testable without depending on seeded backend data.
  if (method === "GET" && path === "/api/v5/apps") {
    return { handled: true, status: 200, body: { apps: simulatorStoreApps } }
  }
  if (method === "GET" && path === "/api/v5/app-invites") {
    return { handled: true, status: 200, body: { invites: [] } }
  }
  if (method === "GET" && path === "/api/v5/app-grants") {
    return {
      handled: true,
      status: 200,
      body: { grants: [], pending: [], apps: [] },
    }
  }
  if (
    method === "POST" &&
    /^\/api\/v5\/app-grants\/(?:approve|decline|revoke)$/.test(path)
  ) {
    return { handled: true, status: 200, body: { ok: true } }
  }
  if (method === "GET" && path === "/api/v5/cross-app-grants") {
    return {
      handled: true,
      status: 200,
      body: { grants: simulatorCrossAppGrants },
    }
  }
  if (method === "POST" && path === "/api/v5/cross-app-grants") {
    const body = (options.body ?? {}) as {
      granteeAppID?: string
      granterAppID?: string
      scope?: string
    }
    const existing = simulatorCrossAppGrants.find(
      (entry) =>
        entry.status === "active" &&
        entry.granteeAppID === body.granteeAppID &&
        entry.granterAppID === (body.granterAppID ?? "")
    )
    if (existing) {
      return { handled: true, status: 200, body: { grant: existing } }
    }

    const grant = {
      id: ++simulatorCrossAppGrantCounter,
      granteeAppID: body.granteeAppID ?? "",
      granterAppID: body.granterAppID ?? "",
      allowAll: !body.granterAppID,
      scope: body.scope ?? "memories:read:app",
      status: "active",
      grantedAt: simulatorTimestamp,
      revokedAt: null,
    }
    simulatorCrossAppGrants = [grant, ...simulatorCrossAppGrants]
    return { handled: true, status: 200, body: { grant } }
  }
  if (method === "POST" && path === "/api/v5/cross-app-grants/revoke") {
    const body = (options.body ?? {}) as {
      granteeAppID?: string
      granterAppID?: string
    }
    simulatorCrossAppGrants = simulatorCrossAppGrants.map((entry) =>
      entry.status === "active" &&
      entry.granteeAppID === body.granteeAppID &&
      entry.granterAppID === (body.granterAppID ?? "")
        ? { ...entry, status: "revoked", revokedAt: simulatorTimestamp }
        : entry
    )
    return { handled: true, status: 200, body: { ok: true } }
  }
  if (method === "GET" && path === "/api/v5/features") {
    return {
      handled: true,
      status: 200,
      body: { features: resolvedSimulatorFeatures() },
    }
  }

  // Ditto Admin (developer) surfaces. The simulator account is enabled with no
  // apps, so the Admin tab renders its "Create your first app" empty state.
  if (method === "GET" && path === "/api/v5/admin/account") {
    return {
      handled: true,
      status: 200,
      body: { enabled: true, adminID: "sim-admin", name: "Sim Admin" },
    }
  }
  if (method === "GET" && path === "/api/v5/admin/scopes") {
    return { handled: true, status: 200, body: { scopes: [], all: "*" } }
  }
  if (method === "GET" && path === "/api/v5/admin/app-review/apps") {
    return { handled: true, status: 200, body: { apps: [] } }
  }
  if (
    method === "POST" &&
    /^\/api\/v5\/admin\/app-review\/requests\/[^/]+\/(?:approve|reject)$/.test(
      path
    )
  ) {
    return { handled: true, status: 200, body: { ok: true } }
  }
  if (method === "GET" && path === "/api/v5/admin/feature-flags") {
    return {
      handled: true,
      status: 200,
      body: { flags: cloneSimulatorFeatureFlags() },
    }
  }
  const featureFlagMatch = path.match(
    /^\/api\/v5\/admin\/feature-flags\/([^/?]+)(?:\/overrides)?(?:\?|$)/
  )
  if (featureFlagMatch) {
    const key = decodeURIComponent(featureFlagMatch[1])
    const flag = simulatorFeatureFlags.find((item) => item.key === key)
    if (!flag) {
      return { handled: true, status: 404, body: { error: "not found" } }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as Partial<SimulatorFeatureFlag>
      flag.enabled =
        typeof body.enabled === "boolean" ? body.enabled : flag.enabled
      flag.rolloutPct =
        typeof body.rolloutPct === "number" ? body.rolloutPct : flag.rolloutPct
      flag.minPlanTier =
        typeof body.minPlanTier === "number"
          ? body.minPlanTier
          : flag.minPlanTier
      return { handled: true, status: 200, body: { ...flag } }
    }

    if (path.includes("/overrides")) {
      if (method === "PUT") {
        const body = (options.body ?? {}) as {
          subjectType?: string
          subject?: string
          subjectId?: string
          state?: boolean
        }
        const subjectId = body.subjectId || body.subject || SIMULATOR_USER_ID
        flag.overrides = [
          ...flag.overrides.filter(
            (override) =>
              override.subjectType !== (body.subjectType ?? "user") ||
              override.subjectId !== subjectId
          ),
          {
            subjectType: body.subjectType ?? "user",
            subjectId,
            state: body.state ?? true,
          },
        ]
        return { handled: true, status: 200, body: { ok: true } }
      }
      if (method === "DELETE") {
        const params = new URLSearchParams(path.split("?")[1] ?? "")
        const subjectType = params.get("subjectType")
        const subjectId = params.get("subjectId")
        flag.overrides = flag.overrides.filter(
          (override) =>
            override.subjectType !== subjectType ||
            override.subjectId !== subjectId
        )
        return { handled: true, status: 200, body: { ok: true } }
      }
    }
  }
  // Per-app dev routes. MOST-SPECIFIC FIRST: the nested keys / publish-request /
  // invites / icon patterns must match before the bare apps list/create below,
  // otherwise `/apps/{id}/keys` would be swallowed by the list handler.
  if (/^\/api\/v5\/admin\/apps\/[^/]+\/keys/.test(path)) {
    return { handled: true, status: 200, body: { keys: [] } }
  }
  if (
    method === "GET" &&
    /^\/api\/v5\/admin\/apps\/[^/]+\/publish-request$/.test(path)
  ) {
    return { handled: true, status: 404, body: { error: "not found" } }
  }
  if (/^\/api\/v5\/admin\/apps\/[^/]+\/invites$/.test(path)) {
    return { handled: true, status: 200, body: { invites: [] } }
  }
  // Tryout link: 404 = "never created" so the dev tab renders its create state.
  if (/^\/api\/v5\/admin\/apps\/[^/]+\/tryout-link$/.test(path)) {
    return { handled: true, status: 404, body: { error: "not found" } }
  }
  if (method === "POST" && /^\/api\/v5\/admin\/apps\/[^/]+\/icon$/.test(path)) {
    return { handled: true, status: 200, body: { iconURL: "" } }
  }
  // Bare apps list/create (least specific — checked last). The Developer tab's
  // useApps hook always lists with `?company=<id>` (AppsListResponseSchema), so
  // match the query-string variant too; the simulator account owns no apps for
  // any company, which renders the "Create your first app" empty state.
  if (path === "/api/v5/admin/apps" || path.startsWith("/api/v5/admin/apps?")) {
    if (method === "GET") {
      return { handled: true, status: 200, body: { apps: [] } }
    }
    if (method === "POST") {
      const body = (options.body ?? {}) as { name?: string }
      return {
        handled: true,
        status: 200,
        body: {
          appID: "sim-app-1",
          name: body.name ?? "Sim App",
          enabled: false,
          createdAt: simulatorTimestamp,
        },
      }
    }
  }

  if (method === "GET" && path.startsWith("/api/v5/user-acknowledgements")) {
    return {
      handled: true,
      status: 200,
      body: { acknowledgements: simulatorUserAcknowledgements },
    }
  }

  if (method === "PUT" && path === "/api/v5/user-acknowledgements") {
    const body = options.body as
      | { acknowledgementKey?: string; metadata?: Record<string, unknown> }
      | undefined
    const acknowledgementKey = body?.acknowledgementKey ?? ""
    const existingAcknowledgement = simulatorUserAcknowledgements.find(
      (item) => item.acknowledgementKey === acknowledgementKey
    )
    const now = new Date().toISOString()
    const acknowledgement = {
      acknowledgementKey,
      metadata: body?.metadata ?? {},
      createdAt: existingAcknowledgement?.createdAt ?? now,
      updatedAt: now,
    }
    simulatorUserAcknowledgements = [
      ...simulatorUserAcknowledgements.filter(
        (item) => item.acknowledgementKey !== acknowledgement.acknowledgementKey
      ),
      acknowledgement,
    ]
    return {
      handled: true,
      status: 200,
      body: acknowledgement,
    }
  }

  if (path.startsWith("/api/v5/key-storage")) {
    return {
      handled: true,
      status: 200,
      body: { keys: simulatorKeyStorage },
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects\/read(?:\?|$)/.test(
      path
    )
  ) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const key = params.get("key") ?? "simulator.txt"
    return {
      handled: true,
      status: 200,
      body: {
        bucketID: params.get("bucketID") ?? "",
        key,
        name: key.split("/").pop() || key,
        contentType: "text/plain; charset=utf-8",
        modelReadable: true,
        startLine: 1,
        endLine: 1,
        totalLines: 1,
        totalBytes: 0,
        truncated: false,
        maxDisplayLineBytes: 0,
        content: "",
        hint: "",
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects\/presign$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        downloadURL: "https://example.invalid/simulator-hippius-object",
        expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects\/adopt$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { ...simulatorArtifacts[0], id: "sim-hippius-adopted" },
    }
  }

  if (
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects(?:\?|$)/.test(path)
  ) {
    if (method === "DELETE") return { handled: true, status: 204 }
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    return {
      handled: true,
      status: 200,
      body: {
        bucketID: params.get("bucketID") ?? "",
        bucket: "simulator-hippius-bucket",
        prefix: params.get("prefix") ?? "",
        items: [],
        nextCursor: "",
        isTruncated: false,
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/test$/.test(path)
  ) {
    return { handled: true, status: 200, body: { ok: true } }
  }

  if (/^\/api\/v2\/users\/[^/]+\/storage\/hippius(?:\?|$)/.test(path)) {
    if (method === "DELETE") return { handled: true, status: 204 }
    return {
      handled: true,
      status: 200,
      body: simulatorHippiusStorageStatus,
    }
  }

  if (path === "/api/v3/voices") {
    return {
      handled: true,
      status: 200,
      body: {
        voices: [
          ["Aoede", "FEMALE"],
          ["Kore", "FEMALE"],
          ["Leda", "FEMALE"],
          ["Zephyr", "FEMALE"],
          ["Charon", "MALE"],
          ["Fenrir", "MALE"],
          ["Orus", "MALE"],
          ["Puck", "MALE"],
        ].map(([shortName, ssmlGender]) => ({
          name: `en-US-Chirp3-HD-${shortName}`,
          languageCodes: ["en-US"],
          ssmlGender,
          naturalSampleRateHertz: 24_000,
        })),
      },
    }
  }

  if (path === "/api/v2/subscriptions") {
    return {
      handled: true,
      status: 200,
      body: {
        tiers: [
          {
            name: "Starter",
            description: "Simulator subscription tier",
            features: ["Monthly inference balance"],
            prices: [
              {
                lookupKey: "ditto_starter_monthly_simulator",
                amount: 500,
                currency: "usd",
                interval: "month",
              },
            ],
            mostPopular: true,
            planTier: 1,
          },
        ],
      },
    }
  }

  if (
    method === "POST" &&
    (path.endsWith("/billing/subscription-checkout") ||
      path.endsWith("/billing/portal"))
  ) {
    return {
      handled: true,
      status: 200,
      body: { url: window.location.href },
    }
  }

  if (path === "/api/v5/inference/endpoints") {
    return {
      handled: true,
      status: 200,
      body: {
        baseUrl: "https://api.heyditto.ai/v1",
        endpoints: [simInferenceEndpoint],
        limit: -1,
        used: 1,
      },
    }
  }

  if (path === "/api/v5/inference/tools") {
    return { handled: true, status: 200, body: { tools: [] } }
  }

  if (/^\/api\/v5\/inference\/sessions\/[^/]+\/traces$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        session: {
          id: "sim-session-1",
          endpointId: "sim-endpoint-2",
          sessionKey: "sim",
          firstSeenAt: simulatorTimestamp,
          lastSeenAt: simulatorTimestamp,
        },
        traces: [1, 2].map((n) => ({
          id: `sim-trace-${n}`,
          sessionId: "sim-session-1",
          model: n === 1 ? "Claude Sonnet" : "Claude Haiku",
          createdAt: `2026-04-30T09:4${n}:00.000Z`,
          promptTokens: 2400,
          completionTokens: 180,
        })),
      },
    }
  }
  if (/^\/api\/v5\/inference\/traces\/[^/]+\/content$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        systemPrompt:
          "You are a coding assistant. Inspect the repository, make focused changes, and verify them with tests.",
        systemPromptAvailable: true,
        trace: {
          request: {
            messages: [
              {
                role: "user",
                content:
                  "Find and fix the login redirect loop, then run the tests.",
              },
              {
                role: "assistant",
                content: "I’ll inspect the callback.",
                tool_calls: [
                  {
                    id: "read-1",
                    function: {
                      name: "Read",
                      arguments: '{"file_path":"src/auth/callback.ts"}',
                    },
                  },
                ],
              },
              {
                role: "tool",
                tool_call_id: "read-1",
                content:
                  "The callback redirects before authentication is ready.",
              },
              {
                role: "user",
                content:
                  "<system-reminder>Keep working until verified.</system-reminder>",
              },
            ],
          },
          response: { content: "The redirect now preserves the destination." },
          usage: {
            promptTokens: 2400,
            completionTokens: 180,
            cachedTokens: 2100,
          },
          timing: { durationMs: 3200 },
          toolCalls: [],
          memory: { injected: 0 },
        },
      },
    }
  }

  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/keys$/.test(path)) {
    return { handled: true, status: 200, body: { keys: [] } }
  }

  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/models-seen$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        models: [
          {
            requested: "anthropic/claude-sonnet-5",
            resolvedModel: "anthropic/claude-sonnet-5",
            count: 84,
            lastSeenAt: simulatorTimestamp,
            kinds: { chat: 48, tool_round: 29, compaction: 7 },
          },
          {
            requested: "openai/gpt-5.5",
            resolvedModel: "openai/gpt-5.4-mini",
            count: 31,
            lastSeenAt: simulatorTimestamp,
            kinds: { aside: 19, structured_output: 12 },
          },
        ],
      },
    }
  }

  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/savings$/.test(path)) {
    return { handled: true, status: 200, body: simInferenceSavings }
  }

  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/sessions$/.test(path)) {
    return { handled: true, status: 200, body: { sessions: [] } }
  }

  if (method === "GET" && path === "/api/v5/agents") {
    return {
      handled: true,
      status: 200,
      body: {
        agents: [
          {
            id: "sim-account-1",
            agentUserID: "agent-user-1",
            agentCaller: "Research agent",
            status: "active",
            readonly: false,
            readScope: "restricted",
            claimedAt: simulatorTimestamp,
            lastUsedAt: simulatorTimestamp,
            threadGrantCount: 1,
          },
          {
            id: "sim-account-2",
            agentUserID: "agent-user-2",
            agentCaller: "Writing agent",
            status: "paused",
            readonly: true,
            readScope: "all",
            claimedAt: simulatorTimestamp,
            lastUsedAt: simulatorTimestamp,
            threadGrantCount: 0,
          },
        ],
      },
    }
  }
  if (method === "GET" && /^\/api\/v5\/agents\/[^/]+\/threads$/.test(path)) {
    return { handled: true, status: 200, body: { threadIds: ["main"] } }
  }

  // First-class agents (sidebar folders, connections): the simulator has no
  // agents, so the app falls back to grouping threads by their own ids.
  const modelPolicyMatch = path.match(
    /^\/api\/v5\/chat-agents\/([^/]+)\/model-policy(\?.*)?$/
  )
  if (modelPolicyMatch) {
    const agentId = decodeURIComponent(modelPolicyMatch[1] ?? "main") || "main"
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: simulatorModelPolicyResponse(agentId),
      }
    }
    if (method === "PUT") {
      const body = (options.body ?? {}) as Partial<SimulatorModelPolicy>
      const next = normalizeSimulatorModelPolicy(
        body,
        agentId === "main"
          ? simulatorMainModelPolicy()
          : (simulatorAgentModelPolicies.get(agentId) ??
              simulatorMainModelPolicy())
      )
      if (agentId === "main") {
        simulatorUser.preferences.preferredModels.mainModel = next.model
        simulatorUser.preferences.reasoningEffort = next.reasoningEffort
        simulatorFusionSelection = {
          models: next.fusionModels,
          enabled: next.mode === "fusion",
        }
        simulatorMainRoutingMode = next.routingMode
        simulatorMainKeyMode = next.keyMode
        simulatorMainKeyProviders = next.keyProviders
      } else {
        simulatorAgentModelPolicies.set(agentId, next)
      }
      return {
        handled: true,
        status: 200,
        body: simulatorModelPolicyResponse(agentId),
      }
    }
    if (method === "DELETE") {
      if (agentId === "main") {
        return {
          handled: true,
          status: 400,
          body: { error: "the main agent policy cannot be deleted" },
        }
      }
      simulatorAgentModelPolicies.delete(agentId)
      return {
        handled: true,
        status: 200,
        body: simulatorModelPolicyResponse(agentId),
      }
    }
    return { handled: true, status: 405 }
  }

  if (method === "GET" && path.startsWith("/api/v5/models/providers")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const slugs = params.getAll("model").slice(0, 20)
    const models: Record<
      string,
      ReturnType<typeof simulatorProviderQuotes>
    > = {}
    for (const slug of slugs) models[slug] = simulatorProviderQuotes(slug)
    return { handled: true, status: 200, body: { models } }
  }

  if (/^\/api\/v5\/chat-agents(\?.*)?$/.test(path)) {
    if (method === "POST") {
      return {
        handled: true,
        status: 201,
        body: {
          id: "sim-agent",
          kind: "chat",
          name: "Simulator agent",
          mainThreadId: "sim-agent",
          kgId: "",
          status: "active",
          pinned: false,
          threadCount: 1,
          lastActivityAt: simulatorTimestamp,
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
          metadata: {},
          connections: [],
        },
      }
    }
    return {
      handled: true,
      status: 200,
      body: {
        agents: [
          {
            id: "sim-chat-agent",
            kind: "chat",
            name: "Research agent",
            mainThreadId: "main",
            kgId: "",
            status: "active",
            pinned: false,
            threadCount: 1,
            lastActivityAt: simulatorTimestamp,
            createdAt: simulatorTimestamp,
            updatedAt: simulatorTimestamp,
            metadata: {},
            connections: [],
          },
        ],
      },
    }
  }

  if (/^\/api\/v5\/chat-agents\/[^/]+\/threads(\?.*)?$/.test(path)) {
    if (method === "POST") {
      return {
        handled: true,
        status: 201,
        body: {
          id: `sim-thread-${Date.now()}`,
          type: "chat",
          title: "New Thread",
          status: "active",
          pinned: false,
          agentId: "sim-agent",
          threadKind: "normal",
          metadata: null,
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
        },
      }
    }
    return { handled: true, status: 200, body: { items: [] } }
  }

  if (/^\/api\/v5\/chat-agents\/[^/]+\/sessions(\?.*)?$/.test(path)) {
    return { handled: true, status: 200, body: { sessions: [] } }
  }

  if (
    /^\/api\/v5\/chat-agents\/[^/]+\/connections(\/[^/]+)?(\?.*)?$/.test(path)
  ) {
    if (method === "DELETE") return { handled: true, status: 204 }
    return { handled: true, status: 200, body: { connections: [] } }
  }

  if (/^\/api\/v2\/oauth\/grants(\/[^/]+)?(\?.*)?$/.test(path)) {
    if (method === "DELETE") return { handled: true, status: 204 }
    return {
      handled: true,
      status: 200,
      body: {
        grants: [
          {
            id: "sim-oauth-1",
            clientId: "sim-client",
            name: "Claude Desktop",
            agentId: "sim-chat-agent",
            scope: "memory:read memory:write",
            authorizationExpiresAt: null,
            createdAt: simulatorTimestamp,
            lastUsedAt: simulatorTimestamp,
            revokedAt: null,
          },
        ],
      },
    }
  }

  if (path === "/api/v2/mcp/keys") {
    return {
      handled: true,
      status: 200,
      body: {
        keys: [
          {
            id: 44,
            name: "Codex key",
            createdAt: simulatorTimestamp,
            lastUsedAt: simulatorTimestamp,
            revokedAt: null,
            expiresAt: null,
            agentId: "sim-chat-agent",
          },
        ],
      },
    }
  }

  if (path === "/api/v2/mcp/servers") {
    return {
      handled: true,
      status: 200,
      body: { servers: [] },
    }
  }

  if (path === "/api/v2/terms-of-service") {
    return {
      handled: true,
      status: 200,
      body: {
        id: 1,
        content:
          "# Terms of Service\n\nSimulator terms of service. You must be at least 18 years old to use Ditto.",
        version: "2.0-simulator",
        published_at: simulatorTimestamp,
      },
    }
  }

  if (path === "/api/v2/terms-of-service/accept") {
    if (method !== "POST") return { handled: true, status: 405 }

    const body = (options.body ?? {}) as { ageAcknowledged?: boolean }
    if (!body.ageAcknowledged) {
      return {
        handled: true,
        status: 400,
        body: { error: "Age acknowledgement is required" },
      }
    }

    simulatorTOSAccepted = true
    return {
      handled: true,
      status: 200,
      body: { success: true },
    }
  }

  const handleAvailabilityMatch = path.match(
    /^\/api\/v4\/username\/([^/]+)\/available$/
  )
  if (method === "GET" && handleAvailabilityMatch) {
    const handle = decodeURIComponent(handleAvailabilityMatch[1]).trim()
    const normalized = handle.toLowerCase()
    const formatValid = handlePattern.test(handle)
    const reserved = reservedSimulatorHandles.has(normalized)
    const taken =
      Boolean(simulatorUser.username) &&
      simulatorUser.username.toLowerCase() === normalized
    return {
      handled: true,
      status: 200,
      body: {
        username: handle,
        available: formatValid && !reserved && !taken,
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/username$/.test(path)) {
    if (method !== "PUT") return { handled: true, status: 405 }

    const body = (options.body ?? {}) as { username?: string }
    const handle = String(body.username ?? "").trim()
    const normalized = handle.toLowerCase()
    if (
      !handlePattern.test(handle) ||
      reservedSimulatorHandles.has(normalized)
    ) {
      return {
        handled: true,
        status: 400,
        body: { error: "invalid handle" },
      }
    }

    simulatorUser.username = handle
    return {
      handled: true,
      status: 200,
      body: { username: simulatorUser.username },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+$/.test(path)) {
    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        preferredModels?: Partial<
          typeof simulatorUser.preferences.preferredModels
        >
        voice?: {
          readAloudVoice?: string
          realtimeModel?: "fast" | "smart"
        }
        reasoningEffort?: string
      }
      if (body.preferredModels) {
        simulatorUser.preferences.preferredModels = {
          ...simulatorUser.preferences.preferredModels,
          ...body.preferredModels,
        }
      }
      if (body.voice) {
        simulatorUser.preferences.voice = {
          ...simulatorUser.preferences.voice,
          ...body.voice,
        }
      }
      if (body.reasoningEffort !== undefined) {
        simulatorUser.preferences.reasoningEffort = body.reasoningEffort
      }
    }
    return {
      handled: true,
      status: 200,
      body: simulatorUserResponse(),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/profile$/.test(path)) {
    if (method !== "PATCH") return { handled: true, status: 405 }

    const body = (options.body ?? {}) as {
      profileDescription?: string
      profileLinks?: Array<{ title: string; url: string }>
    }
    if (body.profileDescription !== undefined) {
      simulatorUser.profileDescription = body.profileDescription
    }
    if (body.profileLinks !== undefined) {
      simulatorUser.profileLinks = body.profileLinks
    }
    return {
      handled: true,
      status: 200,
      body: simulatorUserResponse(),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/profile\/avatar$/.test(path)) {
    if (method !== "DELETE") return { handled: true, status: 405 }

    clearSimulatorProfileAvatar()
    return {
      handled: true,
      status: 200,
      body: simulatorUserResponse(),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/tos-status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        has_accepted: simulatorTOSAccepted,
        tos_version: simulatorTOSAccepted ? "2.0-simulator" : undefined,
        accepted_at: simulatorTOSAccepted ? simulatorTimestamp : undefined,
      },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/conversation-count/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { count: 0 },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/prompt-stats/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        medianInputTokens: 0,
        medianOutputTokens: 0,
        source: "global",
      },
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v4\/users\/[^/]+\/google\/status$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: getSimulatorGoogleStatus(),
    }
  }

  if (method === "GET" && /^\/api\/v5\/users\/[^/]+\/connections$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { connections: [] },
    }
  }

  const composioCatalogMatch = path.match(
    /^\/api\/v2\/users\/[^/]+\/composio\/apps(?:\?([^#]*))?$/
  )
  if (method === "GET" && composioCatalogMatch) {
    const params = new URLSearchParams(composioCatalogMatch[1] ?? "")
    const query = (params.get("query") ?? "").toLowerCase()
    const status = params.get("status") ?? ""
    const category = params.get("category") ?? ""
    const catalog = [
      {
        slug: "gmail",
        name: "Gmail",
        description: "Read, draft, and send email from Ditto.",
        categories: ["Productivity", "Communication"],
        toolCount: 42,
        triggerCount: 3,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/gmail.png",
        source: "composio",
        connections: [
          {
            id: "sim-gmail",
            status: "ACTIVE",
            alias: "peyton@example.com",
            label: "Personal",
            identity: { email: "peyton@example.com", name: "Peyton" },
          },
        ],
        connectionStatus: "connected",
        maxConnections: 10,
      },
      {
        slug: "notion",
        name: "Notion",
        description: "Search, create, and update pages and databases.",
        categories: ["Productivity"],
        toolCount: 53,
        triggerCount: 0,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/notion.png",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      {
        slug: "linear",
        name: "Linear",
        description: "Search and manage issues, projects, and comments.",
        categories: ["Developer tools", "Project management"],
        toolCount: 46,
        triggerCount: 2,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/linear.png",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      {
        slug: "hubspot",
        name: "HubSpot",
        description: "Work with contacts, companies, deals, and tickets.",
        categories: ["CRM"],
        toolCount: 244,
        triggerCount: 8,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/hubspot.png",
        source: "composio",
        connections: [],
        connectionStatus: "needs_attention",
        maxConnections: 10,
      },
    ]
    const filtered = catalog.filter(
      (app) =>
        (!query ||
          app.name.toLowerCase().includes(query) ||
          app.description.toLowerCase().includes(query)) &&
        (!status || app.connectionStatus === status) &&
        (!category || app.categories.includes(category))
    )
    return {
      handled: true,
      status: 200,
      body: {
        apps: filtered,
        total: filtered.length,
        categories: [
          "Communication",
          "CRM",
          "Developer tools",
          "Productivity",
          "Project management",
        ],
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/composio\/apps\/[^/]+\/connect$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        redirectUrl: "https://connect.composio.dev/simulator",
        connectedAccountId: "sim-connected-account",
      },
    }
  }

  if (
    method === "DELETE" &&
    /^\/api\/v2\/users\/[^/]+\/composio\/apps\/[^/]+\/connections\/[^/]+$/.test(
      path
    )
  ) {
    return { handled: true, status: 200, body: { success: true } }
  }

  if (/^\/api\/v2\/users\/[^/]+\/github\/status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { connected: false, connection: null },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/github\/repos/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { repos: [] },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/assessments/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { results: [] },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/job-status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        status: {
          userId: SIMULATOR_USER_ID,
          status: "completed",
          lastAssessmentTime: simulatorTimestamp,
          messageCount: 0,
          completedAt: simulatorTimestamp,
        },
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/rate-limit/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        rateLimit: {
          canRun: true,
          lastAssessmentTime: simulatorTimestamp,
          hoursRemaining: 0,
        },
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/memories\/top-subjects(?:\?|$)/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const limit = Math.max(Number(params.get("limit") ?? "7") || 7, 1)
    const memoryLimit = Math.max(
      Number(params.get("memoryLimit") ?? "20") || 20,
      1
    )
    return {
      handled: true,
      status: 200,
      body: {
        memories: simulatorTopSubjectMemories.slice(0, memoryLimit),
        details: simulatorTopSubjectDetails,
        subjects: simulatorTopSubjects.slice(0, limit),
        externalMemories: [
          {
            id: "sim-external-memory-1",
            content:
              "Drive access rollout should stay staged: selected files first, folder workflows second, full search only after the verification packet is ready.",
            source: "launch-notes",
            sourceContext: "Founder Ops workspace",
            description: "Drive access rollout guidance.",
            timestamp: simulatorTimestamp,
            similarity: 0.72,
          },
        ],
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/kg\/atlas\/status(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        lastBuiltAt: simulatorTimestamp,
        graphStale: false,
        pendingCount: 0,
        pendingSubjects: [],
        totalSubjects: simulatorTopSubjects.length,
        edgeCount: Math.max(0, simulatorTopSubjects.length - 1),
      },
    }
  }

  // Memories "Map" — subject knowledge graph (nodes + edges).
  if (/^\/api\/v4\/users\/[^/]+\/kg\/graph(?:\?|$)/.test(path)) {
    // Split subjects across a couple of persisted clusters so the cluster-name
    // overlay + legend are exercised (mirrors the backend's clusterId/clusters
    // payload). Cluster 0 is the larger "core" region; cluster 1 the rest.
    const clusterIdFor = (i: number) => (i % 3 === 2 ? 1 : 0)
    const nodes = simulatorTopSubjects.map((s, i) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      pairCount: s.pairCount,
      isKey: i === 0,
      clusterId: clusterIdFor(i),
      sourceMix: {
        Ditto: Math.ceil(s.pairCount / 2),
        ChatGPT: s.pairCount >> 1,
      },
    }))
    const root = simulatorTopSubjects[0]?.id
    const edges = simulatorTopSubjects.slice(1).map((s, i) => ({
      src: root,
      dst: s.id,
      type: i % 2 === 0 ? "cooccur" : "semantic",
      weight: 0.4 + i * 0.1,
      pairCount: s.pairCount,
    }))
    const sizeOf = (cid: number) =>
      simulatorTopSubjects.filter((_, i) => clusterIdFor(i) === cid).length
    // One confident cluster and one deliberately borderline (below the tentative
    // threshold) so the map exercises both the solid and "emerging" render paths.
    const clusters = [
      {
        id: 0,
        label: "Daily Life & Planning",
        size: sizeOf(0),
        coherence: 0.82,
      },
      { id: 1, label: "Work & Projects", size: sizeOf(1), coherence: 0.45 },
    ].filter((c) => c.size > 0)
    const clusterEdges =
      clusters.length > 1 ? [{ src: 0, dst: 1, weight: 0.5 }] : []
    return {
      handled: true,
      status: 200,
      body: { nodes, edges, clusters, clusterEdges },
    }
  }

  // Memories "Insights" — latest insight report.
  if (/^\/api\/v4\/users\/[^/]+\/insights\/latest(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: simulatorInsightReport,
    }
  }

  // Memories "Insights" — browsable report history (newest first). Also serves
  // the POST /insights/generate path (returns a scoped report when a scope body
  // is sent, otherwise the whole-graph report).
  if (/^\/api\/v4\/users\/[^/]+\/insights\/generate(?:\?|$)/.test(path)) {
    const scope = (options.body ?? {}) as {
      start?: string
      end?: string
      subjectIds?: string[]
    }
    const hasScope =
      Boolean(scope.start) ||
      Boolean(scope.end) ||
      (Array.isArray(scope.subjectIds) && scope.subjectIds.length > 0)
    return {
      handled: true,
      status: 200,
      body: hasScope
        ? { ...simulatorScopedInsightReport, scope }
        : simulatorInsightReport,
    }
  }
  if (/^\/api\/v4\/users\/[^/]+\/insights(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: [simulatorInsightReport, simulatorScopedInsightReport],
    }
  }

  if (path === "/api/v4/region/status") {
    return {
      handled: true,
      status: 200,
      body: {
        countryCode: "US",
        regionNotice: null,
        blocked: false,
      },
    }
  }

  if (/^\/api\/v3\/users\/[^/]+\/app-preferences\/whats-new/.test(path)) {
    if (method === "POST") {
      return { handled: true, status: 204 }
    }
    return {
      handled: true,
      status: 200,
      body: { dismissedVersions: [] },
    }
  }

  if (/^\/api\/v3\/users\/[^/]+\/sessions/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    return {
      handled: true,
      status: 200,
      body: listSimulatorSessions(params),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/agent\/jobs(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { jobs: [], total: 0 },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/agent\/jobs\/[^/]+\/events/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { events: [] },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/prompt\/status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { isStreaming: false },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/agent\/jobs(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { jobs: [], total: 0 },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/conversations(?:\?|$)/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const sessionId = params.get("session_id") || "main"
    return {
      handled: true,
      status: 200,
      body: listSimulatorConversations(sessionId, params),
    }
  }

  const deleteConversationMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/conversations\/([^/?]+)$/
  )
  if (method === "DELETE" && deleteConversationMatch) {
    const pairID = decodeURIComponent(deleteConversationMatch[1] ?? "")
    const deleted = deleteSimulatorConversation(pairID)
    return {
      handled: true,
      status: 200,
      body: {
        success: deleted,
        message: deleted
          ? "Conversation deleted successfully"
          : "Conversation not found",
        cleanupStats: {
          firestoreDeleted: deleted,
          kgPairDeleted: deleted,
          subjectsOrphaned: 0,
          attachmentsClean: true,
          orphanPairsCleaned: 0,
          orphanSubjectsCleaned: 0,
        },
      },
    }
  }

  if (/^\/api\/v5\/memories\/[^?]+/.test(path)) {
    const sourcePairID = getSourcePairIdFromPath(path)
    if (!sourcePairID) {
      return {
        handled: true,
        status: 404,
        body: { error: "memory not found" },
      }
    }
    return {
      handled: true,
      status: 200,
      body: { memory: simulatorMemoryForSourcePairID(sourcePairID) },
    }
  }

  if (method === "GET" && path.startsWith("/api/v4/users/search")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = (params.get("q") ?? "").trim().toLowerCase()
    const matches =
      query.length < 2
        ? []
        : simulatorFriendDirectory.filter((user) => {
            const fullName = `${user.firstName} ${user.lastName}`.toLowerCase()
            return (
              user.username.toLowerCase().startsWith(query) ||
              fullName.startsWith(query) ||
              user.email.toLowerCase() === query
            )
          })
    return {
      handled: true,
      status: 200,
      // The real search endpoint returns snake_case name fields, unlike the
      // friends endpoints.
      body: matches.slice(0, 20).map((user) => ({
        uid: user.uid,
        username: user.username,
        first_name: user.firstName,
        last_name: user.lastName,
      })),
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/friends\/requests(?:\?|$)/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const direction = params.get("direction") ?? "all"
    return {
      handled: true,
      status: 200,
      body: simulatorFriendships.filter(
        (item) =>
          item.status === "pending" &&
          (direction === "all" || item.direction === direction)
      ),
    }
  }

  const friendshipDetailMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/friends\/(\d+)(?:\?|$)/
  )
  if (friendshipDetailMatch) {
    const friendshipId = Number(friendshipDetailMatch[1])
    const friendship = simulatorFriendships.find(
      (item) => item.id === friendshipId
    )
    if (!friendship) {
      return {
        handled: true,
        status: 404,
        body: { error: "friendship not found" },
      }
    }
    if (method === "PATCH") {
      const body = (options.body ?? {}) as { status?: string }
      const nextStatus = body.status === "blocked" ? "blocked" : "accepted"
      simulatorFriendships = simulatorFriendships.map((item) =>
        item.id === friendshipId
          ? { ...item, status: nextStatus, updatedAt: new Date().toISOString() }
          : item
      )
      return { handled: true, status: 204 }
    }
    if (method === "DELETE") {
      simulatorFriendships = simulatorFriendships.filter(
        (item) => item.id !== friendshipId
      )
      return { handled: true, status: 204 }
    }
    return { handled: true, status: 405 }
  }

  if (/^\/api\/v4\/users\/[^/]+\/friends(?:\?|$)/.test(path)) {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        username?: string
        email?: string
      }
      const username = (body.username ?? "").trim().toLowerCase()
      const email = (body.email ?? "").trim().toLowerCase()
      const target = simulatorFriendDirectory.find((user) =>
        username
          ? user.username.toLowerCase() === username
          : user.email.toLowerCase() === email
      )
      if (!target && !email) {
        return {
          handled: true,
          status: 400,
          body: { error: "user not found" },
        }
      }
      const counterpart = target ? toSimulatorFriendUser(target) : null
      if (
        counterpart &&
        simulatorFriendships.some(
          (item) => item.friend?.uid === counterpart.uid
        )
      ) {
        return {
          handled: true,
          status: 409,
          body: { error: "friendship already exists" },
        }
      }
      const now = new Date().toISOString()
      const friendship: SimulatorFriendship = {
        id: ++simulatorFriendshipIdCounter,
        status: "pending",
        direction: "outgoing",
        requester: simulatorSelfFriendUser,
        recipient: counterpart,
        friend: counterpart,
        friendEmail: counterpart ? null : email || null,
        createdAt: now,
        updatedAt: now,
      }
      simulatorFriendships = [...simulatorFriendships, friendship]
      return { handled: true, status: 201, body: friendship }
    }
    return {
      handled: true,
      status: 200,
      body: simulatorFriendships.filter((item) => item.status === "accepted"),
    }
  }

  const shareAccessDetailMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/shares\/([^/]+)\/access\/([^/?]+)(?:\?|$)/
  )
  if (shareAccessDetailMatch) {
    if (method !== "DELETE") return { handled: true, status: 405 }
    const accessId = decodeURIComponent(shareAccessDetailMatch[2])
    simulatorShareAccessGrants = simulatorShareAccessGrants.filter(
      (grant) => grant.id !== accessId
    )
    return { handled: true, status: 204 }
  }

  const shareAccessMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/shares\/([^/]+)\/access(?:\?|$)/
  )
  if (shareAccessMatch) {
    const shareId = decodeURIComponent(shareAccessMatch[1])
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        username?: string
        permission?: string
      }
      const username = (body.username ?? "").trim().toLowerCase()
      const target = simulatorFriendDirectory.find(
        (user) => user.username.toLowerCase() === username
      )
      if (!target) {
        return {
          handled: true,
          status: 400,
          body: { error: "user not found" },
        }
      }
      const grant: SimulatorShareAccessGrant = {
        id: `sim-share-access-${++simulatorShareAccessIdCounter}`,
        share_id: shareId,
        granted_to_user_id: target.uid,
        granted_to_email: null,
        permission: body.permission || "view",
        created_at: new Date().toISOString(),
      }
      simulatorShareAccessGrants = [...simulatorShareAccessGrants, grant]
      return { handled: true, status: 201, body: grant }
    }
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: simulatorShareAccessGrants.filter(
          (grant) => grant.share_id === shareId
        ),
      }
    }
    return { handled: true, status: 405 }
  }

  if (/^\/api\/v4\/users\/[^/]+\/collections/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { collections: simulatorCollections },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/bookmarks/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { bookmarks: simulatorBookmarks },
    }
  }

  // Aggregated projects grid (mirrors backend ListProjects: one row per
  // metadata.projectDir for THIS agent, backend field name is serviceURL).
  const projectsMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/projects(?:\?|$)/
  )
  if (projectsMatch && method === "GET") {
    const projectsAgentId = decodeURIComponent(projectsMatch[1])
    const byDir = new Map<
      string,
      {
        projectDir: string
        name: string
        description: string
        projectType: string
        entrypoint: string
        serviceURL: string
        repos: string[]
        fileCount: number
        hasBackend: boolean
        createdAt: string
        updatedAt: string
      }
    >()
    for (const artifact of simulatorArtifacts) {
      if (artifact.agentId !== projectsAgentId) continue
      const meta = (artifact.metadata ?? {}) as Record<string, unknown>
      const dir = typeof meta.projectDir === "string" ? meta.projectDir : ""
      if (!dir) continue
      const entry = byDir.get(dir) ?? {
        projectDir: dir,
        name: typeof meta.project === "string" ? meta.project : dir,
        description:
          typeof meta.projectDescription === "string"
            ? meta.projectDescription
            : "",
        projectType:
          typeof meta.projectType === "string" ? meta.projectType : "app",
        entrypoint:
          typeof meta.entrypoint === "string" ? meta.entrypoint : "index.html",
        serviceURL: typeof meta.serviceUrl === "string" ? meta.serviceUrl : "",
        repos: [],
        fileCount: 0,
        hasBackend: false,
        createdAt: artifact.createdAt,
        updatedAt: artifact.updatedAt,
      }
      entry.fileCount += 1
      byDir.set(dir, entry)
    }
    return {
      handled: true,
      status: 200,
      body: { projects: [...byDir.values()].filter((p) => p.fileCount >= 2) },
    }
  }

  if (/^\/api\/v5\/agents\/[^/]+\/artifacts(?:\?|$)/.test(path)) {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        artifactType?: string
        path?: string
        title?: string
        content?: string
        conversationId?: string
        userMessage?: string
        assistantMessage?: string
        metadata?: Record<string, unknown>
      }
      const content = body.content ?? ""
      const isBookmark = body.artifactType === "bookmark"
      const artifact = makeArtifact(
        `sim-artifact-${Date.now()}`,
        body.path ||
          (isBookmark
            ? `bookmarks/${body.conversationId || Date.now()}.bookmark`
            : "untitled.md"),
        body.title || body.path || "Untitled",
        content,
        {
          artifactType: isBookmark ? "bookmark" : "markdown",
          fileType: isBookmark ? "bookmark" : "markdown",
          contentType: isBookmark
            ? "application/vnd.ditto.bookmark+json"
            : "text/markdown; charset=utf-8",
          editable: !isBookmark,
          totalLines: isBookmark ? 0 : lineCount(content),
          sizeBytes: isBookmark ? 0 : new TextEncoder().encode(content).length,
          metadata: {
            ...(body.metadata ?? { source: "simulator" }),
            ...(body.conversationId
              ? { conversationId: body.conversationId }
              : {}),
            ...(body.userMessage ? { userMessage: body.userMessage } : {}),
            ...(body.assistantMessage
              ? { assistantMessage: body.assistantMessage }
              : {}),
          },
        }
      )
      simulatorArtifacts = [artifact, ...simulatorArtifacts]
      return { handled: true, status: 201, body: artifact }
    }

    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const page = Math.max(Number(params.get("page") ?? "1") || 1, 1)
    const pageSize = Math.min(
      Math.max(
        Number(params.get("pageSize") ?? params.get("maxItems") ?? "10") || 10,
        1
      ),
      100
    )
    const artifactType = params.get("artifactType") ?? ""
    const fileType = params.get("fileType") ?? ""
    const contentType = params.get("contentType") ?? ""
    const exactPath = params.get("path") ?? ""
    const projectDir = params.get("projectDir") ?? ""
    const filteredArtifacts = simulatorArtifacts.filter((artifact) => {
      if (artifactType && artifact.artifactType !== artifactType) return false
      if (fileType && artifact.fileType !== fileType) return false
      if (contentType && artifact.contentType !== contentType) return false
      if (exactPath && artifact.path !== exactPath) return false
      if (projectDir) {
        const meta = (artifact.metadata ?? {}) as Record<string, unknown>
        if (meta.projectDir !== projectDir) return false
      }
      return true
    })
    const pageStart = (page - 1) * pageSize
    const items = filteredArtifacts.slice(pageStart, pageStart + pageSize)
    const nextPage =
      pageStart + items.length < filteredArtifacts.length ? page + 1 : undefined

    return {
      handled: true,
      status: 200,
      body: {
        items: items.map(({ content: _content, ...rest }) => ({
          ...rest,
          content: "",
        })),
        page,
        ...(nextPage ? { nextPage } : {}),
        pageSize,
        total: filteredArtifacts.length,
      },
    }
  }

  const smartNameMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts\/([^/?]+)\/smart-name(?:\?|$)/
  )
  if (smartNameMatch && method === "POST") {
    const id = decodeURIComponent(smartNameMatch[2])
    const artifact = simulatorArtifacts.find((item) => item.id === id)
    if (!artifact) return { handled: true, status: 404 }
    const dir = artifact.path.slice(0, artifact.path.lastIndexOf("/") + 1)
    const extension = artifact.path.match(/\.[^./]+$/)?.[0] ?? ""
    const filename = `memory-map-sketch${extension}`
    const updated = {
      ...artifact,
      path: dir + filename,
      title: filename,
      revision: artifact.revision + 1,
    }
    simulatorArtifacts = simulatorArtifacts.map((item) =>
      item.id === id ? updated : item
    )
    return { handled: true, status: 200, body: updated }
  }

  // Artifact subjects (knowledge-graph subjects extracted from a file). Must be
  // matched BEFORE the generic /artifacts/{id} handler below, which would
  // otherwise swallow this path and return an artifact body.
  const artifactSubjectsMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts\/([^/?]+)\/subjects(?:\?|$)/
  )
  if (artifactSubjectsMatch) {
    const artifactId = decodeURIComponent(artifactSubjectsMatch[2])
    // Distinct fixtures per artifact so the simulator exercises the states the
    // panel exists to distinguish, not just the happy path.
    if (artifactId === "sim-artifact-short") {
      return {
        handled: true,
        status: 200,
        body: {
          artifactId,
          status: "pending",
          revision: 1,
          attempts: 0,
          subjects: [],
        },
      }
    }
    return {
      handled: true,
      status: 200,
      body: {
        artifactId,
        status: "extracted",
        summary:
          "Staged plan for Google Drive access, favoring user-selected files over workspace-wide scopes.",
        revision: 1,
        attempts: 0,
        extractedAt: "2026-08-01T12:00:00Z",
        subjects: [
          {
            id: "sim-subject-drive-rollout",
            subjectText: "Google Drive access rollout",
            description:
              "Staged trust approach: selected files first, broader scopes only when partners require them.",
            subjectType: "project",
            originKind: "artifact",
            isKeySubject: true,
            sources: ["artifact"],
            linkedAt: "2026-08-01T12:00:00Z",
          },
          {
            id: "sim-subject-artifacts",
            subjectText: "Artifacts",
            description: "Durable file trail attached to the right agent.",
            subjectType: "topic",
            // Reached from a conversation too — this is the convergence badge.
            originKind: "mixed",
            isKeySubject: true,
            sources: ["artifact", "ditto"],
            linkedAt: "2026-08-01T12:00:00Z",
          },
          {
            id: "sim-subject-launch-partners",
            subjectText: "Launch partners",
            subjectType: "topic",
            originKind: "artifact",
            isKeySubject: false,
            sources: ["artifact"],
            linkedAt: "2026-08-01T12:00:00Z",
          },
        ],
      },
    }
  }

  const artifactShareMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts\/([^/?]+)\/share$/
  )
  if (artifactShareMatch) {
    const agentId = decodeURIComponent(artifactShareMatch[1])
    const artifactId = decodeURIComponent(artifactShareMatch[2])
    const artifact = simulatorArtifacts.find(
      (item) => item.id === artifactId && item.agentId === agentId
    )
    if (!artifact) {
      return {
        handled: true,
        status: 404,
        body: { error: "artifact not found" },
      }
    }

    const shareKey = getSimulatorShareKey(agentId, artifactId)
    const existingShare = simulatorArtifactShares.get(shareKey)

    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: existingShare ?? makeUnpublishedSimulatorShare(agentId, artifact),
      }
    }

    if (method === "PUT") {
      if (!simulatorUser.username) {
        return {
          handled: true,
          status: 403,
          body: { error: "handle required" },
        }
      }

      if (!canPublishSimulatorArtifact(artifact)) {
        return {
          handled: true,
          status: 400,
          body: { error: "unsupported artifact type" },
        }
      }

      const requestedVisibility = (
        (options.body ?? {}) as { visibility?: string }
      ).visibility
      const visibility =
        requestedVisibility === "friends" || requestedVisibility === "shared"
          ? requestedVisibility
          : "public"
      const share = makePublishedSimulatorShare(
        agentId,
        artifact,
        existingShare,
        visibility
      )
      simulatorArtifactShares.set(shareKey, share)
      return { handled: true, status: 200, body: share }
    }

    if (method === "DELETE") {
      if (existingShare) {
        simulatorArtifactShares.set(shareKey, {
          ...existingShare,
          published: false,
          visibility: "",
          publicUrl: "",
          updatedAt: new Date().toISOString(),
        })
      }
      return { handled: true, status: 204 }
    }

    return { handled: true, status: 405 }
  }

  if (
    method === "GET" &&
    /^\/api\/v5\/artifact-folder-suggestions(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { suggestions: [] },
    }
  }

  if (/^\/api\/v5\/agents\/[^/]+\/artifacts\/[^?]+/.test(path)) {
    const artifactId = getArtifactIdFromPath(path)
    const artifact = simulatorArtifacts.find((item) => item.id === artifactId)
    if (!artifact) {
      return {
        handled: true,
        status: 404,
        body: { error: "artifact not found" },
      }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        path?: string
        title?: string
        content?: string
      }
      const nextContent = body.content ?? artifact.content
      const updated = {
        ...artifact,
        path: body.path ?? artifact.path,
        title: body.title || artifact.title,
        content: nextContent,
        revision: artifact.revision + 1,
        sizeBytes: new TextEncoder().encode(nextContent).length,
        totalLines: lineCount(nextContent),
        updatedAt: new Date().toISOString(),
      }
      simulatorArtifacts = simulatorArtifacts.map((item) =>
        item.id === artifact.id ? updated : item
      )
      return { handled: true, status: 200, body: updated }
    }

    if (method === "DELETE") {
      simulatorArtifacts = simulatorArtifacts.filter(
        (item) => item.id !== artifact.id
      )
      return { handled: true, status: 204 }
    }

    return {
      handled: true,
      status: 200,
      body: {
        artifact: { ...artifact, content: "" },
        startLine: 1,
        endLine: artifact.totalLines,
        totalLines: artifact.totalLines,
        totalBytes: artifact.sizeBytes,
        revision: artifact.revision,
        truncated: false,
        logicalLineWrapping: false,
        maxDisplayLineBytes: 0,
        content: artifact.content,
        hint: "",
      },
    }
  }

  return { handled: false }
}

export async function fetchDittoAPI<TSchema extends ZodType<unknown>>(
  url: string | ((userId: string) => string),
  schema: TSchema,
  options: FetchDittoAPIOptions = {}
): Promise<Result<z.infer<TSchema>>> {
  try {
    const requestPath = requestPathFor(url)
    const simulatorResponse = handleSimulatorRequest(requestPath, options)

    if (simulatorResponse.handled) {
      if (simulatorResponse.delayMs && simulatorResponse.delayMs > 0) {
        await delay(simulatorResponse.delayMs)
      }

      if (simulatorResponse.status >= 400) {
        return {
          err: new DittoHTTPError(
            simulatorResponse.status,
            `HTTP ${simulatorResponse.status}: Simulator request failed`,
            { payload: simulatorResponse.body }
          ),
        }
      }

      if (simulatorResponse.status === 204) {
        return { ok: undefined as z.infer<TSchema> }
      }

      const parseResult = schema.safeParse(simulatorResponse.body)
      if (!parseResult.success) {
        console.error(
          `"[fetchDittoAPI] Zod validation failed: for simulator path ${requestPath}`,
          z.treeifyError(parseResult.error)
        )
        return {
          err: new ResponseValidationError(
            `Invalid response: ${parseResult.error.message}`,
            { cause: parseResult.error }
          ),
        }
      }

      return { ok: parseResult.data }
    }

    const response = await fetchWithDittoHeaders(url, {
      method: options.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    })
    if (response.status === 401) {
      return { err: new AuthRequiredError() }
    }
    const contentLength = response.headers.get("content-length")
    let text = ""
    try {
      text = await response.text()
    } catch (error) {
      if (!response.ok) {
        return {
          err: new DittoHTTPError(
            response.status,
            `HTTP ${response.status}: Unknown error`,
            { cause: error, bodyText: "Unknown error" }
          ),
        }
      }
      throw error
    }

    if (!response.ok) {
      return { err: parseDittoErrorResponse(response, text) }
    }

    if (response.status === 204 || contentLength === "0" || !text) {
      return { ok: undefined as z.infer<TSchema> }
    }
    const rawData: unknown = JSON.parse(text)
    const parseResult = schema.safeParse(rawData)
    if (!parseResult.success) {
      console.error(
        `"[fetchDittoAPI] Zod validation failed: for path ${url}`,
        z.treeifyError(parseResult.error)
      )
      return {
        err: new ResponseValidationError(
          `Invalid response: ${parseResult.error.message}`,
          { cause: parseResult.error }
        ),
      }
    }
    return { ok: parseResult.data }
  } catch (error) {
    console.error(
      `[fetchDittoAPI] Error for simulator path ${requestPathFor(url)}:`,
      error
    )
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

export async function fetchDittoAPIOrThrow<TSchema extends ZodType<unknown>>(
  url: string | ((userId: string) => string),
  schema: TSchema,
  options: FetchDittoAPIOptions = {}
): Promise<z.infer<TSchema>> {
  const result = await fetchDittoAPI(url, schema, options)
  if (result.err) {
    throw result.err
  }
  if (!("ok" in result)) {
    throw new Error("No data returned")
  }
  if (result.ok === undefined) {
    return undefined as z.infer<TSchema>
  }
  return result.ok
}

export function parseDittoErrorResponse(
  response: Response,
  text: string
): Error {
  const contentType = response.headers.get("content-type") ?? ""
  const trimmedText = text.trim()

  if (contentType.includes("application/problem+json")) {
    const parsed = tryParseJSON(trimmedText)
    if (isProblemDetail(parsed)) {
      return new ProblemDetailError(parsed)
    }
  }

  const parsed = tryParseJSON(trimmedText)
  if (isBackendErrorPayload(parsed)) {
    if (parsed.status === 402) return ErrorPaymentRequired
    return new DittoBackendError(parsed, { bodyText: trimmedText })
  }

  if (response.status === 402) {
    return ErrorPaymentRequired
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    "message" in parsed &&
    typeof (parsed as { message?: unknown }).message === "string"
  ) {
    return new DittoHTTPError(
      response.status,
      `HTTP ${response.status}: ${(parsed as { message: string }).message}`,
      { payload: parsed, bodyText: trimmedText }
    )
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    "error" in parsed &&
    typeof (parsed as { error?: unknown }).error === "string"
  ) {
    return new DittoHTTPError(
      response.status,
      `HTTP ${response.status}: ${(parsed as { error: string }).error}`,
      { payload: parsed, bodyText: trimmedText }
    )
  }

  return new DittoHTTPError(
    response.status,
    `HTTP ${response.status}: ${trimmedText || "Unknown error"}`,
    { bodyText: trimmedText || "Unknown error" }
  )
}

function tryParseJSON(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
