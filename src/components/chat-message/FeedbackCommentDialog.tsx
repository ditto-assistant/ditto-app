import { ThumbsDown, ThumbsUp } from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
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
  const { isMobile, isMac } = getPlatformInfo()
  const [comment, setComment] = createSignal("")
  const [isSubmitting, setIsSubmitting] = createSignal(false)
  const [ignoreAutoClose, setIgnoreAutoClose] = createSignal(false)

  createEffect(() => {
    if (!props.open) return
    setIgnoreAutoClose(true)
    const timer = setTimeout(() => setIgnoreAutoClose(false), 250)
    onCleanup(() => clearTimeout(timer))
  })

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
      if (ignoreAutoClose()) return
      props.onClose()
      setComment("")
    }
  }

  const isLike = () => props.feedbackType === "like"

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <DialogContent class="max-w-sm sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Show
              when={isLike()}
              fallback={<ThumbsDown class="h-5 w-5 text-red-500" />}
            >
              <ThumbsUp class="h-5 w-5 text-green-500" />
            </Show>
            Add a comment
          </DialogTitle>
          <DialogDescription>
            Tell us more about why you {isLike() ? "liked" : "didn't like"} this
            response.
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
                ? "What made this response helpful?"
                : "How could this response be improved?"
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
            Skip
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
            {isSubmitting()
              ? "Saving..."
              : `Save comment${!isMobile ? ` (${isMac ? "⌘" : "Ctrl"}+↵)` : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default FeedbackCommentDialog
