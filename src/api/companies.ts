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

const enc = encodeURIComponent

export function createCompany(input: { name: string; slug?: string }) {
  return fetchDittoAPI("/api/v5/companies", CompanySchema, {
    method: "POST",
    body: input,
  })
}

export function addCompanyMember(
  companyId: string,
  input: { email?: string; uid?: string; role: string }
) {
  // 200 (existing user added) or 202 (email invite); both validate leniently.
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/members`,
    z.unknown(),
    { method: "POST", body: input }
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
