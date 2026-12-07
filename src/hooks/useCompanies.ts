import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  acceptCompanyMembership,
  addCompanyDomain,
  addCompanyMember,
  CompaniesListSchema,
  CompanyDomainsListSchema,
  CompanyInvitationsListSchema,
  CompanyInviteLinksListSchema,
  type CompanyInviteShowcaseInput,
  CompanyInvitesListSchema,
  CompanyJoinOptionsListSchema,
  type CompanyLifecycleSummary,
  CompanyLifecycleSummarySchema,
  CompanyMCPConnectionRequestsListSchema,
  type CompanyMember,
  CompanyMembersListSchema,
  type CompanySubscriberMetrics,
  CompanySubscriberMetricsSchema,
  createCompany,
  createCompanyInviteLink,
  declineCompanyMembership,
  deleteCompany,
  deleteCompanyDomain,
  joinCompanyByDomain,
  mergeCompany,
  promoteCompanyToTeam,
  redeemCompanyInviteLink,
  removeCompanyMember,
  reviewCompanyMCPConnectionRequest,
  revokeCompanyInvite,
  updateCompanyInviteLink,
  revokeCompanyInviteLink,
  updateCompany,
  updateCompanyMember,
  updateCompanySlug,
  upgradeHandleToCompany,
} from "@/api/companies"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useCompanies() {
  return useDittoQuery({
    queryKey: "companies",
    url: "/api/v5/companies",
    schema: CompaniesListSchema,
    staleTime: 30 * 1000,
  })
}

export function useCompanyLifecycle(
  companyId: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => ["companyLifecycle", companyId()],
    url: () => `/api/v5/companies/${encodeURIComponent(companyId())}/lifecycle`,
    schema: CompanyLifecycleSummarySchema,
    enabled: () => enabled() && companyId().length > 0,
    fallback: {
      apps: 0,
      graphs: 0,
      keys: 0,
      members: 0,
      domains: 0,
    } as CompanyLifecycleSummary,
    staleTime: 30 * 1000,
  })
}

// useMyCompanyInvitations: the caller's INCOMING pending company invites.
export function useMyCompanyInvitations() {
  return useDittoQuery({
    queryKey: "companyInvitations",
    url: "/api/v5/company-invitations",
    schema: CompanyInvitationsListSchema,
    staleTime: 30 * 1000,
  })
}

export function useRespondToCompanyInvitation() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { companyId: string; accept: boolean }) => {
      const r = input.accept
        ? await acceptCompanyMembership(input.companyId)
        : await declineCompanyMembership(input.companyId)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companyInvitations"] })
      queryClient.invalidateQueries({ queryKey: ["companies"] })
    },
  }))
}

export function useCompanyMembers(companyId: Accessor<string>) {
  // Function-form key + url: the chat sender-tag resolver mounts this hook
  // while companyId is still "" (companies query cold) and the id resolves
  // later WITHOUT a remount — a plain array key would be captured stale and
  // keep the query disabled forever.
  return useDittoQuery({
    queryKey: () => ["companyMembers", companyId()],
    url: () => `/api/v5/companies/${encodeURIComponent(companyId())}/members`,
    schema: CompanyMembersListSchema,
    enabled: () => companyId().length > 0,
    // This always-mounted query is disabled while no company graph is active.
    // Seed the disabled key so even an accidental render-time `.data` read
    // cannot suspend the app-wide shell; updatedAt=0 still forces a real fetch
    // as soon as a concrete company id enables the query.
    initialData: { members: [] as CompanyMember[] },
    initialDataUpdatedAt: 0,
    placeholderData: { members: [] as CompanyMember[] },
    staleTime: 60 * 1000,
  })
}

export function useCompanyDomains(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["companyDomains", companyId()],
    url: () => `/api/v5/companies/${encodeURIComponent(companyId())}/domains`,
    schema: CompanyDomainsListSchema,
    enabled: () => companyId().length > 0,
  })
}

export function useCompanyMCPConnectionRequests(
  companyId: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => ["companyMCPConnectionRequests", companyId()],
    url: () =>
      `/api/v5/companies/${encodeURIComponent(companyId())}/mcp-connection-requests`,
    schema: CompanyMCPConnectionRequestsListSchema,
    enabled: () => enabled() && companyId().length > 0,
    staleTime: 30 * 1000,
    refetchInterval: 15_000,
  })
}

export function useReviewCompanyMCPConnectionRequest(
  companyId: Accessor<string>
) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      requestId: string
      status: "approved" | "denied"
    }) => {
      const result = await reviewCompanyMCPConnectionRequest(
        companyId(),
        input.requestId,
        input.status
      )
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["companyMCPConnectionRequests", companyId()],
      })
      queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
    },
  }))
}

export function useCompanyInvites(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["companyInvites", companyId()],
    url: () => `/api/v5/companies/${encodeURIComponent(companyId())}/invites`,
    schema: CompanyInvitesListSchema,
    enabled: () => companyId().length > 0,
  })
}

export function useCompanyMetrics(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["companyMetrics", companyId()],
    url: () =>
      `/api/v5/companies/${encodeURIComponent(companyId())}/metrics/subscribers`,
    schema: CompanySubscriberMetricsSchema,
    enabled: () => companyId().length > 0,
    fallback: {
      kgID: "",
      currentSubscribers: 0,
      series: [],
    } as CompanySubscriberMetrics,
    staleTime: 60 * 1000,
  })
}

export function useRevokeCompanyInvite(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (inviteId: string) => {
      const r = await revokeCompanyInvite(companyId(), inviteId)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyInvites", companyId()],
      }),
  }))
}

export function useCreateCompany() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { name: string; slug?: string }) => {
      const r = await createCompany(input)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      // Refresh entitlements usage so the "X of Y companies" hint + disabled
      // state update right after a create (prefix-matches the userId key).
      queryClient.invalidateQueries({ queryKey: ["entitlements"] })
    },
  }))
}

export function useDeleteCompany(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async () => {
      const r = await deleteCompany(companyId())
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["adminAccount"] })
      queryClient.invalidateQueries({ queryKey: ["entitlements"] })
      queryClient.invalidateQueries({ queryKey: ["writableGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
    },
  }))
}

export function useMergeCompany(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (targetCompanyId: string) => {
      const r = await mergeCompany(companyId(), targetCompanyId)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      for (const queryKey of [
        "companies",
        "adminAccount",
        "entitlements",
        "writableGraphs",
        "accessibleKnowledgeGraphs",
        "ownedGraphs",
        "apps",
        "companyGraphs",
        "companyMembers",
        "companyDomains",
      ]) {
        queryClient.invalidateQueries({ queryKey: [queryKey] })
      }
    },
  }))
}

// usePromoteCompanyToTeam flips a personal company into a team company in place.
// Refresh companies (kind/role change → team UI unlocks) and entitlements (it now
// counts as a team company against the limit).
export function usePromoteCompanyToTeam(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async () => {
      const r = await promoteCompanyToTeam(companyId())
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["entitlements"] })
    },
  }))
}

export function useUpgradeHandleToCompany() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      newHandle?: string
      companyHandle?: string
      kgOption: "adopt" | "empty"
    }) => {
      const r = await upgradeHandleToCompany(input)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      // The user's handle changed and a new company exists — refresh both.
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["user"] })
    },
  }))
}

// useUpdateCompany edits the company's display name (and description). Separate
// from useUpdateCompanySlug, which renames the @handle.
export function useUpdateCompany(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { name?: string; description?: string }) => {
      const r = await updateCompany(companyId(), input)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      // The name shows in both Companies and the Developer company selector.
      queryClient.invalidateQueries({ queryKey: ["companies"] })
    },
  }))
}

export function useUpdateCompanySlug(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (slug: string) => {
      const r = await updateCompanySlug(companyId(), slug)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      // The company handle is also the active/picker alias of its main graph.
      queryClient.invalidateQueries({ queryKey: ["writableGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
    },
  }))
}

export function useAddCompanyMember(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      email?: string
      uid?: string
      role: string
    }) => {
      const r = await addCompanyMember(companyId(), input)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      // An add either creates a member (existing user) or a pending invite
      // (unknown email) — refresh both lists.
      queryClient.invalidateQueries({
        queryKey: ["companyMembers", companyId()],
      })
      queryClient.invalidateQueries({
        queryKey: ["companyInvites", companyId()],
      })
    },
  }))
}

export function useUpdateCompanyMember(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { memberId: string; role: string }) => {
      const r = await updateCompanyMember(
        companyId(),
        input.memberId,
        input.role
      )
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyMembers", companyId()],
      }),
  }))
}

export function useRemoveCompanyMember(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (memberId: string) => {
      const r = await removeCompanyMember(companyId(), memberId)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyMembers", companyId()],
      }),
  }))
}

export function useAddCompanyDomain(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { domain: string; autoJoinRole?: string }) => {
      const r = await addCompanyDomain(companyId(), input)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyDomains", companyId()],
      }),
  }))
}

export function useDeleteCompanyDomain(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (domainId: string) => {
      const r = await deleteCompanyDomain(companyId(), domainId)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyDomains", companyId()],
      }),
  }))
}

// ===== shareable invite links =====

export function useCompanyInviteLinks(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["companyInviteLinks", companyId()],
    url: () =>
      `/api/v5/companies/${encodeURIComponent(companyId())}/invite-links`,
    schema: CompanyInviteLinksListSchema,
    enabled: () => companyId().length > 0,
  })
}

export function useCreateCompanyInviteLink(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      audience: "domains" | "emails" | "anyone"
      allowedDomains?: string[]
      allowedEmails?: string[]
      role: string
      expiresInDays?: number
      maxUses?: number
      showcase?: CompanyInviteShowcaseInput
    }) => {
      const r = await createCompanyInviteLink(companyId(), input)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyInviteLinks", companyId()],
      }),
  }))
}

export function useUpdateCompanyInviteLink(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      linkId: string
      showcase: CompanyInviteShowcaseInput | null
    }) => {
      const r = await updateCompanyInviteLink(companyId(), input.linkId, {
        showcase: input.showcase,
      })
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyInviteLinks", companyId()],
      }),
  }))
}

export function useRevokeCompanyInviteLink(companyId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (linkId: string) => {
      const r = await revokeCompanyInviteLink(companyId(), linkId)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["companyInviteLinks", companyId()],
      }),
  }))
}

// useRedeemCompanyInviteLink joins the caller to the company a link belongs to.
// Refreshes every surface that reflects new membership.
export function useRedeemCompanyInviteLink() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (token: string) => {
      const r = await redeemCompanyInviteLink(token)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["companyJoinOptions"] })
      queryClient.invalidateQueries({ queryKey: ["companyInvitations"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
    },
  }))
}

// ===== join discovery =====

// useCompanyJoinOptions: companies the caller may join via their verified email
// domain (e.g. "You can join @omniaura").
export function useCompanyJoinOptions() {
  return useDittoQuery({
    queryKey: "companyJoinOptions",
    url: "/api/v5/company-join-options",
    schema: CompanyJoinOptionsListSchema,
    staleTime: 30 * 1000,
  })
}

export function useJoinCompanyByDomain() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (companyId: string) => {
      const r = await joinCompanyByDomain(companyId)
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["companyJoinOptions"] })
    },
  }))
}
