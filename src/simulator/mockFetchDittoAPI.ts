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

type SimulatorCollaborationAgent = {
  id: string
  uuid: string
  mainThreadID: string
  ownerType: "user" | "org"
  ownerOrgID: string
  title: string
  description: string
  instructions: string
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
  agentKind: "assistant" | "orchestrator" | "external" | "system"
  canCreateProjects: boolean
  canCreateAgents: boolean
  canCreateOrgs: boolean
  requiresUserApproval: boolean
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

type SimulatorAgentChatEvent = {
  type: string
  id: string
  clientMessageID: string
  messageID: string
  permissionID: string
  status: string
  sequence: number
  role?: string
  content?: string
  actionType: string
  title: string
  body: string
  payload: Record<string, unknown>
  error: string
  createdAt: string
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

const simulatorAgentThreadAccessError = (
  agentId: string,
  threadId: string
): SimulatorResponse | null => {
  if (agentId === "main" && threadId === "main") return null
  const existing = simulatorAgentThreads.find(
    (thread) => thread.id === threadId
  )
  if (!existing || existing.agentID === agentId) return null
  return {
    handled: true,
    status: 403,
    body: {
      error: `thread ${threadId} belongs to ${existing.agentID}, not ${agentId}`,
    },
  }
}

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
    description: "Coordinates project and team setup.",
    instructions: "Ask for approval before changing shared workspaces.",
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
    agentKind: "orchestrator",
    canCreateProjects: true,
    canCreateAgents: true,
    canCreateOrgs: true,
    requiresUserApproval: true,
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
    description: "Finds references and prepares summaries for the team.",
    instructions: "Keep outputs grounded in cited source material.",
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
    agentKind: "assistant",
    canCreateProjects: false,
    canCreateAgents: false,
    canCreateOrgs: false,
    requiresUserApproval: true,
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

let simulatorAgentChatEvents: Record<string, SimulatorAgentChatEvent[]> = {
  "main:main": [
    {
      type: "message",
      id: "sim-chat-message-1",
      clientMessageID: "sim-seed-1",
      messageID: "sim-chat-message-1",
      permissionID: "",
      status: "queued",
      sequence: 1,
      role: "user",
      content: "Prepare a launch checklist for the active project.",
      actionType: "",
      title: "",
      body: "",
      payload: { source: "simulator", intent: "organize-launch-project" },
      error: "",
      createdAt: simulatorTimestamp,
    },
  ],
}

export function applySimulatorApprovedAgentAction(input: {
  actionType: string
  resourceID: string
  payload: Record<string, unknown>
}) {
  const now = currentSimulatorTimestamp()
  const stringValue = (value: unknown) =>
    typeof value === "string" ? value : ""
  const stringField = (
    payload: Record<string, unknown>,
    key: string,
    fallback: string
  ) =>
    Object.prototype.hasOwnProperty.call(payload, key)
      ? stringValue(payload[key])
      : fallback
  const boolValue = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback

  if (input.actionType === "project.create") {
    const project: SimulatorProject = {
      id: input.resourceID,
      ownerType:
        stringValue(input.payload.ownerType) === "org" ? "org" : "user",
      userID:
        stringValue(input.payload.ownerType) === "org" ? "" : SIMULATOR_USER_ID,
      orgID:
        stringValue(input.payload.ownerType) === "org"
          ? stringValue(input.payload.orgID)
          : "",
      title: stringValue(input.payload.title) || "Agent project",
      slug: stringValue(input.payload.slug) || input.resourceID,
      description: stringValue(input.payload.description),
      goals: stringValue(input.payload.goals),
      status: "active",
      visibility: stringValue(input.payload.visibility) || "private",
      defaultAgentUUID: simulatorAgentUUID,
      metadata:
        input.payload.metadata &&
        typeof input.payload.metadata === "object" &&
        !Array.isArray(input.payload.metadata)
          ? (input.payload.metadata as Record<string, unknown>)
          : { source: "simulator-agent-approval" },
      createdByUserID: SIMULATOR_USER_ID,
      createdAt: now,
      updatedAt: now,
      archivedAt: "",
    }
    simulatorProjects = [project, ...simulatorProjects]
    return project
  }

  if (input.actionType === "project.update") {
    let updatedProject: SimulatorProject | undefined
    simulatorProjects = simulatorProjects.map((project) => {
      if (project.id !== input.resourceID) return project
      updatedProject = {
        ...project,
        title: stringField(input.payload, "title", project.title),
        slug: stringField(input.payload, "slug", project.slug),
        description: stringField(
          input.payload,
          "description",
          project.description
        ),
        goals: stringField(input.payload, "goals", project.goals),
        visibility: stringField(
          input.payload,
          "visibility",
          project.visibility
        ),
        metadata:
          input.payload.metadata &&
          typeof input.payload.metadata === "object" &&
          !Array.isArray(input.payload.metadata)
            ? (input.payload.metadata as Record<string, unknown>)
            : project.metadata,
        updatedAt: now,
      }
      return updatedProject
    })
    return updatedProject
  }

  if (input.actionType === "org.create") {
    const org: SimulatorOrg = {
      id: input.resourceID,
      slug: stringValue(input.payload.slug) || input.resourceID,
      name: stringValue(input.payload.name) || "Agent team",
      description: stringValue(input.payload.description),
      profilePictureDownloadURL: "",
      profilePictureFileID: "",
      profilePictureContentType: "",
      metadata:
        input.payload.metadata &&
        typeof input.payload.metadata === "object" &&
        !Array.isArray(input.payload.metadata)
          ? (input.payload.metadata as Record<string, unknown>)
          : { source: "simulator-agent-approval" },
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
    return org
  }

  if (input.actionType === "org.update") {
    let updatedOrg: SimulatorOrg | undefined
    simulatorOrgs = simulatorOrgs.map((org) => {
      if (org.id !== input.resourceID) return org
      updatedOrg = {
        ...org,
        slug: stringField(input.payload, "slug", org.slug),
        name: stringField(input.payload, "name", org.name),
        description: stringField(input.payload, "description", org.description),
        metadata:
          input.payload.metadata &&
          typeof input.payload.metadata === "object" &&
          !Array.isArray(input.payload.metadata)
            ? (input.payload.metadata as Record<string, unknown>)
            : org.metadata,
        updatedAt: now,
      }
      return updatedOrg
    })
    return updatedOrg
  }

  if (input.actionType === "agent.create") {
    const agent: SimulatorCollaborationAgent = {
      id: input.resourceID,
      uuid: stringValue(input.payload.uuid) || simulatorId("sim-agent-uuid"),
      mainThreadID: input.resourceID,
      ownerType:
        stringValue(input.payload.ownerType) === "org" ? "org" : "user",
      ownerOrgID:
        stringValue(input.payload.ownerType) === "org"
          ? stringValue(input.payload.orgID)
          : "",
      title: stringValue(input.payload.title) || "Helper agent",
      description: stringValue(input.payload.description),
      instructions: stringValue(input.payload.instructions),
      metadata:
        input.payload.metadata &&
        typeof input.payload.metadata === "object" &&
        !Array.isArray(input.payload.metadata)
          ? (input.payload.metadata as Record<string, unknown>)
          : { source: "simulator-agent-approval" },
      profilePictureURL: "",
      profilePictureFileURL: "",
      profilePictureFileID: "",
      profilePictureContentType: "",
      profilePictureOriginalFilename: "",
      profilePicturePrompt: "",
      profilePictureSource: "",
      profilePictureUpdatedAt: "",
      lifecycleStatus: "active",
      agentKind:
        stringValue(input.payload.agentKind) === "orchestrator"
          ? "orchestrator"
          : "assistant",
      canCreateProjects: boolValue(input.payload.canCreateProjects, false),
      canCreateAgents: boolValue(input.payload.canCreateAgents, false),
      canCreateOrgs: boolValue(input.payload.canCreateOrgs, false),
      requiresUserApproval: boolValue(input.payload.requiresUserApproval, true),
      createdAt: now,
      updatedAt: now,
    }
    simulatorCollaborationAgents = [agent, ...simulatorCollaborationAgents]
    simulatorAgentThreads = [
      {
        id: agent.mainThreadID,
        agentID: agent.id,
        ownerType: agent.ownerType,
        ownerOrgID: agent.ownerOrgID,
        type: "chat",
        schemaVersion: "v5",
        title: agent.title,
        status: "active",
        metadata: { source: "simulator-agent-approval" },
        createdAt: now,
        updatedAt: now,
      },
      ...simulatorAgentThreads,
    ]
    return agent
  }

  if (input.actionType === "agent.update") {
    let updatedAgent: SimulatorCollaborationAgent | undefined
    simulatorCollaborationAgents = simulatorCollaborationAgents.map((agent) => {
      if (agent.id !== input.resourceID) return agent
      updatedAgent = {
        ...agent,
        title: stringField(input.payload, "title", agent.title),
        description: stringField(
          input.payload,
          "description",
          agent.description
        ),
        instructions: stringField(
          input.payload,
          "instructions",
          agent.instructions
        ),
        canCreateProjects: boolValue(
          input.payload.canCreateProjects,
          agent.canCreateProjects
        ),
        canCreateAgents: boolValue(
          input.payload.canCreateAgents,
          agent.canCreateAgents
        ),
        canCreateOrgs: boolValue(
          input.payload.canCreateOrgs,
          agent.canCreateOrgs
        ),
        requiresUserApproval: boolValue(
          input.payload.requiresUserApproval,
          agent.requiresUserApproval
        ),
        updatedAt: now,
      }
      return updatedAgent
    })
    return updatedAgent
  }

  if (input.actionType === "resource.grant") {
    const targetAgentID = stringValue(input.payload.agentID)
    const agent = simulatorCollaborationAgents.find(
      (item) => item.id === (targetAgentID || "main")
    )
    const resourceType = stringValue(input.payload.resourceType) || "project"
    const resourceID =
      stringValue(input.payload.resourceID) ||
      stringValue(input.payload.projectID)
    const role = stringValue(input.payload.role) || "runner"
    const metadata =
      input.payload.metadata &&
      typeof input.payload.metadata === "object" &&
      !Array.isArray(input.payload.metadata)
        ? (input.payload.metadata as Record<string, unknown>)
        : { source: "simulator-agent-approval" }
    const existingGrant = simulatorResourceACLs.find(
      (acl) =>
        acl.status === "active" &&
        acl.subjectType === "agent" &&
        acl.subjectAgentUUID === (agent?.uuid ?? simulatorAgentUUID) &&
        acl.resourceType === resourceType &&
        acl.resourceID === resourceID
    )
    if (existingGrant) {
      const updatedGrant: SimulatorResourceACL = {
        ...existingGrant,
        role,
        metadata,
        updatedAt: now,
      }
      simulatorResourceACLs = simulatorResourceACLs.map((acl) =>
        acl.id === updatedGrant.id ? updatedGrant : acl
      )
      return updatedGrant
    }
    const grant: SimulatorResourceACL = {
      id: input.resourceID,
      resourceType,
      resourceID,
      subjectType: "agent",
      subjectUserID: "",
      subjectOrgID: "",
      subjectAgentUUID: agent?.uuid ?? simulatorAgentUUID,
      role,
      status: "active",
      grantedByUserID: SIMULATOR_USER_ID,
      expiresAt: "",
      metadata,
      createdAt: now,
      updatedAt: now,
    }
    simulatorResourceACLs = [grant, ...simulatorResourceACLs]
    return grant
  }

  if (input.actionType === "resource.revoke") {
    let revokedGrant: SimulatorResourceACL | undefined
    simulatorResourceACLs = simulatorResourceACLs.map((acl) => {
      if (acl.id !== input.resourceID) return acl
      revokedGrant = {
        ...acl,
        status: "revoked",
        updatedAt: now,
      }
      return revokedGrant
    })
    simulatorResourceACLs = simulatorResourceACLs.filter(
      (acl) => acl.id !== input.resourceID
    )
    return revokedGrant
  }

  return undefined
}

export function simulatorAgentApprovalCapabilityError(
  agentId: string,
  actionType: string | undefined
) {
  if (!actionType) return ""
  if (agentId !== "main") {
    return "only the main agent can request resource-changing approvals"
  }
  const agent = simulatorCollaborationAgents.find((item) => item.id === agentId)
  if (!agent) return ""
  if (
    (actionType === "project.create" ||
      actionType === "project.update" ||
      actionType === "resource.grant" ||
      actionType === "resource.revoke") &&
    !agent.canCreateProjects
  ) {
    return "main agent cannot request project resource approvals"
  }
  if (
    (actionType === "org.create" || actionType === "org.update") &&
    !agent.canCreateOrgs
  ) {
    return "main agent cannot request org approvals"
  }
  if (
    (actionType === "agent.create" || actionType === "agent.update") &&
    !agent.canCreateAgents
  ) {
    return "main agent cannot request agent approvals"
  }
  return ""
}

export function simulatorCanManageAgentTarget(input: {
  agentID?: string
  agentUUID?: string
}) {
  const agentID = input.agentID?.trim()
  const agentUUID = input.agentUUID?.trim()
  if (!agentID && !agentUUID) return true
  return simulatorCollaborationAgents.some(
    (agent) =>
      (agentID ? agent.id === agentID : true) &&
      (agentUUID ? agent.uuid === agentUUID : true)
  )
}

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

const handleSimulatorRequest = (
  path: string,
  options: FetchDittoAPIOptions
): SimulatorResponse => {
  const method = options.method ?? "GET"
  const pathname = path.split("?")[0]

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
    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels,
        recommendedModelIds: ["openai/gpt-5.4-mini"],
        filterOptions: {
          providers: [
            { id: "openai", label: "OpenAI", count: 2 },
            { id: "google", label: "Google", count: 1 },
          ],
          inputModalities: [
            { id: "text", label: "Text", count: 3 },
            { id: "image", label: "Image", count: 2 },
            { id: "audio", label: "Audio", count: 1 },
            { id: "file", label: "File", count: 1 },
          ],
          supportedParameters: [
            { id: "tools", label: "Tools", count: 3 },
            { id: "reasoning", label: "Reasoning", count: 1 },
            { id: "temperature", label: "Temperature", count: 1 },
          ],
          flags: [
            { id: "recommended", label: "Ditto picks", count: 2 },
            { id: "image", label: "Image input", count: 2 },
            { id: "audio", label: "Audio input", count: 1 },
            { id: "free", label: "Free", count: 1 },
            { id: "reasoning", label: "Reasoning", count: 1 },
            {
              id: "zero_data_retention",
              label: "Zero data retention",
              count: 1,
            },
          ],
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
        description?: string
        instructions?: string
        agentKind?: "assistant" | "orchestrator" | "external" | "system"
        canCreateProjects?: boolean
        canCreateAgents?: boolean
        canCreateOrgs?: boolean
        requiresUserApproval?: boolean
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
        description: body.description ?? "",
        instructions: body.instructions ?? "",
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
        agentKind: body.agentKind ?? "assistant",
        canCreateProjects: body.canCreateProjects ?? false,
        canCreateAgents: body.canCreateAgents ?? false,
        canCreateOrgs: body.canCreateOrgs ?? false,
        requiresUserApproval: body.requiresUserApproval ?? true,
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

  const agentChatMessagesMatch = pathname.match(
    /^\/api\/v5\/agents\/([^/]+)\/chat\/messages$/
  )
  if (agentChatMessagesMatch) {
    const agentId = decodeURIComponent(agentChatMessagesMatch[1])
    const threadId =
      new URLSearchParams(path.split("?")[1] ?? "").get("thread_id") || agentId
    const accessError = simulatorAgentThreadAccessError(agentId, threadId)
    if (accessError) return accessError
    const key = `${agentId}:${threadId}`
    return {
      handled: true,
      status: 200,
      body: { items: simulatorAgentChatEvents[key] ?? [] },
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
        description?: string
        instructions?: string
        agentKind?: "assistant" | "orchestrator" | "external" | "system"
        canCreateProjects?: boolean
        canCreateAgents?: boolean
        canCreateOrgs?: boolean
        requiresUserApproval?: boolean
        metadata?: Record<string, unknown>
      }
      const updated = {
        ...agent,
        title: body.title ?? agent.title,
        description: body.description ?? agent.description,
        instructions: body.instructions ?? agent.instructions,
        agentKind: body.agentKind ?? agent.agentKind,
        canCreateProjects: body.canCreateProjects ?? agent.canCreateProjects,
        canCreateAgents: body.canCreateAgents ?? agent.canCreateAgents,
        canCreateOrgs: body.canCreateOrgs ?? agent.canCreateOrgs,
        requiresUserApproval:
          body.requiresUserApproval ?? agent.requiresUserApproval,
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
