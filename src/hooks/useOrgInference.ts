import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  CompanyCreditsSchema,
  companyCreditsURL,
  type CompanyUsageGroupBy,
  CompanyUsageSchema,
  companyUsageURL,
  KeySharesResponseSchema,
  shareUserKey,
  transferCompanyCredits,
  unshareUserKey,
} from "@/api/orgInference"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** Where a personal provider key is shared. Only fetched for configured keys. */
export function useUserKeyShares(
  provider: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => ["keyShares", provider()],
    url: () => `/api/v5/keys/${encodeURIComponent(provider())}/shares`,
    schema: KeySharesResponseSchema,
    enabled,
    staleTime: 30 * 1000,
  })
}

function useInvalidateKeyShares() {
  const queryClient = useQueryClient()
  return (provider: string) => {
    queryClient.invalidateQueries({ queryKey: ["keyShares", provider] })
    queryClient.invalidateQueries({ queryKey: ["companyProviderKeys"] })
  }
}

export function useShareUserKey() {
  const invalidate = useInvalidateKeyShares()
  return useMutation(() => ({
    mutationFn: async (vars: { provider: string; companyId: string }) => {
      const result = await shareUserKey(vars.provider, vars.companyId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, vars) => invalidate(vars.provider),
  }))
}

export function useUnshareUserKey() {
  const invalidate = useInvalidateKeyShares()
  return useMutation(() => ({
    mutationFn: async (vars: { provider: string; companyId: string }) => {
      const result = await unshareUserKey(vars.provider, vars.companyId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, vars) => invalidate(vars.provider),
  }))
}

export function useCompanyCredits(
  companyId: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => ["companyCredits", companyId()],
    url: () => companyCreditsURL(companyId()),
    schema: CompanyCreditsSchema,
    enabled,
    staleTime: 30 * 1000,
  })
}

export function useCompanyUsage(
  companyId: Accessor<string>,
  groupBy: CompanyUsageGroupBy,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => ["companyUsage", companyId(), groupBy],
    url: () => companyUsageURL(companyId(), groupBy),
    schema: CompanyUsageSchema,
    enabled,
    staleTime: 60 * 1000,
  })
}

export function useTransferCompanyCredits() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { companyId: string; tokens: number }) => {
      const result = await transferCompanyCredits(vars.companyId, vars.tokens)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Transfer failed")
      }
      return result.ok
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({
        queryKey: ["companyCredits", vars.companyId],
      })
      queryClient.invalidateQueries({ queryKey: ["user"] })
      queryClient.invalidateQueries({ queryKey: ["balance"] })
    },
  }))
}
