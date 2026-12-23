import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { shareableAppOrigin } from "@/lib/spaceLink"

// Ditto Companies — group multiple users with roles, share with "your company".
// Mirrors the backend /api/v5/companies surface.

export const CompanySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().default(""),
  createdAt: z.string().default(""),
  // 'company' (real company) or 'personal' (auto dev-org shell). Drives the
  // "one company for now" create gate.
  kind: z.string().default("company"),
  // The graph this company's handle resolves to ("" until provisioned).
  mainKgID: z.string().default(""),
  // The CALLER's role in this company (owner/admin/member/viewer); "" if unknown.
  role: z.string().default(""),
})
export type Company = z.infer<typeof CompanySchema>
export const CompaniesListSchema = z.object({
  companies: z.array(CompanySchema).default([]),
})

export const CompanyLifecycleSummarySchema = z.object({
  apps: z.number().default(0),
  graphs: z.number().default(0),
  keys: z.number().default(0),
  members: z.number().default(0),
  domains: z.number().default(0),
})
export type CompanyLifecycleSummary = z.infer<
  typeof CompanyLifecycleSummarySchema
>

export const CompanyMergeResultSchema = z.object({
  target: CompanySchema,
  moved: CompanyLifecycleSummarySchema,
})
export type CompanyMergeResult = z.infer<typeof CompanyMergeResultSchema>

export const CompanyMemberSchema = z.object({
  id: z.string(),
  userUid: z.string(),
  email: z.string().default(""),
  name: z.string().default(""),
  // Unique @handle — shown to disambiguate members who share a display name.
  handle: z.string().default(""),
  role: z.string(),
  status: z.string(),
  createdAt: z.string().default(""),
})
export type CompanyMember = z.infer<typeof CompanyMemberSchema>
export const CompanyMembersListSchema = z.object({
  members: z.array(CompanyMemberSchema).default([]),
})

export const CompanyInviteSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.string(),
  status: z.string(),
  expiresAt: z.string().default(""),
  acceptURL: z.string().optional().default(""),
})
export type CompanyInvite = z.infer<typeof CompanyInviteSchema>
export const CompanyInvitesListSchema = z.object({
  invites: z.array(CompanyInviteSchema).default([]),
})

export const CompanyDomainSchema = z.object({
  id: z.string(),
  domain: z.string(),
  autoJoinRole: z.string().default("member"),
})
export type CompanyDomain = z.infer<typeof CompanyDomainSchema>
export const CompanyDomainsListSchema = z.object({
  domains: z.array(CompanyDomainSchema).default([]),
})

export const CompanyMCPConnectionRequestSchema = z.object({
  id: z.string(),
  userUid: z.string(),
  requesterName: z.string(),
  requesterEmail: z.string().optional().default(""),
  mcpServerId: z.string(),
  mcpServerName: z.string(),
  mcpServerDescription: z.string().optional().default(""),
  status: z.enum(["pending", "approved"]),
  requestedAt: z.string(),
  reviewedAt: z.string().optional().default(""),
  reviewedByUid: z.string().optional().default(""),
})
export type CompanyMCPConnectionRequest = z.infer<
  typeof CompanyMCPConnectionRequestSchema
>
export const CompanyMCPConnectionRequestsListSchema = z.object({
  requests: z.array(CompanyMCPConnectionRequestSchema).default([]),
})

export const SubscriberSeriesPointSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  new: z.number().int().nonnegative(),
  agents: z.number().int().nonnegative().optional(),
  cumulative: z.number().int().nonnegative(),
})
const activityCount = z.number().int().nonnegative()
export const CompanySubscriberMetricsSchema = z.object({
  activity: z
    .array(
      z.object({
        date: z.string(),
        joined: activityCount,
        departed: activityCount,
        reached: activityCount,
        agents: activityCount,
        searches: activityCount,
        fetches: activityCount,
      })
    )
    .optional(),
  kgID: z.string(),
  currentSubscribers: z.number().int().nonnegative(),
  series: z.array(SubscriberSeriesPointSchema),
})
export type CompanySubscriberMetrics = z.infer<
  typeof CompanySubscriberMetricsSchema
>

// CompanyInvitation is an INCOMING invite shown to the invitee ("{inviter}
// invited you to join {company}") with accept/decline.
export const CompanyInvitationSchema = z.object({
  companyID: z.string(),
  companySlug: z.string().default(""),
  companyName: z.string().default(""),
  role: z.string().default("member"),
  inviterUsername: z.string().default(""),
  inviterEmail: z.string().default(""),
  createdAt: z.string().default(""),
})
export type CompanyInvitation = z.infer<typeof CompanyInvitationSchema>
export const CompanyInvitationsListSchema = z.object({
  invitations: z.array(CompanyInvitationSchema).default([]),
})

export const CompanyInviteShowcaseHighlightSchema = z.object({
  icon: z.string().optional().default(""),
  title: z.string(),
  description: z.string().optional().default(""),
})
export type CompanyInviteShowcaseHighlight = z.infer<
  typeof CompanyInviteShowcaseHighlightSchema
>

export const CompanyInviteShowcaseSchema = z.object({
  headline: z.string().optional().default(""),
  subtitle: z.string().optional().default(""),
  summary: z.string().optional().default(""),
  builtByName: z.string().optional().default(""),
  ctaLabel: z.string().optional().default(""),
  highlights: z
    .array(CompanyInviteShowcaseHighlightSchema)
    .optional()
    .default([]),
  showOrgStats: z.boolean().optional().default(false),
})
export type CompanyInviteShowcase = z.infer<typeof CompanyInviteShowcaseSchema>

export const CompanyShowcaseStatsSchema = z.object({
  spaceCount: z.number().default(0),
  audioLessonCount: z.number().default(0),
  documentCount: z.number().default(0),
  agentCount: z.number().default(0),
})
export type CompanyShowcaseStats = z.infer<typeof CompanyShowcaseStatsSchema>

// CompanyInviteLink is a shareable, multi-use, revocable join link. `url` is the
// full /companies/join/{token} link a manager copies and shares; `audience`
// scopes who may redeem ("domains" | "emails" | "anyone").
export const CompanyInviteLinkSchema = z.object({
  id: z.string(),
  url: z.string(),
  // Raw token — lets the client rebuild the link for its OWN origin via
  // joinLinkFor() (so a PR-preview build + ?apiBase keeps working).
  token: z.string().default(""),
  audience: z.string(),
  allowedDomains: z.array(z.string()).default([]),
  allowedEmails: z.array(z.string()).default([]),
  role: z.string(),
  useCount: z.number().default(0),
  maxUses: z.number().optional(),
  showcase: CompanyInviteShowcaseSchema.optional(),
  createdAt: z.string().default(""),
  expiresAt: z.string().optional().default(""),
  revokedAt: z.string().optional().default(""),
  active: z.boolean().default(true),
})
export type CompanyInviteLink = z.infer<typeof CompanyInviteLinkSchema>

// joinLinkFor builds the shareable join URL against the CURRENT origin (so it
// works on prod, a PR-preview, or localhost — not a hardcoded host) and carries
// the active `apiBase` selector forward (the preview must keep talking to the
// staging API end-to-end). Prefer this over the server-returned `url` for
// display/copy.
//
// The token is taken from `link.token` when present, else parsed out of the
// server `url` (.../companies/join/<token>) — so it still produces a complete
// link even against an older backend that doesn't return the `token` field.
// Falls back to the relative path if origin is unavailable (SSR).
export function joinLinkFor(link: { token?: string; url?: string }): string {
  const token =
    link.token?.trim() ||
    link.url?.match(/\/companies\/join\/([^/?#]+)/)?.[1] ||
    ""
  if (typeof window === "undefined") return `/companies/join/${token}`
  const apiBase = new URLSearchParams(window.location.search).get("apiBase")
  const base = `${shareableAppOrigin()}/companies/join/${encodeURIComponent(token)}`
  return apiBase ? `${base}?apiBase=${encodeURIComponent(apiBase)}` : base
}
export const CompanyInviteLinksListSchema = z.object({
  links: z.array(CompanyInviteLinkSchema).default([]),
})

// CompanyInviteLinkInfo is the PUBLIC lookup of a join link — company identity,
// validity, optional partner showcase copy, and safe aggregate stats.
export const CompanyInviteLinkInfoSchema = z.object({
  companyName: z.string().default(""),
  companySlug: z.string().default(""),
  audience: z.string().default(""),
  valid: z.boolean().default(false),
  isOwnerHandoff: z.boolean().optional().default(false),
  showcase: CompanyInviteShowcaseSchema.optional(),
  stats: CompanyShowcaseStatsSchema.optional(),
})
export type CompanyInviteLinkInfo = z.infer<typeof CompanyInviteLinkInfoSchema>

// RedeemInviteLinkResultSchema: the outcome of joining via a link.
export const RedeemInviteLinkResultSchema = z.object({
  companyID: z.string().default(""),
  companySlug: z.string().default(""),
  role: z.string().default(""),
  status: z.string().default(""),
})
export type RedeemInviteLinkResult = z.infer<
  typeof RedeemInviteLinkResultSchema
>

// CompanyJoinOption is a company the caller may join via their verified email
// domain (domain-allowlist discovery, e.g. "You can join @omniaura").
export const CompanyJoinOptionSchema = z.object({
  id: z.string(),
  slug: z.string().default(""),
  name: z.string().default(""),
  description: z.string().default(""),
  autoJoinRole: z.string().default("member"),
})
export type CompanyJoinOption = z.infer<typeof CompanyJoinOptionSchema>
export const CompanyJoinOptionsListSchema = z.object({
  companies: z.array(CompanyJoinOptionSchema).default([]),
})

const enc = encodeURIComponent

export function createCompany(input: { name: string; slug?: string }) {
  return fetchDittoAPI("/api/v5/companies", CompanySchema, {
    method: "POST",
    body: input,
  })
}

// updateCompany edits the company's mutable profile fields — currently the
// display name (and description). The handle/@slug has its own endpoint
// (updateCompanySlug) because it needs collision + reserved-handle checks.
export function updateCompany(
  companyId: string,
  input: { name?: string; description?: string }
) {
  return fetchDittoAPI(`/api/v5/companies/${enc(companyId)}`, CompanySchema, {
    method: "PATCH",
    body: input,
  })
}

// updateCompanySlug renames the company handle (the @slug). 409 if taken, 422 if
// the handle is empty/invalid after normalization.
export function updateCompanySlug(companyId: string, slug: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/slug`,
    CompanySchema,
    { method: "PATCH", body: { slug } }
  )
}

// promoteCompanyToTeam flips the caller's PERSONAL company into a real team
// company (kind='company'), unlocking members/invites/domains in place — the
// handle, graph, and owner are unchanged. Gated server-side exactly like creating
// a company (402 if the plan/company-limit doesn't allow). Idempotent.
export function promoteCompanyToTeam(companyId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/promote-to-team`,
    CompanySchema,
    { method: "POST" }
  )
}

export function deleteCompany(companyId: string) {
  return fetchDittoAPI(`/api/v5/companies/${enc(companyId)}`, z.unknown(), {
    method: "DELETE",
  })
}

export function mergeCompany(companyId: string, targetCompanyId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/merge`,
    CompanyMergeResultSchema,
    { method: "POST", body: { targetCompanyId } }
  )
}

// upgradeHandleToCompany converts the user's personal handle (@minos the user)
// into a company (@minos the company). Hero-gated server-side (402 otherwise).
// kgOption "adopt" keeps the user's existing main KG as the company graph (same
// kg_id — existing subscribers preserved); "empty" creates a fresh company graph.
export const UpgradeHandleResultSchema = z.object({
  company: CompanySchema,
  newHandle: z.string(),
  mainKgID: z.string().default(""),
  kgOption: z.string().default(""),
})
export type UpgradeHandleResult = z.infer<typeof UpgradeHandleResultSchema>

export function upgradeHandleToCompany(input: {
  // Rename mode: the personal handle becomes the company handle and the user is
  // re-handled. Omit/empty only when companyHandle is set.
  newHandle?: string
  // Keep mode: the user keeps their personal handle; the company is minted under
  // this handle (slugified server-side).
  companyHandle?: string
  kgOption: "adopt" | "empty"
}) {
  return fetchDittoAPI(
    "/api/v5/companies/upgrade-from-handle",
    UpgradeHandleResultSchema,
    { method: "POST", body: input }
  )
}

// addCompanyMember returns 200 (existing user added → member view) or 202 (email
// invite → invite view with acceptURL). We validate leniently and surface
// acceptURL/status when present so the UI can show a copyable invite link.
export const AddMemberResultSchema = z.object({
  acceptURL: z.string().optional().default(""),
  status: z.string().optional().default(""),
  email: z.string().optional().default(""),
})
export type AddMemberResult = z.infer<typeof AddMemberResultSchema>

export function addCompanyMember(
  companyId: string,
  input: { email?: string; uid?: string; role: string }
) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/members`,
    AddMemberResultSchema,
    { method: "POST", body: input }
  )
}

export function acceptCompanyMembership(companyId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/membership/accept`,
    z.unknown(),
    { method: "POST" }
  )
}

export function declineCompanyMembership(companyId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/membership/decline`,
    z.unknown(),
    { method: "POST" }
  )
}

export function listCompanyInvites(companyId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/invites`,
    CompanyInvitesListSchema,
    { method: "GET" }
  )
}

export function revokeCompanyInvite(companyId: string, inviteId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/invites/${enc(inviteId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function updateCompanyMember(
  companyId: string,
  memberId: string,
  role: string
) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/members/${enc(memberId)}`,
    z.unknown(),
    { method: "PATCH", body: { role } }
  )
}

export function removeCompanyMember(companyId: string, memberId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/members/${enc(memberId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function addCompanyDomain(
  companyId: string,
  input: { domain: string; autoJoinRole?: string }
) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/domains`,
    CompanyDomainSchema,
    { method: "POST", body: input }
  )
}

export function deleteCompanyDomain(companyId: string, domainId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/domains/${enc(domainId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function reviewCompanyMCPConnectionRequest(
  companyId: string,
  requestId: string,
  status: "approved" | "denied"
) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/mcp-connection-requests/${enc(requestId)}`,
    z.object({ id: z.string(), status: z.enum(["approved", "denied"]) }),
    { method: "PATCH", body: { status } }
  )
}

// ===== shareable invite links =====

export interface CompanyInviteShowcaseInput {
  headline?: string
  subtitle?: string
  summary?: string
  builtByName?: string
  ctaLabel?: string
  highlights?: Array<{
    icon?: string
    title: string
    description?: string
  }>
  showOrgStats?: boolean
}

export function createCompanyInviteLink(
  companyId: string,
  input: {
    audience: "domains" | "emails" | "anyone"
    allowedDomains?: string[]
    allowedEmails?: string[]
    role: string
    expiresInDays?: number
    maxUses?: number
    showcase?: CompanyInviteShowcaseInput
  }
) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/invite-links`,
    CompanyInviteLinkSchema,
    {
      method: "POST",
      // Build the returned link against the current origin (preview/prod/local)
      // rather than the server's default host.
      body: {
        ...input,
        baseURL:
          typeof window !== "undefined" ? shareableAppOrigin() : undefined,
      },
    }
  )
}

export function updateCompanyInviteLink(
  companyId: string,
  linkId: string,
  input: { showcase: CompanyInviteShowcaseInput | null }
) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/invite-links/${enc(linkId)}`,
    CompanyInviteLinkSchema,
    {
      method: "PATCH",
      body: input,
    }
  )
}

export function listCompanyInviteLinks(companyId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/invite-links`,
    CompanyInviteLinksListSchema,
    { method: "GET" }
  )
}

export function revokeCompanyInviteLink(companyId: string, linkId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/invite-links/${enc(linkId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

// getCompanyInviteLinkInfo is PUBLIC — callable before sign-in so the login page
// can show "Create an account to join {company}". No auth header is sent when the
// user is logged out (fetchWithDittoHeaders attaches one only when present).
export function getCompanyInviteLinkInfo(token: string) {
  return fetchDittoAPI(
    `/api/v5/company-invite-links/${enc(token)}`,
    CompanyInviteLinkInfoSchema,
    { method: "GET" }
  )
}

export function redeemCompanyInviteLink(token: string) {
  return fetchDittoAPI(
    `/api/v5/company-invite-links/${enc(token)}/redeem`,
    RedeemInviteLinkResultSchema,
    { method: "POST" }
  )
}

// ===== join discovery =====

export function listCompanyJoinOptions() {
  return fetchDittoAPI(
    "/api/v5/company-join-options",
    CompanyJoinOptionsListSchema,
    { method: "GET" }
  )
}

export function joinCompanyByDomain(companyId: string) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/join`,
    z.unknown(),
    {
      method: "POST",
    }
  )
}
