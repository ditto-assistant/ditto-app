import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Bot,
  Building2,
  Check,
  CircleDot,
  FolderKanban,
  KeyRound,
  Link2,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Search,
  SendHorizontal,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  X,
} from "lucide-solid"
import { toast } from "sonner-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
  type AgentChatContext,
  type AgentChatContextLayer,
  AgentChatContextSchema,
  type AgentChatEvent,
  AgentChatEventSchema,
  type AgentChatQueueSummary,
  type AgentChatSocket,
  claimAgentChatMessages,
  connectAgentChatSession,
  decideAgentPermissionRequest,
  enqueueAgentChatMessage,
  getAgentChatContext,
  listAgentChatMessages,
  listAgentChatQueueSummaries,
  listPendingAgentPermissions,
  type RequestAgentPermissionInput,
  requestAgentPermissionRequest,
  subscribeAgentChatThread,
  unsubscribeAgentChatThread,
  updateAgentChatMessageStatus,
} from "@/api/agentChat"
import type {
  CollaborationAgent,
  Org,
  OrgMembership,
  Project,
  ResourceACL,
} from "@/api/collaboration"
import type { Friendship, FriendUserSummary } from "@/api/friends"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  collaborationKeys,
  useAgentACL,
  useAgentResources,
  useAgentThreads,
  useCollaborationAgents,
  useCollaborationOrgs,
  useCollaborationProjects,
  useCreateAgentThread,
  useCreateCollaborationAgent,
  useCreateOrg,
  useCreateOrgMember,
  useCreateProject,
  useDeleteOrgMember,
  useDeleteProject,
  useGrantAgentACL,
  useGrantAgentResource,
  useGrantProjectACL,
  useOrgMembers,
  useProjectACL,
  useRevokeAgentACL,
  useRevokeAgentResource,
  useRevokeProjectACL,
  useUpdateAgentACL,
  useUpdateCollaborationAgent,
  useUpdateOrg,
  useUpdateOrgMember,
  useUpdateProject,
  useUpdateProjectACL,
} from "@/hooks/useCollaboration"
import {
  useFriendRequests,
  useFriends,
  useRemoveFriend,
  useSendFriendRequest,
  useUpdateFriendship,
} from "@/hooks/useFriends"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { requestThreadView } from "@/hooks/useHomeScreen"
import { cn } from "@/lib/utils"

type CollaborationTab = "projects" | "agents" | "people" | "teams"

const tabs: Array<{
  id: CollaborationTab
  label: string
  icon: Component<{ class?: string }>
}> = [
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "agents", label: "Agents", icon: Bot },
  { id: "people", label: "People", icon: UserRound },
  { id: "teams", label: "Teams", icon: Building2 },
]

const agentCapabilityOptions: Array<{
  id: "projects" | "agents" | "teams" | "approval"
  label: string
  description: string
  icon: Component<{ class?: string }>
}> = [
  {
    id: "projects",
    label: "Projects",
    description: "Create and edit project records",
    icon: FolderKanban,
  },
  {
    id: "agents",
    label: "Agents",
    description: "Create and tune workspace agents",
    icon: Bot,
  },
  {
    id: "teams",
    label: "Teams",
    description: "Create and edit team spaces",
    icon: Building2,
  },
  {
    id: "approval",
    label: "Approval gate",
    description: "Ask before changing resources",
    icon: Shield,
  },
]

export const agentPermissionIndefiniteWaitLabel =
  "Waits until you approve or deny"

export const agentPermissionWaitLabel = (permission: AgentChatEvent) =>
  permission.expiresAt
    ? `Expires ${formatTimestamp(permission.expiresAt)}`
    : agentPermissionIndefiniteWaitLabel

const readInitialCollaborationTab = (): CollaborationTab => {
  if (typeof window === "undefined") return "projects"
  const tab = new URL(window.location.href).searchParams.get("collab_tab")
  return tabs.some((item) => item.id === tab)
    ? (tab as CollaborationTab)
    : "projects"
}

const projectRoles = ["viewer", "commenter", "editor", "admin", "owner"]
const agentRoles = ["viewer", "participant", "editor", "admin", "owner"]
const orgRoles = ["viewer", "member", "admin", "owner"]
const agentResourceRoles = ["runner", "viewer", "editor", "admin", "owner"]
type ProjectShareTarget = "friend" | "team" | "agent"
type AgentShareTarget = "friend" | "team"
type FriendInviteMode = "username" | "email"
type AgentCommandMode = "work" | "approvals" | "history"
type AgentPermissionKind =
  | "project"
  | "org"
  | "new-project"
  | "new-org"
  | "new-agent"
  | "agent"
  | "resource"
  | "resource-revoke"
type AgentApprovalDecisionPending = {
  permissionID: string
  decision: "approved" | "denied"
} | null
type AgentCommandPermissionRequestContext = {
  kind: AgentPermissionKind
  actionContext: { agentId: string; threadId: string }
  agent: CollaborationAgent
  project?: Project
  org?: Org
  resourceAcl?: ResourceACL
  projects: Project[]
  draft: string
  messageID?: string
  messageContent?: string
  requestedAt: string
}

export type AgentConfigurationDraft = {
  title: string
  description: string
  instructions: string
  agentKind: "assistant" | "orchestrator"
  canCreateProjects: boolean
  canCreateAgents: boolean
  canCreateOrgs: boolean
  requiresUserApproval: boolean
}

const projectRoleLabels: Record<string, string> = {
  viewer: "Can view",
  commenter: "Can comment",
  editor: "Can edit",
  admin: "Can manage",
  owner: "Owner",
}

const agentRoleLabels: Record<string, string> = {
  viewer: "Can view",
  participant: "Can chat",
  editor: "Can edit",
  admin: "Can manage",
  owner: "Owner",
}

const teamRoleLabels: Record<string, string> = {
  viewer: "Can view",
  member: "Member",
  admin: "Admin",
  owner: "Owner",
}

const agentResourceRoleLabels: Record<string, string> = {
  runner: "Can use project",
  viewer: "Can view",
  editor: "Can edit",
  admin: "Can manage",
  owner: "Owner",
}

const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

const formatTimestamp = (value: string) => {
  if (!value) return "No activity yet"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "No activity yet"
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

const friendDisplayName = (friend: FriendUserSummary | null | undefined) => {
  if (!friend) return ""
  const name = [friend.firstName, friend.lastName].filter(Boolean).join(" ")
  if (name) return name
  if (friend.username) return `@${friend.username}`
  return friend.uid
}

const friendshipLabel = (friendship: Friendship) =>
  friendDisplayName(friendship.friend ?? friendship.recipient) ||
  friendship.friendEmail ||
  "Friend"

const friendByUid = (friends: Friendship[], uid: string) =>
  friends.find((friendship) => friendship.friend?.uid === uid)?.friend ?? null

export const peoplePanelStats = (
  friends: Friendship[],
  requests: Friendship[]
) => ({
  friends: friends.length,
  incoming: requests.filter((request) => request.direction === "incoming")
    .length,
  outgoing: requests.filter((request) => request.direction === "outgoing")
    .length,
})

export const collaborationRailCounts = (input: {
  projects: Project[]
  agents: CollaborationAgent[]
  friends: Friendship[]
  friendRequests: Friendship[]
  orgs: Org[]
}): Record<CollaborationTab, number> => ({
  projects: input.projects.length,
  agents: input.agents.length,
  people: input.friends.length + input.friendRequests.length,
  teams: input.orgs.length,
})

export const resourceACLStats = (items: ResourceACL[]) => ({
  friends: items.filter((item) => item.subjectType === "user").length,
  teams: items.filter((item) => item.subjectType === "org").length,
  agents: items.filter((item) => item.subjectType === "agent").length,
})

export const normalizeFriendInviteTarget = (
  mode: FriendInviteMode,
  rawTarget: string
) => {
  const value = rawTarget.trim()
  if (!value) return null
  if (mode === "email") {
    return {
      email: value.toLowerCase(),
      preview: value.toLowerCase(),
    }
  }
  const username = value.replace(/^@+/, "").toLowerCase()
  if (!username) return null
  return {
    username,
    preview: `@${username}`,
  }
}

const subjectLabel = (
  acl: ResourceACL,
  orgs: Org[],
  agents: CollaborationAgent[],
  friends: Friendship[] = []
) => {
  if (acl.subjectType === "user") {
    return (
      friendDisplayName(friendByUid(friends, acl.subjectUserID)) ||
      acl.subjectUserID ||
      "Friend"
    )
  }
  if (acl.subjectType === "org") {
    return orgs.find((org) => org.id === acl.subjectOrgID)?.name || "Team"
  }
  if (acl.subjectType === "agent") {
    return (
      agents.find((agent) => agent.uuid === acl.subjectAgentUUID)?.title ||
      "Agent"
    )
  }
  return "Subject"
}

const projectLabel = (acl: ResourceACL, projects: Project[]) =>
  projects.find((project) => project.id === acl.resourceID)?.title ||
  acl.resourceID

export const agentCommandPermissionRequestInput = (
  context: AgentCommandPermissionRequestContext
): Omit<RequestAgentPermissionInput, "agentId" | "threadId"> | null => {
  const {
    kind,
    actionContext,
    agent,
    project,
    org,
    resourceAcl,
    projects,
    draft,
    messageID,
    messageContent,
    requestedAt,
  } = context
  if (kind === "new-project") {
    const suffix = Date.now().toString(36)
    return {
      messageID,
      actionType: "project.create",
      title: "Create agent project",
      body: "Main Agent wants to create a new project and become its default agent.",
      payload: {
        title: "Agent launch plan",
        slug: `agent-launch-${suffix}`,
        description: "Created after explicit user approval.",
        goals: draft.trim() || "Plan the next collaborative milestone.",
        visibility: "private",
      },
    }
  }
  if (kind === "new-agent") {
    const suffix = Date.now().toString(36)
    return {
      messageID,
      actionType: "agent.create",
      title: "Create helper agent",
      body: "Main Agent wants to create a focused helper agent for this workspace.",
      payload: {
        id: `helper-agent-${suffix}`,
        title: "Helper agent",
        description: "Created after explicit user approval.",
        instructions: draft.trim() || "Coordinate follow-up tasks.",
        agentKind: "assistant",
        requiresUserApproval: true,
      },
    }
  }
  if (kind === "new-org") {
    const suffix = Date.now().toString(36)
    const baseName = draft.trim() || "Agent workspace"
    return {
      messageID,
      actionType: "org.create",
      title: "Create agent team",
      body: "Main Agent wants to create a team workspace for shared projects and agents.",
      payload: {
        name: baseName,
        slug: slugify(baseName) || `agent-team-${suffix}`,
        description: "Created after explicit user approval.",
      },
    }
  }
  if (kind === "resource") {
    return {
      messageID,
      actionType: "resource.grant",
      title: `Link ${project?.title || "a project"}`,
      body: "Main Agent wants runner access so it can use this project as a resource.",
      payload: {
        agentID: actionContext.agentId,
        resourceType: "project",
        resourceID: project?.id ?? "",
        resourceTitle: project?.title ?? "",
        role: "runner",
      },
    }
  }
  if (kind === "resource-revoke") {
    const resourceTitle = resourceAcl
      ? projectLabel(resourceAcl, projects)
      : "a project"
    return {
      messageID,
      actionType: "resource.revoke",
      title: `Unlink ${resourceTitle}`,
      body: "Main Agent wants to remove its access to this project resource.",
      payload: {
        aclID: resourceAcl?.id ?? "",
        agentID: actionContext.agentId,
        resourceType: resourceAcl?.resourceType ?? "project",
        resourceID: resourceAcl?.resourceID ?? "",
        resourceTitle,
      },
    }
  }
  return {
    messageID,
    actionType:
      kind === "project"
        ? "project.update"
        : kind === "agent"
          ? "agent.update"
          : "org.update",
    title:
      kind === "project"
        ? `Update ${project?.title || "a project"}`
        : kind === "agent"
          ? `Update ${agent.title || "an agent"}`
          : `Update ${org?.name || "a team"}`,
    body:
      kind === "project"
        ? "Main Agent wants to organize project goals and linked resources."
        : kind === "agent"
          ? "Main Agent wants to adjust agent instructions and capabilities."
          : "Main Agent wants to adjust team structure and member access.",
    payload:
      kind === "project"
        ? {
            resourceType: "project",
            resourceID: project?.id ?? "",
            title: project?.title ?? "",
            goals: messageContent?.trim()
              ? `Agent-approved next step: ${messageContent.trim()}`
              : project?.goals ||
                "Agent-approved project goals and next steps.",
            metadata: {
              ...(project?.metadata ?? {}),
              agentRequestedAt: requestedAt,
              agentRequestedBy: actionContext.agentId,
              agentRequestedThread: actionContext.threadId,
            },
          }
        : kind === "agent"
          ? {
              resourceType: "agent",
              agentID: actionContext.agentId,
              description: "Updated after explicit user approval.",
              requiresUserApproval: true,
            }
          : {
              resourceType: "org",
              resourceID: org?.id ?? "",
              name: org?.name ?? "",
              description:
                org?.description || "Updated after explicit agent approval.",
              metadata: {
                ...(org?.metadata ?? {}),
                agentRequestedAt: requestedAt,
                agentRequestedBy: actionContext.agentId,
                agentRequestedThread: actionContext.threadId,
              },
            },
  }
}

const ownerLabel = (project: Project, orgs: Org[]) => {
  if (project.ownerType === "org") {
    return orgs.find((org) => org.id === project.orgID)?.name || "Team"
  }
  return "Personal"
}

const roleLabel = (role: string, labels: Record<string, string>) =>
  labels[role] ?? role

export const friendshipChoiceGridOptions = (friends: Friendship[]) =>
  friends
    .filter((friendship) => friendship.friend)
    .map((friendship) => {
      const friend = friendship.friend
      const username = friend?.username ? `@${friend.username}` : ""
      return {
        value: friend?.uid ?? "",
        label: friendshipLabel(friendship),
        description:
          username || friendship.friendEmail || friendship.status || undefined,
      }
    })

export const orgChoiceGridOptions = (orgs: Org[]) =>
  orgs.map((org) => ({
    value: org.id,
    label: org.name,
    description: org.description || org.slug,
  }))

export const agentChoiceGridOptions = (agents: CollaborationAgent[]) =>
  agents.map((agent) => ({
    value: agent.id,
    label: agent.title,
    description: [
      agent.agentKind === "orchestrator" ? "Orchestrator" : "Assistant",
      agent.ownerType === "org" ? "Team-owned" : "Personal",
      agent.requiresUserApproval ? "Approval gate" : "",
    ]
      .filter(Boolean)
      .join(" / "),
  }))

export const agentUUIDChoiceGridOptions = (agents: CollaborationAgent[]) =>
  agentChoiceGridOptions(agents)
    .map((option, index) => ({
      ...option,
      value: agents[index]?.uuid ?? "",
    }))
    .filter((option) => option.value)

export const projectChoiceGridOptions = (projects: Project[], orgs: Org[]) =>
  projects.map((project) => ({
    value: project.id,
    label: project.title,
    description: [ownerLabel(project, orgs), project.visibility]
      .filter(Boolean)
      .join(" / "),
  }))

export const agentApprovalTargetSummary = (
  project: Project | undefined,
  org: Org | undefined,
  resourceAcl: ResourceACL | undefined,
  projects: Project[]
) => ({
  project: project
    ? {
        title: project.title,
        detail: [project.slug, project.visibility].filter(Boolean).join(" / "),
      }
    : { title: "No project selected", detail: "Create a project first" },
  org: org
    ? {
        title: org.name,
        detail: org.description || org.slug,
      }
    : { title: "No team selected", detail: "Create a team first" },
  resource: resourceAcl
    ? {
        title: projectLabel(resourceAcl, projects),
        detail: roleLabel(resourceAcl.role, agentResourceRoleLabels),
      }
    : { title: "No linked project", detail: "Grant access first" },
})

export const agentCommandPermissionBlocker = (
  agent: CollaborationAgent | null,
  kind: AgentPermissionKind
) => {
  if (!agent || agent.id !== "main") {
    return "Select Main Agent to request resource approvals."
  }
  switch (kind) {
    case "project":
    case "new-project":
    case "resource":
    case "resource-revoke":
      return agent.canCreateProjects
        ? ""
        : "Main Agent needs project capability before requesting project approvals."
    case "org":
    case "new-org":
      return agent.canCreateOrgs
        ? ""
        : "Main Agent needs team capability before requesting team approvals."
    case "agent":
    case "new-agent":
      return agent.canCreateAgents
        ? ""
        : "Main Agent needs agent capability before requesting agent approvals."
  }
}

export const agentResourceCapabilityMissingLabels = (
  agent: CollaborationAgent | null
) => {
  if (!agent || agent.id !== "main") return []
  return [
    !agent.canCreateProjects && "project",
    !agent.canCreateOrgs && "team",
    !agent.canCreateAgents && "agent",
  ].filter((label): label is string => Boolean(label))
}

export const agentResourceCapabilityReadinessLabel = (
  agent: CollaborationAgent | null
) => {
  if (!agent) return "Select an agent"
  if (agent.id !== "main") return "Resource approvals run through Main Agent"
  const missing = agentResourceCapabilityMissingLabels(agent)
  if (missing.length === 0) {
    return "Ready for project, team, and agent approvals"
  }
  return `Missing ${missing.join(", ")} approval capability`
}

export const agentCommandThreadID = (
  agent: CollaborationAgent | null | undefined
) => agent?.mainThreadID || agent?.id || ""

export const agentCommandThreadKey = (
  agent: CollaborationAgent | null | undefined
) => (agent ? `${agent.id}:${agentCommandThreadID(agent)}` : "")

export const agentCommandActionContext = (
  agent: CollaborationAgent | null | undefined
) => {
  if (!agent) return null
  return {
    agentId: agent.id,
    threadId: agentCommandThreadID(agent),
  }
}

export const agentConfigurationDraftFromAgent = (
  agent: CollaborationAgent
): AgentConfigurationDraft => ({
  title: agent.title,
  description: agent.description,
  instructions: agent.instructions,
  agentKind: agent.agentKind === "orchestrator" ? "orchestrator" : "assistant",
  canCreateProjects: agent.canCreateProjects,
  canCreateAgents: agent.canCreateAgents,
  canCreateOrgs: agent.canCreateOrgs,
  requiresUserApproval: agent.requiresUserApproval,
})

export const normalizeAgentConfigurationDraft = (
  draft: AgentConfigurationDraft
): AgentConfigurationDraft => ({
  ...draft,
  title: draft.title.trim(),
  description: draft.description.trim(),
  instructions: draft.instructions.trim(),
})

export const agentConfigurationHasChanges = (
  initial: AgentConfigurationDraft,
  draft: AgentConfigurationDraft
) => {
  const left = normalizeAgentConfigurationDraft(initial)
  const right = normalizeAgentConfigurationDraft(draft)
  return (
    left.title !== right.title ||
    left.description !== right.description ||
    left.instructions !== right.instructions ||
    left.agentKind !== right.agentKind ||
    left.canCreateProjects !== right.canCreateProjects ||
    left.canCreateAgents !== right.canCreateAgents ||
    left.canCreateOrgs !== right.canCreateOrgs ||
    left.requiresUserApproval !== right.requiresUserApproval
  )
}

const subjectTypeLabel = (type: string) => {
  if (type === "user") return "Friend"
  if (type === "org") return "Team"
  if (type === "agent") return "Agent"
  return "Shared"
}

const agentChatEventKey = (event: AgentChatEvent) =>
  event.permissionID ||
  event.messageID ||
  event.clientMessageID ||
  event.id ||
  `${event.type}:${event.sequence}`

const agentMessageStatusIsTerminal = (status: string) =>
  status === "completed" || status === "failed" || status === "canceled"

export const upsertAgentChatEvent = (
  events: AgentChatEvent[],
  nextEvent: AgentChatEvent
) => {
  const key = agentChatEventKey(nextEvent)
  if (nextEvent.type === "permission_decision" && nextEvent.permissionID) {
    const explicitMessage = AgentChatEventSchema.safeParse(nextEvent.message)
    if (explicitMessage.success) {
      events = upsertAgentChatEvent(events, explicitMessage.data)
    }
    const linkedMessageStatus =
      nextEvent.status === "denied" ? "canceled" : "running"
    return events.map((event) =>
      event.permissionID === nextEvent.permissionID
        ? {
            ...event,
            status: nextEvent.status,
            payload: nextEvent.payload,
            updatedAt: nextEvent.updatedAt || event.updatedAt,
          }
        : !explicitMessage.success &&
            nextEvent.messageID &&
            event.type === "message" &&
            event.messageID === nextEvent.messageID &&
            event.status === "waiting_permission"
          ? {
              ...event,
              status: linkedMessageStatus,
              updatedAt: nextEvent.updatedAt || event.updatedAt,
            }
          : event
    )
  }
  if (
    nextEvent.type === "permission_request" &&
    nextEvent.messageID &&
    nextEvent.status === "pending"
  ) {
    events = events.map((event) =>
      event.type === "message" &&
      event.messageID === nextEvent.messageID &&
      ["queued", "running"].includes(event.status)
        ? {
            ...event,
            status: "waiting_permission",
            updatedAt: nextEvent.updatedAt || event.updatedAt,
          }
        : event
    )
  }
  if (
    nextEvent.type === "message" &&
    nextEvent.messageID &&
    agentMessageStatusIsTerminal(nextEvent.status)
  ) {
    events = events.map((event) =>
      event.type === "permission_request" &&
      event.messageID === nextEvent.messageID &&
      event.status === "pending"
        ? {
            ...event,
            status: "canceled",
            updatedAt: nextEvent.updatedAt || event.updatedAt,
          }
        : event
    )
  }
  const existingIndex = events.findIndex(
    (event) => agentChatEventKey(event) === key
  )
  if (existingIndex === -1) return [nextEvent, ...events]
  return events.map((event, index) =>
    index === existingIndex ? { ...event, ...nextEvent } : event
  )
}

export const upsertAgentPermissionRequestResponse = (
  events: AgentChatEvent[],
  response: AgentChatEvent
) => {
  let nextEvents = upsertAgentChatEvent(events, response)
  const linkedMessage = AgentChatEventSchema.safeParse(response.message)
  if (linkedMessage.success) {
    nextEvents = upsertAgentChatEvent(nextEvents, linkedMessage.data)
  }
  return nextEvents
}

export const agentThreadContextFromSocketEvent = (event: AgentChatEvent) => {
  if (event.type !== "context") return null
  const parsed = AgentChatContextSchema.safeParse(event.context)
  return parsed.success ? parsed.data : null
}

export const agentMessageHasPendingPermission = (
  events: AgentChatEvent[],
  messageID: string
) =>
  events.some(
    (event) =>
      event.type === "permission_request" &&
      event.messageID === messageID &&
      event.status === "pending"
  )

export const agentChatEventBelongsToThread = (
  event: AgentChatEvent,
  agentID: string,
  threadID: string
) => {
  const eventAgentID = event.agentID.trim()
  const eventThreadID = event.threadID.trim()
  return (
    (!eventAgentID || eventAgentID === agentID) &&
    (!eventThreadID || eventThreadID === threadID)
  )
}

export const agentPendingPermissionsForThread = (
  events: AgentChatEvent[],
  agentID: string,
  threadID: string
) =>
  agentCommandEventsForThread(events, agentID, threadID).filter(
    (event) => event.type === "permission_request" && event.status === "pending"
  )

export const agentCommandEventsForThread = (
  events: AgentChatEvent[],
  agentID: string,
  threadID: string
) =>
  events.filter((event) =>
    agentChatEventBelongsToThread(event, agentID, threadID)
  )

export const agentHasPendingPermissionForAction = (
  events: AgentChatEvent[],
  actionType: string,
  resourceID?: string
) =>
  events.some((event) => {
    if (
      event.type !== "permission_request" ||
      event.status !== "pending" ||
      event.actionType !== actionType
    ) {
      return false
    }
    if (!resourceID) return true
    const payload = agentEventPayloadRecord(event)
    return (
      payload.resourceID === resourceID ||
      payload.projectID === resourceID ||
      payload.orgID === resourceID ||
      payload.agentID === resourceID ||
      payload.aclID === resourceID
    )
  })

type ChoiceGridOption = {
  value: string
  label: string
  description?: string
}

export const filterChoiceGridOptions = (
  options: ChoiceGridOption[],
  query: string
) => {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return options
  return options.filter(
    (option) =>
      option.label.toLowerCase().includes(normalizedQuery) ||
      option.description?.toLowerCase().includes(normalizedQuery) ||
      option.value.toLowerCase().includes(normalizedQuery)
  )
}

export const agentHasQueuedMessages = (events: AgentChatEvent[]) =>
  events.some((event) => event.type === "message" && event.status === "queued")

const ACTIVE_AGENT_MESSAGE_STATUSES = new Set([
  "queued",
  "running",
  "waiting_permission",
])

const TERMINAL_AGENT_MESSAGE_STATUSES = new Set([
  "completed",
  "failed",
  "canceled",
])

export const activeAgentQueueMessages = (events: AgentChatEvent[]) =>
  events.filter(
    (event) =>
      event.type === "message" &&
      ACTIVE_AGENT_MESSAGE_STATUSES.has(event.status)
  )

export const agentCommandHistoryEvents = (events: AgentChatEvent[]) =>
  events.filter((event) => {
    if (
      event.type === "message" &&
      TERMINAL_AGENT_MESSAGE_STATUSES.has(event.status)
    ) {
      return true
    }
    return (
      event.type === "permission_request" &&
      event.status !== "pending" &&
      (event.actionType.startsWith("project.") ||
        event.actionType.startsWith("org.") ||
        event.actionType.startsWith("agent.") ||
        event.actionType.startsWith("resource."))
    )
  })

export const agentQueueStatusCounts = (events: AgentChatEvent[]) => ({
  queued: events.filter(
    (event) => event.type === "message" && event.status === "queued"
  ).length,
  running: events.filter(
    (event) => event.type === "message" && event.status === "running"
  ).length,
  waiting: events.filter(
    (event) => event.type === "message" && event.status === "waiting_permission"
  ).length,
  completed: events.filter(
    (event) => event.type === "message" && event.status === "completed"
  ).length,
  failed: events.filter(
    (event) => event.type === "message" && event.status === "failed"
  ).length,
  canceled: events.filter(
    (event) => event.type === "message" && event.status === "canceled"
  ).length,
})

export const agentQueueSummaryWaitingCount = (
  summary: AgentChatQueueSummary | undefined
) => (summary?.waitingCount ?? 0) + (summary?.pendingPermissionCount ?? 0)

export const agentQueueSummaryActiveTotal = (
  summary: AgentChatQueueSummary | undefined
) =>
  (summary?.queuedCount ?? 0) +
  (summary?.runningCount ?? 0) +
  agentQueueSummaryWaitingCount(summary)

export const agentQueueSummaryLabel = (
  summary: AgentChatQueueSummary | undefined
) => {
  const waiting = summary?.waitingCount ?? 0
  const approvals = summary?.pendingPermissionCount ?? 0
  const running = summary?.runningCount ?? 0
  const queued = summary?.queuedCount ?? 0
  if (waiting > 0 || approvals > 0) {
    const parts = []
    if (waiting > 0) {
      parts.push(`${waiting} paused`)
    }
    if (approvals > 0) {
      parts.push(`${approvals} ${approvals === 1 ? "approval" : "approvals"}`)
    }
    if (running > 0) {
      parts.push(`${running} running`)
    }
    if (queued > 0) {
      parts.push(`${queued} queued`)
    }
    return parts.join(" / ")
  }
  if (running > 0 && queued > 0) return `${running} running / ${queued} queued`
  if (running > 0) return `${running} running`
  if (queued > 0) return `${queued} queued`
  return ""
}

export const agentQueueApprovalPauseLabel = (
  counts: ReturnType<typeof agentQueueStatusCounts>
) => {
  if (counts.waiting <= 0) return ""
  const noun = counts.waiting === 1 ? "task" : "tasks"
  if (counts.queued === 0 && counts.running === 0) {
    return `${counts.waiting} ${noun} paused until approval`
  }
  return `${counts.waiting} ${noun} parked for approval`
}

export const agentAutoProcessStateLabel = (
  enabled: boolean,
  counts: ReturnType<typeof agentQueueStatusCounts>
) => {
  if (!enabled) return "manual"
  if (counts.waiting > 0) return "auto paused"
  if (counts.queued > 0 || counts.running > 0) return "auto running"
  return "auto idle"
}

export const agentAutoProcessShouldRun = (
  enabled: boolean,
  counts: ReturnType<typeof agentQueueStatusCounts>
) =>
  enabled && counts.waiting === 0 && (counts.queued > 0 || counts.running > 0)

export const agentThreadContextSummary = (
  context: AgentChatContext | null | undefined
) => {
  if (!context) return "Context loading"
  if (context.compactionStatus === "running") return "Compacting context"
  if (context.compactionStatus === "pending") return "Context ready to compact"
  const recentTasks = context.rawBuffer.filter(
    (event) => event.type === "message"
  ).length
  const recentApprovals = context.rawBuffer.filter((event) =>
    event.type.startsWith("permission")
  ).length
  const recentLabel = agentThreadRecentContextLabel(
    recentTasks,
    recentApprovals
  )
  const compactedCount =
    typeof context.compactedState?.totalCompactedCount === "number"
      ? context.compactedState.totalCompactedCount
      : typeof context.compactedState?.compactedCount === "number"
        ? context.compactedState.compactedCount
        : 0
  if (compactedCount > 0) {
    return `${compactedCount} compacted / ${recentLabel}`
  }
  if (context.seedPacket || context.rawBuffer.length > 0) return recentLabel
  return "No queued context yet"
}

export const agentThreadRecentContextLabel = (
  taskCount: number,
  approvalCount: number
) => {
  const parts: string[] = []
  if (taskCount > 0) {
    parts.push(`${taskCount} ${taskCount === 1 ? "task" : "tasks"}`)
  }
  if (approvalCount > 0) {
    parts.push(
      `${approvalCount} ${approvalCount === 1 ? "approval" : "approvals"}`
    )
  }
  return parts.length > 0 ? parts.join(" / ") : "0 recent"
}

export const agentThreadContextLayerLabel = (layer: AgentChatContextLayer) => {
  if (layer.type === "system") return "System"
  if (layer.type === "seed_packet") return "Seed"
  if (layer.type === "compacted_state") return "Compacted"
  if (layer.type === "raw_buffer") return "Raw"
  return layer.title || layer.type || "Context"
}

export const agentClaimBatchSize = (queuedCount: number, maxBatchSize = 25) => {
  if (queuedCount <= 0) return 1
  return Math.min(queuedCount, maxBatchSize)
}

export const agentApprovalActionsDisabled = (
  permission: AgentChatEvent,
  queueActionPending: boolean
) =>
  queueActionPending ||
  !permission.permissionID ||
  permission.status !== "pending"

export const agentCommandQueueDisabled = (
  agent: CollaborationAgent | null,
  draftCount: number,
  queueActionPending: boolean
) => !agent || draftCount === 0 || queueActionPending

export const agentCommandClaimDisabled = (
  agent: CollaborationAgent | null,
  hasQueuedMessages: boolean,
  queueActionPending: boolean
) => !agent || !hasQueuedMessages || queueActionPending

export const agentCommandCompleteDisabled = (
  runningCount: number,
  queueActionPending: boolean
) => runningCount === 0 || queueActionPending

export const agentCommandApprovalDisabled = (
  agent: CollaborationAgent | null,
  kind: AgentPermissionKind,
  hasTarget: boolean,
  hasPendingPermission: boolean,
  queueActionPending: boolean
) =>
  agentCommandApprovalDisabledReason(
    agent,
    kind,
    hasTarget,
    hasPendingPermission,
    queueActionPending
  ) !== ""

export const agentCommandApprovalDisabledReason = (
  agent: CollaborationAgent | null,
  kind: AgentPermissionKind,
  hasTarget: boolean,
  hasPendingPermission: boolean,
  queueActionPending: boolean
) => {
  const blocker = agentCommandPermissionBlocker(agent, kind)
  if (queueActionPending) return "Another queue action is in progress."
  if (blocker) return blocker
  if (!hasTarget) return "Select an approval target first."
  if (hasPendingPermission) return "Approval already requested."
  return ""
}

export const agentCommandApprovalTitle = (
  agent: CollaborationAgent | null,
  kind: AgentPermissionKind,
  hasTarget: boolean,
  hasPendingPermission: boolean,
  queueActionPending: boolean
) =>
  agentCommandApprovalDisabledReason(
    agent,
    kind,
    hasTarget,
    hasPendingPermission,
    queueActionPending
  ) || "Request approval"

export const agentApprovalDecisionLabel = (
  pendingDecision: AgentApprovalDecisionPending,
  permission: AgentChatEvent,
  decision: "approved" | "denied"
) => {
  if (
    pendingDecision?.permissionID !== permission.permissionID ||
    pendingDecision.decision !== decision
  ) {
    return decision === "approved" ? "Approve" : "Deny"
  }
  return decision === "approved" ? "Approving" : "Denying"
}

export const showCompactAgentHistory = (
  mode: AgentCommandMode,
  historyCount: number
) => mode !== "history" && historyCount > 0

const agentEventPayloadRecord = (event: AgentChatEvent) =>
  event.payload && typeof event.payload === "object"
    ? (event.payload as Record<string, unknown>)
    : {}

const agentHistoryResourceLabel = (event: AgentChatEvent) => {
  if (event.type === "message") {
    return event.content || event.clientMessageID || "Agent task"
  }
  const payload = agentEventPayloadRecord(event)
  const resource = payload.resource
  if (resource && typeof resource === "object") {
    const record = resource as Record<string, unknown>
    if (typeof record.title === "string" && record.title) return record.title
    if (typeof record.name === "string" && record.name) return record.name
  }
  if (event.title) return event.title
  if (typeof payload.resourceID === "string" && payload.resourceID) {
    return payload.resourceID
  }
  return event.actionType
}

const agentActionTypeLabel = (value: string) => {
  if (value === "project.create") return "Create project"
  if (value === "project.update") return "Update project"
  if (value === "org.create") return "Create team"
  if (value === "org.update") return "Update team"
  if (value === "agent.create") return "Create agent"
  if (value === "agent.update") return "Update agent"
  if (value === "resource.grant") return "Link resource"
  if (value === "resource.revoke") return "Unlink resource"
  return value || "Action"
}

const agentHistoryTypeLabel = (event: AgentChatEvent) =>
  event.type === "message"
    ? "Queued task"
    : agentActionTypeLabel(event.actionType)

export const agentEventStatusLabel = (status: string) => {
  if (status === "approved") return "Approved"
  if (status === "denied") return "Denied"
  if (status === "expired") return "Expired"
  if (status === "completed") return "Done"
  if (status === "failed") return "Failed"
  if (status === "canceled") return "Canceled"
  if (status === "waiting_permission") return "Waiting"
  if (status === "running") return "Running"
  if (status === "queued") return "Queued"
  if (status === "pending") return "Pending"
  return status || "Unknown"
}

export const agentHistoryOutcomeLabel = (event: AgentChatEvent) => {
  if (event.type === "message") {
    if (event.status === "completed") return "Finished by the agent"
    if (event.status === "failed") return "Stopped with an error"
    if (event.status === "canceled") return "Stopped before completion"
    return agentHistoryTypeLabel(event)
  }
  if (event.status === "approved") return "Approved and applied"
  if (event.status === "denied") return "Denied by you"
  if (event.status === "expired") return "Expired before approval"
  if (event.status === "canceled") return "Canceled before a decision"
  return agentHistoryTypeLabel(event)
}

const agentPreviewValue = (value: unknown) =>
  typeof value === "string" ? value.trim() : ""

const agentCommandErrorMessage = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : "Agent command failed"

const agentPermissionPreviewItems = (event: AgentChatEvent) => {
  const payload = agentEventPayloadRecord(event)
  const items: Array<{ label: string; value: string }> = []
  const add = (label: string, value: unknown) => {
    const preview = agentPreviewValue(value)
    if (preview) items.push({ label, value: preview })
  }
  if (event.actionType.startsWith("project.")) {
    add("Project", payload.title || payload.resourceID || payload.projectID)
    add("Goals", payload.goals)
    add("Visibility", payload.visibility)
  } else if (event.actionType.startsWith("org.")) {
    add("Team", payload.name || payload.resourceID || payload.orgID)
    add("Description", payload.description)
  } else if (event.actionType.startsWith("agent.")) {
    add("Agent", payload.title || payload.agentID || payload.id)
    add("Instructions", payload.instructions)
    add("Description", payload.description)
  } else if (event.actionType === "resource.grant") {
    add("Resource", payload.resourceTitle || payload.resourceID)
    add(
      "Role",
      roleLabel(agentPreviewValue(payload.role), agentResourceRoleLabels)
    )
    add("Agent", payload.agentID || payload.agentUUID)
  } else if (event.actionType === "resource.revoke") {
    add("Resource", payload.resourceTitle || payload.resourceID)
    add("Access", payload.aclID || payload.resourceID)
  }
  return items.slice(0, 3)
}

const agentEventStatusVariant = (status: string) => {
  if (status === "approved" || status === "completed") return "default"
  if (status === "pending" || status === "queued") return "secondary"
  return "outline"
}

const agentEventTimeLabel = (event: AgentChatEvent) =>
  event.updatedAt || event.createdAt
    ? formatTimestamp(event.updatedAt || event.createdAt)
    : ""

export default function CollaborationSurface() {
  const [activeTab, setActiveTab] = createSignal<CollaborationTab>(
    readInitialCollaborationTab()
  )
  const [selectedProjectId, setSelectedProjectId] = createSignal<string | null>(
    null
  )
  const [selectedAgentId, setSelectedAgentId] = createSignal<string | null>(
    null
  )
  const [selectedOrgId, setSelectedOrgId] = createSignal<string | null>(null)

  const projectsQuery = useCollaborationProjects()
  const agentsQuery = useCollaborationAgents()
  const orgsQuery = useCollaborationOrgs()
  const friendsQuery = useFriends()
  const friendRequestsQuery = useFriendRequests()

  const projects = createMemo(() => projectsQuery.data?.items ?? [])
  const agents = createMemo(() => agentsQuery.data?.items ?? [])
  const orgs = createMemo(() => orgsQuery.data?.items ?? [])
  const friends = createMemo(() => friendsQuery.data ?? [])
  const friendRequests = createMemo(() => friendRequestsQuery.data ?? [])
  const railCounts = createMemo(() =>
    collaborationRailCounts({
      projects: projects(),
      agents: agents(),
      friends: friends(),
      friendRequests: friendRequests(),
      orgs: orgs(),
    })
  )

  createEffect(() => {
    const projectItems = projects()
    if (!selectedProjectId() && projectItems.length > 0) {
      setSelectedProjectId(projectItems[0].id)
    }
    if (
      selectedProjectId() &&
      !projectItems.some((item) => item.id === selectedProjectId())
    ) {
      setSelectedProjectId(projectItems[0]?.id ?? null)
    }
  })

  createEffect(() => {
    const agentItems = agents()
    if (!selectedAgentId() && agentItems.length > 0) {
      setSelectedAgentId(agentItems[0].id)
    }
    if (
      selectedAgentId() &&
      !agentItems.some((item) => item.id === selectedAgentId())
    ) {
      setSelectedAgentId(agentItems[0]?.id ?? null)
    }
  })

  createEffect(() => {
    const orgItems = orgs()
    if (!selectedOrgId() && orgItems.length > 0) {
      setSelectedOrgId(orgItems[0].id)
    }
    if (
      selectedOrgId() &&
      !orgItems.some((item) => item.id === selectedOrgId())
    ) {
      setSelectedOrgId(orgItems[0]?.id ?? null)
    }
  })

  const selectedProject = createMemo(
    () =>
      projects().find((project) => project.id === selectedProjectId()) ?? null
  )
  const selectedAgent = createMemo(
    () => agents().find((agent) => agent.id === selectedAgentId()) ?? null
  )
  const selectedOrg = createMemo(
    () => orgs().find((org) => org.id === selectedOrgId()) ?? null
  )

  const refreshAll = () => {
    void projectsQuery.refetch()
    void agentsQuery.refetch()
    void orgsQuery.refetch()
    void friendsQuery.refetch()
    void friendRequestsQuery.refetch()
  }

  const isLoading = createMemo(
    () =>
      projectsQuery.isLoading ||
      agentsQuery.isLoading ||
      orgsQuery.isLoading ||
      friendsQuery.isLoading ||
      friendRequestsQuery.isLoading
  )

  return (
    <section
      class="main-surface-shell"
      aria-label="Projects and collaboration"
      data-main-surface="projects"
    >
      <div class="main-surface-header">
        <div class="flex min-w-0 items-center gap-3">
          <FolderKanban class="h-5 w-5 text-primary" />
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Shared work
            </p>
            <h1 class="truncate font-serif text-xl font-bold text-foreground">
              Collaborate
            </h1>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          onClick={refreshAll}
          disabled={isLoading()}
        >
          <RefreshCw class={cn("h-4 w-4", isLoading() && "animate-spin")} />
          Refresh
        </Button>
      </div>

      <div class="main-surface-body overflow-hidden">
        <div class="flex h-full min-h-0 flex-col bg-background md:flex-row">
          <aside class="shrink-0 border-b border-border bg-muted/15 md:w-72 md:border-b-0 md:border-r">
            <div class="grid grid-cols-4 gap-1 p-2 md:grid-cols-1">
              <For each={tabs}>
                {(tab) => {
                  const Icon = tab.icon
                  return (
                    <button
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      class={cn(
                        "flex h-10 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium transition-colors md:justify-start",
                        activeTab() === tab.id
                          ? "bg-card text-foreground shadow-paper ring-1 ring-border"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                      aria-current={activeTab() === tab.id ? "page" : undefined}
                    >
                      <Icon class="h-4 w-4" />
                      <span class="min-w-0 truncate">{tab.label}</span>
                      <Show when={railCounts()[tab.id] > 0}>
                        <span
                          class={cn(
                            "ml-auto min-w-5 rounded-full border px-1.5 py-0.5 text-center text-[10px] leading-none",
                            activeTab() === tab.id
                              ? "border-primary/30 bg-primary/10 text-primary"
                              : "border-border bg-background text-muted-foreground"
                          )}
                        >
                          {railCounts()[tab.id]}
                        </span>
                      </Show>
                    </button>
                  )
                }}
              </For>
            </div>

            <Switch>
              <Match when={activeTab() === "projects"}>
                <EntityList
                  loading={projectsQuery.isLoading}
                  isEmpty={projects().length === 0}
                  emptyTitle="No projects yet"
                  emptyBody="Create one to group agents, goals, and shared access."
                >
                  <For each={projects()}>
                    {(project) => (
                      <ProjectListItem
                        project={project}
                        orgs={orgs()}
                        selected={selectedProjectId() === project.id}
                        onClick={() => setSelectedProjectId(project.id)}
                      />
                    )}
                  </For>
                </EntityList>
              </Match>

              <Match when={activeTab() === "agents"}>
                <EntityList
                  loading={agentsQuery.isLoading}
                  isEmpty={agents().length === 0}
                  emptyTitle="No agents yet"
                  emptyBody="Create an agent before sharing it with friends."
                >
                  <For each={agents()}>
                    {(agent) => (
                      <AgentListItem
                        agent={agent}
                        orgs={orgs()}
                        selected={selectedAgentId() === agent.id}
                        onClick={() => setSelectedAgentId(agent.id)}
                      />
                    )}
                  </For>
                </EntityList>
              </Match>

              <Match when={activeTab() === "people"}>
                <EntityList
                  loading={
                    friendsQuery.isLoading || friendRequestsQuery.isLoading
                  }
                  isEmpty={
                    friends().length === 0 && friendRequests().length === 0
                  }
                  emptyTitle="No friends yet"
                  emptyBody="Add friends by username or email, then share projects and agents with them."
                >
                  <For each={friends()}>
                    {(friendship) => <FriendListItem friendship={friendship} />}
                  </For>
                  <For each={friendRequests()}>
                    {(friendship) => (
                      <FriendListItem friendship={friendship} compactStatus />
                    )}
                  </For>
                </EntityList>
              </Match>

              <Match when={activeTab() === "teams"}>
                <EntityList
                  loading={orgsQuery.isLoading}
                  isEmpty={orgs().length === 0}
                  emptyTitle="No teams yet"
                  emptyBody="Create a team to group friends, projects, and shared agents."
                >
                  <For each={orgs()}>
                    {(org) => (
                      <button
                        type="button"
                        onClick={() => setSelectedOrgId(org.id)}
                        class={cn(
                          "w-full rounded-md px-3 py-2 text-left transition-colors",
                          selectedOrgId() === org.id
                            ? "bg-card shadow-paper ring-1 ring-border"
                            : "hover:bg-muted"
                        )}
                      >
                        <div class="flex items-center gap-2">
                          <Building2 class="h-4 w-4 text-primary" />
                          <span class="min-w-0 truncate text-sm font-medium text-foreground">
                            {org.name}
                          </span>
                        </div>
                        <p class="mt-0.5 truncate pl-6 text-xs text-muted-foreground">
                          Team
                        </p>
                      </button>
                    )}
                  </For>
                </EntityList>
              </Match>
            </Switch>
          </aside>

          <main class="min-w-0 flex-1 overflow-y-auto p-3 sm:p-4">
            <Switch>
              <Match when={activeTab() === "projects"}>
                <ProjectsPanel
                  selectedProject={selectedProject()}
                  selectedProjectId={selectedProjectId}
                  orgs={orgs()}
                  agents={agents()}
                  friends={friends()}
                />
              </Match>
              <Match when={activeTab() === "agents"}>
                <AgentsPanel
                  selectedAgent={selectedAgent()}
                  selectedAgentId={selectedAgentId}
                  agents={agents()}
                  orgs={orgs()}
                  projects={projects()}
                  friends={friends()}
                />
              </Match>
              <Match when={activeTab() === "people"}>
                <PeoplePanel
                  friends={friends()}
                  requests={friendRequests()}
                  loading={
                    friendsQuery.isLoading || friendRequestsQuery.isLoading
                  }
                />
              </Match>
              <Match when={activeTab() === "teams"}>
                <TeamsPanel
                  selectedOrg={selectedOrg()}
                  selectedOrgId={selectedOrgId}
                  friends={friends()}
                />
              </Match>
            </Switch>
          </main>
        </div>
      </div>
    </section>
  )
}

function EntityList(props: {
  loading: boolean
  isEmpty: boolean
  emptyTitle: string
  emptyBody: string
  children: JSX.Element
}) {
  return (
    <div class="max-h-64 space-y-1 overflow-y-auto p-2 md:max-h-none">
      <Show
        when={!props.loading}
        fallback={
          <div class="flex items-center gap-2 px-3 py-3 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading
          </div>
        }
      >
        <Show
          when={!props.isEmpty}
          fallback={
            <div class="px-3 py-6 text-sm">
              <p class="font-medium text-foreground">{props.emptyTitle}</p>
              <p class="mt-1 text-xs leading-5 text-muted-foreground">
                {props.emptyBody}
              </p>
            </div>
          }
        >
          {props.children}
        </Show>
      </Show>
    </div>
  )
}

function ProjectListItem(props: {
  project: Project
  orgs: Org[]
  selected: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      class={cn(
        "w-full rounded-md px-3 py-2 text-left transition-colors",
        props.selected
          ? "bg-card shadow-paper ring-1 ring-border"
          : "hover:bg-muted"
      )}
    >
      <div class="flex items-center gap-2">
        <FolderKanban class="h-4 w-4 text-primary" />
        <span class="min-w-0 truncate text-sm font-medium text-foreground">
          {props.project.title}
        </span>
      </div>
      <div class="mt-1 flex items-center gap-1.5 pl-6">
        <Badge variant="outline" class="max-w-24 truncate text-[10px]">
          {props.project.visibility}
        </Badge>
        <span class="min-w-0 truncate text-xs text-muted-foreground">
          {ownerLabel(props.project, props.orgs)}
        </span>
      </div>
    </button>
  )
}

function AgentListItem(props: {
  agent: CollaborationAgent
  orgs: Org[]
  selected: boolean
  onClick: () => void
}) {
  const orgName = () =>
    props.orgs.find((org) => org.id === props.agent.ownerOrgID)?.name || "Team"

  return (
    <button
      type="button"
      onClick={props.onClick}
      class={cn(
        "w-full rounded-md px-3 py-2 text-left transition-colors",
        props.selected
          ? "bg-card shadow-paper ring-1 ring-border"
          : "hover:bg-muted"
      )}
    >
      <div class="flex items-center gap-2">
        <AgentAvatar agent={props.agent} size="sm" />
        <span class="min-w-0 truncate text-sm font-medium text-foreground">
          {props.agent.title || "Untitled agent"}
        </span>
      </div>
      <p class="mt-1 truncate pl-8 text-xs text-muted-foreground">
        {props.agent.ownerType === "org" ? orgName() : "Personal"} ·{" "}
        {formatTimestamp(props.agent.updatedAt)}
      </p>
    </button>
  )
}

function FriendListItem(props: {
  friendship: Friendship
  compactStatus?: boolean
}) {
  const person = () => props.friendship.friend ?? props.friendship.recipient
  return (
    <div class="w-full rounded-md px-3 py-2">
      <div class="flex items-center gap-2">
        <FriendAvatar friend={person()} />
        <span class="min-w-0 truncate text-sm font-medium text-foreground">
          {friendshipLabel(props.friendship)}
        </span>
      </div>
      <p class="mt-1 truncate pl-8 text-xs text-muted-foreground">
        <Show when={props.compactStatus} fallback="Friend">
          {props.friendship.direction === "incoming"
            ? "Wants to connect"
            : "Pending"}
        </Show>
      </p>
    </div>
  )
}

function ProjectsPanel(props: {
  selectedProject: Project | null
  selectedProjectId: () => string | null
  orgs: Org[]
  agents: CollaborationAgent[]
  friends: Friendship[]
}) {
  return (
    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="space-y-4">
        <CreateProjectPanel orgs={props.orgs} agents={props.agents} />
        <Show
          when={props.selectedProject}
          fallback={
            <EmptyDetail
              icon={FolderKanban}
              title="Select a project"
              body="Project details, default agent, and sharing controls appear here."
            />
          }
        >
          {(project) => (
            <ProjectDetail
              project={project()}
              orgs={props.orgs}
              agents={props.agents}
            />
          )}
        </Show>
      </div>
      <ProjectAccessPanel
        project={props.selectedProject}
        projectId={props.selectedProjectId}
        orgs={props.orgs}
        agents={props.agents}
        friends={props.friends}
      />
    </div>
  )
}

function CreateProjectPanel(props: {
  orgs: Org[]
  agents: CollaborationAgent[]
}) {
  const createProjectMutation = useCreateProject()
  const [title, setTitle] = createSignal("")
  const [slug, setSlug] = createSignal("")
  const [slugTouched, setSlugTouched] = createSignal(false)
  const [ownerType, setOwnerType] = createSignal<"user" | "org">("user")
  const [orgId, setOrgId] = createSignal("")
  const [visibility, setVisibility] = createSignal<
    "private" | "shared" | "org"
  >("private")
  const [defaultAgentId, setDefaultAgentId] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [goals, setGoals] = createSignal("")

  const canSubmit = createMemo(
    () =>
      title().trim().length > 0 &&
      slug().trim().length > 0 &&
      (ownerType() === "user" || orgId().trim().length > 0)
  )

  const submit = async () => {
    if (!canSubmit()) return
    const created = await createProjectMutation.mutateAsync({
      ownerType: ownerType(),
      orgID: ownerType() === "org" ? orgId() : undefined,
      title: title().trim(),
      slug: slug().trim(),
      description: description().trim(),
      goals: goals().trim(),
      visibility: visibility(),
      defaultAgentID: defaultAgentId() || undefined,
    })
    setTitle("")
    setSlug("")
    setSlugTouched(false)
    setDescription("")
    setGoals("")
    setDefaultAgentId("")
    return created
  }

  return (
    <section
      class="rounded-md border border-border bg-card p-4 shadow-paper"
      data-testid="project-create-panel"
    >
      <div class="flex items-center gap-2">
        <Plus class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">New project</h2>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Title">
          <Input
            value={title()}
            onInput={(event) => {
              const next = event.currentTarget.value
              setTitle(next)
              if (!slugTouched()) setSlug(slugify(next))
            }}
            placeholder="Launch workspace"
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => {
              setSlugTouched(true)
              setSlug(slugify(event.currentTarget.value))
            }}
            placeholder="launch-workspace"
          />
        </Field>
        <Field label="Owner">
          <SegmentedControl
            value={ownerType()}
            options={[
              { value: "user", label: "Personal" },
              { value: "org", label: "Team" },
            ]}
            onChange={(value) => setOwnerType(value as "user" | "org")}
          />
        </Field>
        <Show when={ownerType() === "org"}>
          <Field label="Team">
            <ChoiceGrid
              value={orgId()}
              emptyLabel="No teams yet"
              options={orgChoiceGridOptions(props.orgs)}
              onChange={setOrgId}
            />
          </Field>
        </Show>
        <Field label="Visibility">
          <SegmentedControl
            value={visibility()}
            options={[
              { value: "private", label: "Private" },
              { value: "shared", label: "People" },
              { value: "org", label: "Team" },
            ]}
            columns="grid-cols-3"
            onChange={(value) =>
              setVisibility(value as "private" | "shared" | "org")
            }
          />
        </Field>
        <Field label="Default agent">
          <ChoiceGrid
            value={defaultAgentId()}
            emptyLabel="No agents yet"
            options={[
              { value: "", label: "None" },
              ...agentChoiceGridOptions(props.agents),
            ]}
            onChange={setDefaultAgentId}
          />
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
            placeholder="What this project is for"
          />
        </Field>
        <Field label="Goals" class="sm:col-span-2">
          <Textarea
            value={goals()}
            onInput={(event) => setGoals(event.currentTarget.value)}
            class="min-h-20 border border-input bg-background shadow-xs"
            placeholder="Outcome, constraints, and current priority"
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={submit}
          disabled={!canSubmit() || createProjectMutation.isPending}
        >
          <Show
            when={createProjectMutation.isPending}
            fallback={<Plus class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Create project
        </Button>
      </div>
    </section>
  )
}

function ProjectDetail(props: {
  project: Project
  orgs: Org[]
  agents: CollaborationAgent[]
}) {
  const updateProjectMutation = useUpdateProject()
  const deleteProjectMutation = useDeleteProject()
  const [title, setTitle] = createSignal(props.project.title)
  const [slug, setSlug] = createSignal(props.project.slug)
  const [description, setDescription] = createSignal(props.project.description)
  const [goals, setGoals] = createSignal(props.project.goals)
  const [visibility, setVisibility] = createSignal(props.project.visibility)
  const [defaultAgentUUID, setDefaultAgentUUID] = createSignal(
    props.project.defaultAgentUUID
  )

  createEffect(() => {
    setTitle(props.project.title)
    setSlug(props.project.slug)
    setDescription(props.project.description)
    setGoals(props.project.goals)
    setVisibility(props.project.visibility)
    setDefaultAgentUUID(props.project.defaultAgentUUID)
  })

  const save = async () => {
    await updateProjectMutation.mutateAsync({
      projectId: props.project.id,
      title: title().trim(),
      slug: slug().trim(),
      description: description().trim(),
      goals: goals().trim(),
      visibility: visibility() as "private" | "shared" | "org",
      defaultAgentUUID: defaultAgentUUID(),
    })
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="truncate text-base font-semibold text-foreground">
              {props.project.title}
            </h2>
            <Badge variant="outline">{props.project.visibility}</Badge>
            <Badge variant="secondary">
              {ownerLabel(props.project, props.orgs)}
            </Badge>
          </div>
          <p class="mt-1 text-xs text-muted-foreground">
            Updated {formatTimestamp(props.project.updatedAt)}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive"
          onClick={() => deleteProjectMutation.mutate(props.project.id)}
          disabled={deleteProjectMutation.isPending}
        >
          <Trash2 class="h-4 w-4" />
          Archive
        </Button>
      </div>

      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Title">
          <Input
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => setSlug(slugify(event.currentTarget.value))}
          />
        </Field>
        <Field label="Visibility">
          <SegmentedControl
            value={visibility()}
            options={[
              { value: "private", label: "Private" },
              { value: "shared", label: "People" },
              { value: "org", label: "Team" },
            ]}
            columns="grid-cols-3"
            onChange={setVisibility}
          />
        </Field>
        <Field label="Default agent">
          <ChoiceGrid
            value={defaultAgentUUID()}
            emptyLabel="No agents yet"
            options={[
              { value: "", label: "None" },
              ...agentUUIDChoiceGridOptions(props.agents),
            ]}
            onChange={setDefaultAgentUUID}
          />
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
          />
        </Field>
        <Field label="Goals" class="sm:col-span-2">
          <Textarea
            value={goals()}
            onInput={(event) => setGoals(event.currentTarget.value)}
            class="min-h-28 border border-input bg-background shadow-xs"
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={save}
          disabled={updateProjectMutation.isPending}
        >
          <Show
            when={updateProjectMutation.isPending}
            fallback={<Save class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Save project
        </Button>
      </div>
    </section>
  )
}

function ProjectAccessPanel(props: {
  project: Project | null
  projectId: () => string | null
  orgs: Org[]
  agents: CollaborationAgent[]
  friends: Friendship[]
}) {
  const projectACLQuery = useProjectACL(props.projectId)
  const grantProjectACLMutation = useGrantProjectACL()
  const updateProjectACLMutation = useUpdateProjectACL()
  const revokeProjectACLMutation = useRevokeProjectACL()
  const [target, setTarget] = createSignal<ProjectShareTarget>("friend")
  const [friendUid, setFriendUid] = createSignal("")
  const [teamId, setTeamId] = createSignal("")
  const [agentId, setAgentId] = createSignal("")
  const [role, setRole] = createSignal("viewer")
  const accessItems = createMemo(() => projectACLQuery.data?.items ?? [])
  const accessStats = createMemo(() => resourceACLStats(accessItems()))

  createEffect(() => {
    if (!friendUid()) setFriendUid(props.friends[0]?.friend?.uid ?? "")
    if (!teamId()) setTeamId(props.orgs[0]?.id ?? "")
    if (!agentId()) setAgentId(props.agents[0]?.id ?? "")
  })

  const canGrant = createMemo(() => {
    if (!props.project) return false
    if (target() === "friend") return friendUid().trim().length > 0
    if (target() === "team") return teamId().trim().length > 0
    return agentId().trim().length > 0
  })

  const grant = async () => {
    const project = props.project
    if (!project || !canGrant()) return
    await grantProjectACLMutation.mutateAsync({
      projectId: project.id,
      subjectType:
        target() === "friend" ? "user" : target() === "team" ? "org" : "agent",
      subjectUserID: target() === "friend" ? friendUid().trim() : "",
      subjectOrgID: target() === "team" ? teamId() : "",
      subjectAgentID: target() === "agent" ? agentId() : "",
      role: role(),
    })
    setFriendUid("")
    setTeamId("")
    setAgentId("")
  }

  return (
    <section
      class="rounded-md border border-border bg-card p-4 shadow-paper"
      data-testid="project-share-panel"
    >
      <div class="flex items-center gap-2">
        <Shield class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">Share project</h2>
      </div>
      <Show
        when={props.project}
        fallback={
          <p class="mt-3 text-sm leading-6 text-muted-foreground">
            Select a project to choose who can work with it.
          </p>
        }
      >
        <div class="mt-4 space-y-3">
          <AccessSummary stats={accessStats()} />

          <div class="grid gap-2">
            <Field label="Share with">
              <SegmentedControl
                value={target()}
                options={[
                  { value: "friend", label: "Friend" },
                  { value: "team", label: "Team" },
                  { value: "agent", label: "Agent" },
                ]}
                columns="grid-cols-3"
                onChange={(value) => setTarget(value as ProjectShareTarget)}
              />
            </Field>

            <Switch>
              <Match when={target() === "friend"}>
                <Field label="Friend">
                  <ChoiceGrid
                    value={friendUid()}
                    emptyLabel="No friends yet"
                    options={friendshipChoiceGridOptions(props.friends)}
                    onChange={setFriendUid}
                  />
                </Field>
                <Show when={props.friends.length === 0}>
                  <p class="text-xs leading-5 text-muted-foreground">
                    Add friends in People before sharing a project.
                  </p>
                </Show>
              </Match>
              <Match when={target() === "team"}>
                <Field label="Team">
                  <ChoiceGrid
                    value={teamId()}
                    emptyLabel="No teams yet"
                    options={orgChoiceGridOptions(props.orgs)}
                    onChange={setTeamId}
                  />
                </Field>
              </Match>
              <Match when={target() === "agent"}>
                <Field label="Agent">
                  <ChoiceGrid
                    value={agentId()}
                    emptyLabel="No agents yet"
                    options={agentChoiceGridOptions(props.agents)}
                    onChange={setAgentId}
                  />
                </Field>
              </Match>
            </Switch>

            <Field label="Role">
              <SegmentedControl
                value={role()}
                options={projectRoles.map((item) => ({
                  value: item,
                  label: roleLabel(item, projectRoleLabels),
                }))}
                columns="grid-cols-2 sm:grid-cols-3"
                onChange={setRole}
              />
            </Field>

            <Button
              size="sm"
              onClick={grant}
              disabled={!canGrant() || grantProjectACLMutation.isPending}
            >
              <UserPlus class="h-4 w-4" />
              Share project
            </Button>
          </div>

          <ACLList
            items={accessItems()}
            loading={projectACLQuery.isLoading}
            emptyLabel="Only you have direct access"
            labelFor={(acl) =>
              subjectLabel(acl, props.orgs, props.agents, props.friends)
            }
            roles={projectRoles}
            roleLabels={projectRoleLabels}
            onUpdateRole={(acl, nextRole) =>
              updateProjectACLMutation.mutate({
                projectId: props.project?.id ?? "",
                aclId: acl.id,
                role: nextRole,
              })
            }
            onRevoke={(acl) =>
              revokeProjectACLMutation.mutate({
                projectId: props.project?.id ?? "",
                aclId: acl.id,
              })
            }
          />
        </div>
      </Show>
    </section>
  )
}

function AgentsPanel(props: {
  selectedAgent: CollaborationAgent | null
  selectedAgentId: () => string | null
  agents: CollaborationAgent[]
  orgs: Org[]
  projects: Project[]
  friends: Friendship[]
}) {
  return (
    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="space-y-4">
        <CreateAgentPanel orgs={props.orgs} />
        <Show
          when={props.selectedAgent}
          fallback={
            <EmptyDetail
              icon={Bot}
              title="Select an agent"
              body="Open conversations, share with friends, and link projects from here."
            />
          }
        >
          {(agent) => <AgentDetail agent={agent()} orgs={props.orgs} />}
        </Show>
        <AgentCommandCenter
          agent={props.selectedAgent}
          agents={props.agents}
          projects={props.projects}
          orgs={props.orgs}
        />
      </div>
      <AgentAccessPanel
        agent={props.selectedAgent}
        agentId={props.selectedAgentId}
        orgs={props.orgs}
        projects={props.projects}
        friends={props.friends}
      />
    </div>
  )
}

function CreateAgentPanel(props: { orgs: Org[] }) {
  const createAgentMutation = useCreateCollaborationAgent()
  const [title, setTitle] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [instructions, setInstructions] = createSignal("")
  const [ownerType, setOwnerType] = createSignal<"user" | "org">("user")
  const [orgId, setOrgId] = createSignal("")
  const [agentKind, setAgentKind] = createSignal<"assistant" | "orchestrator">(
    "assistant"
  )
  const [canCreateProjects, setCanCreateProjects] = createSignal(false)
  const [canCreateAgents, setCanCreateAgents] = createSignal(false)
  const [canCreateOrgs, setCanCreateOrgs] = createSignal(false)
  const [requiresUserApproval, setRequiresUserApproval] = createSignal(true)
  const canSubmit = createMemo(
    () =>
      title().trim().length > 0 &&
      (ownerType() === "user" || orgId().trim().length > 0)
  )

  const submit = async () => {
    if (!canSubmit()) return
    await createAgentMutation.mutateAsync({
      title: title().trim(),
      ownerType: ownerType(),
      orgID: ownerType() === "org" ? orgId() : undefined,
      description: description().trim(),
      instructions: instructions().trim(),
      agentKind: agentKind(),
      canCreateProjects: canCreateProjects(),
      canCreateAgents: canCreateAgents(),
      canCreateOrgs: canCreateOrgs(),
      requiresUserApproval: requiresUserApproval(),
    })
    setTitle("")
    setDescription("")
    setInstructions("")
    setOwnerType("user")
    setOrgId("")
    setAgentKind("assistant")
    setCanCreateProjects(false)
    setCanCreateAgents(false)
    setCanCreateOrgs(false)
    setRequiresUserApproval(true)
  }

  return (
    <section
      class="rounded-md border border-border bg-card p-4 shadow-paper"
      data-testid="agent-create-panel"
    >
      <div class="flex items-center gap-2">
        <Bot class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">New agent</h2>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
            placeholder="Research agent"
          />
        </Field>
        <Field label="Owner">
          <SegmentedControl
            value={ownerType()}
            options={[
              { value: "user", label: "Personal" },
              { value: "org", label: "Team" },
            ]}
            onChange={(value) => setOwnerType(value as "user" | "org")}
          />
        </Field>
        <Show when={ownerType() === "org"}>
          <Field label="Team" class="sm:col-span-2">
            <ChoiceGrid
              value={orgId()}
              emptyLabel="No teams yet"
              options={orgChoiceGridOptions(props.orgs)}
              onChange={setOrgId}
            />
          </Field>
        </Show>
        <Field label="Description" class="sm:col-span-2">
          <Textarea
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
            rows={2}
            placeholder="What this agent owns"
          />
        </Field>
        <Field label="Instructions" class="sm:col-span-2">
          <Textarea
            value={instructions()}
            onInput={(event) => setInstructions(event.currentTarget.value)}
            rows={3}
            placeholder="How it should handle shared workspace actions"
          />
        </Field>
      </div>
      <div class="mt-4 rounded-md border border-border bg-muted/25 p-3">
        <div class="grid gap-3">
          <Field label="Mode">
            <SegmentedControl
              value={agentKind()}
              options={[
                { value: "assistant", label: "Assistant" },
                { value: "orchestrator", label: "Orchestrator" },
              ]}
              onChange={(value) =>
                setAgentKind(value as "assistant" | "orchestrator")
              }
            />
          </Field>
          <CapabilityMatrix
            values={{
              projects: canCreateProjects(),
              agents: canCreateAgents(),
              teams: canCreateOrgs(),
              approval: requiresUserApproval(),
            }}
            onChange={{
              projects: setCanCreateProjects,
              agents: setCanCreateAgents,
              teams: setCanCreateOrgs,
              approval: setRequiresUserApproval,
            }}
          />
        </div>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={submit}
          disabled={!canSubmit() || createAgentMutation.isPending}
        >
          <Plus class="h-4 w-4" />
          Create agent
        </Button>
      </div>
    </section>
  )
}

function AgentDetail(props: { agent: CollaborationAgent; orgs: Org[] }) {
  const updateAgentMutation = useUpdateCollaborationAgent()
  const { setActiveThreadId } = useThreads()
  const initialDraft = agentConfigurationDraftFromAgent(props.agent)
  const [title, setTitle] = createSignal(initialDraft.title)
  const [description, setDescription] = createSignal(initialDraft.description)
  const [instructions, setInstructions] = createSignal(
    initialDraft.instructions
  )
  const [agentKind, setAgentKind] = createSignal<"assistant" | "orchestrator">(
    initialDraft.agentKind
  )
  const [canCreateProjects, setCanCreateProjects] = createSignal(
    initialDraft.canCreateProjects
  )
  const [canCreateAgents, setCanCreateAgents] = createSignal(
    initialDraft.canCreateAgents
  )
  const [canCreateOrgs, setCanCreateOrgs] = createSignal(
    initialDraft.canCreateOrgs
  )
  const [requiresUserApproval, setRequiresUserApproval] = createSignal(
    initialDraft.requiresUserApproval
  )

  const currentDraft = createMemo<AgentConfigurationDraft>(() => ({
    title: title(),
    description: description(),
    instructions: instructions(),
    agentKind: agentKind(),
    canCreateProjects: canCreateProjects(),
    canCreateAgents: canCreateAgents(),
    canCreateOrgs: canCreateOrgs(),
    requiresUserApproval: requiresUserApproval(),
  }))
  const savedDraft = createMemo(() =>
    agentConfigurationDraftFromAgent(props.agent)
  )
  const hasConfigChanges = createMemo(() =>
    agentConfigurationHasChanges(savedDraft(), currentDraft())
  )
  const capabilityCount = createMemo(
    () =>
      [
        canCreateProjects(),
        canCreateAgents(),
        canCreateOrgs(),
        requiresUserApproval(),
      ].filter(Boolean).length
  )

  const resetConfigurationDraft = () => {
    const draft = agentConfigurationDraftFromAgent(props.agent)
    setTitle(draft.title)
    setDescription(draft.description)
    setInstructions(draft.instructions)
    setAgentKind(draft.agentKind)
    setCanCreateProjects(draft.canCreateProjects)
    setCanCreateAgents(draft.canCreateAgents)
    setCanCreateOrgs(draft.canCreateOrgs)
    setRequiresUserApproval(draft.requiresUserApproval)
  }

  createEffect(() => {
    resetConfigurationDraft()
  })

  const orgName = () =>
    props.orgs.find((org) => org.id === props.agent.ownerOrgID)?.name || "Team"

  const openAgent = () => {
    setActiveThreadId(props.agent.mainThreadID || props.agent.id, {
      agentId: props.agent.id,
    })
    requestThreadView()
  }

  return (
    <section
      class="rounded-md border border-border bg-card p-4 shadow-paper"
      data-testid="agent-detail-panel"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <AgentAvatar agent={props.agent} size="lg" />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="truncate text-base font-semibold text-foreground">
                {props.agent.title}
              </h2>
              <Badge variant="secondary">
                {props.agent.ownerType === "org" ? orgName() : "Personal"}
              </Badge>
            </div>
            <p class="mt-1 truncate text-xs text-muted-foreground">
              Updated {formatTimestamp(props.agent.updatedAt)}
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={openAgent}>
          <CircleDot class="h-4 w-4" />
          Open
        </Button>
      </div>

      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
          />
        </Field>
        <Field label="Mode">
          <SegmentedControl
            value={agentKind()}
            options={[
              { value: "assistant", label: "Assistant" },
              { value: "orchestrator", label: "Orchestrator" },
            ]}
            onChange={(value) =>
              setAgentKind(value as "assistant" | "orchestrator")
            }
          />
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Textarea
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
            rows={2}
          />
        </Field>
        <Field label="Instructions" class="sm:col-span-2">
          <Textarea
            value={instructions()}
            onInput={(event) => setInstructions(event.currentTarget.value)}
            rows={3}
          />
        </Field>
      </div>
      <div class="mt-3">
        <CapabilityMatrix
          values={{
            projects: canCreateProjects(),
            agents: canCreateAgents(),
            teams: canCreateOrgs(),
            approval: requiresUserApproval(),
          }}
          onChange={{
            projects: setCanCreateProjects,
            agents: setCanCreateAgents,
            teams: setCanCreateOrgs,
            approval: setRequiresUserApproval,
          }}
        />
      </div>
      <div class="mt-3 rounded-md border border-border bg-muted/20 p-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Configuration
              </p>
              <Badge variant={hasConfigChanges() ? "secondary" : "outline"}>
                {hasConfigChanges() ? "Unsaved changes" : "Saved"}
              </Badge>
              <Badge variant="outline">{capabilityCount()} active</Badge>
            </div>
            <p class="mt-1 text-xs leading-5 text-muted-foreground">
              {agentResourceCapabilityReadinessLabel({
                ...props.agent,
                canCreateProjects: canCreateProjects(),
                canCreateAgents: canCreateAgents(),
                canCreateOrgs: canCreateOrgs(),
              })}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={resetConfigurationDraft}
            disabled={!hasConfigChanges() || updateAgentMutation.isPending}
          >
            <RefreshCw class="h-4 w-4" />
            Revert
          </Button>
        </div>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={() =>
            updateAgentMutation.mutate({
              agentId: props.agent.id,
              title: title().trim(),
              description: description().trim(),
              instructions: instructions().trim(),
              agentKind: agentKind(),
              canCreateProjects: canCreateProjects(),
              canCreateAgents: canCreateAgents(),
              canCreateOrgs: canCreateOrgs(),
              requiresUserApproval: requiresUserApproval(),
            })
          }
          disabled={
            updateAgentMutation.isPending ||
            title().trim().length === 0 ||
            !hasConfigChanges()
          }
        >
          <Save class="h-4 w-4" />
          Save
        </Button>
      </div>

      <AgentThreadsPanel agent={props.agent} />
    </section>
  )
}

function AgentThreadsPanel(props: { agent: CollaborationAgent }) {
  const threadsQuery = useAgentThreads(() => props.agent.id)
  const queueSummariesQuery = useQuery(() => ({
    queryKey: ["agent-chat-queue-summary", props.agent.id],
    queryFn: () => listAgentChatQueueSummaries({ agentId: props.agent.id }),
    staleTime: 5000,
    refetchInterval: 5000,
  }))
  const createThreadMutation = useCreateAgentThread()
  const { setActiveThreadId } = useThreads()
  const [title, setTitle] = createSignal("")
  const queueSummaryByThread = createMemo(() => {
    const byThread = new Map<string, AgentChatQueueSummary>()
    for (const item of queueSummariesQuery.data?.items ?? []) {
      byThread.set(item.threadID, item)
    }
    return byThread
  })

  createEffect((previousId: string | undefined) => {
    const nextId = props.agent.id
    if (previousId !== undefined && previousId !== nextId) setTitle("")
    return nextId
  })

  const openThread = (threadId: string) => {
    setActiveThreadId(threadId, { agentId: props.agent.id })
    requestThreadView()
  }

  const createThread = async () => {
    const thread = await createThreadMutation.mutateAsync({
      agentId: props.agent.id,
      title: title().trim() || "New conversation",
    })
    setTitle("")
    openThread(thread.id)
  }

  return (
    <div class="mt-4 border-t border-border pt-4">
      <div class="flex items-center gap-2">
        <MessageSquare class="h-4 w-4 text-primary" />
        <h3 class="text-sm font-semibold text-foreground">Conversations</h3>
      </div>
      <div class="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
        <Input
          value={title()}
          onInput={(event) => setTitle(event.currentTarget.value)}
          placeholder="New conversation title"
        />
        <Button
          size="sm"
          onClick={createThread}
          disabled={createThreadMutation.isPending}
        >
          <Show
            when={createThreadMutation.isPending}
            fallback={<Plus class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          New chat
        </Button>
      </div>
      <Show
        when={!threadsQuery.isLoading}
        fallback={
          <div class="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading conversations
          </div>
        }
      >
        <div class="mt-3 space-y-2">
          <For
            each={threadsQuery.data?.items ?? []}
            fallback={
              <p class="text-sm leading-6 text-muted-foreground">
                This agent has no conversations yet.
              </p>
            }
          >
            {(thread) => {
              const queueSummary = createMemo(() =>
                queueSummaryByThread().get(thread.id)
              )
              return (
                <div class="flex items-center justify-between gap-3 rounded-md border border-border bg-background p-2">
                  <div class="min-w-0">
                    <div class="flex min-w-0 flex-wrap items-center gap-2">
                      <p class="truncate text-sm font-medium text-foreground">
                        {thread.title || "Untitled conversation"}
                      </p>
                      <Show
                        when={agentQueueSummaryActiveTotal(queueSummary()) > 0}
                      >
                        <Badge
                          variant={
                            agentQueueSummaryWaitingCount(queueSummary()) > 0
                              ? "secondary"
                              : "outline"
                          }
                        >
                          {agentQueueSummaryLabel(queueSummary())}
                        </Badge>
                      </Show>
                    </div>
                    <p class="text-xs text-muted-foreground">
                      Updated {formatTimestamp(thread.updatedAt)}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openThread(thread.id)}
                  >
                    Open
                  </Button>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}

function AgentCommandCenter(props: {
  agent: CollaborationAgent | null
  agents: CollaborationAgent[]
  projects: Project[]
  orgs: Org[]
}) {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const [socket, setSocket] = createSignal<AgentChatSocket | null>(null)
  const [events, setEvents] = createSignal<AgentChatEvent[]>([])
  const [draft, setDraft] = createSignal("")
  const [mode, setMode] = createSignal<AgentCommandMode>("work")
  const [queueActionPending, setQueueActionPending] = createSignal(false)
  const [pendingApprovalDecision, setPendingApprovalDecision] =
    createSignal<AgentApprovalDecisionPending>(null)
  const [autoProcessEnabled, setAutoProcessEnabled] = createSignal(false)
  const [approvalProjectId, setApprovalProjectId] = createSignal("")
  const [approvalOrgId, setApprovalOrgId] = createSignal("")
  const [approvalResourceAclId, setApprovalResourceAclId] = createSignal("")
  const [lastSocketError, setLastSocketError] = createSignal("")
  const [threadContext, setThreadContext] =
    createSignal<AgentChatContext | null>(null)
  const [connectionState, setConnectionState] = createSignal<
    "idle" | "connecting" | "connected" | "error"
  >("idle")
  let autoProcessTimer: ReturnType<typeof setInterval> | undefined
  const subscribedThreads = new Map<
    string,
    { agentId: string; threadId: string; key: string }
  >()

  const threadId = () => agentCommandThreadID(props.agent)
  const canRequestPermission = (kind: AgentPermissionKind) =>
    agentCommandPermissionBlocker(props.agent, kind) === ""
  const commandBlocker = createMemo(() => {
    if (!props.agent) return ""
    if (props.agent.id !== "main") {
      return "Resource approvals run through Main Agent. This agent can still queue and process work."
    }
    const missing = agentResourceCapabilityMissingLabels(props.agent)
    if (missing.length === 0) return ""
    return `Main Agent is missing ${missing.join(", ")} approval capability. Enable it in agent configuration before requesting those changes.`
  })
  const agentResourcesQuery = useAgentResources(() => props.agent?.id ?? null)
  const linkedResources = createMemo(
    () => agentResourcesQuery.data?.items ?? []
  )
  const threadEvents = createMemo(() =>
    props.agent
      ? agentCommandEventsForThread(events(), props.agent.id, threadId())
      : []
  )
  const pendingPermissions = createMemo(() =>
    props.agent
      ? agentPendingPermissionsForThread(events(), props.agent.id, threadId())
      : []
  )
  const pendingPermissionMessageIDs = createMemo(
    () =>
      new Set(
        pendingPermissions()
          .map((event) => event.messageID)
          .filter((messageID): messageID is string => Boolean(messageID))
      )
  )
  const draftQueueItems = createMemo(() =>
    draft()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  )
  const draftQueuePreview = createMemo(() => draftQueueItems().slice(0, 4))
  const queuedMessages = createMemo(() =>
    threadEvents().filter((event) => event.type === "message")
  )
  const activeQueueMessages = createMemo(() =>
    activeAgentQueueMessages(threadEvents())
  )
  const queueCounts = createMemo(() => agentQueueStatusCounts(threadEvents()))
  const autoProcessStateLabel = createMemo(() =>
    agentAutoProcessStateLabel(autoProcessEnabled(), queueCounts())
  )
  const runningMessages = createMemo(() =>
    queuedMessages().filter((event) => event.status === "running")
  )
  const queuedBacklog = createMemo(() =>
    queuedMessages().filter((event) => event.status === "queued")
  )
  const claimBatchSize = createMemo(() =>
    agentClaimBatchSize(queuedBacklog().length)
  )
  const commandHistory = createMemo(() =>
    agentCommandHistoryEvents(threadEvents())
  )
  const commandModes = createMemo<
    Array<{ id: AgentCommandMode; label: string; count: number }>
  >(() => [
    { id: "work", label: "Work", count: activeQueueMessages().length },
    {
      id: "approvals",
      label: "Approvals",
      count: pendingPermissions().length,
    },
    { id: "history", label: "History", count: commandHistory().length },
  ])
  const approvalProject = createMemo(
    () =>
      props.projects.find((project) => project.id === approvalProjectId()) ??
      props.projects[0]
  )
  const approvalOrg = createMemo(
    () => props.orgs.find((org) => org.id === approvalOrgId()) ?? props.orgs[0]
  )
  const approvalResourceAcl = createMemo(
    () =>
      linkedResources().find((acl) => acl.id === approvalResourceAclId()) ??
      linkedResources()[0]
  )
  const approvalTargets = createMemo(() =>
    agentApprovalTargetSummary(
      approvalProject(),
      approvalOrg(),
      approvalResourceAcl(),
      props.projects
    )
  )
  const pendingNewProjectApproval = createMemo(() =>
    agentHasPendingPermissionForAction(threadEvents(), "project.create")
  )
  const pendingProjectApproval = createMemo(() =>
    agentHasPendingPermissionForAction(
      threadEvents(),
      "project.update",
      approvalProject()?.id
    )
  )
  const pendingResourceGrantApproval = createMemo(() =>
    agentHasPendingPermissionForAction(
      threadEvents(),
      "resource.grant",
      approvalProject()?.id
    )
  )
  const pendingResourceRevokeApproval = createMemo(() =>
    agentHasPendingPermissionForAction(
      threadEvents(),
      "resource.revoke",
      approvalResourceAcl()?.id
    )
  )
  const pendingOrgApproval = createMemo(() =>
    agentHasPendingPermissionForAction(
      threadEvents(),
      "org.update",
      approvalOrg()?.id
    )
  )
  const pendingNewOrgApproval = createMemo(() =>
    agentHasPendingPermissionForAction(threadEvents(), "org.create")
  )
  const pendingNewAgentApproval = createMemo(() =>
    agentHasPendingPermissionForAction(threadEvents(), "agent.create")
  )
  const pendingAgentApproval = createMemo(() =>
    agentHasPendingPermissionForAction(
      threadEvents(),
      "agent.update",
      props.agent?.id
    )
  )

  const invalidateAfterAgentDecision = async (event: AgentChatEvent) => {
    const userId = auth.user()?.uid
    const actionType = agentPreviewValue(event.payload?.actionType)
    const resourceType = agentPreviewValue(event.payload?.resourceType)
    const invalidations: Array<Promise<unknown>> = []
    if (actionType.startsWith("project.") || resourceType === "project") {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: collaborationKeys.projects(userId),
        })
      )
    }
    if (actionType.startsWith("org.") || resourceType === "org") {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: collaborationKeys.orgs(userId),
        })
      )
    }
    if (actionType.startsWith("agent.") || resourceType === "agent") {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: collaborationKeys.agents(userId),
        })
      )
    }
    if (actionType.startsWith("resource.") || resourceType === "resource") {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: collaborationKeys.agentResources(props.agent?.id, userId),
        })
      )
    }
    await Promise.all(invalidations)
  }
  const invalidateAgentQueueSummaries = async (agentId: string) => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["agent-chat-queue-summary"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["agent-chat-queue-summary", agentId],
      }),
    ])
  }

  createEffect(() => {
    if (
      props.projects.length > 0 &&
      !props.projects.some((project) => project.id === approvalProjectId())
    ) {
      setApprovalProjectId(props.projects[0].id)
    }
    if (
      props.orgs.length > 0 &&
      !props.orgs.some((org) => org.id === approvalOrgId())
    ) {
      setApprovalOrgId(props.orgs[0].id)
    }
    if (
      linkedResources().length > 0 &&
      !linkedResources().some((acl) => acl.id === approvalResourceAclId())
    ) {
      setApprovalResourceAclId(linkedResources()[0].id)
    }
    if (linkedResources().length === 0 && approvalResourceAclId()) {
      setApprovalResourceAclId("")
    }
  })

  const unsubscribeAllThreads = () => {
    const currentSocket = socket()
    if (!currentSocket) {
      subscribedThreads.clear()
      return
    }
    for (const thread of subscribedThreads.values()) {
      unsubscribeAgentChatThread(currentSocket, thread)
    }
    subscribedThreads.clear()
  }
  const closeSocket = () => {
    unsubscribeAllThreads()
    socket()?.close()
    setSocket(null)
  }

  const refreshThreadContext = (
    agent = props.agent,
    currentThreadId = threadId()
  ) => {
    if (!agent) return Promise.resolve()
    return getAgentChatContext(agent.id, currentThreadId)
      .then(setThreadContext)
      .catch(() => undefined)
  }

  onCleanup(() => {
    closeSocket()
    if (autoProcessTimer) clearInterval(autoProcessTimer)
  })

  createEffect(() => {
    if (socket()) return
    const tokenPromise = import.meta.env.VITE_SIMULATOR
      ? Promise.resolve("simulator-token")
      : auth.user()?.getIdToken()
    if (!tokenPromise) {
      setConnectionState("idle")
      return
    }
    setConnectionState("connecting")
    void tokenPromise
      .then((token) => {
        const nextSocket = connectAgentChatSession(
          token,
          (event) => {
            if (event.type === "ready") {
              setConnectionState("connected")
              return
            }
            if (event.type === "subscribed" || event.type === "unsubscribed") {
              return
            }
            if (event.type === "error") {
              const message = event.error || "Agent command failed"
              setLastSocketError(message)
              setPendingApprovalDecision(null)
              setQueueActionPending(false)
              toast.error(message)
              return
            }
            if (event.type === "context") {
              if (
                event.agentID === props.agent?.id &&
                event.threadID === threadId()
              ) {
                const nextContext = agentThreadContextFromSocketEvent(event)
                if (nextContext) setThreadContext(nextContext)
              }
              setLastSocketError("")
              return
            }
            setLastSocketError("")
            setEvents((current) => upsertAgentChatEvent(current, event))
            if (
              event.type === "message" ||
              event.type === "permission_request" ||
              event.type === "permission_decision"
            ) {
              void invalidateAgentQueueSummaries(
                event.agentID || props.agent?.id || ""
              )
            }
            if (event.type === "permission_decision") {
              setPendingApprovalDecision(null)
              setQueueActionPending(false)
              if (event.status === "approved") {
                void invalidateAfterAgentDecision(event)
              }
              toast.success(event.status === "approved" ? "Approved" : "Denied")
            }
            if (
              event.agentID === props.agent?.id &&
              event.threadID === threadId()
            ) {
              void refreshThreadContext(props.agent, threadId())
            }
          },
          () => setConnectionState("error")
        )
        setSocket(nextSocket)
      })
      .catch(() => setConnectionState("error"))
  })

  createEffect(() => {
    const currentSocket = socket()
    if (!currentSocket) return
    const desiredThreads = new Map<
      string,
      { agentId: string; threadId: string; key: string }
    >()
    for (const agent of [...props.agents, props.agent].filter(
      (item): item is CollaborationAgent => Boolean(item)
    )) {
      const threadId = agentCommandThreadID(agent)
      if (!threadId) continue
      const key = agentCommandThreadKey(agent)
      desiredThreads.set(key, { agentId: agent.id, threadId, key })
    }

    for (const thread of desiredThreads.values()) {
      if (subscribedThreads.has(thread.key)) continue
      subscribeAgentChatThread(currentSocket, thread)
      subscribedThreads.set(thread.key, thread)
    }
    for (const [key, thread] of subscribedThreads) {
      if (desiredThreads.has(key)) continue
      unsubscribeAgentChatThread(currentSocket, thread)
      subscribedThreads.delete(key)
    }
  })

  createEffect((previousThreadKey: string | undefined) => {
    const agent = props.agent
    if (!agent) {
      setThreadContext(null)
      setLastSocketError("")
      setAutoProcessEnabled(false)
      setConnectionState("idle")
      return undefined
    }
    const currentThreadId = agentCommandThreadID(agent)
    const currentThreadKey = agentCommandThreadKey(agent)
    if (previousThreadKey === currentThreadKey) {
      return currentThreadKey
    }
    setThreadContext(null)
    setLastSocketError("")

    void listAgentChatMessages(agent.id, currentThreadId)
      .then((history) =>
        setEvents((current) =>
          history.items.reduce(upsertAgentChatEvent, current)
        )
      )
      .catch(() => setConnectionState("error"))
    void refreshThreadContext(agent, currentThreadId)
    void listPendingAgentPermissions({
      agentId: agent.id,
      threadId: currentThreadId,
    })
      .then((history) =>
        setEvents((current) =>
          history.items.reduce(upsertAgentChatEvent, current)
        )
      )
      .catch(() => undefined)

    return currentThreadKey
  })

  const queueMessage = () => {
    const actionAgent = props.agent
    const actionContext = agentCommandActionContext(actionAgent)
    const items = draftQueueItems()
    if (!actionAgent || !actionContext || items.length === 0) {
      return
    }
    const batchID = Date.now()
    void runQueueAction(async () => {
      const queued = await Promise.all(
        items.map((content, index) =>
          enqueueAgentChatMessage(
            actionContext.agentId,
            actionContext.threadId,
            {
              clientMessageID: `ui-${batchID}-${index + 1}`,
              content,
              metadata: {
                source: "collaboration-command-center",
                agentId: actionContext.agentId,
                threadId: actionContext.threadId,
                batchID,
                batchIndex: index + 1,
                batchSize: items.length,
                transport: "rest",
              },
            }
          )
        )
      )
      setEvents((current) => queued.reduce(upsertAgentChatEvent, current))
      setDraft("")
      await invalidateAgentQueueSummaries(actionContext.agentId)
      await refreshThreadContext(actionAgent, actionContext.threadId)
    }, "Failed to queue agent messages")
  }

  const askForPermission = (
    kind:
      | "project"
      | "org"
      | "new-project"
      | "new-org"
      | "new-agent"
      | "agent"
      | "resource"
      | "resource-revoke",
    messageID?: string,
    messageContent?: string
  ) => {
    const actionAgent = props.agent
    const actionContext = agentCommandActionContext(actionAgent)
    if (!actionAgent || !actionContext) return
    const blocker = agentCommandPermissionBlocker(actionAgent, kind)
    if (blocker) {
      const message = blocker
      setLastSocketError(message)
      toast.error(message)
      return
    }
    const selectedProject = approvalProject()
    const selectedOrg = approvalOrg()
    const selectedResourceAcl = approvalResourceAcl()
    const input = agentCommandPermissionRequestInput({
      kind,
      actionContext,
      agent: actionAgent,
      project: selectedProject,
      org: selectedOrg,
      resourceAcl: selectedResourceAcl,
      projects: props.projects,
      draft: draft(),
      messageID,
      messageContent,
      requestedAt: new Date().toISOString(),
    })
    if (!input) return
    void runQueueAction(async () => {
      const response = await requestAgentPermissionRequest({
        ...input,
        agentId: actionContext.agentId,
        threadId: actionContext.threadId,
      })
      setEvents((current) =>
        upsertAgentPermissionRequestResponse(current, response)
      )
      await invalidateAgentQueueSummaries(actionContext.agentId)
    }, "Failed to request agent approval")
  }

  const decide = async (
    permission: AgentChatEvent,
    decision: "approved" | "denied",
    options?: { alternateInstruction?: string }
  ) => {
    if (!permission.permissionID || queueActionPending()) return
    const actionAgent = props.agent
    const actionContext = agentCommandActionContext(actionAgent)
    if (!actionContext) return
    const alternate = options?.alternateInstruction?.trim() ?? ""
    setQueueActionPending(true)
    setPendingApprovalDecision({
      permissionID: permission.permissionID,
      decision,
    })
    try {
      const decisionPayload: Record<string, unknown> = {
        decidedFrom: "collaboration-command-center",
      }
      if (alternate) decisionPayload.alternateInstruction = alternate
      const response = await decideAgentPermissionRequest({
        permissionID: permission.permissionID,
        decision,
        payload: decisionPayload,
        agentId: actionContext.agentId,
        threadId: actionContext.threadId,
      })
      setEvents((current) =>
        upsertAgentPermissionRequestResponse(current, response)
      )
      if (response.status === "approved") {
        await invalidateAfterAgentDecision(response)
      }
      if (decision === "denied" && alternate) {
        const followUpID = `ui-alt-${Date.now()}`
        const queued = await enqueueAgentChatMessage(
          actionContext.agentId,
          actionContext.threadId,
          {
            clientMessageID: followUpID,
            content: alternate,
            metadata: {
              source: "collaboration-command-center",
              agentId: actionContext.agentId,
              threadId: actionContext.threadId,
              alternateInstruction: true,
              priorPermissionID: permission.permissionID,
              priorActionType: permission.actionType,
            },
          }
        )
        setEvents((current) => upsertAgentChatEvent(current, queued))
      }
      await invalidateAgentQueueSummaries(actionContext.agentId)
      await refreshThreadContext(actionAgent, actionContext.threadId)
      setLastSocketError("")
      const toastLabel =
        decision === "approved"
          ? "Approved"
          : alternate
            ? "Sent alternate instruction"
            : "Denied"
      toast.success(toastLabel)
      setPendingApprovalDecision(null)
      setQueueActionPending(false)
    } catch (error) {
      console.error("Failed to decide agent permission:", error)
      const message = agentCommandErrorMessage(error)
      setLastSocketError(message)
      toast.error(message)
      setPendingApprovalDecision(null)
      setQueueActionPending(false)
    }
  }

  const runQueueAction = async (
    action: () => Promise<void>,
    failureMessage: string
  ) => {
    if (queueActionPending()) return
    setQueueActionPending(true)
    try {
      await action()
      setLastSocketError("")
    } catch (error) {
      console.error(failureMessage, error)
      const message = agentCommandErrorMessage(error)
      setLastSocketError(message)
      toast.error(message)
    } finally {
      setQueueActionPending(false)
    }
  }

  const claimNextMessages = async () => {
    const agent = props.agent
    const actionContext = agentCommandActionContext(agent)
    if (!agent || !actionContext) return
    await runQueueAction(async () => {
      const claimed = await claimAgentChatMessages({
        agentId: actionContext.agentId,
        threadId: actionContext.threadId,
        limit: claimBatchSize(),
        includeContext: true,
      })
      setEvents((current) =>
        claimed.items.reduce(upsertAgentChatEvent, current)
      )
      if (claimed.context) setThreadContext(claimed.context)
      await invalidateAgentQueueSummaries(actionContext.agentId)
    }, "Failed to claim agent messages")
  }

  const completeFirstRunningMessage = async () => {
    const agent = props.agent
    const actionContext = agentCommandActionContext(agent)
    const running = runningMessages()[0]
    if (!agent || !actionContext || !running?.messageID) return
    await runQueueAction(async () => {
      const completed = await updateAgentChatMessageStatus({
        agentId: actionContext.agentId,
        threadId: actionContext.threadId,
        messageID: running.messageID,
        status: "completed",
      })
      setEvents((current) => upsertAgentChatEvent(current, completed))
      await invalidateAgentQueueSummaries(actionContext.agentId)
      await refreshThreadContext(agent, actionContext.threadId)
    }, "Failed to complete agent message")
  }

  const cancelMessage = async (message: AgentChatEvent) => {
    const agent = props.agent
    const actionContext = agentCommandActionContext(agent)
    if (!agent || !actionContext || !message.messageID) return
    await runQueueAction(async () => {
      const canceled = await updateAgentChatMessageStatus({
        agentId: actionContext.agentId,
        threadId: actionContext.threadId,
        messageID: message.messageID,
        status: "canceled",
      })
      setEvents((current) => upsertAgentChatEvent(current, canceled))
      await invalidateAgentQueueSummaries(actionContext.agentId)
      await refreshThreadContext(agent, actionContext.threadId)
    }, "Failed to cancel agent message")
  }

  const processNextQueuedMessage = async () => {
    const agent = props.agent
    const actionContext = agentCommandActionContext(agent)
    if (!agent || !actionContext) return
    const running = runningMessages()[0]
    await runQueueAction(async () => {
      if (running?.messageID) {
        const completed = await updateAgentChatMessageStatus({
          agentId: actionContext.agentId,
          threadId: actionContext.threadId,
          messageID: running.messageID,
          status: "completed",
        })
        setEvents((current) => upsertAgentChatEvent(current, completed))
        await invalidateAgentQueueSummaries(actionContext.agentId)
        await refreshThreadContext(agent, actionContext.threadId)
        return
      }
      const claimed = await claimAgentChatMessages({
        agentId: actionContext.agentId,
        threadId: actionContext.threadId,
        limit: 1,
        includeContext: true,
      })
      setEvents((current) =>
        claimed.items.reduce(upsertAgentChatEvent, current)
      )
      if (claimed.context) setThreadContext(claimed.context)
      await invalidateAgentQueueSummaries(actionContext.agentId)
    }, "Failed to process queued agent message")
  }

  createEffect(() => {
    if (autoProcessTimer) {
      clearInterval(autoProcessTimer)
      autoProcessTimer = undefined
    }
    if (
      !props.agent ||
      !agentAutoProcessShouldRun(autoProcessEnabled(), queueCounts())
    ) {
      return
    }
    autoProcessTimer = setInterval(() => {
      if (
        agentAutoProcessShouldRun(autoProcessEnabled(), queueCounts()) &&
        (queuedBacklog().length > 0 || runningMessages().length > 0)
      ) {
        void processNextQueuedMessage()
      }
    }, 1200)
  })

  return (
    <section class="overflow-hidden rounded-md border border-border bg-card shadow-paper">
      <div class="border-b border-border bg-muted/30 px-4 py-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <Shield class="h-4 w-4 text-primary" />
              <h2 class="text-sm font-semibold text-foreground">
                Agent command center
              </h2>
            </div>
            <p class="mt-1 text-xs leading-5 text-muted-foreground">
              Queue work and approve resource changes without leaving the team
              workspace.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <Badge
              variant={
                connectionState() === "connected" ? "default" : "outline"
              }
            >
              {connectionState()}
            </Badge>
            <Badge variant={autoProcessEnabled() ? "default" : "outline"}>
              {autoProcessStateLabel()}
            </Badge>
          </div>
        </div>
      </div>

      <Show
        when={props.agent}
        fallback={
          <p class="p-4 text-sm leading-6 text-muted-foreground">
            Select an agent to queue work and review approvals.
          </p>
        }
      >
        <div class="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div class="space-y-3">
            <Textarea
              data-testid="agent-command-input"
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              placeholder="Add one task per line..."
              rows={4}
            />
            <Show when={draftQueueItems().length > 0}>
              <div
                data-testid="agent-command-draft-preview"
                class="rounded-md border border-border bg-muted/20 p-3"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Ready to queue
                  </p>
                  <Badge variant="outline">
                    {draftQueueItems().length}{" "}
                    {draftQueueItems().length === 1 ? "task" : "tasks"}
                  </Badge>
                </div>
                <ol class="mt-2 space-y-1.5">
                  <For each={draftQueuePreview()}>
                    {(item, index) => (
                      <li class="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2 text-sm leading-5">
                        <span class="rounded bg-background text-center text-xs tabular-nums text-muted-foreground">
                          {index() + 1}
                        </span>
                        <span class="min-w-0 truncate text-foreground">
                          {item}
                        </span>
                      </li>
                    )}
                  </For>
                </ol>
                <Show
                  when={draftQueueItems().length > draftQueuePreview().length}
                >
                  <p class="mt-2 text-xs text-muted-foreground">
                    +{draftQueueItems().length - draftQueuePreview().length}{" "}
                    more will be queued in order.
                  </p>
                </Show>
              </div>
            </Show>
            <Show when={lastSocketError()}>
              <div
                data-testid="agent-command-error"
                class="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                role="status"
              >
                <X class="mt-0.5 h-4 w-4 shrink-0" />
                <p class="min-w-0 leading-5">{lastSocketError()}</p>
              </div>
            </Show>
            <Show when={commandBlocker()}>
              <div
                data-testid="agent-command-main-agent-notice"
                class="flex items-start gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground"
                role="status"
              >
                <Shield class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <p class="min-w-0 leading-5">{commandBlocker()}</p>
              </div>
            </Show>
            <div class="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
              <div class="rounded-md border border-border bg-muted/20 p-2">
                <p class="px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Queue
                </p>
                <div class="grid gap-2">
                  <Button
                    data-testid="agent-command-queue"
                    size="sm"
                    class="justify-start"
                    onClick={queueMessage}
                    disabled={agentCommandQueueDisabled(
                      props.agent,
                      draftQueueItems().length,
                      queueActionPending()
                    )}
                  >
                    <SendHorizontal class="h-4 w-4" />
                    {draftQueueItems().length > 1 ? "Queue all" : "Queue task"}
                  </Button>
                  <Button
                    data-testid="agent-command-claim"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={claimNextMessages}
                    disabled={agentCommandClaimDisabled(
                      props.agent,
                      agentHasQueuedMessages(queuedMessages()),
                      queueActionPending()
                    )}
                  >
                    <RefreshCw class="h-4 w-4" />
                    {claimBatchSize() > 1
                      ? `Claim ${claimBatchSize()}`
                      : "Claim next"}
                  </Button>
                  <Button
                    data-testid="agent-command-complete"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={completeFirstRunningMessage}
                    disabled={agentCommandCompleteDisabled(
                      runningMessages().length,
                      queueActionPending()
                    )}
                  >
                    <Check class="h-4 w-4" />
                    Complete
                  </Button>
                </div>
              </div>

              <div class="rounded-md border border-border bg-muted/20 p-2">
                <p class="px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Create
                </p>
                <div class="grid gap-2">
                  <Button
                    data-testid="agent-command-create-project"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("new-project")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "new-project",
                      true,
                      pendingNewProjectApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "new-project",
                      true,
                      pendingNewProjectApproval(),
                      queueActionPending()
                    )}
                  >
                    <Plus class="h-4 w-4" />
                    Project
                  </Button>
                  <Button
                    data-testid="agent-command-team-create"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("new-org")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "new-org",
                      true,
                      pendingNewOrgApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "new-org",
                      true,
                      pendingNewOrgApproval(),
                      queueActionPending()
                    )}
                  >
                    <Building2 class="h-4 w-4" />
                    Team
                  </Button>
                  <Button
                    data-testid="agent-command-agent-create"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("new-agent")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "new-agent",
                      true,
                      pendingNewAgentApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "new-agent",
                      true,
                      pendingNewAgentApproval(),
                      queueActionPending()
                    )}
                  >
                    <Bot class="h-4 w-4" />
                    Agent
                  </Button>
                </div>
              </div>

              <div class="rounded-md border border-border bg-muted/20 p-2">
                <p class="px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Update
                </p>
                <div class="grid gap-2">
                  <Button
                    data-testid="agent-command-project-approval"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("project")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "project",
                      props.projects.length > 0,
                      pendingProjectApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "project",
                      props.projects.length > 0,
                      pendingProjectApproval(),
                      queueActionPending()
                    )}
                  >
                    <FolderKanban class="h-4 w-4" />
                    Project
                  </Button>
                  <Button
                    data-testid="agent-command-team-approval"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("org")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "org",
                      props.orgs.length > 0,
                      pendingOrgApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "org",
                      props.orgs.length > 0,
                      pendingOrgApproval(),
                      queueActionPending()
                    )}
                  >
                    <Building2 class="h-4 w-4" />
                    Team
                  </Button>
                  <Button
                    data-testid="agent-command-agent-approval"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("agent")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "agent",
                      Boolean(props.agent),
                      pendingAgentApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "agent",
                      Boolean(props.agent),
                      pendingAgentApproval(),
                      queueActionPending()
                    )}
                  >
                    <Bot class="h-4 w-4" />
                    Agent
                  </Button>
                </div>
              </div>

              <div class="rounded-md border border-border bg-muted/20 p-2">
                <p class="px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Resources
                </p>
                <div class="grid gap-2">
                  <Button
                    data-testid="agent-command-resource-approval"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("resource")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "resource",
                      props.projects.length > 0,
                      pendingResourceGrantApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "resource",
                      props.projects.length > 0,
                      pendingResourceGrantApproval(),
                      queueActionPending()
                    )}
                  >
                    <Link2 class="h-4 w-4" />
                    Link project
                  </Button>
                  <Button
                    data-testid="agent-command-resource-revoke"
                    variant="outline"
                    size="sm"
                    class="justify-start"
                    onClick={() => askForPermission("resource-revoke")}
                    title={agentCommandApprovalTitle(
                      props.agent,
                      "resource-revoke",
                      linkedResources().length > 0,
                      pendingResourceRevokeApproval(),
                      queueActionPending()
                    )}
                    disabled={agentCommandApprovalDisabled(
                      props.agent,
                      "resource-revoke",
                      linkedResources().length > 0,
                      pendingResourceRevokeApproval(),
                      queueActionPending()
                    )}
                  >
                    <Trash2 class="h-4 w-4" />
                    Unlink project
                  </Button>
                </div>
              </div>
            </div>

            <div class="grid gap-3 rounded-md border border-border bg-muted/20 p-3 md:grid-cols-3">
              <Field label="Approval project">
                <ChoiceGrid
                  value={approvalProjectId()}
                  emptyLabel="No projects yet"
                  options={projectChoiceGridOptions(props.projects, props.orgs)}
                  onChange={setApprovalProjectId}
                />
              </Field>
              <Field label="Approval team">
                <ChoiceGrid
                  value={approvalOrgId()}
                  emptyLabel="No teams yet"
                  options={orgChoiceGridOptions(props.orgs)}
                  onChange={setApprovalOrgId}
                />
              </Field>
              <Field label="Linked project">
                <ChoiceGrid
                  value={approvalResourceAclId()}
                  emptyLabel={
                    agentResourcesQuery.isLoading
                      ? "Loading linked projects..."
                      : "No linked projects"
                  }
                  options={linkedResources().map((acl) => ({
                    value: acl.id,
                    label: projectLabel(acl, props.projects),
                    description: agentResourceRoleLabels[acl.role] || acl.role,
                  }))}
                  onChange={setApprovalResourceAclId}
                />
              </Field>
            </div>
            <div
              data-testid="agent-approval-target-summary"
              class="grid gap-2 rounded-md border border-border bg-background p-2 sm:grid-cols-3"
            >
              <ApprovalTargetTile
                icon={FolderKanban}
                label="Project target"
                title={approvalTargets().project.title}
                detail={approvalTargets().project.detail}
              />
              <ApprovalTargetTile
                icon={Building2}
                label="Team target"
                title={approvalTargets().org.title}
                detail={approvalTargets().org.detail}
              />
              <ApprovalTargetTile
                icon={Link2}
                label="Resource access"
                title={approvalTargets().resource.title}
                detail={approvalTargets().resource.detail}
              />
            </div>

            <div class="grid gap-2 rounded-md border border-border bg-muted/20 p-3 sm:grid-cols-[1fr_auto] sm:items-center">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="text-sm font-semibold text-foreground">
                    Queue runner
                  </p>
                  <Badge
                    variant={
                      threadContext()?.compactedState ? "default" : "outline"
                    }
                    data-testid="agent-thread-context-summary"
                  >
                    {agentThreadContextSummary(threadContext())}
                  </Badge>
                  <Badge variant="outline">{queueCounts().queued} queued</Badge>
                  <Badge variant="outline">
                    {queueCounts().running} running
                  </Badge>
                  <Badge variant="outline">
                    {queueCounts().completed} done
                  </Badge>
                  <Show when={queueCounts().waiting > 0}>
                    <Badge variant="secondary">
                      {queueCounts().waiting} waiting
                    </Badge>
                  </Show>
                  <Show when={queueCounts().failed > 0}>
                    <Badge variant="destructive">
                      {queueCounts().failed} failed
                    </Badge>
                  </Show>
                  <Show when={queueCounts().canceled > 0}>
                    <Badge variant="secondary">
                      {queueCounts().canceled} canceled
                    </Badge>
                  </Show>
                </div>
                <p class="mt-1 text-xs leading-5 text-muted-foreground">
                  Process queued work as a live stream while approvals stay
                  parked until you decide.
                </p>
                <Show when={agentQueueApprovalPauseLabel(queueCounts())}>
                  <div class="mt-2 flex items-start gap-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs leading-5 text-foreground">
                    <KeyRound class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    <span>{agentQueueApprovalPauseLabel(queueCounts())}</span>
                  </div>
                </Show>
                <Show when={(threadContext()?.contextLayers.length ?? 0) > 0}>
                  <div
                    data-testid="agent-context-layers"
                    class="mt-2 flex flex-wrap gap-1.5"
                    aria-label="Agent context layers"
                  >
                    <For each={threadContext()?.contextLayers ?? []}>
                      {(layer) => (
                        <span class="rounded border border-border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground">
                          {agentThreadContextLayerLabel(layer)}
                        </span>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
              <Button
                data-testid="agent-command-auto-process"
                variant={autoProcessEnabled() ? "default" : "outline"}
                size="sm"
                onClick={() => setAutoProcessEnabled((current) => !current)}
                disabled={!props.agent}
              >
                <RefreshCw class="h-4 w-4" />
                {autoProcessEnabled()
                  ? queueCounts().waiting > 0
                    ? "Auto paused"
                    : "Auto on"
                  : "Auto off"}
              </Button>
            </div>

            <div
              class="grid grid-cols-3 overflow-hidden rounded-md border border-border bg-muted/20 p-1"
              role="tablist"
              aria-label="Agent command views"
            >
              <For each={commandModes()}>
                {(item) => (
                  <button
                    type="button"
                    data-testid={`agent-command-mode-${item.id}`}
                    class={cn(
                      "flex min-h-10 min-w-0 items-center justify-center gap-2 rounded px-2 text-sm font-medium transition-colors",
                      mode() === item.id
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    aria-selected={mode() === item.id}
                    onClick={() => setMode(item.id)}
                  >
                    <span class="min-w-0 truncate">{item.label}</span>
                    <span class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                      {item.count}
                    </span>
                  </button>
                )}
              </For>
            </div>

            <Switch>
              <Match when={mode() === "work"}>
                <div class="space-y-2">
                  <For
                    each={activeQueueMessages()}
                    fallback={
                      <p class="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                        No active queued work.
                      </p>
                    }
                  >
                    {(event) => (
                      <div class="rounded-md border border-border bg-background p-3">
                        <div class="flex items-center justify-between gap-3">
                          <p class="text-sm font-medium text-foreground">
                            Message{" "}
                            {event.sequence || activeQueueMessages().length}
                          </p>
                          <div class="flex shrink-0 items-center gap-2">
                            <Badge
                              variant={agentEventStatusVariant(event.status)}
                            >
                              {event.status}
                            </Badge>
                            <Show
                              when={
                                event.messageID &&
                                event.status === "running" &&
                                !pendingPermissionMessageIDs().has(
                                  event.messageID
                                ) &&
                                canRequestPermission("project") &&
                                props.projects.length > 0
                              }
                            >
                              <Button
                                data-testid="agent-command-message-approval"
                                variant="outline"
                                size="sm"
                                class="relative z-10 h-7 bg-background px-2 text-xs"
                                onClick={() =>
                                  askForPermission(
                                    "project",
                                    event.messageID,
                                    event.content
                                  )
                                }
                                disabled={queueActionPending()}
                              >
                                <KeyRound class="h-3.5 w-3.5" />
                                Approval
                              </Button>
                            </Show>
                            <Show
                              when={
                                event.messageID &&
                                [
                                  "queued",
                                  "running",
                                  "waiting_permission",
                                ].includes(event.status)
                              }
                            >
                              <Button
                                data-testid="agent-command-cancel-message"
                                variant="outline"
                                size="icon"
                                class="relative z-10 h-7 w-7 bg-background"
                                onClick={() => cancelMessage(event)}
                                disabled={queueActionPending()}
                                aria-label="Cancel queued message"
                              >
                                <X class="h-3.5 w-3.5" />
                              </Button>
                            </Show>
                          </div>
                        </div>
                        <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{event.clientMessageID}</span>
                          <Show when={agentEventTimeLabel(event)}>
                            <span>{agentEventTimeLabel(event)}</span>
                          </Show>
                        </div>
                        <Show when={event.content}>
                          <p class="mt-2 line-clamp-2 text-sm leading-5 text-muted-foreground">
                            {event.content}
                          </p>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Match>
              <Match when={mode() === "approvals"}>
                <div class="space-y-2 lg:hidden">
                  <AgentPendingApprovals
                    permissions={pendingPermissions()}
                    messages={queuedMessages()}
                    actionPending={queueActionPending()}
                    pendingDecision={pendingApprovalDecision()}
                    onApprove={(permission) => decide(permission, "approved")}
                    onDeny={(permission) => decide(permission, "denied")}
                  />
                </div>
              </Match>
              <Match when={mode() === "history"}>
                <AgentActionHistory events={commandHistory()} />
              </Match>
            </Switch>
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Pending approvals
              </p>
              <Badge variant="outline">{pendingPermissions().length}</Badge>
            </div>
            <For
              each={pendingPermissions()}
              fallback={
                <p class="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                  No agent requests waiting.
                </p>
              }
            >
              {(permission) => (
                <AgentApprovalCard
                  permission={permission}
                  linkedMessage={queuedMessages().find(
                    (message) => message.messageID === permission.messageID
                  )}
                  actionPending={queueActionPending()}
                  pendingDecision={pendingApprovalDecision()}
                  onApprove={() => decide(permission, "approved")}
                  onDeny={() => decide(permission, "denied")}
                  onAlternate={(instruction) =>
                    decide(permission, "denied", {
                      alternateInstruction: instruction,
                    })
                  }
                />
              )}
            </For>
            <Show
              when={showCompactAgentHistory(mode(), commandHistory().length)}
            >
              <AgentActionHistory
                events={commandHistory().slice(0, 4)}
                title="Recent decisions"
                compact
              />
            </Show>
          </div>
        </div>
      </Show>
    </section>
  )
}

function AgentPendingApprovals(props: {
  permissions: AgentChatEvent[]
  messages: AgentChatEvent[]
  actionPending: boolean
  pendingDecision: AgentApprovalDecisionPending
  onApprove: (permission: AgentChatEvent) => void
  onDeny: (permission: AgentChatEvent) => void
  onAlternate?: (permission: AgentChatEvent, instruction: string) => void
}) {
  return (
    <For
      each={props.permissions}
      fallback={
        <p class="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
          No agent requests waiting.
        </p>
      }
    >
      {(permission) => (
        <AgentApprovalCard
          permission={permission}
          linkedMessage={props.messages.find(
            (message) => message.messageID === permission.messageID
          )}
          actionPending={props.actionPending}
          pendingDecision={props.pendingDecision}
          onApprove={() => props.onApprove(permission)}
          onDeny={() => props.onDeny(permission)}
          onAlternate={
            props.onAlternate
              ? (instruction) => props.onAlternate?.(permission, instruction)
              : undefined
          }
        />
      )}
    </For>
  )
}

function ApprovalTargetTile(props: {
  icon: Component<{ class?: string }>
  label: string
  title: string
  detail: string
}) {
  const Icon = props.icon
  return (
    <div class="flex min-w-0 items-start gap-2 rounded border border-border bg-muted/20 px-2.5 py-2">
      <span class="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border bg-background text-primary">
        <Icon class="h-3.5 w-3.5" />
      </span>
      <span class="min-w-0">
        <span class="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {props.label}
        </span>
        <span class="mt-0.5 block truncate text-sm font-medium text-foreground">
          {props.title}
        </span>
        <span class="mt-0.5 block truncate text-xs text-muted-foreground">
          {props.detail}
        </span>
      </span>
    </div>
  )
}

function AgentApprovalCard(props: {
  permission: AgentChatEvent
  linkedMessage?: AgentChatEvent
  actionPending: boolean
  pendingDecision: AgentApprovalDecisionPending
  onApprove: () => void
  onDeny: () => void
  onAlternate?: (instruction: string) => void
}) {
  const previewItems = createMemo(() =>
    agentPermissionPreviewItems(props.permission)
  )
  const actionsDisabled = createMemo(() =>
    agentApprovalActionsDisabled(props.permission, props.actionPending)
  )
  const [alternateOpen, setAlternateOpen] = createSignal(false)
  const [alternateText, setAlternateText] = createSignal("")
  const submitAlternate = () => {
    const text = alternateText().trim()
    if (!text || !props.onAlternate) return
    props.onAlternate(text)
    setAlternateOpen(false)
    setAlternateText("")
  }
  return (
    <div class="rounded-md border border-primary/25 bg-primary/5 p-3">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="text-sm font-semibold text-foreground">
            {props.permission.title}
          </p>
          <Show when={props.permission.agentTitle || props.permission.agentID}>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {props.permission.agentTitle || props.permission.agentID}
              <Show when={props.permission.threadID}>
                <span> / {props.permission.threadID}</span>
              </Show>
            </p>
          </Show>
          <p class="mt-1 text-xs leading-5 text-muted-foreground">
            {props.permission.body || props.permission.actionType}
          </p>
        </div>
        <Badge variant="secondary">
          {agentActionTypeLabel(props.permission.actionType)}
        </Badge>
      </div>
      <Show when={props.linkedMessage}>
        {(message) => (
          <div
            data-testid="agent-permission-linked-message"
            class="mt-3 rounded-md border border-border bg-background/80 p-2.5"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2">
                <MessageSquare class="h-3.5 w-3.5 shrink-0 text-primary" />
                <p class="min-w-0 truncate text-xs font-semibold text-foreground">
                  Waiting task
                </p>
              </div>
              <Badge variant={agentEventStatusVariant(message().status)}>
                {message().status}
              </Badge>
            </div>
            <p class="mt-2 line-clamp-3 text-xs leading-5 text-muted-foreground">
              {message().content || message().clientMessageID}
            </p>
          </div>
        )}
      </Show>
      <Show when={previewItems().length > 0}>
        <div
          data-testid="agent-permission-preview"
          class="mt-3 space-y-2 rounded-md border border-primary/15 bg-background/80 p-2.5"
        >
          <For each={previewItems()}>
            {(item) => (
              <div class="grid gap-1 sm:grid-cols-[5rem_minmax(0,1fr)]">
                <span class="text-xs font-medium text-muted-foreground">
                  {item.label}
                </span>
                <span class="line-clamp-2 text-xs leading-5 text-foreground">
                  {item.value}
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={agentEventTimeLabel(props.permission)}>
        <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Requested {agentEventTimeLabel(props.permission)}</span>
          <span class="text-border">/</span>
          <span>{agentPermissionWaitLabel(props.permission)}</span>
        </div>
      </Show>
      <div class="mt-3 grid grid-cols-2 gap-2">
        <Button
          data-testid="agent-permission-approve"
          size="sm"
          onClick={props.onApprove}
          disabled={actionsDisabled()}
        >
          <Show
            when={
              props.pendingDecision?.permissionID ===
                props.permission.permissionID &&
              props.pendingDecision.decision === "approved"
            }
            fallback={<Check class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          {agentApprovalDecisionLabel(
            props.pendingDecision,
            props.permission,
            "approved"
          )}
        </Button>
        <Button
          data-testid="agent-permission-deny"
          variant="outline"
          size="sm"
          onClick={props.onDeny}
          disabled={actionsDisabled()}
        >
          <Show
            when={
              props.pendingDecision?.permissionID ===
                props.permission.permissionID &&
              props.pendingDecision.decision === "denied"
            }
            fallback={<X class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          {agentApprovalDecisionLabel(
            props.pendingDecision,
            props.permission,
            "denied"
          )}
        </Button>
      </div>
      <Show when={props.onAlternate}>
        <div class="mt-2">
          <Show
            when={alternateOpen()}
            fallback={
              <Button
                data-testid="agent-permission-alternate-open"
                variant="ghost"
                size="sm"
                class="w-full justify-center text-xs"
                onClick={() => setAlternateOpen(true)}
                disabled={actionsDisabled()}
              >
                Tell Ditto to do something different
              </Button>
            }
          >
            <div
              data-testid="agent-permission-alternate-form"
              class="rounded-md border border-border bg-background/80 p-2.5 space-y-2"
            >
              <textarea
                data-testid="agent-permission-alternate-input"
                value={alternateText()}
                onInput={(e) =>
                  setAlternateText(
                    (e.currentTarget as HTMLTextAreaElement).value
                  )
                }
                placeholder="Tell Ditto what to do instead — e.g. archive it instead of deleting"
                rows={3}
                class="w-full resize-none rounded-md border border-input bg-background px-2 py-1.5 text-xs leading-5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
                disabled={actionsDisabled()}
              />
              <div class="flex gap-2">
                <Button
                  data-testid="agent-permission-alternate-submit"
                  size="sm"
                  class="flex-1"
                  onClick={submitAlternate}
                  disabled={
                    actionsDisabled() || alternateText().trim().length === 0
                  }
                >
                  Send instead
                </Button>
                <Button
                  data-testid="agent-permission-alternate-cancel"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAlternateOpen(false)
                    setAlternateText("")
                  }}
                  disabled={actionsDisabled()}
                >
                  Cancel
                </Button>
              </div>
              <p class="text-[11px] leading-4 text-muted-foreground">
                Denies the original action and queues your instruction so the
                agent can continue.
              </p>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  )
}

function AgentActionHistory(props: {
  events: AgentChatEvent[]
  title?: string
  compact?: boolean
}) {
  return (
    <Show when={props.events.length > 0}>
      <div class={cn("space-y-2", props.compact && "pt-3")}>
        <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {props.title || "Decision history"}
        </p>
        <For each={props.events}>
          {(event) => (
            <div class="rounded-md border border-border bg-background p-3">
              <div class="flex items-center justify-between gap-2">
                <p class="min-w-0 truncate text-sm font-medium text-foreground">
                  {agentHistoryResourceLabel(event)}
                </p>
                <Badge variant={agentEventStatusVariant(event.status)}>
                  {agentEventStatusLabel(event.status)}
                </Badge>
              </div>
              <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>{agentHistoryTypeLabel(event)}</span>
                <span>{agentHistoryOutcomeLabel(event)}</span>
                <Show when={agentEventTimeLabel(event)}>
                  <span>{agentEventTimeLabel(event)}</span>
                </Show>
              </div>
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}

function AgentAccessPanel(props: {
  agent: CollaborationAgent | null
  agentId: () => string | null
  orgs: Org[]
  projects: Project[]
  friends: Friendship[]
}) {
  const agentACLQuery = useAgentACL(props.agentId)
  const agentResourcesQuery = useAgentResources(props.agentId)
  const grantAgentACLMutation = useGrantAgentACL()
  const updateAgentACLMutation = useUpdateAgentACL()
  const revokeAgentACLMutation = useRevokeAgentACL()
  const grantAgentResourceMutation = useGrantAgentResource()
  const revokeAgentResourceMutation = useRevokeAgentResource()
  const [target, setTarget] = createSignal<AgentShareTarget>("friend")
  const [friendUid, setFriendUid] = createSignal("")
  const [teamId, setTeamId] = createSignal("")
  const [role, setRole] = createSignal("participant")
  const [projectId, setProjectId] = createSignal("")
  const [projectRole, setProjectRole] = createSignal("runner")

  createEffect(() => {
    if (!friendUid()) setFriendUid(props.friends[0]?.friend?.uid ?? "")
    if (!teamId()) setTeamId(props.orgs[0]?.id ?? "")
    if (!projectId()) setProjectId(props.projects[0]?.id ?? "")
  })

  const grantAgentAccess = async () => {
    const agent = props.agent
    if (!agent) return
    await grantAgentACLMutation.mutateAsync({
      agentId: agent.id,
      subjectType: target() === "friend" ? "user" : "org",
      subjectUserID: target() === "friend" ? friendUid().trim() : "",
      subjectOrgID: target() === "team" ? teamId() : "",
      role: role(),
    })
    setFriendUid("")
    setTeamId("")
  }

  const grantProject = async () => {
    const agent = props.agent
    if (!agent || !projectId()) return
    await grantAgentResourceMutation.mutateAsync({
      agentId: agent.id,
      resourceType: "project",
      resourceID: projectId(),
      role: projectRole() as "runner" | "viewer" | "editor" | "admin" | "owner",
    })
    setProjectId("")
    setProjectRole("runner")
  }

  return (
    <section
      class="rounded-md border border-border bg-card p-4 shadow-paper"
      data-testid="agent-share-panel"
    >
      <div class="flex items-center gap-2">
        <KeyRound class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">Share agent</h2>
      </div>
      <Show
        when={props.agent}
        fallback={
          <p class="mt-3 text-sm leading-6 text-muted-foreground">
            Select an agent to choose who can chat with it.
          </p>
        }
      >
        <div class="mt-4 space-y-5">
          <div class="space-y-2">
            <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              People and teams
            </p>
            <Field label="Share with">
              <SegmentedControl
                value={target()}
                options={[
                  { value: "friend", label: "Friend" },
                  { value: "team", label: "Team" },
                ]}
                onChange={(value) => setTarget(value as AgentShareTarget)}
              />
            </Field>
            <Switch>
              <Match when={target() === "friend"}>
                <Field label="Friend">
                  <ChoiceGrid
                    value={friendUid()}
                    emptyLabel="No friends yet"
                    options={friendshipChoiceGridOptions(props.friends)}
                    onChange={setFriendUid}
                  />
                </Field>
                <Show when={props.friends.length === 0}>
                  <p class="text-xs leading-5 text-muted-foreground">
                    Add friends in People before sharing an agent.
                  </p>
                </Show>
              </Match>
              <Match when={target() === "team"}>
                <Field label="Team">
                  <ChoiceGrid
                    value={teamId()}
                    emptyLabel="No teams yet"
                    options={orgChoiceGridOptions(props.orgs)}
                    onChange={setTeamId}
                  />
                </Field>
              </Match>
            </Switch>
            <Field label="Role">
              <SegmentedControl
                value={role()}
                options={agentRoles.map((item) => ({
                  value: item,
                  label: roleLabel(item, agentRoleLabels),
                }))}
                columns="grid-cols-2 sm:grid-cols-3"
                onChange={setRole}
              />
            </Field>
            <Button
              size="sm"
              onClick={grantAgentAccess}
              disabled={
                grantAgentACLMutation.isPending ||
                (target() === "friend" && !friendUid().trim()) ||
                (target() === "team" && !teamId())
              }
            >
              <UserPlus class="h-4 w-4" />
              Share agent
            </Button>
          </div>

          <ACLList
            items={agentACLQuery.data?.items ?? []}
            loading={agentACLQuery.isLoading}
            emptyLabel="Only you can chat with this agent"
            labelFor={(acl) => subjectLabel(acl, props.orgs, [], props.friends)}
            roles={agentRoles}
            roleLabels={agentRoleLabels}
            onUpdateRole={(acl, nextRole) => {
              const agent = props.agent
              if (!agent) return
              updateAgentACLMutation.mutate({
                agentId: agent.id,
                aclId: acl.id,
                role: nextRole,
              })
            }}
            onRevoke={(acl) => {
              const agent = props.agent
              if (!agent) return
              revokeAgentACLMutation.mutate({
                agentId: agent.id,
                aclId: acl.id,
              })
            }}
          />

          <div class="border-t border-border pt-4">
            <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Projects this agent can use
            </p>
            <div class="mt-2 grid gap-2">
              <Field label="Project">
                <ChoiceGrid
                  value={projectId()}
                  emptyLabel="No projects yet"
                  options={projectChoiceGridOptions(props.projects, props.orgs)}
                  onChange={setProjectId}
                />
              </Field>
              <Field label="Role">
                <SegmentedControl
                  value={projectRole()}
                  options={agentResourceRoles.map((item) => ({
                    value: item,
                    label: roleLabel(item, agentResourceRoleLabels),
                  }))}
                  columns="grid-cols-2 sm:grid-cols-3"
                  onChange={setProjectRole}
                />
              </Field>
              <Button
                size="sm"
                onClick={grantProject}
                disabled={!projectId() || grantAgentResourceMutation.isPending}
              >
                <Link2 class="h-4 w-4" />
                Link project
              </Button>
            </div>
            <ACLList
              items={agentResourcesQuery.data?.items ?? []}
              loading={agentResourcesQuery.isLoading}
              emptyLabel="No linked projects"
              labelFor={(acl) => projectLabel(acl, props.projects)}
              roles={agentResourceRoles}
              roleLabels={agentResourceRoleLabels}
              onRevoke={(acl) => {
                const agent = props.agent
                if (!agent) return
                revokeAgentResourceMutation.mutate({
                  agentId: agent.id,
                  aclId: acl.id,
                })
              }}
              hideRoleEditor
            />
          </div>
        </div>
      </Show>
    </section>
  )
}

function PeoplePanel(props: {
  friends: Friendship[]
  requests: Friendship[]
  loading: boolean
}) {
  const sendFriendRequestMutation = useSendFriendRequest()
  const updateFriendshipMutation = useUpdateFriendship()
  const removeFriendMutation = useRemoveFriend()
  const [target, setTarget] = createSignal("")
  const [inviteMode, setInviteMode] = createSignal<FriendInviteMode>("username")

  const incomingRequests = createMemo(() =>
    props.requests.filter((request) => request.direction === "incoming")
  )
  const outgoingRequests = createMemo(() =>
    props.requests.filter((request) => request.direction === "outgoing")
  )
  const stats = createMemo(() =>
    peoplePanelStats(props.friends, props.requests)
  )
  const normalizedInvite = createMemo(() =>
    normalizeFriendInviteTarget(inviteMode(), target())
  )

  const sendRequest = async () => {
    const invite = normalizedInvite()
    if (!invite) return
    await sendFriendRequestMutation.mutateAsync(invite)
    setTarget("")
  }

  return (
    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="space-y-4">
        <section class="grid gap-2 sm:grid-cols-3">
          <PeopleStat
            label="Friends"
            value={stats().friends}
            tone={stats().friends > 0 ? "active" : "muted"}
          />
          <PeopleStat
            label="Incoming"
            value={stats().incoming}
            tone={stats().incoming > 0 ? "attention" : "muted"}
          />
          <PeopleStat
            label="Pending"
            value={stats().outgoing}
            tone={stats().outgoing > 0 ? "active" : "muted"}
          />
        </section>

        <section class="rounded-md border border-border bg-card p-4 shadow-paper">
          <div class="flex items-center gap-2">
            <UserPlus class="h-4 w-4 text-primary" />
            <h2 class="text-sm font-semibold text-foreground">Add friend</h2>
          </div>
          <div class="mt-4 grid gap-3">
            <SegmentedControl
              value={inviteMode()}
              options={[
                { value: "username", label: "Username" },
                { value: "email", label: "Email" },
              ]}
              onChange={(value) => setInviteMode(value as FriendInviteMode)}
            />
            <Field label="Username or email">
              <Input
                value={target()}
                onInput={(event) => setTarget(event.currentTarget.value)}
                placeholder={
                  inviteMode() === "email" ? "name@example.com" : "@teammate"
                }
              />
            </Field>
            <div class="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
              <p class="min-h-5 text-xs text-muted-foreground">
                <Show
                  when={normalizedInvite()}
                  fallback="Choose how to find them, then send an invite."
                >
                  {(invite) => <>Invite {invite().preview}</>}
                </Show>
              </p>
              <Button
                size="sm"
                onClick={sendRequest}
                disabled={
                  !normalizedInvite() || sendFriendRequestMutation.isPending
                }
              >
                <Show
                  when={sendFriendRequestMutation.isPending}
                  fallback={<UserPlus class="h-4 w-4" />}
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                Send
              </Button>
            </div>
          </div>
        </section>

        <section class="rounded-md border border-border bg-card p-4 shadow-paper">
          <div class="flex items-center gap-2">
            <UserCheck class="h-4 w-4 text-primary" />
            <h2 class="text-sm font-semibold text-foreground">Friends</h2>
          </div>
          <Show
            when={!props.loading}
            fallback={
              <div class="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                Loading friends
              </div>
            }
          >
            <div class="mt-3 space-y-2">
              <For
                each={props.friends}
                fallback={
                  <p class="text-sm leading-6 text-muted-foreground">
                    Friends you add here become available in project, agent, and
                    team sharing controls.
                  </p>
                }
              >
                {(friendship) => (
                  <FriendRow
                    friendship={friendship}
                    onRemove={() => removeFriendMutation.mutate(friendship.id)}
                  />
                )}
              </For>
            </div>
          </Show>
        </section>
      </div>

      <section class="rounded-md border border-border bg-card p-4 shadow-paper">
        <div class="flex items-center gap-2">
          <Users class="h-4 w-4 text-primary" />
          <h2 class="text-sm font-semibold text-foreground">Requests</h2>
        </div>
        <div class="mt-4 space-y-4">
          <RequestGroup
            title="Incoming"
            empty="No incoming requests"
            requests={incomingRequests()}
            actionLabel="Accept"
            actionIcon={UserCheck}
            onAction={(request) =>
              updateFriendshipMutation.mutate({
                friendshipId: request.id,
                status: "accepted",
              })
            }
            onRemove={(request) => removeFriendMutation.mutate(request.id)}
          />
          <RequestGroup
            title="Outgoing"
            empty="No pending invites"
            requests={outgoingRequests()}
            actionLabel="Cancel"
            actionIcon={Trash2}
            onAction={(request) => removeFriendMutation.mutate(request.id)}
            onRemove={(request) => removeFriendMutation.mutate(request.id)}
            hideRemove
          />
        </div>
      </section>
    </div>
  )
}

function FriendRow(props: { friendship: Friendship; onRemove: () => void }) {
  const person = () => props.friendship.friend ?? props.friendship.recipient
  return (
    <div class="rounded-md border border-border bg-background p-2">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <FriendAvatar friend={person()} />
          <div class="min-w-0">
            <p class="truncate text-sm font-medium text-foreground">
              {friendshipLabel(props.friendship)}
            </p>
            <p class="truncate text-xs text-muted-foreground">
              {person()?.username ? `@${person()?.username}` : "Friend"}
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          class="h-7 w-7 text-destructive hover:text-destructive"
          onClick={props.onRemove}
          aria-label={`Remove ${friendshipLabel(props.friendship)}`}
        >
          <Trash2 class="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}

function PeopleStat(props: {
  label: string
  value: number
  tone: "active" | "attention" | "muted"
}) {
  return (
    <div
      class={cn(
        "rounded-md border bg-card px-3 py-2 shadow-paper",
        props.tone === "attention" ? "border-primary/40" : "border-border"
      )}
    >
      <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {props.label}
      </p>
      <p
        class={cn(
          "mt-1 text-lg font-semibold",
          props.tone === "muted" ? "text-muted-foreground" : "text-foreground"
        )}
      >
        {props.value}
      </p>
    </div>
  )
}

function RequestGroup(props: {
  title: string
  empty: string
  requests: Friendship[]
  actionLabel: string
  actionIcon: Component<{ class?: string }>
  onAction: (request: Friendship) => void
  onRemove: (request: Friendship) => void
  hideRemove?: boolean
}) {
  const Icon = props.actionIcon
  return (
    <div>
      <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {props.title}
      </p>
      <div class="mt-2 space-y-2">
        <For
          each={props.requests}
          fallback={<p class="text-sm text-muted-foreground">{props.empty}</p>}
        >
          {(request) => (
            <div class="rounded-md border border-border bg-background p-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium text-foreground">
                    {friendshipLabel(request)}
                  </p>
                  <p class="text-xs text-muted-foreground">
                    {request.direction === "incoming"
                      ? "Invited you"
                      : "Waiting"}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => props.onAction(request)}
                  >
                    <Icon class="h-3.5 w-3.5" />
                    {props.actionLabel}
                  </Button>
                  <Show when={!props.hideRemove}>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="h-8 w-8 text-destructive hover:text-destructive"
                      onClick={() => props.onRemove(request)}
                      aria-label={`Remove ${friendshipLabel(request)}`}
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </Button>
                  </Show>
                </div>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

function TeamsPanel(props: {
  selectedOrg: Org | null
  selectedOrgId: () => string | null
  friends: Friendship[]
}) {
  return (
    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="space-y-4">
        <CreateOrgPanel />
        <Show
          when={props.selectedOrg}
          fallback={
            <EmptyDetail
              icon={Building2}
              title="Select a team"
              body="Team details and member roles appear here."
            />
          }
        >
          {(org) => <OrgDetail org={org()} />}
        </Show>
      </div>
      <OrgMembersPanel
        org={props.selectedOrg}
        orgId={props.selectedOrgId}
        friends={props.friends}
      />
    </div>
  )
}

function CreateOrgPanel() {
  const createOrgMutation = useCreateOrg()
  const [name, setName] = createSignal("")
  const [slug, setSlug] = createSignal("")
  const [slugTouched, setSlugTouched] = createSignal(false)
  const [description, setDescription] = createSignal("")

  const submit = async () => {
    if (!name().trim() || !slug().trim()) return
    await createOrgMutation.mutateAsync({
      name: name().trim(),
      slug: slug().trim(),
      description: description().trim(),
    })
    setName("")
    setSlug("")
    setSlugTouched(false)
    setDescription("")
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex items-center gap-2">
        <Building2 class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">New team</h2>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input
            value={name()}
            onInput={(event) => {
              const next = event.currentTarget.value
              setName(next)
              if (!slugTouched()) setSlug(slugify(next))
            }}
            placeholder="Ditto Labs"
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => {
              setSlugTouched(true)
              setSlug(slugify(event.currentTarget.value))
            }}
            placeholder="ditto-labs"
          />
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
            placeholder="Shared workspace for a team"
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={submit}
          disabled={
            !name().trim() || !slug().trim() || createOrgMutation.isPending
          }
        >
          <Plus class="h-4 w-4" />
          Create team
        </Button>
      </div>
    </section>
  )
}

function OrgDetail(props: { org: Org }) {
  const updateOrgMutation = useUpdateOrg()
  const [name, setName] = createSignal(props.org.name)
  const [slug, setSlug] = createSignal(props.org.slug)
  const [description, setDescription] = createSignal(props.org.description)

  createEffect(() => {
    setName(props.org.name)
    setSlug(props.org.slug)
    setDescription(props.org.description)
  })

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-foreground">
            {props.org.name}
          </h2>
          <p class="mt-1 text-xs text-muted-foreground">
            Created {formatTimestamp(props.org.createdAt)}
          </p>
        </div>
        <Badge variant="outline">{props.org.slug}</Badge>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input
            value={name()}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => setSlug(slugify(event.currentTarget.value))}
          />
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={() =>
            updateOrgMutation.mutate({
              orgId: props.org.id,
              name: name().trim(),
              slug: slug().trim(),
              description: description().trim(),
            })
          }
          disabled={
            !name().trim() || !slug().trim() || updateOrgMutation.isPending
          }
        >
          <Save class="h-4 w-4" />
          Save team
        </Button>
      </div>
    </section>
  )
}

function OrgMembersPanel(props: {
  org: Org | null
  orgId: () => string | null
  friends: Friendship[]
}) {
  const membersQuery = useOrgMembers(props.orgId)
  const createOrgMemberMutation = useCreateOrgMember()
  const updateOrgMemberMutation = useUpdateOrgMember()
  const deleteOrgMemberMutation = useDeleteOrgMember()
  const [friendUid, setFriendUid] = createSignal("")
  const [role, setRole] = createSignal("member")

  createEffect(() => {
    if (!friendUid()) setFriendUid(props.friends[0]?.friend?.uid ?? "")
  })

  const addMember = async () => {
    const org = props.org
    if (!org || !friendUid().trim()) return
    await createOrgMemberMutation.mutateAsync({
      orgId: org.id,
      userID: friendUid().trim(),
      role: role(),
    })
    setFriendUid("")
    setRole("member")
  }

  return (
    <section
      class="rounded-md border border-border bg-card p-4 shadow-paper"
      data-testid="team-members-panel"
    >
      <div class="flex items-center gap-2">
        <Users class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">Members</h2>
      </div>
      <Show
        when={props.org}
        fallback={
          <p class="mt-3 text-sm leading-6 text-muted-foreground">
            Select a team to manage membership.
          </p>
        }
      >
        <div class="mt-4 space-y-4">
          <div class="grid gap-2">
            <Field label="Friend">
              <ChoiceGrid
                value={friendUid()}
                emptyLabel="No friends yet"
                options={friendshipChoiceGridOptions(props.friends)}
                onChange={setFriendUid}
              />
            </Field>
            <Show when={props.friends.length === 0}>
              <p class="text-xs leading-5 text-muted-foreground">
                Add friends in People before adding team members.
              </p>
            </Show>
            <Field label="Role">
              <SegmentedControl
                value={role()}
                options={orgRoles.map((item) => ({
                  value: item,
                  label: roleLabel(item, teamRoleLabels),
                }))}
                columns="grid-cols-2 sm:grid-cols-4"
                onChange={setRole}
              />
            </Field>
            <Button
              size="sm"
              onClick={addMember}
              disabled={
                !friendUid().trim() || createOrgMemberMutation.isPending
              }
            >
              <UserPlus class="h-4 w-4" />
              Add member
            </Button>
          </div>

          <Show
            when={!membersQuery.isLoading}
            fallback={
              <div class="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                Loading members
              </div>
            }
          >
            <div class="space-y-2">
              <For
                each={membersQuery.data?.items ?? []}
                fallback={
                  <p class="text-sm text-muted-foreground">No active members</p>
                }
              >
                {(member) => (
                  <OrgMemberRow
                    member={member}
                    label={friendDisplayName(
                      friendByUid(props.friends, member.userID)
                    )}
                    onRole={(nextRole) =>
                      updateOrgMemberMutation.mutate({
                        orgId: member.orgID,
                        membershipId: member.id,
                        role: nextRole,
                      })
                    }
                    onRemove={() =>
                      deleteOrgMemberMutation.mutate({
                        orgId: member.orgID,
                        membershipId: member.id,
                      })
                    }
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  )
}

function OrgMemberRow(props: {
  member: OrgMembership
  label: string
  onRole: (role: string) => void
  onRemove: () => void
}) {
  return (
    <div class="rounded-md border border-border bg-background p-2">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="truncate text-sm font-medium text-foreground">
            {props.label || "Team member"}
          </p>
          <p class="text-xs text-muted-foreground">{props.member.status}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          class="h-7 w-7 text-destructive hover:text-destructive"
          onClick={props.onRemove}
          aria-label={`Remove ${props.member.userID}`}
        >
          <Trash2 class="h-3.5 w-3.5" />
        </Button>
      </div>
      <div class="mt-2">
        <SegmentedControl
          value={props.member.role}
          options={orgRoles.map((role) => ({
            value: role,
            label: roleLabel(role, teamRoleLabels),
          }))}
          columns="grid-cols-2 sm:grid-cols-4"
          onChange={props.onRole}
        />
      </div>
    </div>
  )
}

function ACLList(props: {
  items: ResourceACL[]
  loading: boolean
  emptyLabel: string
  roles: string[]
  roleLabels?: Record<string, string>
  labelFor: (acl: ResourceACL) => string
  onUpdateRole?: (acl: ResourceACL, role: string) => void
  onRevoke: (acl: ResourceACL) => void
  hideRoleEditor?: boolean
}) {
  return (
    <div class="mt-3 space-y-2">
      <Show
        when={!props.loading}
        fallback={
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading access
          </div>
        }
      >
        <For
          each={props.items}
          fallback={
            <p class="text-sm text-muted-foreground">{props.emptyLabel}</p>
          }
        >
          {(acl) => (
            <div class="rounded-md border border-border bg-background p-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium text-foreground">
                    {props.labelFor(acl)}
                  </p>
                  <p class="text-xs text-muted-foreground">
                    {subjectTypeLabel(acl.subjectType)} · {acl.status}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-7 w-7 text-destructive hover:text-destructive"
                  onClick={() => props.onRevoke(acl)}
                  aria-label={`Revoke ${props.labelFor(acl)}`}
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </Button>
              </div>
              <Show
                when={!props.hideRoleEditor && props.onUpdateRole}
                fallback={
                  <Badge variant="outline" class="mt-2">
                    {roleLabel(acl.role, props.roleLabels ?? {})}
                  </Badge>
                }
              >
                <div class="mt-2">
                  <SegmentedControl
                    value={acl.role}
                    options={props.roles.map((role) => ({
                      value: role,
                      label: roleLabel(role, props.roleLabels ?? {}),
                    }))}
                    columns="grid-cols-2 sm:grid-cols-3"
                    onChange={(role) => props.onUpdateRole?.(acl, role)}
                  />
                </div>
              </Show>
            </div>
          )}
        </For>
      </Show>
    </div>
  )
}

function AccessSummary(props: { stats: ReturnType<typeof resourceACLStats> }) {
  const items = () => [
    { label: "Friends", value: props.stats.friends, icon: UserCheck },
    { label: "Teams", value: props.stats.teams, icon: Building2 },
    { label: "Agents", value: props.stats.agents, icon: Bot },
  ]
  return (
    <div class="grid gap-2 sm:grid-cols-3">
      <For each={items()}>
        {(item) => {
          const Icon = item.icon
          return (
            <div class="rounded-md border border-border bg-background px-3 py-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-medium text-muted-foreground">
                  {item.label}
                </span>
                <Icon class="h-3.5 w-3.5 text-primary" />
              </div>
              <p
                class={cn(
                  "mt-1 text-lg font-semibold",
                  item.value === 0 ? "text-muted-foreground" : "text-foreground"
                )}
              >
                {item.value}
              </p>
            </div>
          )
        }}
      </For>
    </div>
  )
}

function AgentAvatar(props: { agent: CollaborationAgent; size: "sm" | "lg" }) {
  const initials = () =>
    (props.agent.title || "A")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "A"
  return (
    <div
      class={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-xs font-semibold text-primary ring-1 ring-border",
        props.size === "lg" ? "h-12 w-12" : "h-6 w-6"
      )}
    >
      <Show when={props.agent.profilePictureURL} fallback={initials()}>
        <img
          src={props.agent.profilePictureURL}
          alt=""
          class="h-full w-full object-cover"
        />
      </Show>
    </div>
  )
}

function FriendAvatar(props: { friend: FriendUserSummary | null | undefined }) {
  const initials = () => {
    const name = friendDisplayName(props.friend)
    return (
      name
        .replace(/^@/, "")
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("") || "F"
    )
  }

  return (
    <div class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary ring-1 ring-border">
      {initials()}
    </div>
  )
}

function EmptyDetail(props: {
  icon: Component<{ class?: string }>
  title: string
  body: string
}) {
  const Icon = props.icon
  return (
    <section class="rounded-md border border-dashed border-border bg-card/60 p-8 text-center">
      <Icon class="mx-auto h-8 w-8 text-muted-foreground" />
      <h2 class="mt-3 text-sm font-semibold text-foreground">{props.title}</h2>
      <p class="mx-auto mt-1 max-w-sm text-sm leading-6 text-muted-foreground">
        {props.body}
      </p>
    </section>
  )
}

function Field(props: {
  label: string
  class?: string
  children: JSX.Element
}) {
  return (
    <label class={cn("grid gap-1.5", props.class)}>
      <span class="text-xs font-medium text-muted-foreground">
        {props.label}
      </span>
      {props.children}
    </label>
  )
}

function SegmentedControl(props: {
  value: string
  options: Array<{ value: string; label: string }>
  columns?: string
  onChange: (value: string) => void
}) {
  return (
    <div
      class={cn(
        "grid gap-1 rounded-md border border-border bg-background p-1",
        props.columns ?? "grid-cols-2"
      )}
    >
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            class={cn(
              "h-8 min-w-0 rounded-sm px-2 text-xs font-medium text-muted-foreground transition-colors",
              props.value === option.value &&
                "bg-primary text-primary-foreground shadow-xs"
            )}
            aria-pressed={props.value === option.value}
            onClick={() => props.onChange(option.value)}
          >
            <span class="block truncate">{option.label}</span>
          </button>
        )}
      </For>
    </div>
  )
}

function ChoiceGrid(props: {
  value: string
  options: ChoiceGridOption[]
  emptyLabel: string
  onChange: (value: string) => void
}) {
  const [query, setQuery] = createSignal("")
  const filteredOptions = createMemo(() =>
    filterChoiceGridOptions(props.options, query())
  )
  const shouldSearch = createMemo(() => props.options.length > 6)

  return (
    <Show
      when={props.options.length > 0}
      fallback={
        <div class="rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
          {props.emptyLabel}
        </div>
      }
    >
      <div class="space-y-2">
        <Show when={shouldSearch()}>
          <div class="relative">
            <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              placeholder="Filter choices"
              aria-label="Filter choices"
              class="h-8 pl-8 text-sm"
            />
          </div>
        </Show>
        <Show
          when={filteredOptions().length > 0}
          fallback={
            <div class="rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
              No matching choices
            </div>
          }
        >
          <div class="grid max-h-56 gap-2 overflow-y-auto pr-1">
            <For each={filteredOptions()}>
              {(option) => (
                <button
                  type="button"
                  class={cn(
                    "min-h-10 min-w-0 rounded-md border border-border bg-background px-3 py-2 text-left text-sm text-foreground transition-colors",
                    props.value === option.value &&
                      "border-primary bg-primary/10 text-primary ring-1 ring-primary/20"
                  )}
                  aria-pressed={props.value === option.value}
                  onClick={() => props.onChange(option.value)}
                >
                  <span class="flex min-w-0 items-center justify-between gap-2">
                    <span class="min-w-0">
                      <span class="block truncate font-medium">
                        {option.label}
                      </span>
                      <Show when={option.description}>
                        <span class="mt-0.5 block truncate text-xs font-normal text-muted-foreground">
                          {option.description}
                        </span>
                      </Show>
                    </span>
                    <Show when={props.value === option.value}>
                      <Check class="h-4 w-4 shrink-0" />
                    </Show>
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}

function CapabilityMatrix(props: {
  values: Record<(typeof agentCapabilityOptions)[number]["id"], boolean>
  onChange: Record<
    (typeof agentCapabilityOptions)[number]["id"],
    (checked: boolean) => void
  >
}) {
  return (
    <div class="grid gap-2 sm:grid-cols-2">
      <For each={agentCapabilityOptions}>
        {(option) => (
          <CapabilityToggle
            label={option.label}
            description={option.description}
            icon={option.icon}
            checked={props.values[option.id]}
            onChange={props.onChange[option.id]}
          />
        )}
      </For>
    </div>
  )
}

function CapabilityToggle(props: {
  label: string
  description: string
  icon: Component<{ class?: string }>
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const Icon = props.icon
  return (
    <button
      type="button"
      class={cn(
        "flex min-h-16 items-start gap-3 rounded-md border border-border bg-background px-3 py-2.5 text-left transition-colors",
        props.checked
          ? "border-primary bg-primary/10 text-primary"
          : "text-foreground hover:bg-muted/50"
      )}
      aria-pressed={props.checked}
      onClick={() => props.onChange(!props.checked)}
    >
      <span
        class={cn(
          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground",
          props.checked && "border-primary/30 bg-primary/15 text-primary"
        )}
      >
        <Icon class="h-4 w-4" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-semibold">{props.label}</span>
        <span
          class={cn(
            "mt-0.5 block text-xs leading-5 text-muted-foreground",
            props.checked && "text-primary/80"
          )}
        >
          {props.description}
        </span>
      </span>
      <span
        class={cn(
          "mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border text-transparent",
          props.checked && "border-primary bg-primary text-primary-foreground"
        )}
      >
        <Check class="h-3 w-3" />
      </span>
    </button>
  )
}
