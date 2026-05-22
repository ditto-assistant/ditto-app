import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const DateStringSchema = z.string().optional().default("")
const MetadataSchema = z.record(z.string(), z.unknown()).optional().nullable()

export const CollaborationAgentSchema = z.object({
  id: z.string(),
  uuid: z.string().optional().default(""),
  mainThreadID: z.string().optional().default(""),
  ownerType: z.string().optional().default("user"),
  ownerOrgID: z.string().optional().default(""),
  title: z.string(),
  description: z.string().optional().default(""),
  instructions: z.string().optional().default(""),
  metadata: MetadataSchema,
  profilePictureURL: z.string().optional().default(""),
  profilePictureFileURL: z.string().optional().default(""),
  profilePictureFileID: z.string().optional().default(""),
  profilePictureContentType: z.string().optional().default(""),
  profilePictureOriginalFilename: z.string().optional().default(""),
  profilePicturePrompt: z.string().optional().default(""),
  profilePictureSource: z.string().optional().default(""),
  profilePictureUpdatedAt: DateStringSchema,
  lifecycleStatus: z.string().optional().default("active"),
  agentKind: z.string().optional().default("assistant"),
  canCreateProjects: z.boolean().optional().default(false),
  canCreateAgents: z.boolean().optional().default(false),
  canCreateOrgs: z.boolean().optional().default(false),
  requiresUserApproval: z.boolean().optional().default(true),
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
})

export const CollaborationAgentListSchema = z.object({
  items: z.array(CollaborationAgentSchema),
  nextCursor: z.string().optional().default(""),
})

export const CollaborationThreadSchema = z.object({
  id: z.string(),
  agentID: z.string().optional().default(""),
  ownerType: z.string().optional().default("user"),
  ownerOrgID: z.string().optional().default(""),
  type: z.string().optional().default("chat"),
  schemaVersion: z.string().optional().default(""),
  title: z.string(),
  status: z.string(),
  metadata: MetadataSchema,
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
})

export const CreateAgentResponseSchema = z.object({
  agent: CollaborationAgentSchema,
  mainThread: CollaborationThreadSchema,
})

export const AgentThreadListSchema = z.object({
  items: z.array(CollaborationThreadSchema),
  nextCursor: z.string().optional().default(""),
})

export const OrgSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().optional().default(""),
  profilePictureDownloadURL: z.string().optional().default(""),
  profilePictureFileID: z.string().optional().default(""),
  profilePictureContentType: z.string().optional().default(""),
  metadata: MetadataSchema,
  createdByUserID: z.string().optional().default(""),
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
})

export const OrgListSchema = z.object({
  items: z.array(OrgSchema),
})

export const OrgMembershipSchema = z.object({
  id: z.string(),
  orgID: z.string(),
  userID: z.string(),
  role: z.string(),
  status: z.string(),
  invitedByUserID: z.string().optional().default(""),
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
})

export const OrgMemberListSchema = z.object({
  items: z.array(OrgMembershipSchema),
})

export const ProjectSchema = z.object({
  id: z.string(),
  ownerType: z.string(),
  userID: z.string().optional().default(""),
  orgID: z.string().optional().default(""),
  title: z.string(),
  slug: z.string(),
  description: z.string().optional().default(""),
  goals: z.string().optional().default(""),
  status: z.string().optional().default("active"),
  visibility: z.string().optional().default("private"),
  defaultAgentUUID: z.string().optional().default(""),
  metadata: MetadataSchema,
  createdByUserID: z.string().optional().default(""),
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
  archivedAt: DateStringSchema,
})

export const ProjectListSchema = z.object({
  items: z.array(ProjectSchema),
})

export const ResourceACLSchema = z.object({
  id: z.string(),
  resourceType: z.string(),
  resourceID: z.string(),
  subjectType: z.string(),
  subjectUserID: z.string().optional().default(""),
  subjectOrgID: z.string().optional().default(""),
  subjectAgentUUID: z.string().optional().default(""),
  role: z.string(),
  status: z.string(),
  grantedByUserID: z.string().optional().default(""),
  expiresAt: DateStringSchema,
  metadata: MetadataSchema,
  createdAt: DateStringSchema,
  updatedAt: DateStringSchema,
})

export const ACLListSchema = z.object({
  items: z.array(ResourceACLSchema),
})

export type CollaborationAgent = z.infer<typeof CollaborationAgentSchema>
export type CollaborationAgentList = z.infer<
  typeof CollaborationAgentListSchema
>
export type CollaborationThread = z.infer<typeof CollaborationThreadSchema>
export type AgentThreadList = z.infer<typeof AgentThreadListSchema>
export type CreateAgentResponse = z.infer<typeof CreateAgentResponseSchema>
export type Org = z.infer<typeof OrgSchema>
export type OrgMembership = z.infer<typeof OrgMembershipSchema>
export type Project = z.infer<typeof ProjectSchema>
export type ResourceACL = z.infer<typeof ResourceACLSchema>

export type CreateAgentInput = {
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

export type UpdateAgentInput = {
  agentId: string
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

export type CreateAgentThreadInput = {
  agentId: string
  title?: string
  metadata?: Record<string, unknown>
}

export type CreateOrgInput = {
  slug: string
  name: string
  description?: string
  metadata?: Record<string, unknown>
}

export type UpdateOrgInput = {
  orgId: string
  slug?: string
  name?: string
  description?: string
  metadata?: Record<string, unknown>
}

export type CreateOrgMemberInput = {
  orgId: string
  userID: string
  role?: string
  status?: string
}

export type UpdateOrgMemberInput = {
  orgId: string
  membershipId: string
  role?: string
  status?: string
}

export type CreateProjectInput = {
  ownerType?: "user" | "org"
  orgID?: string
  title: string
  slug: string
  description?: string
  goals?: string
  visibility?: "private" | "shared" | "org"
  defaultAgentID?: string
  defaultAgentUUID?: string
  metadata?: Record<string, unknown>
}

export type UpdateProjectInput = {
  projectId: string
  title?: string
  slug?: string
  description?: string
  goals?: string
  visibility?: "private" | "shared" | "org"
  defaultAgentID?: string
  defaultAgentUUID?: string
  metadata?: Record<string, unknown>
}

export type GrantResourceAccessInput = {
  subjectType: "user" | "org" | "agent"
  subjectUserID?: string
  subjectOrgID?: string
  subjectAgentID?: string
  subjectAgentUUID?: string
  role: string
  metadata?: Record<string, unknown>
}

export type UpdateResourceAccessInput = {
  role?: string
  metadata?: Record<string, unknown>
}

export type GrantProjectACLInput = GrantResourceAccessInput & {
  projectId: string
}

export type UpdateProjectACLInput = UpdateResourceAccessInput & {
  projectId: string
  aclId: string
}

export type GrantAgentACLInput = GrantResourceAccessInput & {
  agentId: string
}

export type UpdateAgentACLInput = UpdateResourceAccessInput & {
  agentId: string
  aclId: string
}

export type GrantAgentResourceInput = {
  agentId: string
  resourceType: "project"
  resourceID: string
  role: "runner" | "editor" | "viewer" | "admin" | "owner"
  metadata?: Record<string, unknown>
}

export function listCollaborationAgents(cursor?: string) {
  const params = new URLSearchParams({ status: "active", limit: "100" })
  if (cursor) params.set("cursor", cursor)
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents?${params.toString()}`,
    CollaborationAgentListSchema
  )
}

export function createCollaborationAgent(input: CreateAgentInput) {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/agents",
    CreateAgentResponseSchema,
    {
      method: "POST",
      body: {
        id: input.id ?? "",
        ownerType: input.ownerType ?? "user",
        orgID: input.orgID ?? "",
        title: input.title ?? "",
        description: input.description ?? "",
        instructions: input.instructions ?? "",
        agentKind: input.agentKind ?? "assistant",
        canCreateProjects: input.canCreateProjects ?? false,
        canCreateAgents: input.canCreateAgents ?? false,
        canCreateOrgs: input.canCreateOrgs ?? false,
        requiresUserApproval: input.requiresUserApproval ?? true,
        metadata: input.metadata ?? {},
      },
    }
  )
}

export function updateCollaborationAgent(input: UpdateAgentInput) {
  const body: Record<string, unknown> = {}
  if (input.title !== undefined) body.title = input.title
  if (input.description !== undefined) body.description = input.description
  if (input.instructions !== undefined) body.instructions = input.instructions
  if (input.agentKind !== undefined) body.agentKind = input.agentKind
  if (input.canCreateProjects !== undefined) {
    body.canCreateProjects = input.canCreateProjects
  }
  if (input.canCreateAgents !== undefined) {
    body.canCreateAgents = input.canCreateAgents
  }
  if (input.canCreateOrgs !== undefined)
    body.canCreateOrgs = input.canCreateOrgs
  if (input.requiresUserApproval !== undefined) {
    body.requiresUserApproval = input.requiresUserApproval
  }
  if (input.metadata !== undefined) body.metadata = input.metadata
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/${encodeURIComponent(input.agentId)}`,
    CollaborationAgentSchema,
    { method: "PATCH", body }
  )
}

export function listAgentThreads(agentId: string, cursor?: string) {
  const params = new URLSearchParams({ status: "active", limit: "100" })
  if (cursor) params.set("cursor", cursor)
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/${encodeURIComponent(agentId)}/threads?${params}`,
    AgentThreadListSchema
  )
}

export function createAgentThread(input: CreateAgentThreadInput) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/${encodeURIComponent(input.agentId)}/threads`,
    CollaborationThreadSchema,
    {
      method: "POST",
      body: {
        title: input.title ?? "",
        metadata: input.metadata ?? {},
      },
    }
  )
}

export function listOrgs() {
  return fetchDittoAPIOrThrow(() => "/api/v5/orgs", OrgListSchema)
}

export function createOrg(input: CreateOrgInput) {
  return fetchDittoAPIOrThrow(() => "/api/v5/orgs", OrgSchema, {
    method: "POST",
    body: {
      slug: input.slug,
      name: input.name,
      description: input.description ?? "",
      metadata: input.metadata ?? {},
    },
  })
}

export function updateOrg(input: UpdateOrgInput) {
  const body: Record<string, unknown> = {}
  if (input.slug !== undefined) body.slug = input.slug
  if (input.name !== undefined) body.name = input.name
  if (input.description !== undefined) body.description = input.description
  if (input.metadata !== undefined) body.metadata = input.metadata
  return fetchDittoAPIOrThrow(
    () => `/api/v5/orgs/${encodeURIComponent(input.orgId)}`,
    OrgSchema,
    { method: "PATCH", body }
  )
}

export function listOrgMembers(orgId: string, status = "active") {
  const params = new URLSearchParams({ status })
  return fetchDittoAPIOrThrow(
    () => `/api/v5/orgs/${encodeURIComponent(orgId)}/members?${params}`,
    OrgMemberListSchema
  )
}

export function createOrgMember(input: CreateOrgMemberInput) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/orgs/${encodeURIComponent(input.orgId)}/members`,
    OrgMembershipSchema,
    {
      method: "POST",
      body: {
        userID: input.userID,
        role: input.role ?? "member",
        status: input.status ?? "active",
      },
    }
  )
}

export function updateOrgMember(input: UpdateOrgMemberInput) {
  const body: Record<string, unknown> = {}
  if (input.role !== undefined) body.role = input.role
  if (input.status !== undefined) body.status = input.status
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/orgs/${encodeURIComponent(input.orgId)}/members/${encodeURIComponent(
        input.membershipId
      )}`,
    OrgMembershipSchema,
    { method: "PATCH", body }
  )
}

export function deleteOrgMember(orgId: string, membershipId: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(
        membershipId
      )}`,
    z.void(),
    { method: "DELETE" }
  )
}

export function listProjects() {
  return fetchDittoAPIOrThrow(() => "/api/v5/projects", ProjectListSchema)
}

export function createProject(input: CreateProjectInput) {
  return fetchDittoAPIOrThrow(() => "/api/v5/projects", ProjectSchema, {
    method: "POST",
    body: {
      ownerType: input.ownerType ?? "user",
      orgID: input.orgID ?? "",
      title: input.title,
      slug: input.slug,
      description: input.description ?? "",
      goals: input.goals ?? "",
      visibility: input.visibility ?? "private",
      defaultAgentID: input.defaultAgentID ?? "",
      defaultAgentUUID: input.defaultAgentUUID ?? "",
      metadata: input.metadata ?? {},
    },
  })
}

export function updateProject(input: UpdateProjectInput) {
  const body: Record<string, unknown> = {}
  if (input.title !== undefined) body.title = input.title
  if (input.slug !== undefined) body.slug = input.slug
  if (input.description !== undefined) body.description = input.description
  if (input.goals !== undefined) body.goals = input.goals
  if (input.visibility !== undefined) body.visibility = input.visibility
  if (input.defaultAgentID !== undefined)
    body.defaultAgentID = input.defaultAgentID
  if (input.defaultAgentUUID !== undefined) {
    body.defaultAgentUUID = input.defaultAgentUUID
  }
  if (input.metadata !== undefined) body.metadata = input.metadata
  return fetchDittoAPIOrThrow(
    () => `/api/v5/projects/${encodeURIComponent(input.projectId)}`,
    ProjectSchema,
    { method: "PATCH", body }
  )
}

export function deleteProject(projectId: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/projects/${encodeURIComponent(projectId)}`,
    z.void(),
    { method: "DELETE" }
  )
}

export function listProjectACL(projectId: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/projects/${encodeURIComponent(projectId)}/acl`,
    ACLListSchema
  )
}

export function grantProjectACL(input: GrantProjectACLInput) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/projects/${encodeURIComponent(input.projectId)}/acl`,
    ResourceACLSchema,
    {
      method: "POST",
      body: {
        subjectType: input.subjectType,
        subjectUserID: input.subjectUserID ?? "",
        subjectOrgID: input.subjectOrgID ?? "",
        subjectAgentID: input.subjectAgentID ?? "",
        subjectAgentUUID: input.subjectAgentUUID ?? "",
        role: input.role,
        metadata: input.metadata ?? {},
      },
    }
  )
}

export function updateProjectACL(input: UpdateProjectACLInput) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/projects/${encodeURIComponent(input.projectId)}/acl/${encodeURIComponent(
        input.aclId
      )}`,
    ResourceACLSchema,
    {
      method: "PATCH",
      body: {
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      },
    }
  )
}

export function revokeProjectACL(projectId: string, aclId: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/projects/${encodeURIComponent(projectId)}/acl/${encodeURIComponent(
        aclId
      )}`,
    z.void(),
    { method: "DELETE" }
  )
}

export function listAgentACL(agentId: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/${encodeURIComponent(agentId)}/acl`,
    ACLListSchema
  )
}

export function grantAgentACL(input: GrantAgentACLInput) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/${encodeURIComponent(input.agentId)}/acl`,
    ResourceACLSchema,
    {
      method: "POST",
      body: {
        subjectType: input.subjectType,
        subjectUserID: input.subjectUserID ?? "",
        subjectOrgID: input.subjectOrgID ?? "",
        subjectAgentID: input.subjectAgentID ?? "",
        subjectAgentUUID: input.subjectAgentUUID ?? "",
        role: input.role,
        metadata: input.metadata ?? {},
      },
    }
  )
}

export function updateAgentACL(input: UpdateAgentACLInput) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(input.agentId)}/acl/${encodeURIComponent(
        input.aclId
      )}`,
    ResourceACLSchema,
    {
      method: "PATCH",
      body: {
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      },
    }
  )
}

export function revokeAgentACL(agentId: string, aclId: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId)}/acl/${encodeURIComponent(
        aclId
      )}`,
    z.void(),
    { method: "DELETE" }
  )
}

export function listAgentResources(agentId: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/${encodeURIComponent(agentId)}/resources`,
    ACLListSchema
  )
}

export function grantAgentResource(input: GrantAgentResourceInput) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/agents/${encodeURIComponent(input.agentId)}/resources`,
    ResourceACLSchema,
    {
      method: "POST",
      body: {
        resourceType: input.resourceType,
        resourceID: input.resourceID,
        role: input.role,
        metadata: input.metadata ?? {},
      },
    }
  )
}

export function revokeAgentResource(agentId: string, aclId: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(agentId)}/resources/${encodeURIComponent(
        aclId
      )}`,
    z.void(),
    { method: "DELETE" }
  )
}
