import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { FeedbackType, submitPairFeedback } from "@/api/pairFeedback"
import { useAuth } from "@/hooks/useAuth"
import { track } from "@/lib/analytics"
import FeedbackCommentDialog from "./FeedbackCommentDialog"

const [open, setOpen] = createSignal(false)
const [pairId, setPairId] = createSignal<string | null>(null)
const [feedbackType, setFeedbackType] = createSignal<FeedbackType | null>(null)

export function openFeedbackCommentDialog(
  targetPairId: string,
  type: FeedbackType
) {
  setPairId(targetPairId)
  setFeedbackType(type)
  requestAnimationFrame(() => setOpen(true))
}

function closeFeedbackCommentDialog() {
  setOpen(false)
  setPairId(null)
  setFeedbackType(null)
}

const FeedbackCommentModalHost = () => {
  const { user } = useAuth()

  const handleSubmit = async (comment: string) => {
    const currentPairId = pairId()
    const currentFeedbackType = feedbackType()

    if (!currentPairId || !currentFeedbackType) {
      toast.error("Failed to add comment")
      return
    }

    if (!user()?.uid) {
      toast.error("Please sign in to submit feedback")
      return
    }

    const result = await submitPairFeedback({
      pairId: currentPairId,
      feedbackType: currentFeedbackType,
      comment,
    })

    if (result.err || !result.ok) {
      toast.error("Failed to add comment")
      return
    }

    track("feedback", { action: "update", context: "comment" })
    closeFeedbackCommentDialog()
    toast.success("Comment added!")
  }

  return (
    <FeedbackCommentDialog
      open={open()}
      feedbackType={feedbackType()}
      onSubmit={handleSubmit}
      onClose={closeFeedbackCommentDialog}
    />
  )
}

export default FeedbackCommentModalHost
