import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  createFeedbackReport,
  type FeedbackReport,
  type FeedbackReportSpec,
  getFeedbackReportByToolCall,
} from "@/api/feedbackReports"
import { track } from "@/lib/analytics"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"

/** unwrap throws the Result error so mutations surface it via onError. */
function unwrap<T>(r: { ok?: T; err?: Error }): T {
  if (r.err) throw r.err
  return r.ok as T
}

/**
 * Send an approved feedback_proposal to the team. The chat
 * file_feedback_for_team tool only drafts the report — this mutation, fired by
 * the approval card's Send button, is what actually files it.
 */
export function useCreateFeedbackReport() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<FeedbackReport, Error, FeedbackReportSpec>(() => ({
    mutationFn: async (spec) =>
      unwrap(await createFeedbackReport(user()!.uid, spec)),
    onSuccess: (report, spec) => {
      const uid = user()?.uid
      if (uid && spec.sourceToolCallId) {
        queryClient.setQueryData(
          ["feedback-report-by-tool-call", spec.sourceToolCallId, uid],
          report
        )
      }
      track("feedback_report", { action: "send", context: report.id })
      toast.success(t(msg("Feedback sent to the Ditto team")))
    },
    onError: (e) => toast.error(e.message || t(msg("Failed to send feedback"))),
  }))
}

/**
 * Self-heal lookup for an in-chat feedback approval card: resolve the report
 * already filed under `key` (the tool-call id stamped on Send), or null when
 * the proposal hasn't been approved yet. Enabled only when a key is present
 * and the card isn't already terminal, so an unsent card fires exactly one
 * lookup on mount.
 */
export function useFeedbackReportByToolCall(
  key: () => string | undefined,
  enabled?: () => boolean
) {
  const { user } = useAuth()
  return useQuery<FeedbackReport | null>(() => {
    const uid = user()?.uid
    const k = key()
    return {
      queryKey: ["feedback-report-by-tool-call", k ?? "", uid],
      queryFn: () => getFeedbackReportByToolCall(uid as string, k as string),
      enabled: !!uid && !!k && (enabled ? enabled() : true),
      // A pre-approval lookup legitimately caches null. Keep it stale so a
      // remounted/reloaded card rechecks the server after the user sends it.
      staleTime: 0,
      refetchOnWindowFocus: false,
      retry: false,
    }
  })
}
