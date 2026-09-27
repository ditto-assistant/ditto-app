import type { Accessor } from "solid-js"
import {
  REFERRALS_ME_PATH,
  type ReferralsMe,
  ReferralsMeSchema,
} from "@/api/referrals"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { untrackedQueryData } from "@/lib/untrackedQueryData"

export const REFERRALS_QUERY_KEY = "referrals"

/**
 * The caller's referral link, rewards and referrals (GET /api/v5/referrals/me).
 *
 * No `fallback`: the Referrals tab shows an error state rather than an empty
 * programme when the request fails.
 */
export function useReferrals(options: { enabled?: Accessor<boolean> } = {}) {
  const { user } = useAuth()
  const query = useDittoQuery({
    queryKey: REFERRALS_QUERY_KEY,
    url: REFERRALS_ME_PATH,
    schema: ReferralsMeSchema,
    staleTime: 60 * 1000,
    enabled: options.enabled,
  })

  // Guarded and untracked: both consumers render under a Settings Suspense
  // boundary, and a tracked `.data` read would detach that subtree on every
  // background refetch (see untrackedQueryData). The uid is the query key's
  // identity, so it is tracked here too: an account switch can land on an
  // entry with the same timestamp.
  const data = (): ReferralsMe | undefined => {
    void user()?.uid
    return query.isSuccess ? untrackedQueryData(query) : undefined
  }

  return { query, data }
}
