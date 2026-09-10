import { useQueryClient } from "@tanstack/solid-query"
import { useMutation } from "@tanstack/solid-query"
import { batch, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import {
  deletePairFeedback,
  FeedbackType,
  submitPairFeedback,
} from "@/api/pairFeedback"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"

export type FeedbackFlagReason =
  | "inappropriate"
  | "harmful"
  | "offensive"
  | "other"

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
 * Submit/delete mutations still call the API and invalidate conversations cache.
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

  // Invalidate conversations cache so feedback data stays fresh
  const invalidateConversations = () => {
    queryClient.invalidateQueries({ queryKey: ["conversations"] })
  }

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
    if (!user()?.uid) {
      toast.error(t(msg("Please sign in to submit feedback")))
      return false
    }

    const kgID = sourceKG()
    if (kgID === null) return false

    // Set optimistic state
    batch(() => {
      setOptimisticType(type)
      setIsPending(true)
    })

    try {
      const response = await submitMutation.mutateAsync({
        type,
        comment,
        kgId: kgID,
      })
      // On success, confirm the state
      batch(() => {
        setConfirmedType(type)
        setIsPending(false)
      })
      invalidateConversations()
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
      batch(() => {
        setOptimisticType(confirmedType())
        setIsPending(false)
      })
      console.error("Failed to submit feedback:", error)
      toast.error(t(msg("Failed to submit feedback")))
      return false
    }
  }

  const addComment = async (comment: string): Promise<boolean> => {
    const currentType = confirmedType()
    if (!currentType || !user()?.uid) return false
    const kgID = sourceKG()
    if (kgID === null) return false

    try {
      await submitMutation.mutateAsync({
        type: currentType,
        comment,
        kgId: kgID,
      })
      invalidateConversations()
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
    if (!user()?.uid) {
      toast.error(t(msg("Please sign in to submit feedback")))
      return false
    }
    const kgID = sourceKG()
    if (kgID === null) return false

    const previousType = confirmedType()
    const normalizedDetails = details?.trim()
    const reportComment =
      `[FLAG] Reason: ${reason}` +
      (normalizedDetails ? `\nDetails: ${normalizedDetails}` : "")

    batch(() => {
      setOptimisticType("dislike")
      setIsPending(true)
    })

    try {
      await submitMutation.mutateAsync({
        type: "dislike",
        comment: reportComment,
        kgId: kgID,
      })
      batch(() => {
        setConfirmedType("dislike")
        setIsPending(false)
      })
      invalidateConversations()
      track("feedback", { action: "flag", context: reason })
      return true
    } catch (error) {
      batch(() => {
        setOptimisticType(previousType)
        setIsPending(false)
      })
      console.error("Failed to submit report:", error)
      toast.error(t(msg("Failed to submit report")))
      return false
    }
  }

  const removeFeedback = async (): Promise<void> => {
    if (!user()?.uid) return
    const kgID = sourceKG()
    if (kgID === null) return

    const previousType = confirmedType()

    // Set optimistic state
    batch(() => {
      setOptimisticType(null)
      setIsPending(true)
    })

    try {
      await deleteMutation.mutateAsync(kgID)
      // On success, confirm the state
      batch(() => {
        setConfirmedType(null)
        setIsPending(false)
      })
      invalidateConversations()
      track("feedback", { action: "delete" })
    } catch (error) {
      // On error, rollback
      batch(() => {
        setOptimisticType(previousType)
        setIsPending(false)
      })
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
