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

type SimulatorResponse =
  | { handled: true; status: number; body?: unknown }
  | { handled: false }

const simulatorTimestamp = "2026-04-30T00:00:00.000Z"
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

If you can read this paragraph after scrolling, the preview region is correctly scrollable.`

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
  subscriptionStatus: "active",
  cancelAtPeriodEnd: false,
  planTier: 2,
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

const requestPathFor = (url: string | ((userId: string) => string)) => {
  const rawURL = typeof url === "function" ? url(SIMULATOR_USER_ID) : url
  if (rawURL.startsWith("http")) {
    return new URL(rawURL).pathname + new URL(rawURL).search
  }
  return rawURL
}

const getArtifactIdFromPath = (path: string) => {
  const match = path.match(/^\/api\/v5\/agents\/[^/]+\/artifacts\/([^?]+)/)
  return match ? decodeURIComponent(match[1]) : ""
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

const makeSimulatorMemory = (
  id: string,
  prompt: string,
  response: string,
  timestamp = simulatorTimestamp
) => ({
  id,
  score: 1,
  timestamp,
  vector_distance: 0.82,
  depth: 0,
  input: [{ type: "text", content: prompt }],
  output: [{ type: "text", content: response }],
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

  if (path === "/api/v4/models") {
    return {
      handled: true,
      status: 200,
      body: { families: [] },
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

  if (/^\/api\/v2\/users\/[^/]+$/.test(path)) {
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
      body: {
        items: [
          {
            id: "main",
            type: "chat",
            title: "Main Agent",
            status: "active",
            metadata: null,
            createdAt: simulatorTimestamp,
            updatedAt: simulatorTimestamp,
          },
        ],
        nextCursor: "",
      },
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
    return {
      handled: true,
      status: 200,
      body: { items: [], nextCursor: "" },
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
    console.error("[fetchDittoAPI] Error:", error)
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
