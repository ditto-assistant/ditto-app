import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "@/lib/toast"
import {
  CodeThreadStateSchema,
  codeThreadStateUrl,
  listCodeThreadPullRequests,
  settleCodeThread,
  unsettleCodeThread,
} from "@/api/codeThreadState"
import { FLAG_DITTO_CODE_T3_PARITY } from "@/api/features"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const CODE_THREAD_STATE_QUERY_KEY = "codeThreadState"

export function useCodeThreadState(
  threadId: Accessor<string | null | undefined>
) {
  const enabledFlag = useFeature(FLAG_DITTO_CODE_T3_PARITY)
  const activeKgID = useActiveGraphKgID()
  return useDittoQuery({
    queryKey: () => [
      CODE_THREAD_STATE_QUERY_KEY,
      threadId() ?? "",
      activeKgID() ?? "",
    ],
    url: () => codeThreadStateUrl(threadId() ?? "", activeKgID() ?? undefined),
    schema: CodeThreadStateSchema,
    enabled: () => enabledFlag() && !!threadId() && activeKgID() !== undefined,
    staleTime: 15_000,
    refetchInterval: (q) => (q.state.data?.activeJobId ? 10_000 : false),
    retry: false,
  })
}

export function useSettleCodeThread() {
  const t = useT()
  const activeKgID = useActiveGraphKgID()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { threadId: string; settle: boolean }) => {
      const kg = activeKgID() ?? undefined
      return input.settle
        ? settleCodeThread(input.threadId, kg)
        : unsettleCodeThread(input.threadId, kg)
    },
    onSuccess: (state) => {
      queryClient.invalidateQueries({
        queryKey: [CODE_THREAD_STATE_QUERY_KEY, state.threadId],
      })
      queryClient.invalidateQueries({ queryKey: ["chatSidebar"] })
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
      toast.success(
        state.settled
          ? t(msg("Thread marked settled"))
          : t(msg("Thread reopened"))
      )
    },
    onError: (error: Error) => {
      toast.error(
        error.message || t(msg("Could not update thread settled state"))
      )
    },
  }))
}

export function useRefreshCodeThreadPRs() {
  const t = useT()
  const activeKgID = useActiveGraphKgID()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (threadId: string) => {
      return listCodeThreadPullRequests(threadId, {
        kg: activeKgID() ?? undefined,
        refresh: true,
      })
    },
    onSuccess: (_res, threadId) => {
      queryClient.invalidateQueries({
        queryKey: [CODE_THREAD_STATE_QUERY_KEY, threadId],
      })
    },
    onError: (error: Error) => {
      toast.error(
        error.message || t(msg("Could not refresh pull requests"))
      )
    },
  }))
}
