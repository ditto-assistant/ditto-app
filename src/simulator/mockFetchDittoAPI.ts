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

type SimulatorCollaborationAgent = {
  id: string
  uuid: string
  mainThreadID: string
  ownerType: "user" | "org"
  ownerOrgID: string
  title: string
  metadata: Record<string, unknown>
  profilePictureURL: string
  profilePictureFileURL: string
  profilePictureFileID: string
  profilePictureContentType: string
  profilePictureOriginalFilename: string
  profilePicturePrompt: string
  profilePictureSource: string
  profilePictureUpdatedAt: string
  lifecycleStatus: string
  createdAt: string
  updatedAt: string
}

type SimulatorCollaborationThread = {
  id: string
  agentID: string
  ownerType: "user" | "org"
  ownerOrgID: string
  type: string
  schemaVersion: string
  title: string
  status: string
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

type SimulatorFriendUserSummary = {
  uid: string
  username: string
  firstName: string
  lastName: string
}

type SimulatorFriendship = {
  id: number
  status: string
  direction?: "incoming" | "outgoing"
  requester: SimulatorFriendUserSummary
  recipient?: SimulatorFriendUserSummary | null
  friend?: SimulatorFriendUserSummary | null
  friendEmail?: string | null
  createdAt: string
  updatedAt: string
}

type SimulatorOrg = {
  id: string
  slug: string
  name: string
  description: string
  profilePictureDownloadURL: string
  profilePictureFileID: string
  profilePictureContentType: string
  metadata: Record<string, unknown>
  createdByUserID: string
  createdAt: string
  updatedAt: string
}

type SimulatorOrgMembership = {
  id: string
  orgID: string
  userID: string
  role: string
  status: string
  invitedByUserID: string
  createdAt: string
  updatedAt: string
}

type SimulatorProject = {
  id: string
  ownerType: "user" | "org"
  userID: string
  orgID: string
  title: string
  slug: string
  description: string
  goals: string
  status: string
  visibility: string
  defaultAgentUUID: string
  metadata: Record<string, unknown>
  createdByUserID: string
  createdAt: string
  updatedAt: string
  archivedAt: string
}

type SimulatorResourceACL = {
  id: string
  resourceType: string
  resourceID: string
  subjectType: string
  subjectUserID: string
  subjectOrgID: string
  subjectAgentUUID: string
  role: string
  status: string
  grantedByUserID: string
  expiresAt: string
  metadata: Record<string, unknown>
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

const simulatorOrgID = "11111111-1111-4111-8111-111111111111"
const simulatorAgentUUID = "22222222-2222-4222-8222-222222222222"
const simulatorResearchAgentUUID = "33333333-3333-4333-8333-333333333333"
const simulatorProjectID = "44444444-4444-4444-8444-444444444444"
const simulatorFriendUID = "sim-friend-morgan"
const simulatorIncomingFriendUID = "sim-friend-riley"
const simulatorOutgoingFriendUID = "sim-friend-casey"

const simulatorId = (prefix: string) =>
  `${prefix}-${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}`

const currentSimulatorTimestamp = () => new Date().toISOString()

let simulatorOrgs: SimulatorOrg[] = [
  {
    id: simulatorOrgID,
    slug: "ditto-labs",
    name: "Ditto Labs",
    description: "Simulator org for collaboration QA.",
    profilePictureDownloadURL: "",
    profilePictureFileID: "",
    profilePictureContentType: "",
    metadata: { source: "simulator" },
    createdByUserID: SIMULATOR_USER_ID,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

let simulatorOrgMemberships: SimulatorOrgMembership[] = [
  {
    id: "sim-membership-owner",
    orgID: simulatorOrgID,
    userID: SIMULATOR_USER_ID,
    role: "owner",
    status: "active",
    invitedByUserID: SIMULATOR_USER_ID,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-membership-morgan",
    orgID: simulatorOrgID,
    userID: simulatorFriendUID,
    role: "member",
    status: "active",
    invitedByUserID: SIMULATOR_USER_ID,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

let simulatorCollaborationAgents: SimulatorCollaborationAgent[] = [
  {
    id: "main",
    uuid: simulatorAgentUUID,
    mainThreadID: "main",
    ownerType: "user",
    ownerOrgID: "",
    title: "Main Agent",
    metadata: { source: "simulator" },
    profilePictureURL: "/icons/round/ditto-avatar-192x192.png",
    profilePictureFileURL: "",
    profilePictureFileID: "",
    profilePictureContentType: "",
    profilePictureOriginalFilename: "",
    profilePicturePrompt: "",
    profilePictureSource: "system",
    profilePictureUpdatedAt: simulatorTimestamp,
    lifecycleStatus: "active",
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-research-agent",
    uuid: simulatorResearchAgentUUID,
    mainThreadID: "sim-research-agent",
    ownerType: "org",
    ownerOrgID: simulatorOrgID,
    title: "Research Agent",
    metadata: { source: "simulator" },
    profilePictureURL: "",
    profilePictureFileURL: "",
    profilePictureFileID: "",
    profilePictureContentType: "",
    profilePictureOriginalFilename: "",
    profilePicturePrompt: "",
    profilePictureSource: "",
    profilePictureUpdatedAt: simulatorTimestamp,
    lifecycleStatus: "active",
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

let simulatorAgentThreads: SimulatorCollaborationThread[] = [
  {
    id: "main",
    agentID: "main",
    ownerType: "user",
    ownerOrgID: "",
    type: "chat",
    schemaVersion: "v5",
    title: "Main Agent",
    status: "active",
    metadata: { source: "simulator" },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-research-agent",
    agentID: "sim-research-agent",
    ownerType: "org",
    ownerOrgID: simulatorOrgID,
    type: "chat",
    schemaVersion: "v5",
    title: "Research Agent",
    status: "active",
    metadata: { source: "simulator" },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-research-brief",
    agentID: "sim-research-agent",
    ownerType: "org",
    ownerOrgID: simulatorOrgID,
    type: "chat",
    schemaVersion: "v5",
    title: "Market brief",
    status: "active",
    metadata: { source: "simulator" },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

let simulatorProjects: SimulatorProject[] = [
  {
    id: simulatorProjectID,
    ownerType: "org",
    userID: "",
    orgID: simulatorOrgID,
    title: "Launch Workspace",
    slug: "launch-workspace",
    description: "Shared project for agent collaboration QA.",
    goals: "Keep project state, agent access, and ACL controls visible.",
    status: "active",
    visibility: "org",
    defaultAgentUUID: simulatorAgentUUID,
    metadata: { source: "simulator" },
    createdByUserID: SIMULATOR_USER_ID,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
    archivedAt: "",
  },
]

let simulatorResourceACLs: SimulatorResourceACL[] = [
  {
    id: "sim-project-acl-viewer",
    resourceType: "project",
    resourceID: simulatorProjectID,
    subjectType: "user",
    subjectUserID: simulatorFriendUID,
    subjectOrgID: "",
    subjectAgentUUID: "",
    role: "viewer",
    status: "active",
    grantedByUserID: SIMULATOR_USER_ID,
    expiresAt: "",
    metadata: { source: "simulator" },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-agent-acl-org",
    resourceType: "agent",
    resourceID: "sim-research-agent",
    subjectType: "org",
    subjectUserID: "",
    subjectOrgID: simulatorOrgID,
    subjectAgentUUID: "",
    role: "participant",
    status: "active",
    grantedByUserID: SIMULATOR_USER_ID,
    expiresAt: "",
    metadata: { source: "simulator" },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-agent-project-runner",
    resourceType: "project",
    resourceID: simulatorProjectID,
    subjectType: "agent",
    subjectUserID: "",
    subjectOrgID: "",
    subjectAgentUUID: simulatorResearchAgentUUID,
    role: "runner",
    status: "active",
    grantedByUserID: SIMULATOR_USER_ID,
    expiresAt: "",
    metadata: { source: "simulator" },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

const simulatorCurrentUser: SimulatorFriendUserSummary = {
  uid: SIMULATOR_USER_ID,
  username: "peyton",
  firstName: "Peyton",
  lastName: "",
}

let simulatorFriendships: SimulatorFriendship[] = [
  {
    id: 1,
    status: "accepted",
    requester: simulatorCurrentUser,
    recipient: {
      uid: simulatorFriendUID,
      username: "morgan",
      firstName: "Morgan",
      lastName: "Lee",
    },
    friend: {
      uid: simulatorFriendUID,
      username: "morgan",
      firstName: "Morgan",
      lastName: "Lee",
    },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: 2,
    status: "pending",
    direction: "incoming",
    requester: {
      uid: simulatorIncomingFriendUID,
      username: "riley",
      firstName: "Riley",
      lastName: "Chen",
    },
    recipient: simulatorCurrentUser,
    friend: {
      uid: simulatorIncomingFriendUID,
      username: "riley",
      firstName: "Riley",
      lastName: "Chen",
    },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: 3,
    status: "pending",
    direction: "outgoing",
    requester: simulatorCurrentUser,
    recipient: {
      uid: simulatorOutgoingFriendUID,
      username: "casey",
      firstName: "Casey",
      lastName: "Park",
    },
    friend: {
      uid: simulatorOutgoingFriendUID,
      username: "casey",
      firstName: "Casey",
      lastName: "Park",
    },
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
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

const simulatorMainModel = {
  name: simulatorUser.preferences.preferredModels.mainModel,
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
  const pathname = path.split("?")[0]

  const modelDetailsMatch = path.match(/^\/api\/v2\/services\/prompt\/([^?]+)/)
  if (method === "GET" && modelDetailsMatch) {
    return {
      handled: true,
      status: 200,
      body: {
        ...simulatorMainModel,
        name: decodeURIComponent(modelDetailsMatch[1]),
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

  const friendsMatch = pathname.match(/^\/api\/v4\/users\/[^/]+\/friends$/)
  if (friendsMatch) {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        username?: string
        email?: string
      }
      const now = currentSimulatorTimestamp()
      const username = body.username?.replace(/^@/, "") || ""
      const recipient = username
        ? {
            uid: `sim-friend-${username}`,
            username,
            firstName: username.charAt(0).toUpperCase() + username.slice(1),
            lastName: "",
          }
        : null
      const friendship: SimulatorFriendship = {
        id: Date.now(),
        status: "pending",
        direction: "outgoing",
        requester: simulatorCurrentUser,
        recipient,
        friend: recipient,
        friendEmail: body.email || null,
        createdAt: now,
        updatedAt: now,
      }
      simulatorFriendships = [friendship, ...simulatorFriendships]
      return { handled: true, status: 201, body: friendship }
    }

    return {
      handled: true,
      status: 200,
      body: simulatorFriendships.filter(
        (friendship) => friendship.status === "accepted"
      ),
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/friends\/requests$/.test(pathname)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const direction = params.get("direction") || "all"
    return {
      handled: true,
      status: 200,
      body: simulatorFriendships.filter(
        (friendship) =>
          friendship.status === "pending" &&
          (direction === "all" || friendship.direction === direction)
      ),
    }
  }

  const friendshipMatch = pathname.match(
    /^\/api\/v4\/users\/[^/]+\/friends\/([^/]+)$/
  )
  if (friendshipMatch) {
    const friendshipId = Number(decodeURIComponent(friendshipMatch[1]))
    if (method === "DELETE") {
      simulatorFriendships = simulatorFriendships.filter(
        (friendship) => friendship.id !== friendshipId
      )
      return { handled: true, status: 204 }
    }
    if (method === "PATCH") {
      const body = (options.body ?? {}) as { status?: string }
      simulatorFriendships = simulatorFriendships.map((friendship) =>
        friendship.id === friendshipId
          ? {
              ...friendship,
              status: body.status ?? friendship.status,
              direction: undefined,
              updatedAt: currentSimulatorTimestamp(),
            }
          : friendship
      )
      return { handled: true, status: 204 }
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/memory-sharing$/.test(pathname)) {
    if (method === "POST") {
      const now = currentSimulatorTimestamp()
      const body = (options.body ?? {}) as {
        friendUid?: string
        scope?: string
        threadId?: string
      }
      return {
        handled: true,
        status: 201,
        body: {
          id: simulatorId("sim-memory-share"),
          requesterUid: SIMULATOR_USER_ID,
          targetUid: body.friendUid ?? simulatorFriendUID,
          friendshipId: 1,
          status: "pending",
          scope: body.scope ?? "thread",
          threadId: body.threadId || null,
          createdAt: now,
          updatedAt: now,
          requesterUsername: simulatorCurrentUser.username,
          requesterFirstName: simulatorCurrentUser.firstName,
          requesterLastName: simulatorCurrentUser.lastName,
          targetUsername: "morgan",
          targetFirstName: "Morgan",
          targetLastName: "Lee",
        },
      }
    }

    return { handled: true, status: 200, body: [] }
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

  if (pathname === "/api/v5/orgs") {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        slug?: string
        name?: string
        description?: string
        metadata?: Record<string, unknown>
      }
      const now = currentSimulatorTimestamp()
      const org: SimulatorOrg = {
        id: simulatorId("sim-org"),
        slug: body.slug ?? "new-org",
        name: body.name ?? "New org",
        description: body.description ?? "",
        profilePictureDownloadURL: "",
        profilePictureFileID: "",
        profilePictureContentType: "",
        metadata: body.metadata ?? { source: "simulator" },
        createdByUserID: SIMULATOR_USER_ID,
        createdAt: now,
        updatedAt: now,
      }
      simulatorOrgs = [org, ...simulatorOrgs]
      simulatorOrgMemberships = [
        {
          id: simulatorId("sim-membership"),
          orgID: org.id,
          userID: SIMULATOR_USER_ID,
          role: "owner",
          status: "active",
          invitedByUserID: SIMULATOR_USER_ID,
          createdAt: now,
          updatedAt: now,
        },
        ...simulatorOrgMemberships,
      ]
      return { handled: true, status: 201, body: org }
    }

    return {
      handled: true,
      status: 200,
      body: { items: simulatorOrgs },
    }
  }

  const orgMatch = pathname.match(/^\/api\/v5\/orgs\/([^/]+)$/)
  if (orgMatch) {
    const orgId = decodeURIComponent(orgMatch[1])
    const org = simulatorOrgs.find((item) => item.id === orgId)
    if (!org) {
      return { handled: true, status: 404, body: { error: "org not found" } }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        slug?: string
        name?: string
        description?: string
        metadata?: Record<string, unknown>
      }
      const updated = {
        ...org,
        slug: body.slug ?? org.slug,
        name: body.name ?? org.name,
        description: body.description ?? org.description,
        metadata: body.metadata ?? org.metadata,
        updatedAt: currentSimulatorTimestamp(),
      }
      simulatorOrgs = simulatorOrgs.map((item) =>
        item.id === updated.id ? updated : item
      )
      return { handled: true, status: 200, body: updated }
    }

    return { handled: true, status: 200, body: org }
  }

  const orgMembersMatch = pathname.match(/^\/api\/v5\/orgs\/([^/]+)\/members$/)
  if (orgMembersMatch) {
    const orgId = decodeURIComponent(orgMembersMatch[1])
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        userID?: string
        role?: string
        status?: string
      }
      const now = currentSimulatorTimestamp()
      const membership: SimulatorOrgMembership = {
        id: simulatorId("sim-membership"),
        orgID: orgId,
        userID: body.userID ?? "teammate_uid",
        role: body.role ?? "member",
        status: body.status ?? "active",
        invitedByUserID: SIMULATOR_USER_ID,
        createdAt: now,
        updatedAt: now,
      }
      simulatorOrgMemberships = [membership, ...simulatorOrgMemberships]
      return { handled: true, status: 201, body: membership }
    }

    return {
      handled: true,
      status: 200,
      body: {
        items: simulatorOrgMemberships.filter(
          (membership) => membership.orgID === orgId
        ),
      },
    }
  }

  const orgMemberMatch = pathname.match(
    /^\/api\/v5\/orgs\/([^/]+)\/members\/([^/]+)$/
  )
  if (orgMemberMatch) {
    const orgId = decodeURIComponent(orgMemberMatch[1])
    const membershipId = decodeURIComponent(orgMemberMatch[2])
    const membership = simulatorOrgMemberships.find(
      (item) => item.orgID === orgId && item.id === membershipId
    )
    if (!membership) {
      return {
        handled: true,
        status: 404,
        body: { error: "membership not found" },
      }
    }

    if (method === "DELETE") {
      simulatorOrgMemberships = simulatorOrgMemberships.filter(
        (item) => item.id !== membershipId
      )
      return { handled: true, status: 204 }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as { role?: string; status?: string }
      const updated = {
        ...membership,
        role: body.role ?? membership.role,
        status: body.status ?? membership.status,
        updatedAt: currentSimulatorTimestamp(),
      }
      simulatorOrgMemberships = simulatorOrgMemberships.map((item) =>
        item.id === updated.id ? updated : item
      )
      return { handled: true, status: 200, body: updated }
    }

    return { handled: true, status: 200, body: membership }
  }

  if (pathname === "/api/v5/projects") {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        ownerType?: "user" | "org"
        orgID?: string
        title?: string
        slug?: string
        description?: string
        goals?: string
        visibility?: string
        defaultAgentID?: string
        defaultAgentUUID?: string
        metadata?: Record<string, unknown>
      }
      const defaultAgent = simulatorCollaborationAgents.find(
        (agent) => agent.id === body.defaultAgentID
      )
      const now = currentSimulatorTimestamp()
      const project: SimulatorProject = {
        id: simulatorId("sim-project"),
        ownerType: body.ownerType ?? "user",
        userID: body.ownerType === "org" ? "" : SIMULATOR_USER_ID,
        orgID: body.ownerType === "org" ? (body.orgID ?? "") : "",
        title: body.title ?? "New project",
        slug: body.slug ?? "new-project",
        description: body.description ?? "",
        goals: body.goals ?? "",
        status: "active",
        visibility: body.visibility ?? "private",
        defaultAgentUUID: body.defaultAgentUUID || defaultAgent?.uuid || "",
        metadata: body.metadata ?? { source: "simulator" },
        createdByUserID: SIMULATOR_USER_ID,
        createdAt: now,
        updatedAt: now,
        archivedAt: "",
      }
      simulatorProjects = [project, ...simulatorProjects]
      return { handled: true, status: 201, body: project }
    }

    return {
      handled: true,
      status: 200,
      body: {
        items: simulatorProjects.filter((project) => !project.archivedAt),
      },
    }
  }

  const projectMatch = pathname.match(/^\/api\/v5\/projects\/([^/]+)$/)
  if (projectMatch) {
    const projectId = decodeURIComponent(projectMatch[1])
    const project = simulatorProjects.find((item) => item.id === projectId)
    if (!project) {
      return {
        handled: true,
        status: 404,
        body: { error: "project not found" },
      }
    }

    if (method === "DELETE") {
      simulatorProjects = simulatorProjects.map((item) =>
        item.id === projectId
          ? {
              ...item,
              status: "archived",
              archivedAt: currentSimulatorTimestamp(),
              updatedAt: currentSimulatorTimestamp(),
            }
          : item
      )
      return { handled: true, status: 204 }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        title?: string
        slug?: string
        description?: string
        goals?: string
        visibility?: string
        defaultAgentID?: string
        defaultAgentUUID?: string
        metadata?: Record<string, unknown>
      }
      const defaultAgent = simulatorCollaborationAgents.find(
        (agent) => agent.id === body.defaultAgentID
      )
      const updated = {
        ...project,
        title: body.title ?? project.title,
        slug: body.slug ?? project.slug,
        description: body.description ?? project.description,
        goals: body.goals ?? project.goals,
        visibility: body.visibility ?? project.visibility,
        defaultAgentUUID:
          body.defaultAgentUUID ??
          defaultAgent?.uuid ??
          project.defaultAgentUUID,
        metadata: body.metadata ?? project.metadata,
        updatedAt: currentSimulatorTimestamp(),
      }
      simulatorProjects = simulatorProjects.map((item) =>
        item.id === updated.id ? updated : item
      )
      return { handled: true, status: 200, body: updated }
    }

    return { handled: true, status: 200, body: project }
  }

  const projectACLMatch = pathname.match(/^\/api\/v5\/projects\/([^/]+)\/acl$/)
  if (projectACLMatch) {
    const projectId = decodeURIComponent(projectACLMatch[1])
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        subjectType?: string
        subjectUserID?: string
        subjectOrgID?: string
        subjectAgentID?: string
        subjectAgentUUID?: string
        role?: string
        metadata?: Record<string, unknown>
      }
      const agent = simulatorCollaborationAgents.find(
        (item) => item.id === body.subjectAgentID
      )
      const now = currentSimulatorTimestamp()
      const grant: SimulatorResourceACL = {
        id: simulatorId("sim-acl"),
        resourceType: "project",
        resourceID: projectId,
        subjectType: body.subjectType ?? "user",
        subjectUserID: body.subjectUserID ?? "",
        subjectOrgID: body.subjectOrgID ?? "",
        subjectAgentUUID: body.subjectAgentUUID ?? agent?.uuid ?? "",
        role: body.role ?? "viewer",
        status: "active",
        grantedByUserID: SIMULATOR_USER_ID,
        expiresAt: "",
        metadata: body.metadata ?? { source: "simulator" },
        createdAt: now,
        updatedAt: now,
      }
      simulatorResourceACLs = [grant, ...simulatorResourceACLs]
      return { handled: true, status: 201, body: grant }
    }

    return {
      handled: true,
      status: 200,
      body: {
        items: simulatorResourceACLs.filter(
          (acl) =>
            acl.resourceType === "project" &&
            acl.resourceID === projectId &&
            acl.subjectType !== "agent"
        ),
      },
    }
  }

  const projectACLItemMatch = pathname.match(
    /^\/api\/v5\/projects\/([^/]+)\/acl\/([^/]+)$/
  )
  if (projectACLItemMatch) {
    const projectId = decodeURIComponent(projectACLItemMatch[1])
    const aclId = decodeURIComponent(projectACLItemMatch[2])
    const grant = simulatorResourceACLs.find(
      (acl) =>
        acl.resourceType === "project" &&
        acl.resourceID === projectId &&
        acl.id === aclId
    )
    if (!grant) {
      return { handled: true, status: 404, body: { error: "grant not found" } }
    }

    if (method === "DELETE") {
      simulatorResourceACLs = simulatorResourceACLs.filter(
        (acl) => acl.id !== aclId
      )
      return { handled: true, status: 204 }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        role?: string
        metadata?: Record<string, unknown>
      }
      const updated = {
        ...grant,
        role: body.role ?? grant.role,
        metadata: body.metadata ?? grant.metadata,
        updatedAt: currentSimulatorTimestamp(),
      }
      simulatorResourceACLs = simulatorResourceACLs.map((acl) =>
        acl.id === updated.id ? updated : acl
      )
      return { handled: true, status: 200, body: updated }
    }

    return { handled: true, status: 200, body: grant }
  }

  if (pathname === "/api/v5/agents") {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        id?: string
        ownerType?: "user" | "org"
        orgID?: string
        title?: string
        metadata?: Record<string, unknown>
      }
      const agentId = body.id || simulatorId("sim-agent")
      const now = currentSimulatorTimestamp()
      const agent: SimulatorCollaborationAgent = {
        id: agentId,
        uuid:
          globalThis.crypto?.randomUUID?.() ?? simulatorId("sim-agent-uuid"),
        mainThreadID: agentId,
        ownerType: body.ownerType ?? "user",
        ownerOrgID: body.ownerType === "org" ? (body.orgID ?? "") : "",
        title: body.title || "Untitled agent",
        metadata: body.metadata ?? { source: "simulator" },
        profilePictureURL: "",
        profilePictureFileURL: "",
        profilePictureFileID: "",
        profilePictureContentType: "",
        profilePictureOriginalFilename: "",
        profilePicturePrompt: "",
        profilePictureSource: "",
        profilePictureUpdatedAt: "",
        lifecycleStatus: "active",
        createdAt: now,
        updatedAt: now,
      }
      const mainThread: SimulatorCollaborationThread = {
        id: agent.mainThreadID,
        agentID: agent.id,
        ownerType: agent.ownerType,
        ownerOrgID: agent.ownerOrgID,
        type: "chat",
        schemaVersion: "v5",
        title: agent.title,
        status: "active",
        metadata: { source: "simulator" },
        createdAt: now,
        updatedAt: now,
      }
      simulatorCollaborationAgents = [agent, ...simulatorCollaborationAgents]
      simulatorAgentThreads = [mainThread, ...simulatorAgentThreads]
      return {
        handled: true,
        status: 201,
        body: {
          agent,
          mainThread,
        },
      }
    }

    return {
      handled: true,
      status: 200,
      body: {
        items: simulatorCollaborationAgents.filter(
          (agent) => agent.lifecycleStatus === "active"
        ),
        nextCursor: "",
      },
    }
  }

  const agentThreadsMatch = pathname.match(
    /^\/api\/v5\/agents\/([^/]+)\/threads$/
  )
  if (agentThreadsMatch) {
    const agentId = decodeURIComponent(agentThreadsMatch[1])
    const agent = simulatorCollaborationAgents.find(
      (item) => item.id === agentId
    )
    if (!agent) {
      return { handled: true, status: 404, body: { error: "agent not found" } }
    }

    if (method === "POST") {
      const body = (options.body ?? {}) as {
        title?: string
        metadata?: Record<string, unknown>
      }
      const now = currentSimulatorTimestamp()
      const thread: SimulatorCollaborationThread = {
        id: simulatorId("sim-agent-thread"),
        agentID: agent.id,
        ownerType: agent.ownerType,
        ownerOrgID: agent.ownerOrgID,
        type: "chat",
        schemaVersion: "v5",
        title: body.title || "New conversation",
        status: "active",
        metadata: body.metadata ?? { source: "simulator" },
        createdAt: now,
        updatedAt: now,
      }
      simulatorAgentThreads = [thread, ...simulatorAgentThreads]
      return { handled: true, status: 201, body: thread }
    }

    return {
      handled: true,
      status: 200,
      body: {
        items: simulatorAgentThreads.filter(
          (thread) => thread.agentID === agentId && thread.status === "active"
        ),
        nextCursor: "",
      },
    }
  }

  const agentMatch = pathname.match(/^\/api\/v5\/agents\/([^/]+)$/)
  if (agentMatch) {
    const agentId = decodeURIComponent(agentMatch[1])
    const agent = simulatorCollaborationAgents.find(
      (item) => item.id === agentId
    )
    if (!agent) {
      return { handled: true, status: 404, body: { error: "agent not found" } }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        title?: string
        metadata?: Record<string, unknown>
      }
      const updated = {
        ...agent,
        title: body.title ?? agent.title,
        metadata: body.metadata ?? agent.metadata,
        updatedAt: currentSimulatorTimestamp(),
      }
      simulatorCollaborationAgents = simulatorCollaborationAgents.map((item) =>
        item.id === updated.id ? updated : item
      )
      return { handled: true, status: 200, body: updated }
    }

    return { handled: true, status: 200, body: agent }
  }

  const agentACLMatch = pathname.match(/^\/api\/v5\/agents\/([^/]+)\/acl$/)
  if (agentACLMatch) {
    const agentId = decodeURIComponent(agentACLMatch[1])
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        subjectType?: string
        subjectUserID?: string
        subjectOrgID?: string
        role?: string
        metadata?: Record<string, unknown>
      }
      const now = currentSimulatorTimestamp()
      const grant: SimulatorResourceACL = {
        id: simulatorId("sim-acl"),
        resourceType: "agent",
        resourceID: agentId,
        subjectType: body.subjectType ?? "user",
        subjectUserID: body.subjectUserID ?? "",
        subjectOrgID: body.subjectOrgID ?? "",
        subjectAgentUUID: "",
        role: body.role ?? "participant",
        status: "active",
        grantedByUserID: SIMULATOR_USER_ID,
        expiresAt: "",
        metadata: body.metadata ?? { source: "simulator" },
        createdAt: now,
        updatedAt: now,
      }
      simulatorResourceACLs = [grant, ...simulatorResourceACLs]
      return { handled: true, status: 201, body: grant }
    }

    return {
      handled: true,
      status: 200,
      body: {
        items: simulatorResourceACLs.filter(
          (acl) => acl.resourceType === "agent" && acl.resourceID === agentId
        ),
      },
    }
  }

  const agentACLItemMatch = pathname.match(
    /^\/api\/v5\/agents\/([^/]+)\/acl\/([^/]+)$/
  )
  if (agentACLItemMatch) {
    const agentId = decodeURIComponent(agentACLItemMatch[1])
    const aclId = decodeURIComponent(agentACLItemMatch[2])
    const grant = simulatorResourceACLs.find(
      (acl) =>
        acl.resourceType === "agent" &&
        acl.resourceID === agentId &&
        acl.id === aclId
    )
    if (!grant) {
      return { handled: true, status: 404, body: { error: "grant not found" } }
    }

    if (method === "DELETE") {
      simulatorResourceACLs = simulatorResourceACLs.filter(
        (acl) => acl.id !== aclId
      )
      return { handled: true, status: 204 }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        role?: string
        metadata?: Record<string, unknown>
      }
      const updated = {
        ...grant,
        role: body.role ?? grant.role,
        metadata: body.metadata ?? grant.metadata,
        updatedAt: currentSimulatorTimestamp(),
      }
      simulatorResourceACLs = simulatorResourceACLs.map((acl) =>
        acl.id === updated.id ? updated : acl
      )
      return { handled: true, status: 200, body: updated }
    }

    return { handled: true, status: 200, body: grant }
  }

  const agentResourcesMatch = pathname.match(
    /^\/api\/v5\/agents\/([^/]+)\/resources$/
  )
  if (agentResourcesMatch) {
    const agentId = decodeURIComponent(agentResourcesMatch[1])
    const agent = simulatorCollaborationAgents.find(
      (item) => item.id === agentId
    )
    if (!agent) {
      return { handled: true, status: 404, body: { error: "agent not found" } }
    }

    if (method === "POST") {
      const body = (options.body ?? {}) as {
        resourceType?: string
        resourceID?: string
        role?: string
        metadata?: Record<string, unknown>
      }
      const now = currentSimulatorTimestamp()
      const grant: SimulatorResourceACL = {
        id: simulatorId("sim-resource"),
        resourceType: body.resourceType ?? "project",
        resourceID: body.resourceID ?? "",
        subjectType: "agent",
        subjectUserID: "",
        subjectOrgID: "",
        subjectAgentUUID: agent.uuid,
        role: body.role ?? "runner",
        status: "active",
        grantedByUserID: SIMULATOR_USER_ID,
        expiresAt: "",
        metadata: body.metadata ?? { source: "simulator" },
        createdAt: now,
        updatedAt: now,
      }
      simulatorResourceACLs = [grant, ...simulatorResourceACLs]
      return { handled: true, status: 201, body: grant }
    }

    return {
      handled: true,
      status: 200,
      body: {
        items: simulatorResourceACLs.filter(
          (acl) =>
            acl.subjectType === "agent" &&
            acl.subjectAgentUUID === agent.uuid &&
            acl.resourceType === "project"
        ),
      },
    }
  }

  const agentResourceItemMatch = pathname.match(
    /^\/api\/v5\/agents\/([^/]+)\/resources\/([^/]+)$/
  )
  if (agentResourceItemMatch) {
    const agentId = decodeURIComponent(agentResourceItemMatch[1])
    const aclId = decodeURIComponent(agentResourceItemMatch[2])
    const agent = simulatorCollaborationAgents.find(
      (item) => item.id === agentId
    )
    const grant = simulatorResourceACLs.find(
      (acl) =>
        acl.id === aclId &&
        acl.subjectType === "agent" &&
        acl.subjectAgentUUID === agent?.uuid
    )
    if (!grant) {
      return { handled: true, status: 404, body: { error: "grant not found" } }
    }

    if (method === "DELETE") {
      simulatorResourceACLs = simulatorResourceACLs.filter(
        (acl) => acl.id !== aclId
      )
      return { handled: true, status: 204 }
    }

    return { handled: true, status: 200, body: grant }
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
