import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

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
})
export type Company = z.infer<typeof CompanySchema>
export const CompaniesListSchema = z.object({
  companies: z.array(CompanySchema).default([]),
})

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

export const SubscriberSeriesPointSchema = z.object({
  date: z.string().default(""),
  new: z.number().default(0),
  cumulative: z.number().default(0),
})
export const CompanySubscriberMetricsSchema = z.object({
  kgID: z.string().default(""),
  currentSubscribers: z.number().default(0),
  series: z.array(SubscriberSeriesPointSchema).default([]),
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
  newHandle: string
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
