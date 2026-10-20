import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
import {
  addFeedbackAttachmentFile,
  createFeedbackReport,
  deleteFeedbackDraft,
  type FeedbackMessage,
  type FeedbackReport,
  type FeedbackReportSpec,
  type FeedbackSummary,
  getFeedbackReport,
  getFeedbackReportByToolCall,
  getFeedbackSummary,
  listFeedbackMessages,
  listFeedbackReports,
  sendFeedbackFollowUp,
  setFeedbackAttachmentIncluded,
  submitFeedbackDraft,
} from "@/api/feedbackReports"
import { track } from "@/lib/analytics"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"

/** unwrap throws the Result error so mutations surface it via onError. */
function unwrap<T>(r: { ok?: T; err?: Error }): T {
  if (r.err) throw r.err
  return r.ok as T
}

const reportsKey = (uid: string | undefined, status?: string) => [
  "feedback-reports",
  uid ?? "",
  status ?? "all",
]
const reportKey = (uid: string | undefined, id: string) => [
  "feedback-report",
  id,
  uid ?? "",
]
const messagesKey = (uid: string | undefined, id: string) => [
  "feedback-messages",
  id,
  uid ?? "",
]
const summaryKey = (uid: string | undefined) => ["feedback-summary", uid ?? ""]

// Only mounted feedback views observe these queries. Pause polling in a hidden
// browser tab; draft details stay stable while the user edits them.
const FEEDBACK_REFRESH_MS = 60_000

function useInvalidateFeedback() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return (report?: FeedbackReport | null, toolCallId?: string) => {
    const uid = user()?.uid
    void queryClient.invalidateQueries({ queryKey: ["feedback-reports"] })
    void queryClient.invalidateQueries({ queryKey: summaryKey(uid) })
    if (report) {
      queryClient.setQueryData(reportKey(uid, report.id), report)
      if (toolCallId && uid) {
        queryClient.setQueryData(
          ["feedback-report-by-tool-call", toolCallId, uid],
          report
        )
      }
    }
  }
}

/**
 * Send an approved feedback_proposal to the team (legacy direct path for
 * proposals without a draftId). The chat file_feedback_for_team tool only
 * drafts the report — this mutation, fired by the approval card's Send button,
 * is what actually files it.
 */
export function useCreateFeedbackReport() {
  const { user } = useAuth()
  const invalidate = useInvalidateFeedback()
  const t = useT()
  return useMutation<FeedbackReport, Error, FeedbackReportSpec>(() => ({
    mutationFn: async (spec) =>
      unwrap(await createFeedbackReport(user()!.uid, spec)),
    onSuccess: (report, spec) => {
      invalidate(report, spec.sourceToolCallId)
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

/** One report (draft or submitted) with attachments and engineering state. */
export function useFeedbackReport(
  id: () => string | undefined,
  enabled?: () => boolean
) {
  const { user } = useAuth()
  return useQuery<FeedbackReport>(() => {
    const uid = user()?.uid
    const reportId = id()
    return {
      queryKey: reportKey(uid, reportId ?? ""),
      queryFn: () => getFeedbackReport(uid as string, reportId as string),
      enabled: !!uid && !!reportId && (enabled ? enabled() : true),
      staleTime: 5_000,
      refetchInterval: (query) =>
        query.state.data?.status === "draft" ? false : FEEDBACK_REFRESH_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: (query) => query.state.data?.status !== "draft",
      retry: false,
    }
  })
}

/** The user's reports, newest first; status = draft | open | closed | <status>. */
export function useFeedbackReports(status?: () => string | undefined) {
  const { user } = useAuth()
  return useQuery<FeedbackReport[]>(() => {
    const uid = user()?.uid
    const filter = status?.()
    return {
      queryKey: reportsKey(uid, filter),
      queryFn: () => listFeedbackReports(uid as string, filter),
      enabled: !!uid,
      staleTime: 15_000,
      refetchInterval: FEEDBACK_REFRESH_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
    }
  })
}

export function useFeedbackSummary() {
  const { user } = useAuth()
  return useQuery<FeedbackSummary>(() => {
    const uid = user()?.uid
    return {
      queryKey: summaryKey(uid),
      queryFn: () => getFeedbackSummary(uid as string),
      enabled: !!uid,
      staleTime: 15_000,
      refetchInterval: FEEDBACK_REFRESH_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
    }
  })
}

export function useFeedbackMessages(id: () => string | undefined) {
  const { user } = useAuth()
  return useQuery<FeedbackMessage[]>(() => {
    const uid = user()?.uid
    const reportId = id()
    return {
      queryKey: messagesKey(uid, reportId ?? ""),
      queryFn: () => listFeedbackMessages(uid as string, reportId as string),
      enabled: !!uid && !!reportId,
      staleTime: 5_000,
    }
  })
}

/** The approval gate for drafts: Send submits the server-side draft. */
export function useSubmitFeedbackDraft() {
  const { user } = useAuth()
  const invalidate = useInvalidateFeedback()
  const t = useT()
  return useMutation<
    FeedbackReport,
    Error,
    { reportId: string; toolCallId?: string }
  >(() => ({
    mutationFn: ({ reportId }) => submitFeedbackDraft(user()!.uid, reportId),
    onSuccess: (report, vars) => {
      invalidate(report, vars.toolCallId)
      track("feedback_report", { action: "send", context: report.id })
      toast.success(t(msg("Feedback sent to the Ditto team")))
    },
    onError: (e) => toast.error(e.message || t(msg("Failed to send feedback"))),
  }))
}

export function useDeleteFeedbackDraft() {
  const { user } = useAuth()
  const invalidate = useInvalidateFeedback()
  const t = useT()
  return useMutation<void, Error, { reportId: string }>(() => ({
    mutationFn: ({ reportId }) => deleteFeedbackDraft(user()!.uid, reportId),
    onSuccess: (_, vars) => {
      invalidate()
      track("feedback_report", {
        action: "discard_draft",
        context: vars.reportId,
      })
    },
    onError: (e) => toast.error(e.message || t(msg("Failed to discard draft"))),
  }))
}

export function useSetFeedbackAttachmentIncluded() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    void,
    Error,
    { reportId: string; attachmentId: string; included: boolean }
  >(() => ({
    mutationFn: ({ reportId, attachmentId, included }) =>
      setFeedbackAttachmentIncluded(
        user()!.uid,
        reportId,
        attachmentId,
        included
      ),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({
        queryKey: reportKey(user()?.uid, vars.reportId),
      })
    },
    onError: (e) =>
      toast.error(e.message || t(msg("Failed to update attachment"))),
  }))
}

export function useAddFeedbackAttachment() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<unknown, Error, { reportId: string; file: File }>(() => ({
    mutationFn: ({ reportId, file }) =>
      addFeedbackAttachmentFile(user()!.uid, reportId, file),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({
        queryKey: reportKey(user()?.uid, vars.reportId),
      })
      toast.success(t(msg("File attached")))
    },
    onError: (e) => toast.error(e.message || t(msg("Failed to attach file"))),
  }))
}

export function useSendFeedbackFollowUp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    FeedbackMessage,
    Error,
    { reportId: string; body: string }
  >(() => ({
    mutationFn: ({ reportId, body }) =>
      sendFeedbackFollowUp(user()!.uid, reportId, body),
    onSuccess: (_, vars) => {
      const uid = user()?.uid
      void queryClient.invalidateQueries({
        queryKey: messagesKey(uid, vars.reportId),
      })
      void queryClient.invalidateQueries({
        queryKey: reportKey(uid, vars.reportId),
      })
      void queryClient.invalidateQueries({ queryKey: ["feedback-reports"] })
      track("feedback_report", { action: "follow_up", context: vars.reportId })
      toast.success(t(msg("Follow-up sent to the Ditto team")))
    },
    onError: (e) =>
      toast.error(e.message || t(msg("Failed to send follow-up"))),
  }))
}
