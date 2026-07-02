import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  acceptCompanyMembership,
  addCompanyDomain,
  addCompanyMember,
  type Company,
  CompaniesListSchema,
  type CompanyDomain,
  CompanyDomainsListSchema,
  type CompanyInvitation,
  CompanyInvitationsListSchema,
  type CompanyInvite,
  CompanyInvitesListSchema,
  type CompanyMember,
  CompanyMembersListSchema,
  type CompanySubscriberMetrics,
  CompanySubscriberMetricsSchema,
  createCompany,
  declineCompanyMembership,
  deleteCompanyDomain,
  removeCompanyMember,
  revokeCompanyInvite,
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
    fallback: { companies: [] as Company[] },
    staleTime: 30 * 1000,
  })
}

// useMyCompanyInvitations: the caller's INCOMING pending company invites.
export function useMyCompanyInvitations() {
  return useDittoQuery({
    queryKey: "companyInvitations",
    url: "/api/v5/company-invitations",
    schema: CompanyInvitationsListSchema,
    fallback: { invitations: [] as CompanyInvitation[] },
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
  return useDittoQuery({
    queryKey: ["companyMembers", companyId()],
    url: `/api/v5/companies/${encodeURIComponent(companyId())}/members`,
    schema: CompanyMembersListSchema,
    enabled: () => companyId().length > 0,
    fallback: { members: [] as CompanyMember[] },
  })
}

export function useCompanyDomains(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: ["companyDomains", companyId()],
    url: `/api/v5/companies/${encodeURIComponent(companyId())}/domains`,
    schema: CompanyDomainsListSchema,
    enabled: () => companyId().length > 0,
    fallback: { domains: [] as CompanyDomain[] },
  })
}

export function useCompanyInvites(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: ["companyInvites", companyId()],
    url: `/api/v5/companies/${encodeURIComponent(companyId())}/invites`,
    schema: CompanyInvitesListSchema,
    enabled: () => companyId().length > 0,
    fallback: { invites: [] as CompanyInvite[] },
  })
}

export function useCompanyMetrics(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: ["companyMetrics", companyId()],
    url: `/api/v5/companies/${encodeURIComponent(companyId())}/metrics/subscribers`,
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["companies"] }),
  }))
}

export function useUpgradeHandleToCompany() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      newHandle: string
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
      // The name shows in the companies list and bridges into the Developer
      // org placard (admin account), so refresh both.
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["adminAccount"] })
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["companies"] }),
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
