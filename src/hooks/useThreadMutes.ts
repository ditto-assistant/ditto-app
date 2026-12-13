import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { FLAG_THREAD_MUTE } from "@/api/features"
import {
  listMutedThreads,
  listThreadMuteAudit,
  type MutedThread,
  type MuteThreadRequest,
  muteThread,
  type ThreadMuteAuditEntry,
  unmuteThread,
} from "@/api/threadMutes"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"

export const mutedThreadsQueryKey = (uid: string) =>
  ["muted-threads", uid] as const

export const threadMuteAuditQueryKey = (uid: string, sessionId = "") =>
  ["muted-threads-audit", uid, sessionId] as const

export function useMutedThreads(enabled?: Accessor<boolean>) {
  const { user } = useAuth()
  const flagEnabled = useFeature(FLAG_THREAD_MUTE)
  return useQuery<MutedThread[]>(() => {
    const principal = user()
    const uid = principal?.uid ?? ""
    const allow = flagEnabled() && (enabled ? enabled() : true)
    return {
      queryKey: mutedThreadsQueryKey(uid),
      enabled: Boolean(uid) && allow,
      staleTime: 30_000,
      queryFn: async () => {
        if (!principal) return []
        const res = await listMutedThreads({}, principal)
        if (res.err) throw res.err
        return res.ok
      },
    }
  })
}

export function useThreadMuteAudit(
  enabled: Accessor<boolean>,
  sessionId?: Accessor<string>
) {
  const { user } = useAuth()
  const flagEnabled = useFeature(FLAG_THREAD_MUTE)
  return useQuery<ThreadMuteAuditEntry[]>(() => {
    const principal = user()
    const uid = principal?.uid ?? ""
    const sid = sessionId?.() ?? ""
    return {
      queryKey: threadMuteAuditQueryKey(uid, sid),
      enabled: Boolean(uid) && flagEnabled() && enabled(),
      staleTime: 15_000,
      queryFn: async () => {
        if (!principal) return []
        const res = await listThreadMuteAudit(
          { sessionId: sid || undefined, limit: 50 },
          principal
        )
        if (res.err) throw res.err
        return res.ok
      },
    }
  })
}

export function useThreadMuteActions() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()

  const invalidateAll = (uid: string) => {
    void queryClient.invalidateQueries({ queryKey: mutedThreadsQueryKey(uid) })
    void queryClient.invalidateQueries({
      queryKey: ["muted-threads-audit", uid],
    })
    void queryClient.invalidateQueries({ queryKey: ["sessions"] })
  }

  const muteMutation = useMutation(() => ({
    mutationFn: async (input: MuteThreadRequest) => {
      const principal = user()
      if (!principal) throw new Error("Not signed in")
      const res = await muteThread(input, principal)
      if (res.err) throw res.err
      return { data: res.ok, uid: principal.uid }
    },
    onSuccess: ({ data, uid }) => {
      invalidateAll(uid)
      toast.success(
        data.mutedThread.scope === "until_time"
          ? t(
              msg(
                "Thread snoozed. Excluded from memory, summaries, and notifications until then."
              )
            )
          : t(
              msg(
                "Thread muted. Excluded from memory, summaries, and notifications until unmuted."
              )
            )
      )
    },
    onError: (error) => {
      notifyError(error, t, {
        operation: t(msg("Could not mute this thread")),
        where: "Muted threads",
      })
    },
  }))

  const unmuteMutation = useMutation(() => ({
    mutationFn: async (vars: { sessionId: string; reason?: string }) => {
      const principal = user()
      if (!principal) throw new Error("Not signed in")
      const res = await unmuteThread(vars.sessionId, vars.reason, principal)
      if (res.err) throw res.err
      return { data: res.ok, uid: principal.uid }
    },
    onSuccess: ({ uid }) => {
      invalidateAll(uid)
      toast.success(
        t(
          msg(
            "Thread unmuted. Future messages and notifications will resume immediately."
          )
        )
      )
    },
    onError: (error) => {
      notifyError(error, t, {
        operation: t(msg("Could not unmute this thread")),
        where: "Muted threads",
      })
    },
  }))

  return {
    mute: (input: MuteThreadRequest) => muteMutation.mutate(input),
    unmute: (sessionId: string, reason?: string) =>
      unmuteMutation.mutate({ sessionId, reason }),
    isMuting: () => muteMutation.isPending,
    isUnmuting: () => unmuteMutation.isPending,
  }
}
