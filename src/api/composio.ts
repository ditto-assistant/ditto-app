import { z } from "zod"
import type { ShownMark } from "./chatToolApprovals"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { getAPIBaseURL } from "@/lib/apiBase"
import type { Result } from "@/types/common"
import { type SendEdits, SendPresentationSchema } from "./sendPresentation"
import { StandingApprovalStatusSchema } from "./standingApprovalStatus"

const resolveComposioAssetURL = (url: string): string =>
  url.startsWith("/") ? `${getAPIBaseURL()}${url}` : url

export const ComposioConnectedAccountStatusSchema = z.enum([
  "INITIALIZING",
  "INITIATED",
  "ACTIVE",
  "FAILED",
  "EXPIRED",
  "INACTIVE",
  "REVOKED",
])

export type ComposioConnectedAccountStatus = z.infer<
  typeof ComposioConnectedAccountStatusSchema
>

export const ComposioAppConnectionStatusSchema = z.enum([
  "connected",
  "available",
  "needs_attention",
  "setup_required",
  "connecting",
])

export type ComposioAppConnectionStatus = z.infer<
  typeof ComposioAppConnectionStatusSchema
>

export const ComposioCatalogSortSchema = z.enum([
  "popular",
  "recently_updated",
  "alphabetical",
])

export type ComposioCatalogSort = z.infer<typeof ComposioCatalogSortSchema>

export const ComposioConnectionSchema = z.object({
  needsReconnect: z.boolean().optional(),
  id: z.string(),
  status: ComposioConnectedAccountStatusSchema,
  alias: z.string(),
  label: z.string().optional(),
  // The account app actions use when they do not name one.
  isDefault: z.boolean().optional(),
  identity: z
    .object({
      email: z.string().default(""),
      name: z.string().default(""),
    })
    .optional(),
})

export type ComposioConnection = z.infer<typeof ComposioConnectionSchema>

export const InstallUrlSchema = z
  .url({ protocol: /^https$/ })
  .optional()
  .catch(undefined)

export const ComposioAppSchema = z.object({
  setupInstructions: z.string().optional(),
  // Where a workspace admin installs the provider's app before anyone can sign
  // in. An unusable link is dropped, not the whole catalog.
  installUrl: InstallUrlSchema,
  recommendationReason: z
    .enum(["mentioned", "workflow"])
    .optional()
    .catch(undefined),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  categories: z.array(z.string()),
  toolCount: z.number().int().nonnegative(),
  triggerCount: z.number().int().nonnegative(),
  authSchemes: z.array(z.string()),
  noAuth: z.boolean(),
  iconUrl: z.string().transform(resolveComposioAssetURL),
  source: z.literal("composio"),
  connections: z.array(ComposioConnectionSchema),
  connectionStatus: ComposioAppConnectionStatusSchema,
  maxConnections: z.number().int().min(2).max(10).default(10),
})

export type ComposioApp = z.infer<typeof ComposioAppSchema>

export const ComposioAppsResponseSchema = z.object({
  apps: z.array(ComposioAppSchema),
  nextCursor: z.string().optional(),
  total: z.number().int().nonnegative(),
  categories: z.array(z.string()),
})

export type ComposioAppsResponse = z.infer<typeof ComposioAppsResponseSchema>

export const ComposioConnectResponseSchema = z.object({
  redirectUrl: z
    .string()
    .url()
    .refine((url) => new URL(url).protocol === "https:", {
      message: "Composio redirect URL must use HTTPS",
    }),
  connectedAccountId: z.string(),
})

export type ComposioConnectResponse = z.infer<
  typeof ComposioConnectResponseSchema
>

export const ComposioDisconnectResponseSchema = z.object({
  success: z.literal(true),
})

export type ComposioDisconnectResponse = z.infer<
  typeof ComposioDisconnectResponseSchema
>

export const ComposioUpdateConnectionResponseSchema = z.object({
  success: z.literal(true),
})

export type ComposioUpdateConnectionResponse = z.infer<
  typeof ComposioUpdateConnectionResponseSchema
>

export const ComposioActionProposalStatusSchema = z.enum([
  "pending",
  "executing",
  "approved",
  "denied",
  "failed",
  "expired",
])

export const ComposioActionProposalResponseSchema = z.object({
  proposalId: z.string(),
  status: ComposioActionProposalStatusSchema,
  toolkitSlug: z.string(),
  appName: z.string(),
  toolSlug: z.string(),
  actionName: z.string(),
  account: z.string().optional(),
  arguments: z.record(z.string(), z.unknown()),
  result: z.unknown().optional(),
  error: z.string().optional(),
  expiresAt: z.string(),
  executedAt: z.string().optional(),
  createdAt: z.string(),
  /** A held Gmail, Outlook or Slack send, described in words (DITTO-2469). */
  presentation: SendPresentationSchema.nullish().catch(undefined),
  /** Narrow standing approval eligibility or active grant metadata. */
  standingApproval: StandingApprovalStatusSchema.nullish().catch(undefined),
  /**
   * What a card says that opened again, or closed, without running: see
   * ToolApprovalSchema. `shownMark` stands for what this row describes and goes
   * back with its approval.
   */
  note: z.string().nullish().catch(undefined),
  noteCode: z.string().nullish().catch(undefined),
  shownMark: z.string().nullish().catch(undefined),
  toolDescription: z.string().nullish().catch(undefined),
})

export type ComposioActionProposalResponse = z.infer<
  typeof ComposioActionProposalResponseSchema
>

export interface ComposioAppsParams {
  query?: string
  /** Restrict the page to an explicit set of app slugs (curated bundles). */
  slugs?: string[]
  status?: ComposioAppConnectionStatus
  category?: string
  featured?: boolean
  sort?: ComposioCatalogSort
  cursor?: string
  limit?: number
}

export interface ComposioConnectRequest {
  alias?: string
}

const userAppsBase = (userId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}/composio/apps`

const appBase = (userId: string, slug: string) =>
  `${userAppsBase(userId)}/${encodeURIComponent(slug)}`

const actionBase = (userId: string, proposalId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}/composio/actions/${encodeURIComponent(proposalId)}`

export function listComposioApps(
  userId: string,
  params: ComposioAppsParams = {}
): Promise<Result<ComposioAppsResponse>> {
  const queryParams = new URLSearchParams()
  const query = params.query?.trim()
  const category = params.category?.trim()

  if (query) queryParams.set("query", query)
  const slugs = params.slugs?.map((slug) => slug.trim()).filter(Boolean)
  if (slugs?.length) queryParams.set("slugs", slugs.join(","))
  if (params.status) queryParams.set("status", params.status)
  if (category) queryParams.set("category", category)
  if (params.featured) queryParams.set("featured", "true")
  if (params.sort) queryParams.set("sort", params.sort)
  if (params.cursor) queryParams.set("cursor", params.cursor)
  if (params.limit !== undefined) queryParams.set("limit", String(params.limit))

  const queryString = queryParams.toString()
  const url = `${userAppsBase(userId)}${queryString ? `?${queryString}` : ""}`
  return fetchDittoAPI(url, ComposioAppsResponseSchema)
}

export function connectComposioApp(
  userId: string,
  slug: string,
  request: ComposioConnectRequest = {}
): Promise<Result<ComposioConnectResponse>> {
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connect`,
    ComposioConnectResponseSchema,
    {
      method: "POST",
      body: request.alias ? { alias: request.alias } : {},
    }
  )
}

export function reconnectComposioConnection(
  userId: string,
  slug: string,
  connectionId: string
): Promise<Result<ComposioConnectResponse>> {
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connections/${encodeURIComponent(connectionId)}/reconnect`,
    ComposioConnectResponseSchema,
    { method: "POST" }
  )
}

export function checkComposioConnection(
  userId: string,
  slug: string,
  connectionId: string
) {
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connections/${encodeURIComponent(connectionId)}/check`,
    z.object({ status: z.enum(["valid", "reconnect_required"]) }),
    { method: "POST" }
  )
}

export function disconnectComposioApp(
  userId: string,
  slug: string,
  connectionId: string
): Promise<Result<ComposioDisconnectResponse>> {
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connections/${encodeURIComponent(connectionId)}`,
    ComposioDisconnectResponseSchema,
    { method: "DELETE" }
  )
}

export function updateComposioConnectionAlias(
  userId: string,
  slug: string,
  connectionId: string,
  alias: string
): Promise<Result<ComposioUpdateConnectionResponse>> {
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connections/${encodeURIComponent(connectionId)}`,
    ComposioUpdateConnectionResponseSchema,
    { method: "PATCH", body: { alias } }
  )
}

export function setComposioDefaultConnection(
  userId: string,
  slug: string,
  connectionId: string
): Promise<Result<ComposioUpdateConnectionResponse>> {
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connections/${encodeURIComponent(connectionId)}/default`,
    ComposioUpdateConnectionResponseSchema,
    { method: "PUT", body: {} }
  )
}

export function getComposioActionProposal(
  userId: string,
  proposalId: string
): Promise<Result<ComposioActionProposalResponse>> {
  return fetchDittoAPI(
    actionBase(userId, proposalId),
    ComposioActionProposalResponseSchema
  )
}

/**
 * Runs the held action. `edits` (a send's presentation lists what may
 * change) replaces only those fields; the server validates them against the
 * stored call before anything runs and runs the result once.
 */
export function approveComposioActionProposal(
  userId: string,
  proposalId: string,
  options: { shownMark: ShownMark; edits?: SendEdits; draftVersion?: string }
): Promise<Result<ComposioActionProposalResponse>> {
  const { shownMark, edits, draftVersion } = options
  const body: { edits?: SendEdits; draftVersion?: string; shownMark?: string } =
    {}
  if (shownMark) body.shownMark = shownMark
  if (edits && Object.keys(edits).length > 0) body.edits = edits
  // A Gmail send-draft card names the draft version it showed, so the server
  // sends only that reviewed content.
  if (draftVersion) body.draftVersion = draftVersion
  return fetchDittoAPI(
    `${actionBase(userId, proposalId)}/approve`,
    ComposioActionProposalResponseSchema,
    { method: "POST", body }
  )
}

/**
 * Updates a held GMAIL_SEND_DRAFT proposal's underlying Gmail draft in place
 * without sending it. The proposal remains pending and still requires a
 * separate approve call to send.
 */
export function editComposioActionDraft(
  userId: string,
  proposalId: string,
  edits: SendEdits
): Promise<Result<ComposioActionProposalResponse>> {
  return fetchDittoAPI(
    `${actionBase(userId, proposalId)}/edit-draft`,
    ComposioActionProposalResponseSchema,
    {
      method: "POST",
      body: { edits },
    }
  )
}

export function denyComposioActionProposal(
  userId: string,
  proposalId: string
): Promise<Result<ComposioActionProposalResponse>> {
  return fetchDittoAPI(
    `${actionBase(userId, proposalId)}/deny`,
    ComposioActionProposalResponseSchema,
    { method: "POST", body: {} }
  )
}

export const ComposioConnectionCompletionSchema = z.object({
  connectedAccountId: z.string(),
  status: z.enum(["pending", "active", "finished"]),
  reused: z.boolean(),
})

export const ComposioConnectionCancelSchema = z.object({
  connectedAccountId: z.string(),
  status: z.enum(["cancelled", "active", "finished"]),
})

export function cancelPendingComposioConnection(
  userId: string,
  slug: string,
  connectionId: string
) {
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connections/${encodeURIComponent(connectionId)}/cancel`,
    ComposioConnectionCancelSchema,
    { method: "POST" }
  )
}

export function completeComposioConnection(
  userId: string,
  slug: string,
  connectionId: string,
  replyTarget?: ComposioReplyTarget,
  scan?: "yes"
) {
  const query = replyTarget
    ? "?" +
      new URLSearchParams({
        replyThreadId: replyTarget.threadId,
        replyKG: replyTarget.kgID,
        ...(slug === "googlecalendar" && scan ? { calendarScan: scan } : {}),
        ...(slug === "googlesuper" && scan ? { googleScan: scan } : {}),
        ...(slug === "gmail" && (scan || replyTarget.gmailScan)
          ? { gmailScan: scan ?? replyTarget.gmailScan }
          : {}),
      }).toString()
    : ""
  return fetchDittoAPI(
    `${appBase(userId, slug)}/connections/${encodeURIComponent(connectionId)}/complete${query}`,
    ComposioConnectionCompletionSchema,
    { method: "POST" }
  )
}

/** Immutable chat destination captured before starting hosted authorization. */
export interface ComposioReplyTarget {
  gmailScan?: "yes" | "skip"
  threadId: string
  kgID: string
}
