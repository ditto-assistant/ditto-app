import { z } from "zod"
import type { FriendUser } from "@/api/friends"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Company-handle typeahead (GET /api/v5/companies/search?q=). Shaped into
// FriendUser[] (username=slug, firstName=name) so it can drive the shared
// UsernameAutocomplete component just like the user search does.
export const CompanySearchResultsSchema = z
  .object({
    companies: z
      .array(
        z.object({
          id: z.string().default(""),
          name: z.string().optional().nullable().default(""),
          slug: z.string().optional().nullable().default(""),
        })
      )
      .default([]),
  })
  .transform((r): FriendUser[] =>
    r.companies.map((c) => ({
      uid: c.id,
      username: c.slug ?? "",
      firstName: c.name ?? "",
      lastName: "",
    }))
  )

// ===== apps (one Ditto Admin account owns N apps) =====

// One app owned by the admin account. Mirrors the backend AppResponse; all
// fields tolerant so backend additions / partial rows don't break parsing.
// App listing metadata (links + social) — mirrors backend AppResponse.metadata.
export const AppMetadataSchema = z.object({
  description: z.string().optional().default(""),
  landingURL: z.string().optional().default(""),
  appURL: z.string().optional().default(""),
  xURL: z.string().optional().default(""),
  youtubeURL: z.string().optional().default(""),
  instagramURL: z.string().optional().default(""),
  linkedinURL: z.string().optional().default(""),
})
export type AppMetadata = z.infer<typeof AppMetadataSchema>

export const AppResponseSchema = z.object({
  appID: z.string().optional().default(""),
  name: z.string().optional().default(""),
  metadata: AppMetadataSchema.optional(),
  // Handle-namespaced, renameable slug (GitHub-repo style). Falls back to appID
  // server-side when unset, so it's always addressable.
  slug: z.string().optional().default(""),
  // Canonical ?graph= alias returned by POST /api/v5/graphs (appID for personal
  // spaces, canonical org/path for team company spaces).
  alias: z.string().optional(),
  kgID: z.string().optional(),
  description: z.string().optional(),
  mainAgentID: z.string().optional(),
  enabled: z.boolean().optional().default(false),
  archived: z.boolean().optional().default(false),
  // 'app' = a full developer app (shown in My apps); 'graph' = a lightweight
  // dedicated graph (shown under Settings → Graphs). Defaults to 'app' for
  // tolerance with older payloads.
  kind: z.string().optional().default("app"),
  // The app that owns this graph (empty = standalone). Lets one app own many
  // graphs; the Graphs UI groups children under their parent app.
  parentAppID: z.string().optional().default(""),
  parentGroupId: z.string().optional(),
  ownerCompanyID: z.string().optional(),
  // Only its owner's devices and the agents they approved can read it.
  sovereign: z.boolean().optional(),
  createdAt: z.string().optional().default(""),
})
export type AppResponse = z.infer<typeof AppResponseSchema>

export const AppsListResponseSchema = z.object({
  apps: z.array(AppResponseSchema).default([]),
})

export function listApps(
  companyId: string
): Promise<Result<z.infer<typeof AppsListResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps?company=${encodeURIComponent(companyId)}`,
    AppsListResponseSchema
  )
}

export function createApp(
  name: string,
  companyId: string
): Promise<Result<AppResponse>> {
  return fetchDittoAPI("/api/v5/admin/apps", AppResponseSchema, {
    method: "POST",
    body: { name, companyId },
  })
}

// ===== dedicated graphs (lightweight; NO developer org required) =====

export const GraphsListResponseSchema = z.object({
  graphs: z.array(AppResponseSchema).default([]),
})

// List the caller's lightweight dedicated graphs (kind='graph'). Owner-scoped;
// works for a user who never became a developer.
export function listGraphs(): Promise<
  Result<z.infer<typeof GraphsListResponseSchema>>
> {
  return fetchDittoAPI("/api/v5/graphs", GraphsListResponseSchema)
}

// An empty personal space whose content the server only ever holds encrypted. A
// server without the feature answers 404 and makes nothing.
export function createSovereignGraph(
  name: string,
  expectedUserID: string
): Promise<AppResponse> {
  return fetchDittoAPIOrThrow("/api/v5/graphs/sovereign", AppResponseSchema, {
    method: "POST",
    body: { name },
    expectedUserID,
  })
}

// Create a lightweight dedicated graph — does NOT enable a developer org or
// create a "My apps" entry (unlike createApp). Pass parentAppID to create the
// graph OWNED BY one of your apps (so an app can own many graphs).
export function createDedicatedGraph(
  name: string,
  opts?: {
    description?: string
    parent?: string
    parentAppID?: string
    parentGroupId?: string
    companyId?: string
    ownersOnly?: boolean
    metadata?: Record<string, unknown>
  }
): Promise<Result<AppResponse>> {
  return fetchDittoAPI(
    opts?.ownersOnly ? "/api/v5/graphs/owners-only" : "/api/v5/graphs",
    AppResponseSchema,
    {
      method: "POST",
      body: {
        name,
        ...(opts?.description ? { description: opts.description } : {}),
        ...(opts?.parent ? { parent: opts.parent } : {}),
        ...(opts?.parentAppID ? { parentAppID: opts.parentAppID } : {}),
        ...(opts?.parentGroupId ? { parentGroupId: opts.parentGroupId } : {}),
        ...(opts?.companyId ? { companyId: opts.companyId } : {}),
        ...(opts?.metadata && Object.keys(opts.metadata).length > 0
          ? { metadata: opts.metadata }
          : {}),
      },
    }
  )
}

// ===== company-owned graphs =====

export const CompanyGraphSchema = z.object({
  appID: z.string().default(""),
  kgID: z.string().default(""),
  name: z.string().default(""),
  kind: z.string().default("graph"),
  role: z.string().default(""),
  slug: z.string().optional(),
  path: z.string().optional(),
  parentGroupId: z.string().optional(),
  isMain: z.boolean().default(false),
})
export type CompanyGraph = z.infer<typeof CompanyGraphSchema>
export const CompanyGraphsListSchema = z.object({
  graphs: z.array(CompanyGraphSchema).default([]),
})

// Graphs the company owns or has been shared (member-scoped).
export function listCompanyGraphs(
  companyId: string
): Promise<Result<z.infer<typeof CompanyGraphsListSchema>>> {
  return fetchDittoAPI(
    `/api/v5/companies/${encodeURIComponent(companyId)}/graphs`,
    CompanyGraphsListSchema
  )
}

// Mint the company's default/main graph (idempotent; manager-only). Returns the
// updated company (with mainKgID populated).
export function provisionCompanyGraph(
  companyId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v5/companies/${encodeURIComponent(companyId)}/provision-graph`,
    z.unknown(),
    { method: "POST", body: {} }
  )
}

// ===== graph sharing (resource_acl) =====

export const GraphShareSchema = z.object({
  id: z.string().default(""),
  subjectType: z.string().default(""),
  subjectId: z.string().default(""),
  role: z.string().default(""),
  subjectEmail: z.string().optional(),
  subjectUsername: z.string().optional(),
  subjectName: z.string().optional(),
})
export type GraphShare = z.infer<typeof GraphShareSchema>
export const GraphSharesListSchema = z.object({
  shares: z.array(GraphShareSchema).default([]),
})

export function listGraphShares(
  appId: string
): Promise<Result<z.infer<typeof GraphSharesListSchema>>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/shares`,
    GraphSharesListSchema
  )
}

// Share a group with a company / group / user / agent at a role.
export function shareGraph(
  appId: string,
  input: {
    companyId?: string
    groupId?: string
    userUid?: string
    userEmail?: string
    userUsername?: string
    role: string
  }
): Promise<Result<GraphShare>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/shares`,
    GraphShareSchema,
    { method: "POST", body: input }
  )
}

export function revokeGraphShare(
  appId: string,
  shareId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/shares/${encodeURIComponent(shareId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export const SpaceSharedMCPServerSchema = z.object({
  grantId: z.string(),
  spaceAppId: z.string(),
  spaceKgId: z.string().optional().default(""),
  serverId: z.string(),
  name: z.string(),
  description: z.string().optional().default(""),
  prefix: z.string().optional().default(""),
  ownerUid: z.string(),
  sharedByHandle: z.string().optional().default(""),
  sharedByName: z.string().optional().default(""),
  enabled: z.boolean().default(true),
  authType: z.string().optional().default(""),
  oauthStatus: z.string().optional().default(""),
  canRevoke: z.boolean().default(false),
  createdAt: z.string().optional().default(""),
})
export type SpaceSharedMCPServer = z.infer<typeof SpaceSharedMCPServerSchema>

export const SpaceSharedMCPServerListSchema = z.object({
  spaceAppId: z.string().optional().default(""),
  spaceKgId: z.string().optional().default(""),
  spaceName: z.string().optional().default(""),
  spaceSlug: z.string().optional().default(""),
  canShare: z.boolean().default(false),
  servers: z.array(SpaceSharedMCPServerSchema).default([]),
})
export type SpaceSharedMCPServerList = z.infer<
  typeof SpaceSharedMCPServerListSchema
>

export const SpaceSharedMCPToolSchema = z.object({
  name: z.string(),
  description: z.string().optional().default(""),
})
export type SpaceSharedMCPTool = z.infer<typeof SpaceSharedMCPToolSchema>

export const SpaceSharedMCPToolsResponseSchema = z.object({
  serverId: z.string(),
  tools: z.array(SpaceSharedMCPToolSchema).default([]),
})
export type SpaceSharedMCPToolsResponse = z.infer<
  typeof SpaceSharedMCPToolsResponseSchema
>

const ShareSpaceMCPServerResponseSchema = z.object({
  server: SpaceSharedMCPServerSchema,
})

export function listSpaceSharedMCPServers(
  appId: string
): Promise<Result<SpaceSharedMCPServerList>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/mcp-servers`,
    SpaceSharedMCPServerListSchema
  )
}

export function listSpaceSharedMCPServerTools(
  appId: string,
  serverId: string
): Promise<Result<SpaceSharedMCPToolsResponse>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/mcp-servers/${encodeURIComponent(serverId)}/tools`,
    SpaceSharedMCPToolsResponseSchema
  )
}

export function shareMCPServerWithSpace(
  appId: string,
  serverId: string
): Promise<Result<z.infer<typeof ShareSpaceMCPServerResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/mcp-servers`,
    ShareSpaceMCPServerResponseSchema,
    { method: "POST", body: { serverId } }
  )
}

export function revokeSpaceSharedMCPServer(
  appId: string,
  serverId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/mcp-servers/${encodeURIComponent(serverId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export const SpacePrivacySettingsSchema = z.object({
  appId: z.string().default(""),
  adminCanViewPrivateThreads: z.boolean().default(false),
  privateMemberThreads: z.boolean().default(false),
})
export type SpacePrivacySettings = z.infer<typeof SpacePrivacySettingsSchema>

export function getSpacePrivacySettings(
  appId: string
): Promise<Result<SpacePrivacySettings>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/settings`,
    SpacePrivacySettingsSchema
  )
}

export function updateSpacePrivacySettings(
  appId: string,
  patch: {
    adminCanViewPrivateThreads?: boolean
    privateMemberThreads?: boolean
  }
): Promise<Result<SpacePrivacySettings>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/settings`,
    SpacePrivacySettingsSchema,
    { method: "PATCH", body: patch }
  )
}

export const PromoteGraphResponseSchema = z.object({
  appID: z.string().optional().default(""),
  name: z.string().optional().default(""),
  kind: z.string().optional().default("app"),
})

// Promote a dedicated graph into a full developer app owned by an existing
// selected company. The app_id / kg_id never change.
export function promoteGraphToApp(
  appId: string,
  companyId: string
): Promise<Result<z.infer<typeof PromoteGraphResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/graphs/${encodeURIComponent(appId)}/promote`,
    PromoteGraphResponseSchema,
    { method: "POST", body: { companyId } }
  )
}

// A one-time scoped MCP key for a dedicated graph. apiKey is shown ONCE.
export const GraphKeyResponseSchema = z.object({
  apiKey: z.string().optional().default(""),
  keyID: z.number().optional().default(0),
  name: z.string().optional().default(""),
  appID: z.string().optional().default(""),
  alias: z.string().optional().default(""),
  kgID: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
})
export type GraphKeyResponse = z.infer<typeof GraphKeyResponseSchema>

// Mint a CI/agent key SCOPED to this dedicated graph (writes only that graph,
// never the user's main memory). Optionally restrict the key to a subset of MCP
// tools (empty = all tools). The key is returned once.
export function mintGraphKey(
  appId: string,
  name?: string,
  tools?: string[]
): Promise<Result<GraphKeyResponse>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/graph-key`,
    GraphKeyResponseSchema,
    { method: "POST", body: { name, tools } }
  )
}

// A graph key's metadata (never the key material) for the manage/edit UI.
export const GraphKeySchema = z.object({
  keyID: z.number().optional().default(0),
  name: z.string().optional().default(""),
  tools: z.array(z.string()).nullish(),
  createdAt: z.string().optional().default(""),
})
export type GraphKey = z.infer<typeof GraphKeySchema>

export const GraphKeysListSchema = z.object({
  keys: z.array(GraphKeySchema).default([]),
})

export function listGraphKeys(
  appId: string
): Promise<Result<z.infer<typeof GraphKeysListSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/graph-keys`,
    GraphKeysListSchema
  )
}

// Revoke one of a graph's CI/agent keys (owner-scoped). The key stops working
// immediately; the graph's memories are untouched.
export const RevokeGraphKeyResponseSchema = z.object({
  ok: z.boolean().optional().default(false),
  keyID: z.number().optional().default(0),
})

export function revokeGraphKey(
  appId: string,
  keyId: number
): Promise<Result<z.infer<typeof RevokeGraphKeyResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/graph-keys/${keyId}`,
    RevokeGraphKeyResponseSchema,
    { method: "DELETE" }
  )
}

export const UpdateGraphKeyToolsSchema = z.object({
  keyID: z.number().optional().default(0),
  tools: z.array(z.string()).nullish(),
})

// Edit a key's tool allowlist (empty = all tools).
export function updateGraphKeyTools(
  keyId: number,
  tools: string[]
): Promise<Result<z.infer<typeof UpdateGraphKeyToolsSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/keys/${keyId}/tools`,
    UpdateGraphKeyToolsSchema,
    { method: "PATCH", body: { tools } }
  )
}

// ===== per-key thread allow-lists (dedicated-graph multi-thread keys) =====

export const GraphKeyThreadSchema = z.object({
  threadId: z.string(),
  label: z.string().default(""),
  canRead: z.boolean().default(false),
  canWrite: z.boolean().default(false),
})
export type GraphKeyThread = z.infer<typeof GraphKeyThreadSchema>
export const GraphKeyThreadsListSchema = z.object({
  threads: z.array(GraphKeyThreadSchema).default([]),
})

export function getGraphKeyThreads(
  appId: string,
  keyId: number
): Promise<Result<z.infer<typeof GraphKeyThreadsListSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/graph-keys/${keyId}/threads`,
    GraphKeyThreadsListSchema
  )
}

// Replace-all the key's read/write thread allow-lists. `read`/`write` are thread
// NAMES (the source the agent passes to save_memory); empty = allow every thread
// in that direction. A name that doesn't exist yet is created on first save.
export function setGraphKeyThreads(
  appId: string,
  keyId: number,
  input: { read: string[]; write: string[] }
): Promise<Result<z.infer<typeof GraphKeyThreadsListSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/graph-keys/${keyId}/threads`,
    GraphKeyThreadsListSchema,
    { method: "PUT", body: input }
  )
}

export function updateApp(
  appId: string,
  updates: {
    name?: string
    enabled?: boolean
    archived?: boolean
    description?: string
    landingURL?: string
    appURL?: string
    xURL?: string
    youtubeURL?: string
    instagramURL?: string
    linkedinURL?: string
  }
): Promise<Result<AppResponse>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}`,
    AppResponseSchema,
    {
      method: "PATCH",
      body: updates,
    }
  )
}

// Permanently delete an app the caller owns. The backend removes the app + its
// keys + store metadata but PRESERVES every user's app knowledge graph/memories
// (a dev cannot delete user KGs), so app memory stays portable per user.
export function deleteApp(appId: string): Promise<Result<{ ok?: boolean }>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}`,
    DeleteAppResponseSchema,
    { method: "DELETE" }
  )
}

export const DeleteAppResponseSchema = z.object({
  ok: z.boolean().optional(),
  appID: z.string().optional(),
})

// ===== renameable graph slugs (handle-namespaced, GitHub-repo style) =====

export const RenameGraphSlugResponseSchema = z.object({
  appID: z.string().optional().default(""),
  slug: z.string().optional().default(""),
})

// Rename a graph's slug. The old slug becomes a permanent redirect so existing
// @owner/old-slug links keep resolving. The server slugifies the input and
// returns the canonical slug (409 if it collides with another live graph).
export function renameGraphSlug(
  appId: string,
  slug: string
): Promise<Result<z.infer<typeof RenameGraphSlugResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/slug`,
    RenameGraphSlugResponseSchema,
    { method: "PATCH", body: { slug } }
  )
}

// ===== ownership transfer (directed: address a specific account) =====

// Created transfer (addressed to a target). Nothing moves until the target
// accepts in their own Ditto UI.
export const GraphTransferResponseSchema = z.object({
  ok: z.boolean().optional().default(false),
  transferId: z.number().optional().default(0),
  appID: z.string().optional().default(""),
  targetUsername: z.string().optional().default(""),
  targetType: z.string().optional().default("user"),
  companyName: z.string().optional().default(""),
  expiresAt: z.string().optional().default(""),
})
export type GraphTransferResponse = z.infer<typeof GraphTransferResponseSchema>

// Address a transfer of a graph you own to another account, by @username or
// email. The target approves/denies it in their own Ditto UI (and gets an email).
// Address a graph transfer to a user (target = @handle/email) OR a company
// (targetCompanyId for one of your own, or targetCompanySlug to address ANY
// company by its @handle — its manager approves). Exactly one should be set.
export function createGraphTransfer(
  appId: string,
  body: {
    target?: string
    targetCompanyId?: string
    targetCompanySlug?: string
  }
): Promise<Result<GraphTransferResponse>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/transfer`,
    GraphTransferResponseSchema,
    { method: "POST", body }
  )
}

export const OkResponseSchema = z.object({
  ok: z.boolean().optional().default(false),
  appID: z.string().optional().default(""),
})

// Cancel a graph's pending outgoing transfer (owner).
export function cancelGraphTransfer(
  appId: string
): Promise<Result<z.infer<typeof OkResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/transfer/cancel`,
    OkResponseSchema,
    { method: "POST", body: {} }
  )
}

// One incoming transfer addressed to the current account.
export const IncomingGraphTransferSchema = z.object({
  transferId: z.number().optional().default(0),
  appID: z.string().optional().default(""),
  graphName: z.string().optional().default(""),
  fromUsername: z.string().optional().default(""),
  fromEmail: z.string().optional().default(""),
  // "user" (reparented to you) or "company" (you accept on behalf of a company
  // you manage; companyName is set).
  targetType: z.string().optional().default("user"),
  companyName: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  expiresAt: z.string().optional().default(""),
})
export type IncomingGraphTransfer = z.infer<typeof IncomingGraphTransferSchema>
export const IncomingGraphTransfersSchema = z.object({
  transfers: z.array(IncomingGraphTransferSchema).default([]),
})

export function listIncomingGraphTransfers(): Promise<
  Result<z.infer<typeof IncomingGraphTransfersSchema>>
> {
  return fetchDittoAPI(
    "/api/v5/graph-transfers/incoming",
    IncomingGraphTransfersSchema
  )
}

// Accept an incoming transfer: reparents the graph + ownership to you.
export function acceptGraphTransfer(
  transferId: number
): Promise<Result<z.infer<typeof OkResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/graph-transfers/${transferId}/accept`,
    OkResponseSchema,
    { method: "POST", body: {} }
  )
}

// Decline an incoming transfer.
export function declineGraphTransfer(
  transferId: number
): Promise<Result<z.infer<typeof OkResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/graph-transfers/${transferId}/decline`,
    OkResponseSchema,
    { method: "POST", body: {} }
  )
}

// ===== publish request (dev-facing) =====

// A developer's request to make their app publicly discoverable. Mirrors the
// backend app_publish_requests row (sqlc camelCase keys); only the fields the UI
// renders are declared, all tolerant so backend additions don't break parsing.
export const PublishRequestSchema = z.object({
  appId: z.string().optional().default(""),
  name: z.string().optional().default(""),
  tagline: z.string().optional().default(""),
  description: z.string().optional().default(""),
  iconUrl: z.string().optional().default(""),
  status: z.string().optional().default("pending"),
  reviewNotes: z.string().optional().default(""),
  requestedAt: z.string().optional().default(""),
  reviewedAt: z.string().nullable().optional(),
})
export type PublishRequest = z.infer<typeof PublishRequestSchema>

const IconUploadSchema = z.object({ iconURL: z.string() })

export interface PublishRequestInput {
  name: string
  tagline?: string
  description?: string
  iconURL?: string
}

export function getPublishRequest(
  appId: string
): Promise<Result<PublishRequest>> {
  // 404 when the dev has never submitted — callers treat that as "no request".
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/publish-request`,
    PublishRequestSchema
  )
}

export function submitPublishRequest(
  appId: string,
  input: PublishRequestInput
): Promise<Result<PublishRequest>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/publish-request`,
    PublishRequestSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export function uploadAppIcon(
  appId: string,
  contentType: string,
  dataBase64: string
): Promise<Result<z.infer<typeof IconUploadSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/icon`,
    IconUploadSchema,
    {
      method: "POST",
      body: { contentType, dataBase64 },
    }
  )
}

// ===== TestFlight invites (dev-facing) =====

export const AppInviteSchema = z.object({
  id: z.number().optional().default(0),
  token: z.string().optional().default(""),
  appId: z.string().optional().default(""),
  invitedEmail: z.string().nullable().optional(),
  // The invitee's resolved handle/name (when the invite targeted a user). The
  // raw user id is intentionally NOT exposed by the API.
  invitedUsername: z.string().optional().default(""),
  invitedFirstName: z.string().optional().default(""),
  invitedLastName: z.string().optional().default(""),
  status: z.string().optional().default("pending"),
  createdAt: z.string().optional().default(""),
})
export type AppInvite = z.infer<typeof AppInviteSchema>

export const AppInvitesResponseSchema = z.object({
  invites: z.array(AppInviteSchema).default([]),
})

export function listAppInvites(
  appId: string
): Promise<Result<z.infer<typeof AppInvitesResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/invites`,
    AppInvitesResponseSchema
  )
}

// ===== per-app tryout link (dev-facing) =====

// The single, toggleable, rotatable tryout link for an app. The per-user
// CreateAppInvite path (D6) is retired — this link is the only invite mechanism
// for unapproved apps. `requestedScopes` are the consents the link pre-requests
// at accept time (advisory; main-KG is never pre-checked); they freeze once
// `scopesLocked` is true (set on the first redemption).
export const TryoutLinkSchema = z.object({
  appID: z.string().optional().default(""),
  token: z.string().optional().default(""),
  acceptURL: z.string().optional().default(""),
  enabled: z.boolean().optional().default(false),
  requestedScopes: z.array(z.string()).optional().default([]),
  scopesLocked: z.boolean().optional().default(false),
  createdAt: z.string().optional().default(""),
  rotatedAt: z.string().nullable().optional(),
})
export type TryoutLink = z.infer<typeof TryoutLinkSchema>

const TryoutLinkResponseSchema = z.object({
  tryoutLink: TryoutLinkSchema,
})

// Fetch the app's single tryout link. 404 when one has never been created —
// callers treat that as "no link yet" and render the create/enable affordance.
export function getTryoutLink(
  appId: string
): Promise<Result<z.infer<typeof TryoutLinkResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/tryout-link`,
    TryoutLinkResponseSchema
  )
}

// Create or update the app's tryout link: enable/disable, set the pre-requested
// scopes (only while unfrozen), and optionally rotate the token. The first PUT
// mints the token. Scope edits after the first redemption are rejected (409).
export function putTryoutLink(
  appId: string,
  input: {
    enabled: boolean
    requestedScopes: string[]
    rotate?: boolean
  }
): Promise<Result<z.infer<typeof TryoutLinkResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/tryout-link`,
    TryoutLinkResponseSchema,
    {
      method: "PUT",
      body: input,
    }
  )
}

// ===== invitee-facing (invites addressed to me) =====

// One tryout invite addressed to the current user, with the auditable requesting
// app name + admin account email so the invitee sees who is asking.
export const MyAppInviteSchema = z.object({
  id: z.number().optional().default(0),
  token: z.string(),
  appId: z.string().optional().default(""),
  status: z.string().optional().default("pending"),
  createdAt: z.string().optional().default(""),
  appName: z.string().optional().default(""),
  iconUrl: z.string().optional().default(""),
  adminEmail: z.string().optional().default(""),
})
export type MyAppInvite = z.infer<typeof MyAppInviteSchema>

export const MyAppInvitesResponseSchema = z.object({
  invites: z.array(MyAppInviteSchema).default([]),
})
const AcceptInviteResponseSchema = z.object({
  ok: z.boolean().default(true),
  appID: z.string().optional().default(""),
  kgID: z.string().optional().default(""),
})

export function listMyAppInvites(): Promise<
  Result<z.infer<typeof MyAppInvitesResponseSchema>>
> {
  return fetchDittoAPI("/api/v5/app-invites", MyAppInvitesResponseSchema)
}

export function acceptAppInvite(
  token: string
): Promise<Result<z.infer<typeof AcceptInviteResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/app-invites/${encodeURIComponent(token)}/accept`,
    AcceptInviteResponseSchema,
    { method: "POST" }
  )
}

// ===== tryout-link redemption (invitee-facing) =====

const AcceptTryoutResponseSchema = z.object({
  ok: z.boolean().default(true),
  appID: z.string().optional().default(""),
  kgID: z.string().optional().default(""),
  issuedScopes: z.array(z.string()).optional().default([]),
})

// Redeem an app's tryout link. Provisions the app's isolated KG for the user and
// issues only the user-checked `selectedScopes` subset (validated server-side
// against the link's pre-requested scopes; main-KG scopes are never auto-issued).
// Passing an empty subset provisions the app KG alone — the safe default.
export function acceptTryout(
  token: string,
  selectedScopes: string[]
): Promise<Result<z.infer<typeof AcceptTryoutResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/tryout/${encodeURIComponent(token)}/accept`,
    AcceptTryoutResponseSchema,
    {
      method: "POST",
      body: { selectedScopes },
    }
  )
}

// ===== public app store catalog =====

export const StoreAppSchema = z.object({
  appId: z.string().optional().default(""),
  name: z.string().optional().default(""),
  tagline: z.string().optional().default(""),
  description: z.string().optional().default(""),
  iconUrl: z.string().optional().default(""),
  approvedAt: z.string().optional().default(""),
})
export type StoreApp = z.infer<typeof StoreAppSchema>

export const StoreAppsResponseSchema = z.object({
  // sqlc returns a nil slice when the approved-app catalog is empty, which Go
  // serializes as null. Treat that as the legitimate empty catalog it is.
  apps: z
    .array(StoreAppSchema)
    .nullish()
    .transform((apps) => apps ?? []),
})

export function listStoreApps(): Promise<
  Result<z.infer<typeof StoreAppsResponseSchema>>
> {
  return fetchDittoAPI("/api/v5/apps", StoreAppsResponseSchema)
}

// fileToBase64 reads an image File and returns its raw base64 (no data: prefix),
// for the icon upload endpoint which takes { contentType, dataBase64 }.
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      const comma = result.indexOf(",")
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"))
    reader.readAsDataURL(file)
  })
}
