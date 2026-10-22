import { ThumbsDown, ThumbsUp } from "@/components/v2/V2AppIcons"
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
import { msg, T, useT } from "@/i18n"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"

interface FeedbackCommentDialogProps {
  open: boolean
  feedbackType: FeedbackType | null
  onSubmit: (comment: string) => Promise<void>
  onClose: () => void
}

/**
 * Simplified dialog for adding a comment to already-submitted feedback
 * This is shown after user clicks "Add comment" in the success toast
 */
const FeedbackCommentDialog: Component<FeedbackCommentDialogProps> = (
  props
) => {
  const t = useT()
  const { isMobile, isMac } = getPlatformInfo()
  const [comment, setComment] = createSignal("")
  const [isSubmitting, setIsSubmitting] = createSignal(false)

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!isMobile && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault()
      e.stopPropagation()
      handleSubmit()
    }
  }

  const handleSubmit = async () => {
    if (!comment().trim()) return
    setIsSubmitting(true)
    try {
      await props.onSubmit(comment())
      setComment("")
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      props.onClose()
      setComment("")
    }
  }

  const isLike = () => props.feedbackType === "like"

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <DialogContent class="v2-message-dialog max-w-sm sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Show
              when={isLike()}
              fallback={<ThumbsDown class="h-5 w-5 text-red-500" />}
            >
              <ThumbsUp class="h-5 w-5 text-green-500" />
            </Show>
            <T>Add a comment</T>
          </DialogTitle>
          <DialogDescription>
            {isLike() ? (
              <T>Tell us more about why you liked this response.</T>
            ) : (
              <T>Tell us more about why you didn't like this response.</T>
            )}
          </DialogDescription>
        </DialogHeader>

        <div class="py-2">
          <textarea
            class={cn(
              "w-full min-h-[100px] rounded-md border bg-background px-3 py-2 text-sm",
              "placeholder:text-muted-foreground focus:outline-none focus:ring-2",
              "focus:ring-ring focus:ring-offset-2 disabled:opacity-50",
              "resize-none"
            )}
            placeholder={
              isLike()
                ? t(msg("What made this response helpful?"))
                : t(msg("How could this response be improved?"))
            }
            value={comment()}
            onInput={(e) => setComment(e.currentTarget.value)}
            onKeyDown={handleKeyDown}
            disabled={isSubmitting()}
            autofocus
          />
        </div>

        <DialogFooter class="flex-row gap-2 sm:flex-row">
          <Button
            variant="outline"
            onClick={() => props.onClose()}
            disabled={isSubmitting()}
            class="flex-1"
          >
            <T>Skip</T>
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting() || !comment().trim()}
            class={cn(
              "flex-1",
              isLike()
                ? "bg-green-600 hover:bg-green-700"
                : "bg-red-600 hover:bg-red-700"
            )}
          >
            {isSubmitting() ? (
              <T>Saving...</T>
            ) : (
              <>
                <T>Save comment</T>
                {!isMobile ? ` (${isMac ? "⌘" : "Ctrl"}+↵)` : ""}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default FeedbackCommentDialog
