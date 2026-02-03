import { ThumbsDown, ThumbsUp } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { FeedbackType } from "@/api/pairFeedback"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

interface FeedbackDialogProps {
  open: boolean
  feedbackType: FeedbackType | null
  onSubmit: (comment?: string) => Promise<void>
  onClose: () => void
}

const FeedbackDialog: Component<FeedbackDialogProps> = (props) => {
  const [comment, setComment] = createSignal("")
  const [isSubmitting, setIsSubmitting] = createSignal(false)

  const handleSubmit = async (withComment: boolean) => {
    setIsSubmitting(true)
    try {
      await props.onSubmit(withComment ? comment() : undefined)
      setComment("")
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleQuickSubmit = () => handleSubmit(false)
  const handleSubmitWithComment = () => handleSubmit(true)

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      props.onClose()
      setComment("")
    }
  }

  const isLike = () => props.feedbackType === "like"

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <DialogContent class="max-w-sm">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Show
              when={isLike()}
              fallback={<ThumbsDown class="h-5 w-5 text-red-500" />}
            >
              <ThumbsUp class="h-5 w-5 text-green-500" />
            </Show>
            {isLike() ? "Like this response?" : "Dislike this response?"}
          </DialogTitle>
          <DialogDescription>
            Your feedback helps improve Ditto. Add an optional comment to
            explain why.
          </DialogDescription>
        </DialogHeader>

        <div class="py-2">
          <textarea
            class={cn(
              "w-full min-h-[80px] rounded-md border bg-background px-3 py-2 text-sm",
              "placeholder:text-muted-foreground focus:outline-none focus:ring-2",
              "focus:ring-ring focus:ring-offset-2 disabled:opacity-50",
              "resize-none"
            )}
            placeholder="What did you like/dislike about this response? (optional)"
            value={comment()}
            onInput={(e) => setComment(e.currentTarget.value)}
            disabled={isSubmitting()}
          />
        </div>

        <DialogFooter class="flex-row gap-2">
          <Button
            variant="outline"
            onClick={handleQuickSubmit}
            disabled={isSubmitting()}
            class="flex-1"
          >
            {isSubmitting() ? "Submitting..." : "Submit without comment"}
          </Button>
          <Button
            onClick={handleSubmitWithComment}
            disabled={isSubmitting() || !comment().trim()}
            class={cn(
              "flex-1",
              isLike()
                ? "bg-green-600 hover:bg-green-700"
                : "bg-red-600 hover:bg-red-700"
            )}
          >
            {isSubmitting() ? "Submitting..." : "Submit with comment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default FeedbackDialog
