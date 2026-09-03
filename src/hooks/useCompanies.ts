import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  CompaniesListSchema,
  CompanyMembersListSchema,
  redeemCompanyInviteLink,
} from "@/api/companies"
import { useDittoQuery } from "@/lib/useDittoQuery"

// Company membership still shapes the app's graph switcher, sender labels, and
// invite acceptance. Company administration itself lives in Admin Console.
export function useCompanies() {
  return useDittoQuery({
    queryKey: "companies",
    url: "/api/v5/companies",
    schema: CompaniesListSchema,
    staleTime: 30 * 1000,
  })
}

export function useCompanyMembers(companyId: Accessor<string>) {
  // Function-form key + url: the sender-tag resolver mounts while companyId is
  // still empty and must react when the owning company resolves later.
  return useDittoQuery({
    queryKey: () => ["companyMembers", companyId()],
    url: () => `/api/v5/companies/${encodeURIComponent(companyId())}/members`,
    schema: CompanyMembersListSchema,
    enabled: () => companyId().length > 0,
    staleTime: 60 * 1000,
  })
}

// Invite redemption remains in-app because invite links can land on a signed
// out consumer before they have any Admin Console context.
export function useRedeemCompanyInviteLink() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (token: string) => {
      const result = await redeemCompanyInviteLink(token)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
    },
  }))
}
