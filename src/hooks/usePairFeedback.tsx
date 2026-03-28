import { useMutation } from "@tanstack/solid-query"
import { Accessor, batch, createEffect, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import {
  deletePairFeedback,
  FeedbackResponse,
  FeedbackResponseSchema,
  FeedbackType,
  submitPairFeedback,
} from "@/api/pairFeedback"
import { useAuth } from "@/hooks/useAuth"
import { track } from "@/lib/analytics"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Fetch existing feedback for a pair, enabled only when the message is visible.
 * Uses IntersectionObserver-driven `isVisible` to avoid fetching for off-screen messages.
 */
function usePairFeedbackQuery(pairId: string, isVisible: Accessor<boolean>) {
  return useDittoQuery<typeof FeedbackResponseSchema, FeedbackResponse | null>({
    queryKey: ["pairFeedback", pairId],
    url: (userId) => `/api/v4/users/${userId}/pairs/${pairId}/feedback`,
    schema: FeedbackResponseSchema,
    enabled: () => isVisible(),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    fallback: null,
  })
}

interface UsePairFeedbackOptions {
  pairId: string
  /** Signal from IntersectionObserver — enables GET when message is visible */
  isVisible?: Accessor<boolean>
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
  /** Remove feedback */
  removeFeedback: () => Promise<void>
  /** Toggle feedback - if same type, remove; if different, submit */
  toggleFeedback: (type: FeedbackType) => Promise<void>
}

/**
 * Hook to manage feedback for a message pair
 * New UX: Submit immediately on click, then optionally add comment via toast
 */
export function usePairFeedback(
  options: UsePairFeedbackOptions
): UsePairFeedbackResult {
  const { user } = useAuth()

  // Fetch existing feedback from server when message scrolls into view
  const feedbackQuery = usePairFeedbackQuery(
    options.pairId,
    options.isVisible ?? (() => true)
  )

  // Track both the confirmed and optimistic state separately to prevent flickering
  const [confirmedType, setConfirmedType] = createSignal<FeedbackType | null>(
    null
  )
  const [optimisticType, setOptimisticType] = createSignal<FeedbackType | null>(
    null
  )
  const [isPending, setIsPending] = createSignal(false)

  // Seed confirmedType from server data when query resolves
  createEffect(() => {
    if (feedbackQuery.isLoading) return
    const data = feedbackQuery.data
    if (data?.feedbackType) {
      setConfirmedType(data.feedbackType as FeedbackType)
    }
  })

  // The displayed feedback type - use optimistic if pending, otherwise confirmed
  const feedbackType = () => (isPending() ? optimisticType() : confirmedType())

  // Mutation to submit feedback
  const submitMutation = useMutation(() => ({
    mutationFn: async ({
      type,
      comment,
    }: {
      type: FeedbackType
      comment?: string
    }) => {
      const result = await submitPairFeedback({
        pairId: options.pairId,
        feedbackType: type,
        comment,
      })
      if (result.err || !result.ok) {
        throw new Error(result.err ?? "Failed to submit feedback")
      }
      return result.ok
    },
  }))

  // Mutation to delete feedback
  const deleteMutation = useMutation(() => ({
    mutationFn: async () => {
      const result = await deletePairFeedback({ pairId: options.pairId })
      if (result.err || !result.ok) {
        throw new Error(result.err ?? "Failed to remove feedback")
      }
      return result.ok
    },
  }))

  const submitFeedback = async (
    type: FeedbackType,
    comment?: string
  ): Promise<boolean> => {
    if (!user()?.uid) {
      toast.error("Please sign in to submit feedback")
      return false
    }

    // Set optimistic state
    batch(() => {
      setOptimisticType(type)
      setIsPending(true)
    })

    try {
      const response = await submitMutation.mutateAsync({ type, comment })
      // On success, confirm the state
      batch(() => {
        setConfirmedType(type)
        setIsPending(false)
      })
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
      toast.error("Failed to submit feedback")
      return false
    }
  }

  const addComment = async (comment: string): Promise<boolean> => {
    const currentType = confirmedType()
    if (!currentType || !user()?.uid) return false

    try {
      await submitMutation.mutateAsync({ type: currentType, comment })
      track("feedback", { action: "update", context: "comment" })
      return true
    } catch (error) {
      console.error("Failed to add comment:", error)
      toast.error("Failed to add comment")
      return false
    }
  }

  const removeFeedback = async (): Promise<void> => {
    if (!user()?.uid) return

    const previousType = confirmedType()

    // Set optimistic state
    batch(() => {
      setOptimisticType(null)
      setIsPending(true)
    })

    try {
      await deleteMutation.mutateAsync()
      // On success, confirm the state
      batch(() => {
        setConfirmedType(null)
        setIsPending(false)
      })
      track("feedback", { action: "delete" })
    } catch (error) {
      // On error, rollback
      batch(() => {
        setOptimisticType(previousType)
        setIsPending(false)
      })
      console.error("Failed to remove feedback:", error)
      toast.error("Failed to remove feedback")
    }
  }

  const toggleFeedback = async (type: FeedbackType): Promise<void> => {
    if (!user()?.uid) {
      toast.error("Please sign in to submit feedback")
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
    removeFeedback,
    toggleFeedback,
  }
}
