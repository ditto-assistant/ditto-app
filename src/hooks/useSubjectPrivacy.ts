import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import { useAuth } from "@/hooks/useAuth"
import {
  getSubjectPrivacy,
  lockSubjects,
  type SubjectPrivacyState,
  type SubjectUnlockGrant,
} from "@/api/subjectPrivacy"
import {
  clearSubjectUnlock,
  setSubjectUnlock,
  subjectsUnlocked,
} from "@/lib/subjectUnlock"

export const SUBJECT_PRIVACY_QUERY_ROOT = "subject-privacy"

/** The viewer's hidden/locked subjects, PIN and passkey state. */
export function useSubjectPrivacy() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useQuery(() => ({
    queryKey: [
      SUBJECT_PRIVACY_QUERY_ROOT,
      user()?.uid ?? "",
      subjectsUnlocked(),
    ],
    enabled: Boolean(user()?.uid),
    queryFn: async (): Promise<SubjectPrivacyState> => {
      const res = await getSubjectPrivacy()
      if (res.err) throw res.err
      return res.ok
    },
    staleTime: 30_000,
  }))

  const state = (): SubjectPrivacyState | undefined => queryData(query)

  /** Store a grant from any unlock method for the signed-in account. */
  const acceptGrant = (grant: SubjectUnlockGrant) => {
    const uid = user()?.uid
    if (!uid) return
    setSubjectUnlock(grant.token, grant.expiresAt, uid)
  }

  /** Lock again here and end every unlock session on the server. */
  const lockNow = async () => {
    clearSubjectUnlock()
    await lockSubjects()
    void queryClient.invalidateQueries({
      queryKey: [SUBJECT_PRIVACY_QUERY_ROOT],
    })
  }

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: [SUBJECT_PRIVACY_QUERY_ROOT] })

  return {
    query,
    state,
    lockedCount: () => state()?.lockedCount ?? 0,
    hiddenCount: () => state()?.hiddenCount ?? 0,
    hasUnlockMethod: () =>
      Boolean(state()?.pinSet) || (state()?.passkeyCount ?? 0) > 0,
    acceptGrant,
    lockNow,
    refresh,
  }
}
