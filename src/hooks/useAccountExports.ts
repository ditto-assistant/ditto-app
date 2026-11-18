import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  ACCOUNT_EXPORTS_QUERY_KEY,
  ACCOUNT_EXPORTS_URL,
  accountExportInProgress,
  AccountExportListSchema,
  requestAccountExport,
} from "@/api/accountExports"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * The signed-in account's recent full exports, newest first, and whether this
 * deployment can build them. Polls while the newest one is being prepared or
 * sent, so "Preparing" turns into "Sent" without a reload.
 */
export function useAccountExports() {
  return useDittoQuery({
    queryKey: ACCOUNT_EXPORTS_QUERY_KEY,
    url: ACCOUNT_EXPORTS_URL,
    schema: AccountExportListSchema,
    staleTime: 15 * 1000,
    refetchInterval: (query) =>
      accountExportInProgress(query.state.data?.exports[0]) ? 5000 : false,
  })
}

/** Starts a full export, then refreshes the list so its status shows. */
export function useRequestAccountExport() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async () => {
      const result = await requestAccountExport()
      if (result.err) throw result.err
      return result.ok
    },
    // Refresh on failure too: "already in progress" means there is one to
    // show.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: [ACCOUNT_EXPORTS_QUERY_KEY] }),
  }))
}
