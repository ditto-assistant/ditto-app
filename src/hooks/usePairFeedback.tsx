import { useQueryClient } from "@tanstack/solid-query"
import { useMutation } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { toast } from "@/lib/toast"
import {
  deletePairFeedback,
  FeedbackType,
  submitPairFeedback,
} from "@/api/pairFeedback"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { applyPairFeedback } from "@/lib/pairFeedbackCache"

export type FeedbackFlagReason =
  | "inappropriate"
  | "harmful"
  | "offensive"
  | "other"

export interface ReportHandler {
  /** Shown in the report dialog, before the person sends it. */
  note?: string
  /** Resolves true only once the server has stored the report. */
  submit: (reason: FeedbackFlagReason, details?: string) => Promise<boolean>
}

/** The stored form of a report. Reviewers find reports by the [FLAG] prefix. */
export const flagComment = (
  reason: FeedbackFlagReason,
  details?: string
): string => {
  const trimmed = details?.trim()
  return `[FLAG] Reason: ${reason}` + (trimmed ? `\nDetails: ${trimmed}` : "")
}

interface UsePairFeedbackOptions {
  pairId: string
  /** Immutable KG of the source message. Undefined legacy scope fails closed. */
  kgID?: string
  /** Initial feedback type from the conversations endpoint */
  initialFeedbackType?: FeedbackType
  /** Initial feedback comment from the conversations endpoint */
  initialFeedbackComment?: string
  /** Called after successful feedback submission - use to show comment toast */
  onFeedbackSubmitted?: (type: FeedbackType) => void
}

interface UsePairFeedbackResult {
  /** Currently selected feedback type (optimistic) */
  feedbackType: () => FeedbackType | null
  /** Whether a feedback submission is in progress */
  isSubmitting: () => boolean
  /** Submit or update feedback - returns true if successful */
  submitFeedback: (type: FeedbackType, comment?: string) => Promise<boolean>
  /** Add a comment to the current feedback */
  addComment: (comment: string) => Promise<boolean>
  /** Submit a report about inappropriate assistant content */
  submitFlag: (reason: FeedbackFlagReason, details?: string) => Promise<boolean>
  /** Remove feedback */
  removeFeedback: () => Promise<void>
  /** Toggle feedback - if same type, remove; if different, submit */
  toggleFeedback: (type: FeedbackType) => Promise<void>
}

/**
 * Hook to manage feedback for a message pair
 * Initializes from conversation data instead of fetching per-message.
 * Submit/delete mutations call the API, then update the cached conversations.
 */
export function usePairFeedback(
  options: UsePairFeedbackOptions
): UsePairFeedbackResult {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const sourceKG = (): string | null => {
    if (options.kgID === undefined) {
      toast.error(t(msg("This message's workspace could not be verified")))
      return null
    }
    return options.kgID
  }

  // Initialize confirmed type from conversation data (no GET request needed)
  const [confirmedType, setConfirmedType] = createSignal<FeedbackType | null>(
    options.initialFeedbackType ?? null
  )
  const [optimisticType, setOptimisticType] = createSignal<FeedbackType | null>(
    null
  )
  const [isPending, setIsPending] = createSignal(false)

  // The displayed feedback type - use optimistic if pending, otherwise confirmed
  const feedbackType = () => (isPending() ? optimisticType() : confirmedType())

  // Keep the cached chat feeds on what the server just stored.
  const cacheFeedback = (
    uid: string,
    feedback: { type: FeedbackType; comment?: string } | null
  ) => applyPairFeedback(queryClient, uid, options.pairId, feedback)

  // Mutation to submit feedback
  const submitMutation = useMutation(() => ({
    mutationFn: async ({
      type,
      comment,
      kgId,
    }: {
      type: FeedbackType
      comment?: string
      kgId: string
    }) => {
      const result = await submitPairFeedback({
        pairId: options.pairId,
        kgId,
        feedbackType: type,
        comment,
      })
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to submit feedback")
      }
      return result.ok
    },
  }))

  // Mutation to delete feedback
  const deleteMutation = useMutation(() => ({
    mutationFn: async (kgId: string) => {
      const result = await deletePairFeedback({ pairId: options.pairId, kgId })
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to remove feedback")
      }
      return result.ok
    },
  }))

  const submitFeedback = async (
    type: FeedbackType,
    comment?: string
  ): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid) {
      toast.error(t(msg("Please sign in to submit feedback")))
      return false
    }

    const kgID = sourceKG()
    if (kgID === null) return false

    // Set optimistic state
    setOptimisticType(type)
    setIsPending(true)

    flush()
    try {
      const response = await submitMutation.mutate({
        type,
        comment,
        kgId: kgID,
      })
      // On success, confirm the state
      setConfirmedType(type)
      setIsPending(false)
      cacheFeedback(uid, { type, comment })
      track("feedback", {
        action: "create",
        context: response.feedbackType ?? type,
      })
      // Notify parent to show toast (only if no comment was included)
      if (!comment) {
        options.onFeedbackSubmitted?.(type)
      }
      return true
    } catch (error) {
      // On error, rollback
      setOptimisticType(confirmedType())
      setIsPending(false)
      console.error("Failed to submit feedback:", error)
      toast.error(t(msg("Failed to submit feedback")))
      return false
    }
  }

  const addComment = async (comment: string): Promise<boolean> => {
    const currentType = confirmedType()
    const uid = user()?.uid
    if (!currentType || !uid) return false
    const kgID = sourceKG()
    if (kgID === null) return false

    try {
      await submitMutation.mutate({
        type: currentType,
        comment,
        kgId: kgID,
      })
      cacheFeedback(uid, { type: currentType, comment })
      track("feedback", { action: "update", context: "comment" })
      return true
    } catch (error) {
      console.error("Failed to add comment:", error)
      toast.error(t(msg("Failed to add comment")))
      return false
    }
  }

  const submitFlag = async (
    reason: FeedbackFlagReason,
    details?: string
  ): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid) {
      toast.error(t(msg("Please sign in to submit feedback")))
      return false
    }
    const kgID = sourceKG()
    if (kgID === null) return false

    const previousType = confirmedType()
    const reportComment = flagComment(reason, details)

    setOptimisticType("dislike")
    setIsPending(true)

    flush()
    try {
      await submitMutation.mutate({
        type: "dislike",
        comment: reportComment,
        kgId: kgID,
      })
      setConfirmedType("dislike")
      setIsPending(false)
      cacheFeedback(uid, { type: "dislike", comment: reportComment })
      track("feedback", { action: "flag", context: reason })
      return true
    } catch (error) {
      setOptimisticType(previousType)
      setIsPending(false)
      console.error("Failed to submit report:", error)
      toast.error(t(msg("Failed to submit report")))
      return false
    }
  }

  const removeFeedback = async (): Promise<void> => {
    const uid = user()?.uid
    if (!uid) return
    const kgID = sourceKG()
    if (kgID === null) return

    const previousType = confirmedType()

    // Set optimistic state
    setOptimisticType(null)
    setIsPending(true)

    flush()
    try {
      await deleteMutation.mutate(kgID)
      // On success, confirm the state
      setConfirmedType(null)
      setIsPending(false)
      cacheFeedback(uid, null)
      track("feedback", { action: "delete" })
    } catch (error) {
      // On error, rollback
      setOptimisticType(previousType)
      setIsPending(false)
      console.error("Failed to remove feedback:", error)
      toast.error(t(msg("Failed to remove feedback")))
    }
  }

  const toggleFeedback = async (type: FeedbackType): Promise<void> => {
    if (!user()?.uid) {
      toast.error(t(msg("Please sign in to submit feedback")))
      return
    }

    // If clicking the same type that's already selected, remove it
    if (confirmedType() === type) {
      await removeFeedback()
    } else {
      // Otherwise, set or update to the new type
      await submitFeedback(type)
    }
  }

  return {
    feedbackType,
    isSubmitting: isPending,
    submitFeedback,
    addComment,
    submitFlag,
    removeFeedback,
    toggleFeedback,
  }
}
