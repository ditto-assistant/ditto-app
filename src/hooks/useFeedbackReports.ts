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
import { setChatCardStatus } from "@/api/recipes"
import { track } from "@/lib/analytics"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { getErrorStatus, isTerminalPollError } from "@/types/errors"

const isFeedbackReportNotFound = (error: unknown): boolean =>
  getErrorStatus(error) === 404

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
      track("feedback_report", { action: "send" })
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

/** One report (draft or submitted) with attachments and engineering state, or null when 404. */
export function useFeedbackReport(
  id: () => string | undefined,
  enabled?: () => boolean
) {
  const { user } = useAuth()
  return useQuery<FeedbackReport | null>(() => {
    const uid = user()?.uid
    const reportId = id()
    return {
      queryKey: reportKey(uid, reportId ?? ""),
      queryFn: async () => {
        try {
          return await getFeedbackReport(uid as string, reportId as string)
        } catch (error) {
          if (isFeedbackReportNotFound(error)) return null
          throw error
        }
      },
      enabled: !!uid && !!reportId && (enabled ? enabled() : true),
      staleTime: (query) => (query.state.data === null ? Infinity : 5_000),
      refetchInterval: (query) =>
        query.state.data === null || query.state.data?.status === "draft"
          ? false
          : FEEDBACK_REFRESH_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: (query) =>
        query.state.data !== null && query.state.data?.status !== "draft",
      refetchOnReconnect: (query) =>
        query.state.data !== null && query.state.data?.status !== "draft",
      refetchOnMount: (query) => query.state.data !== null,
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
      refetchInterval: (query) =>
        isTerminalPollError(query.state.error) ? false : FEEDBACK_REFRESH_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: (query) => !isTerminalPollError(query.state.error),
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
      refetchInterval: (query) =>
        isTerminalPollError(query.state.error) ? false : FEEDBACK_REFRESH_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: (query) => !isTerminalPollError(query.state.error),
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
      retry: (failureCount, error) =>
        !isFeedbackReportNotFound(error) && failureCount < 3,
      refetchOnWindowFocus: (query) =>
        !isFeedbackReportNotFound(query.state.error),
      refetchOnReconnect: (query) =>
        !isFeedbackReportNotFound(query.state.error),
      refetchOnMount: (query) => !isFeedbackReportNotFound(query.state.error),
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
      track("feedback_report", { action: "send" })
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
    onSuccess: () => {
      invalidate()
      track("feedback_report", { action: "discard_draft" })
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

/** A follow-up card's decision this session: sent ("applied") or dismissed. */
export type FeedbackFollowUpCardDecision = "applied" | "dismissed"

const followUpCardKey = (uid: string | undefined, toolCallId: string) => [
  "feedback-followup-card",
  toolCallId,
  uid ?? "",
]

/**
 * The decision made on a follow-up card earlier in this session. The stored
 * card (its tool result) carries the decision after a reload, but the chat
 * history already in memory does not, so a card that remounts reads it here.
 * Never fetches: it is only written by the send and dismiss below.
 */
export function useFeedbackFollowUpCardDecision(
  toolCallId: () => string | undefined
) {
  const { user } = useAuth()
  return useQuery<FeedbackFollowUpCardDecision | null>(() => ({
    queryKey: followUpCardKey(user()?.uid, toolCallId() ?? ""),
    queryFn: () => null,
    // Always has data, so reading it never suspends the card (a pending
    // query's .data holds every later update back under Solid 2).
    initialData: null,
    enabled: false,
    staleTime: Infinity,
  }))
}

/**
 * Dismiss a follow-up card: remembered for this session, and recorded on the
 * stored card so a reload or another device shows it dismissed too.
 */
export function useDismissFeedbackFollowUp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (toolCallId: string | undefined) => {
    const uid = user()?.uid
    if (!uid || !toolCallId) return
    const key = followUpCardKey(uid, toolCallId)
    if (queryClient.getQueryData(key) === "applied") return
    queryClient.setQueryData(key, "dismissed")
    const res = await setChatCardStatus(uid, toolCallId, {
      status: "dismissed",
    })
    if (res.err)
      console.warn("could not record feedback follow-up dismissal", res.err)
  }
}

export function useSendFeedbackFollowUp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation<
    FeedbackMessage,
    Error,
    { reportId: string; body: string; sourceToolCallId?: string }
  >(() => ({
    mutationFn: ({ reportId, body, sourceToolCallId }) =>
      sendFeedbackFollowUp(user()!.uid, reportId, body, sourceToolCallId),
    onSuccess: (_, vars) => {
      const uid = user()?.uid
      if (vars.sourceToolCallId) {
        queryClient.setQueryData(
          followUpCardKey(uid, vars.sourceToolCallId),
          "applied"
        )
      }
      void queryClient.invalidateQueries({
        queryKey: messagesKey(uid, vars.reportId),
      })
      void queryClient.invalidateQueries({
        queryKey: reportKey(uid, vars.reportId),
      })
      void queryClient.invalidateQueries({ queryKey: ["feedback-reports"] })
      track("feedback_report", { action: "follow_up" })
      toast.success(t(msg("Follow-up sent to the Ditto team")))
    },
    onError: (e) =>
      toast.error(e.message || t(msg("Failed to send follow-up"))),
  }))
}
