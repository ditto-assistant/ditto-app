import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

// Consumer-facing company data retained in the app. Administrative mutations
// and their schemas moved with the embedded UI to admin.heyditto.ai.
export const CompanySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().default(""),
  createdAt: z.string().default(""),
  kind: z.string().default("company"),
  mainKgID: z.string().default(""),
  role: z.string().default(""),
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
  handle: z.string().default(""),
  role: z.string(),
  status: z.string(),
  createdAt: z.string().default(""),
})
export type CompanyMember = z.infer<typeof CompanyMemberSchema>

export const CompanyMembersListSchema = z.object({
  members: z.array(CompanyMemberSchema).default([]),
})

export const CompanyInviteLinkInfoSchema = z.object({
  companyName: z.string().default(""),
  companySlug: z.string().default(""),
  audience: z.string().default(""),
  valid: z.boolean().default(false),
})

const RedeemInviteLinkResultSchema = z.object({
  companyID: z.string().default(""),
  companySlug: z.string().default(""),
  role: z.string().default(""),
  status: z.string().default(""),
})

export function getCompanyInviteLinkInfo(token: string) {
  return fetchDittoAPI(
    `/api/v5/company-invite-links/${encodeURIComponent(token)}`,
    CompanyInviteLinkInfoSchema,
    { method: "GET" }
  )
}

export function redeemCompanyInviteLink(token: string) {
  return fetchDittoAPI(
    `/api/v5/company-invite-links/${encodeURIComponent(token)}/redeem`,
    RedeemInviteLinkResultSchema,
    { method: "POST" }
  )
}
