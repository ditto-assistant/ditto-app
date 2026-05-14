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
import { SIMULATOR_USER_ID } from "./simulatorConfig"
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

const simulatorArtifactContent = `# Simulator Artifact QA

This markdown file exists so the local simulator can exercise the artifacts workspace without a backend service.

## Goals

- Verify the markdown preview has its own scroll container.
- Verify mobile workspace split panes can be resized.
- Verify presented artifacts can open as reader-first sheets.

## Long Markdown Body

1. The first section should be immediately visible.
2. Scrolling should reveal this numbered list.
3. The preview should not move the whole modal.
4. The artifact list should stay independently usable.
5. A visible divider should sit between the list and preview.
6. Dragging the divider should resize the panes.
7. Tapping the divider should expand the preview.
8. Tapping again should restore the split layout.
9. Desktop sidebars should scroll the same preview body.
10. Reader mode should hide editing controls.
11. Reader mode should leave room for the chat underneath.
12. The modal should not randomly occupy the full viewport.
13. Markdown headings should remain readable.
14. Lists should have comfortable line spacing.
15. Tables should stay inside the preview.
16. The final rows should be reachable by scrolling.

## Table

| Surface | Expected behavior |
| --- | --- |
| Mobile workspace | List above, preview below |
| Mobile reader | Half-height document preview |
| Desktop sidebar | Scrollable preview in the right panel |

## Final Notes

If you can read this paragraph after scrolling, the preview region is correctly scrollable.

${Array.from({ length: 36 }, (_, index) => {
  const section = index + 1
  return `## Scroll QA Section ${section}

This repeated section keeps the simulator document long enough to inspect the artifact viewer well below the first screen. The document surface should remain one continuous reader/editor surface with no inset card, clipped border, or mismatched background band.

1. Section ${section} starts after a real vertical scroll.
2. The heading, paragraph, and list should all share the same background.
3. The artifact header should stay separate from the document content.
4. Scrolling should never reveal an old input-card boundary.

> Checkpoint ${section}: this callout should align with the surrounding markdown rhythm.`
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
    "simulator_artifact_qa.md",
    "Simulator Artifact QA",
    simulatorArtifactContent
  ),
  makeArtifact(
    "sim-artifact-short",
    "quick_notes.md",
    "Quick Notes",
    "# Quick Notes\n\nA shorter simulator artifact."
  ),
  makeArtifact(
    "sim-bookmark-1",
    "bookmarks/sim-pair-1-artifact-workflow.bookmark",
    "Can you summarize the artifact workflow?",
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
        userMessage: "Can you summarize the artifact workflow?",
        assistantMessage:
          "Artifacts and bookmarks appear together so the workspace search can find saved files and conversations.",
        source: "simulator",
      },
    }
  ),
  makeArtifact(
    "sim-image-1",
    "uploads/simulator-image.png",
    "Simulator image preview",
    "",
    {
      artifactType: "attachment",
      fileType: "png",
      contentType: "image/png",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      downloadURL: "/icons/round/ditto-avatar-192x192.png",
      fileURL: "/icons/round/ditto-avatar-192x192.png",
      previewURL: "/icons/round/ditto-avatar-192x192.png",
      originalFilename: "simulator-image.png",
      messageRole: "input",
      metadata: { source: "simulator", kind: "image" },
    }
  ),
]

let simulatorArtifactShares = new Map<string, SimulatorArtifactShare>()

let simulatorBookmarks = [
  {
    id: "sim-bookmark-1",
    user_id: SIMULATOR_USER_ID,
    collection_id: "sim-collection-1",
    conversation_id: "sim-pair-1",
    bookmarked_at: simulatorTimestamp,
    user_message: "Can you summarize the artifact workflow?",
    assistant_message:
      "Artifacts and bookmarks appear together so the workspace search can find saved files and conversations.",
  },
]

const simulatorCollections = [
  {
    id: "sim-collection-1",
    user_id: SIMULATOR_USER_ID,
    title: "Bookmarked",
    description: "Simulator bookmarks",
    created_at: simulatorTimestamp,
    updated_at: simulatorTimestamp,
  },
]

const simulatorUser = {
  balance: 2500,
  email: "alex.demo@university.edu",
  firstName: "Alex",
  lastName: "Chen",
  username: "",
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
    id: "openai/gpt-5.5-pro",
    canonicalSlug: "openai/gpt-5.5-pro",
    name: "GPT-5.5 Pro",
    description: "High capability OpenRouter simulator model.",
    contextLength: 1050000,
    maxCompletionTokens: 128000,
    inputModalities: ["text", "image", "file"],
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
      content: "Please create an artifact I can use to test the workspace.",
    },
  ],
  output: [
    {
      type: "text",
      content:
        "Here is a simulator artifact. Use the Source button to open this originating memory.",
    },
  ],
})

const simulatorTopSubjectMemories = [
  makeSimulatorMemory(
    "sim-memory-graph-1",
    "Can you help polish the artifact browser?",
    "Yes. The artifact browser should keep a simple recent list first."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-2",
    "Create a resume draft for a backend role.",
    "I created a concise markdown resume draft with role-specific bullets."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-3",
    "What should the simulator cover for UI testing?",
    "The simulator should cover auth-free endpoints that unblock browser QA."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-4",
    "Make the memory graph colors easier to read.",
    "Use warm gold and muted subject colors instead of harsh black edges."
  ),
]

const simulatorTopSubjectDetails = {
  "sim-memory-graph-1": {
    id: "sim-memory-graph-1",
    firestorePairId: "sim-memory-graph-1",
    title: "Artifact browser polish",
    description: "Artifact workspace UI improvements.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-artifacts",
        subjectText: "Artifacts",
        description: "Saved files and previews.",
        pairCount: 6,
        isKeySubject: true,
      },
      {
        id: "sim-subject-mobile",
        subjectText: "Mobile UX",
        description: "Small-screen workspace behavior.",
        pairCount: 4,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-2": {
    id: "sim-memory-graph-2",
    firestorePairId: "sim-memory-graph-2",
    title: "Resume drafting",
    description: "Markdown resume artifact work.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-artifacts",
        subjectText: "Artifacts",
        description: "Saved files and previews.",
        pairCount: 6,
        isKeySubject: true,
      },
      {
        id: "sim-subject-writing",
        subjectText: "Writing",
        description: "Drafting and editing documents.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-3": {
    id: "sim-memory-graph-3",
    firestorePairId: "sim-memory-graph-3",
    title: "Simulator coverage",
    description: "Local simulator endpoint coverage.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-simulator",
        subjectText: "Simulator",
        description: "Auth-free local testing.",
        pairCount: 5,
        isKeySubject: true,
      },
      {
        id: "sim-subject-qa",
        subjectText: "QA",
        description: "Browser-visible checks.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-4": {
    id: "sim-memory-graph-4",
    firestorePairId: "sim-memory-graph-4",
    title: "Graph colors",
    description: "Memory network visual palette.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-memory-graph",
        subjectText: "Memory Graph",
        description: "Network visualization.",
        pairCount: 4,
        isKeySubject: true,
      },
      {
        id: "sim-subject-qa",
        subjectText: "QA",
        description: "Browser-visible checks.",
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
    title: "Artifacts",
    pairCount: 6,
    description: "Saved files and previews.",
  },
  {
    id: "sim-subject-simulator",
    title: "Simulator",
    pairCount: 5,
    description: "Auth-free local testing.",
  },
  {
    id: "sim-subject-memory-graph",
    title: "Memory Graph",
    pairCount: 4,
    description: "Network visualization.",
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
      },
    }
  }

  if (method === "GET" && path === "/api/v5/models/prompt-catalog") {
    return {
      handled: true,
      status: 200,
      body: {
        models: [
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
        ],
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
    const models = simulatorOpenRouterModels.filter((model) => {
      if (!query) return true
      return (
        model.id.toLowerCase().includes(query) ||
        model.name.toLowerCase().includes(query) ||
        model.description.toLowerCase().includes(query)
      )
    })
    return {
      handled: true,
      status: 200,
      body: {
        models,
        recommendedModelIds: ["openai/gpt-5.4-mini"],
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
            modelId: "openai/gpt-5.4-mini",
            rank: 20,
            label: "Balanced",
            metadata: { reason: "Simulator pick" },
          },
          {
            modelId: "openai/gpt-5.5-pro",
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
      body: { acknowledgements: [] },
    }
  }

  if (method === "PUT" && path === "/api/v5/user-acknowledgements") {
    const body = options.body as
      | { acknowledgementKey?: string; metadata?: Record<string, unknown> }
      | undefined
    return {
      handled: true,
      status: 200,
      body: {
        acknowledgementKey: body?.acknowledgementKey ?? "",
        metadata: body?.metadata ?? {},
      },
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
      body: { tiers: [] },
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
        content: "Simulator terms of service.",
        version: "simulator",
        published_at: simulatorTimestamp,
      },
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
        reasoningEffort?: string
      }
      if (body.preferredModels) {
        simulatorUser.preferences.preferredModels = {
          ...simulatorUser.preferences.preferredModels,
          ...body.preferredModels,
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
        has_accepted: true,
        tos_version: "simulator",
        accepted_at: simulatorTimestamp,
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
              "Use the simulator when auth or backend services are not required for frontend UI checks.",
            source: "simulator-notes",
            sourceContext: "Local QA",
            description: "Simulator testing guidance.",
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
      body: { prompt: "" },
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
