import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { FeedbackType, submitPairFeedback } from "@/api/pairFeedback"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import FeedbackCommentDialog from "./FeedbackCommentDialog"

const [open, setOpen] = createSignal(false)
const [pairId, setPairId] = createSignal<string | null>(null)
const [feedbackType, setFeedbackType] = createSignal<FeedbackType | null>(null)
const [kgId, setKgId] = createSignal<string | null>(null)

export function openFeedbackCommentDialog(
  targetPairId: string,
  type: FeedbackType,
  targetKgId: string
) {
  setPairId(targetPairId)
  setFeedbackType(type)
  setKgId(targetKgId)
  requestAnimationFrame(() => setOpen(true))
}

function closeFeedbackCommentDialog() {
  setOpen(false)
  setPairId(null)
  setFeedbackType(null)
  setKgId(null)
}

const FeedbackCommentModalHost = () => {
  const t = useT()
  const { user } = useAuth()

  const handleSubmit = async (comment: string) => {
    const currentPairId = pairId()
    const currentFeedbackType = feedbackType()
    const currentKgId = kgId()

    if (!currentPairId || !currentFeedbackType || currentKgId === null) {
      toast.error(t(msg("Failed to add comment")))
      return
    }

    if (!user()?.uid) {
      toast.error(t(msg("Please sign in to submit feedback")))
      return
    }

    const result = await submitPairFeedback({
      pairId: currentPairId,
      kgId: currentKgId,
      feedbackType: currentFeedbackType,
      comment,
    })

    if (result.err || !result.ok) {
      toast.error(t(msg("Failed to add comment")))
      return
    }

    track("feedback", { action: "update", context: "comment" })
    closeFeedbackCommentDialog()
    toast.success(t(msg("Comment added!")))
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
