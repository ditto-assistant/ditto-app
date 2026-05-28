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
import { SIMULATOR_EMAIL, SIMULATOR_USER_ID } from "./simulatorConfig"
import {
  listSimulatorConversations,
  listSimulatorSessions,
  makeSimulatorMemory,
  simulatorTimestamp,
} from "./mockChatState"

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
  publicUrl: string
  username: string
  title: string
  contentType: string
  createdAt: string
  updatedAt: string
}

type SimulatorResponse =
  | { handled: true; status: number; body?: unknown }
  | { handled: false }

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
]

let simulatorArtifactShares = new Map<string, SimulatorArtifactShare>()
let simulatorTOSAccepted = false
let simulatorUserAcknowledgements: Array<{
  acknowledgementKey: string
  metadata?: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
}> = []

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
  subscriptionStatus: "active",
  cancelAtPeriodEnd: false,
  planTier: 2,
  openRouterKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-or-...demo",
  },
  preferences: {
    preferredModels: {
      mainModel: "gpt-5.4-mini",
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
    memory: {
      shortTermMemoryCount: 20,
      longTermMemoryChain: [],
    },
    enterKeyBehavior: "send",
    voice: {
      readAloudVoice: "en-US-Chirp3-HD-Charon",
    },
    reasoningEffort: "",
  },
}

const simulatorKeyStorageProviders = [
  {
    id: "openrouter",
    displayName: "OpenRouter",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://openrouter.ai/keys",
  },
  {
    id: "openai",
    displayName: "OpenAI",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://platform.openai.com/api-keys",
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
    id: "google-ai",
    displayName: "Google AI Studio",
    category: "llm",
    keyType: "api-key",
    docsUrl: "https://aistudio.google.com/app/apikey",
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
]

const simulatorKeyStorage = [
  {
    configured: true,
    provider: "openrouter",
    enabled: true,
    keyHint: "sk-or-...demo",
    keyType: "bearer",
  },
]

const simulatorOpenRouterModels = [
  {
    id: "openai/gpt-5.4-mini",
    canonicalSlug: "openai/gpt-5.4-mini",
    name: "GPT-5.4 Mini",
    created: 1800000000,
    description: "Fast tool-capable simulator model.",
    contextLength: 256000,
    maxCompletionTokens: 16000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "temperature"],
    pricing: { prompt: "0.0000004", completion: "0.0000016", request: "0" },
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
]

const simulatorMainModel = {
  name: simulatorUser.preferences.preferredModels.mainModel,
  openrouterName: "openai/gpt-5.4-mini",
  displayName: "GPT-5.4 Mini",
  description: "Fast simulator model for local UI checks.",
  version: "simulator",
  provider: "openai",
  modelFamily: "gpt-5.4",
  modelFamilyDisplayName: "GPT-5.4",
  modelFlavor: "Mini",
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
  existing?: SimulatorArtifactShare
): SimulatorArtifactShare => {
  const now = new Date().toISOString()
  const shareId = existing?.shareId || getSimulatorShareId(artifact.id)
  return {
    artifactId: artifact.id,
    agentId,
    shareId,
    published: true,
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

const simulatorPersonalityAssessments = {
  results: [
    {
      assessmentId: "big-five",
      sessionId: "sim-personality-latest",
      runId: "22222222-2222-2222-2222-222222222222",
      delta: {
        summary:
          "Agreeableness increased by 0.7 points since the previous assessment.",
        changes: [
          {
            key: "agreeableness",
            label: "Agreeableness",
            current: 3.7,
            previous: 3.0,
            delta: 0.7,
          },
          {
            key: "openness",
            label: "Openness",
            current: 3.5,
            previous: 3.2,
            delta: 0.3,
          },
        ],
      },
      updatedAt: "2026-05-03T19:00:00.000Z",
      data: {
        assessment_id: "big-five",
        session_id: "sim-personality-latest",
        name: "Big Five",
        description: "Measures five broad dimensions of personality",
        insight_summary:
          "Agreeableness is currently your strongest Big Five signal at 3.7/5.",
        insights: [
          "Agreeableness is currently your strongest Big Five signal at 3.7/5.",
          "Agreeableness increased by 0.7 points since the previous assessment.",
        ],
        completed_at: "2026-05-03T19:00:00.000Z",
        results: {
          summary:
            "Your profile shows a collaborative, steady style with growing openness to new ideas.",
          descriptions: [
            "You tend to keep conversations constructive.",
            "You are most energized by clear, useful collaboration.",
          ],
          dimension_scores: {
            agreeableness: {
              name: "Agreeableness",
              score: 3.7,
              level: "high",
              description: "Cooperative and considerate in conversation.",
            },
            conscientiousness: {
              name: "Conscientiousness",
              score: 3.5,
              level: "high",
              description: "Prefers plans and reliable follow-through.",
            },
            openness: {
              name: "Openness",
              score: 3.5,
              level: "moderate",
              description: "Curious, with a practical filter.",
            },
            extraversion: {
              name: "Extraversion",
              score: 3.1,
              level: "moderate",
              description: "Comfortable engaging when there is a clear goal.",
            },
            neuroticism: {
              name: "Neuroticism",
              score: 2.6,
              level: "moderate",
              description: "Generally composed under ordinary pressure.",
            },
          },
        },
        answers: [],
        questions_answered: 44,
        started_at: 1770000000,
        completed: true,
      },
    },
    {
      assessmentId: "disc",
      sessionId: "sim-personality-latest",
      runId: "22222222-2222-2222-2222-222222222222",
      updatedAt: "2026-05-03T19:00:00.000Z",
      data: {
        assessment_id: "disc",
        session_id: "sim-personality-latest",
        name: "DISC",
        description: "DISC personality profile assessment",
        insight_summary: "Influence is your strongest DISC mode at 38%.",
        insights: ["Influence is your strongest DISC mode at 38%."],
        completed_at: "2026-05-03T19:00:00.000Z",
        results: {
          profile_summary: "Influence with a secondary Dominance style.",
          profile_description:
            "You communicate with energy, persuasion, and directness.",
          dimension_scores: {
            influence: { name: "Influence", score: 3.8, percentage: 38 },
            dominance: { name: "Dominance", score: 3.2, percentage: 32 },
            steadiness: { name: "Steadiness", score: 1.8, percentage: 18 },
            compliance: { name: "Compliance", score: 1.2, percentage: 12 },
          },
          primary_style: {
            id: "influence",
            name: "Influence",
            description: "Persuasive and relationship-oriented.",
          },
          secondary_style: {
            id: "dominance",
            name: "Dominance",
            description: "Direct and outcome-focused.",
          },
        },
        answers: [],
        questions_answered: 28,
        started_at: 1770000000,
        completed: true,
      },
    },
    {
      assessmentId: "mbti",
      sessionId: "sim-personality-latest",
      runId: "22222222-2222-2222-2222-222222222222",
      updatedAt: "2026-05-03T19:00:00.000Z",
      data: {
        assessment_id: "mbti",
        session_id: "sim-personality-latest",
        name: "MBTI",
        description: "Myers-Briggs Type Indicator personality assessment",
        insight_summary:
          "Current type estimate is ISTP; use the clarity score as confidence rather than a fixed label.",
        insights: [
          "Current type estimate is ISTP; use the clarity score as confidence rather than a fixed label.",
        ],
        completed_at: "2026-05-03T19:00:00.000Z",
        results: {
          personality_type: "ISTP",
          type_description:
            "Practical, observant, and comfortable improving systems by testing them.",
          dimension_details: {
            introversion_extraversion: {
              preference: "Introversion",
              strength: 54,
            },
            sensing_intuition: { preference: "Sensing", strength: 52 },
            thinking_feeling: { preference: "Thinking", strength: 57 },
            judging_perceiving: { preference: "Perceiving", strength: 51 },
          },
        },
        answers: [],
        questions_answered: 36,
        started_at: 1770000000,
        completed: true,
      },
    },
  ],
  history: [
    {
      assessmentId: "big-five",
      sessionId: "sim-personality-latest",
      runId: "22222222-2222-2222-2222-222222222222",
      runStatus: "completed",
      messageCount: 68,
      completedAt: "2026-05-03T19:00:00.000Z",
      updatedAt: "2026-05-03T19:00:00.000Z",
      delta: {
        summary:
          "Agreeableness increased by 0.7 points since the previous assessment.",
        changes: [
          {
            key: "agreeableness",
            label: "Agreeableness",
            current: 3.7,
            previous: 3.0,
            delta: 0.7,
          },
        ],
      },
    },
    {
      assessmentId: "big-five",
      sessionId: "sim-personality-previous",
      runId: "11111111-1111-1111-1111-111111111111",
      runStatus: "completed",
      messageCount: 42,
      completedAt: "2026-04-28T17:30:00.000Z",
      updatedAt: "2026-04-28T17:30:00.000Z",
    },
  ],
}

type SimulatorPersonalitySteer = {
  id: string
  assessmentId: string
  dimensionId: string
  steerType: string
  target: string
  note: string
  value?: unknown
  sourceAssessmentRunId: string
  createdAt: string
  updatedAt: string
}

const simulatorPersonalitySteers: SimulatorPersonalitySteer[] = [
  {
    id: "sim-personality-steer-1",
    assessmentId: "big-five",
    dimensionId: "openness",
    steerType: "note",
    target: "dimension-score",
    note: "Treat work-context planning as conscientiousness, not low openness.",
    value: { context: "work" },
    sourceAssessmentRunId: "22222222-2222-2222-2222-222222222222",
    createdAt: "2026-05-03T19:10:00.000Z",
    updatedAt: "2026-05-03T19:10:00.000Z",
  },
]

const handleSimulatorRequest = (
  path: string,
  options: FetchDittoAPIOptions
): SimulatorResponse => {
  const method = options.method ?? "GET"

  const modelDetailsMatch = path.match(
    /^\/api\/v5\/models\/prompt\?modelId=([^&]+)/
  )
  if (method === "GET" && modelDetailsMatch) {
    const modelId = decodeURIComponent(modelDetailsMatch[1])
    const openRouterModel = simulatorOpenRouterModels.find(
      (model) => model.id === modelId
    )
    return {
      handled: true,
      status: 200,
      body: {
        ...simulatorMainModel,
        name: modelId,
        openrouterName: modelId.includes("/") ? modelId : undefined,
        displayName: openRouterModel?.name ?? simulatorMainModel.displayName,
        description:
          openRouterModel?.description ?? simulatorMainModel.description,
        provider: modelId.includes("/")
          ? modelId.split("/")[0]
          : simulatorMainModel.provider,
        modelFamilyDisplayName:
          openRouterModel?.name ?? simulatorMainModel.modelFamilyDisplayName,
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
        models: pageModels,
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
        models: pageModels,
        recommendedModelIds: ["openai/gpt-5.4-mini"],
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

  if (path === "/api/v3/voices") {
    return {
      handled: true,
      status: 200,
      body: { voices: [] },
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

  if (path === "/api/v2/mcp/keys") {
    return {
      handled: true,
      status: 200,
      body: { keys: [] },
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
      body: simulatorUser,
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
      body: { count: 68 },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/assessments/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: simulatorPersonalityAssessments,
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
          lastAssessmentTime: "2026-05-03T19:00:00.000Z",
          messageCount: 68,
          startedAt: "2026-05-03T18:59:00.000Z",
          completedAt: "2026-05-03T19:00:00.000Z",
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
          canRun: false,
          lastAssessmentTime: "2026-05-03T19:00:00.000Z",
          hoursRemaining: 22,
        },
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/assessment/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        success: true,
        message: "Simulator personality assessment started.",
        jobId: "sim-personality-job",
        status: "processing",
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/steers(?:\?|$)/.test(path)) {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        assessmentId?: string
        dimensionId?: string
        steerType?: string
        target?: string
        note?: string
        value?: unknown
        sourceAssessmentRunId?: string
      }
      const steer = {
        id: `sim-personality-steer-${simulatorPersonalitySteers.length + 1}`,
        assessmentId: body.assessmentId ?? "",
        dimensionId: body.dimensionId ?? "",
        steerType: body.steerType ?? "note",
        target: body.target ?? "assessment",
        note: body.note ?? "",
        value: body.value,
        sourceAssessmentRunId: body.sourceAssessmentRunId ?? "",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      simulatorPersonalitySteers.unshift(steer)
      return {
        handled: true,
        status: 200,
        body: { steers: [steer] },
      }
    }

    return {
      handled: true,
      status: 200,
      body: { steers: simulatorPersonalitySteers },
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

  if (/^\/api\/v4\/users\/[^/]+\/google\/status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        isConnected: false,
        gmailEnabled: false,
        calendarEnabled: false,
        docsEnabled: false,
        sheetsEnabled: false,
        gcpProjectId: null,
        accounts: [],
      },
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

  if (/^\/api\/v3\/users\/[^/]+\/drafts/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: options.method === "PATCH" ? undefined : { prompt: "" },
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
    return {
      handled: true,
      status: 200,
      body: listSimulatorSessions(),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/prompt\/status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { isStreaming: false },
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
    const filteredArtifacts = simulatorArtifacts.filter((artifact) => {
      if (artifactType && artifact.artifactType !== artifactType) return false
      if (fileType && artifact.fileType !== fileType) return false
      if (contentType && artifact.contentType !== contentType) return false
      if (exactPath && artifact.path !== exactPath) return false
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

      const share = makePublishedSimulatorShare(
        agentId,
        artifact,
        existingShare
      )
      simulatorArtifactShares.set(shareKey, share)
      return { handled: true, status: 200, body: share }
    }

    if (method === "DELETE") {
      if (existingShare) {
        simulatorArtifactShares.set(shareKey, {
          ...existingShare,
          published: false,
          publicUrl: "",
          updatedAt: new Date().toISOString(),
        })
      }
      return { handled: true, status: 204 }
    }

    return { handled: true, status: 405 }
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

function parseDittoErrorResponse(response: Response, text: string): Error {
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
