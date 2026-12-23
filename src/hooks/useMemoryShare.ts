import { useQuery } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { getMemoryShare, type MemoryShareSummary } from "@/api/memoryShares"
import { useAuth } from "@/hooks/useAuth"

export const memoryShareQueryKey = (uid: string | undefined, shareId: string) =>
  ["memory-share", uid ?? "", shareId] as const

/**
 * A memory link as the signed-in user sees it, for labelling reference chips.
 * `data` is null for a visible share that is not a memory; the query errors
 * for an unknown, revoked or inaccessible link. Keyed by account so a switch
 * cannot show one account's titles to another.
 */
export function useMemoryShare(shareId: Accessor<string>) {
  const { user } = useAuth()
  return useQuery<MemoryShareSummary | null, Error>(() => ({
    queryKey: memoryShareQueryKey(user()?.uid, shareId()),
    queryFn: () => getMemoryShare(shareId()),
    enabled: !!user()?.uid && !!shareId(),
    staleTime: 60_000,
    retry: false,
  }))
}
