import { useMutation } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import {
  deletePairFeedback,
  FeedbackResponse,
  FeedbackType,
  submitPairFeedback,
} from "@/api/pairFeedback"
import { useAuth } from "@/hooks/useAuth"
import { trackAction } from "@/lib/analytics"

interface UsePairFeedbackOptions {
  pairId: string
  /** Called after successful feedback submission */
  onSuccess?: (feedback: FeedbackResponse) => void
}

interface UsePairFeedbackResult {
  /** Currently selected feedback type (optimistic) */
  feedbackType: () => FeedbackType | null
  /** Whether a feedback submission is in progress */
  isSubmitting: boolean
  /** Submit or update feedback */
  submitFeedback: (type: FeedbackType, comment?: string) => Promise<void>
  /** Remove feedback */
  removeFeedback: () => Promise<void>
  /** Toggle feedback - if same type, remove; if different, update */
  toggleFeedback: (type: FeedbackType, comment?: string) => Promise<void>
}

/**
 * Hook to manage feedback for a message pair
 *
 * @example
 * ```tsx
 * const { feedbackType, toggleFeedback, isSubmitting } = usePairFeedback({ pairId })
 *
 * <Button
 *   onClick={() => toggleFeedback("like")}
 *   disabled={isSubmitting}
 *   class={feedbackType() === "like" ? "text-green-500" : ""}
 * >
 *   <ThumbsUp />
 * </Button>
 * ```
 */
export function usePairFeedback(
  options: UsePairFeedbackOptions
): UsePairFeedbackResult {
  const { user } = useAuth()
  const [localFeedbackType, setLocalFeedbackType] =
    createSignal<FeedbackType | null>(null)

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
    onMutate: async ({ type }) => {
      // Optimistic update
      setLocalFeedbackType(type)
    },
    onSuccess: (response) => {
      trackAction("submit_feedback", { type: response.feedbackType })
      options.onSuccess?.(response)
    },
    onError: (error, variables) => {
      // Rollback optimistic update
      setLocalFeedbackType(null)
      console.error("Failed to submit feedback:", error)
      toast.error("Failed to submit feedback")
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
    onMutate: async () => {
      // Optimistic update
      const previousType = localFeedbackType()
      setLocalFeedbackType(null)
      return { previousType }
    },
    onSuccess: () => {
      trackAction("remove_feedback")
    },
    onError: (error, _, context) => {
      // Rollback optimistic update
      if (context?.previousType) {
        setLocalFeedbackType(context.previousType)
      }
      console.error("Failed to remove feedback:", error)
      toast.error("Failed to remove feedback")
    },
  }))

  const submitFeedback = async (
    type: FeedbackType,
    comment?: string
  ): Promise<void> => {
    if (!user()?.uid) {
      toast.error("Please sign in to submit feedback")
      return
    }
    await submitMutation.mutateAsync({ type, comment })
  }

  const removeFeedback = async (): Promise<void> => {
    if (!user()?.uid) return
    await deleteMutation.mutateAsync()
  }

  const toggleFeedback = async (
    type: FeedbackType,
    comment?: string
  ): Promise<void> => {
    if (!user()?.uid) {
      toast.error("Please sign in to submit feedback")
      return
    }

    // If clicking the same type that's already selected, remove it
    if (localFeedbackType() === type) {
      await removeFeedback()
    } else {
      // Otherwise, set or update to the new type
      await submitFeedback(type, comment)
    }
  }

  return {
    feedbackType: localFeedbackType,
    get isSubmitting() {
      return submitMutation.isPending || deleteMutation.isPending
    },
    submitFeedback,
    removeFeedback,
    toggleFeedback,
  }
}
