import { Check, Copy, Network, ThumbsDown, ThumbsUp, Trash } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { FeedbackType } from "@/api/pairFeedback"
import { Button } from "@/components/ui/button"
import { usePairFeedback } from "@/hooks/usePairFeedback"
import { trackAction } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import ReadAloudButton from "../ReadAloudButton"
import FeedbackDialog from "./FeedbackDialog"

interface MessageActionsProps {
  isUser: boolean
  pairID: string
  hideActions: {
    delete?: boolean
    memories?: boolean
    feedback?: boolean
  }
  isOptimistic?: boolean
  onCopy: () => Promise<boolean>
  onDelete: () => void
  onShowMemories: () => void
}

const MessageActions: Component<MessageActionsProps> = (props) => {
  const [copied, setCopied] = createSignal(false)
  const [feedbackDialogOpen, setFeedbackDialogOpen] = createSignal(false)
  const [pendingFeedbackType, setPendingFeedbackType] =
    createSignal<FeedbackType | null>(null)
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  // Only use feedback hook for non-user messages
  const feedback = usePairFeedback({ pairId: props.pairID })

  const handleCopy = async () => {
    triggerLightHaptic()
    trackAction("copy_message")
    const success = await props.onCopy()
    if (success) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const handleFeedbackClick = (type: FeedbackType) => {
    triggerLightHaptic()
    // If already has this feedback type, toggle it off directly
    if (feedback.feedbackType() === type) {
      feedback.removeFeedback()
    } else {
      // Open dialog to allow adding a comment
      setPendingFeedbackType(type)
      setFeedbackDialogOpen(true)
    }
  }

  const handleFeedbackSubmit = async (comment?: string) => {
    const type = pendingFeedbackType()
    if (!type) return
    await feedback.submitFeedback(type, comment)
    setFeedbackDialogOpen(false)
    setPendingFeedbackType(null)
  }

  const handleFeedbackDialogClose = () => {
    setFeedbackDialogOpen(false)
    setPendingFeedbackType(null)
  }

  return (
    <div class={cn("flex flex-col gap-2 w-full", props.isUser && "items-end")}>
      <div
        class={cn(
          "flex items-center gap-1.5",
          props.isUser && "flex-row-reverse"
        )}
      >
        {/* Read Aloud button - disabled when optimistic */}
        <ReadAloudButton
          pairID={props.pairID}
          target={props.isUser ? "prompt" : "response"}
          size="md"
          variant="ghost"
          class="h-8 w-8"
          disabled={props.isOptimistic}
        />

        {/* Copy button - always enabled, even when optimistic */}
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8 text-foreground/70 hover:bg-background/20"
          onClick={handleCopy}
          aria-label={copied() ? "Copied!" : "Copy message"}
        >
          <Show when={copied()} fallback={<Copy class="h-5 w-5" />}>
            <Check class="h-5 w-5 text-green-500" />
          </Show>
        </Button>

        {/* Feedback buttons - only for assistant messages, hidden when optimistic */}
        <Show when={!props.isUser && !props.hideActions.feedback}>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-8 w-8 text-foreground/70 hover:bg-background/20 hover:text-green-500",
              feedback.feedbackType() === "like" && "text-green-500",
              props.isOptimistic && "opacity-40 pointer-events-none"
            )}
            onClick={() => handleFeedbackClick("like")}
            disabled={props.isOptimistic || feedback.isSubmitting}
            aria-label={
              feedback.feedbackType() === "like"
                ? "Remove like"
                : "Like response"
            }
          >
            <ThumbsUp
              class={cn(
                "h-5 w-5",
                feedback.feedbackType() === "like" && "fill-current"
              )}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-8 w-8 text-foreground/70 hover:bg-background/20 hover:text-red-500",
              feedback.feedbackType() === "dislike" && "text-red-500",
              props.isOptimistic && "opacity-40 pointer-events-none"
            )}
            onClick={() => handleFeedbackClick("dislike")}
            disabled={props.isOptimistic || feedback.isSubmitting}
            aria-label={
              feedback.feedbackType() === "dislike"
                ? "Remove dislike"
                : "Dislike response"
            }
          >
            <ThumbsDown
              class={cn(
                "h-5 w-5",
                feedback.feedbackType() === "dislike" && "fill-current"
              )}
            />
          </Button>
        </Show>

        {/* Memories button - invisible when hidden, disabled when optimistic */}
        <Button
          variant="ghost"
          size="icon"
          class={cn(
            "h-8 w-8 text-foreground/70 hover:bg-background/20",
            props.hideActions.memories && "invisible",
            props.isOptimistic && "opacity-40 pointer-events-none"
          )}
          onClick={() => {
            triggerLightHaptic()
            trackAction("show_memory_graph")
            props.onShowMemories()
          }}
          disabled={props.hideActions.memories || props.isOptimistic}
          aria-label="Show memory graph"
        >
          <Network class="h-5 w-5" />
        </Button>

        {/* Delete button - invisible when hidden, disabled when optimistic */}
        <Button
          variant="ghost"
          size="icon"
          class={cn(
            "h-8 w-8 text-foreground/70 hover:bg-background/20 hover:text-destructive",
            props.hideActions.delete && "invisible",
            props.isOptimistic && "opacity-40 pointer-events-none"
          )}
          onClick={() => {
            triggerLightHaptic()
            trackAction("delete_message")
            props.onDelete()
          }}
          disabled={props.hideActions.delete || props.isOptimistic}
          aria-label="Delete message"
        >
          <Trash class="h-5 w-5" />
        </Button>
      </div>

      {/* Feedback dialog for adding optional comment */}
      <FeedbackDialog
        open={feedbackDialogOpen()}
        feedbackType={pendingFeedbackType()}
        onSubmit={handleFeedbackSubmit}
        onClose={handleFeedbackDialogClose}
      />
    </div>
  )
}

export default MessageActions
