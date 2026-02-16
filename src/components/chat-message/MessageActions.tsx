import {
  Bookmark,
  BookmarkCheck,
  Check,
  Copy,
  MessageSquarePlus,
  Network,
  ThumbsDown,
  ThumbsUp,
  Trash,
} from "lucide-solid"
import { Accessor, Component, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import { FeedbackType } from "@/api/pairFeedback"
import { Button } from "@/components/ui/button"
import {
  useBookmarks,
  useCreateBookmark,
  useDefaultCollection,
  useDeleteBookmark,
} from "@/hooks/useBookmarks"
import { ModalId, useModal } from "@/hooks/useModal"
import { usePairFeedback } from "@/hooks/usePairFeedback"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import ReadAloudButton from "../ReadAloudButton"
import FeedbackCommentDialog from "./FeedbackCommentDialog"

interface MessageActionsProps {
  isUser: boolean
  pairID: string
  hideActions: {
    delete?: boolean
    memories?: boolean
    feedback?: boolean
  }
  isOptimistic?: boolean
  isVisible?: Accessor<boolean>
  onCopy: () => Promise<boolean>
  onDelete: () => void
  onShowMemories: () => void
}

const MessageActions: Component<MessageActionsProps> = (props) => {
  const [copied, setCopied] = createSignal(false)
  const [commentDialogOpen, setCommentDialogOpen] = createSignal(false)
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  // Show toast with option to add comment after feedback is submitted
  const showFeedbackToast = (type: FeedbackType) => {
    const isLike = type === "like"
    toast.success(
      <div class="flex items-center justify-between gap-3 w-full">
        <div class="flex items-center gap-2">
          {isLike ? (
            <ThumbsUp class="h-4 w-4 text-green-500" />
          ) : (
            <ThumbsDown class="h-4 w-4 text-red-500" />
          )}
          <span>Thanks for your feedback!</span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 px-2 text-xs hover:bg-background/20"
          onClick={() => {
            toast.dismiss()
            setCommentDialogOpen(true)
          }}
        >
          <MessageSquarePlus class="h-3.5 w-3.5 mr-1" />
          Add comment
        </Button>
      </div>,
      {
        duration: 5000,
        // Don't show close button since we have action button
        dismissible: true,
      }
    )
  }

  // Use feedback hook with callback for toast
  const feedback = usePairFeedback({
    pairId: props.pairID,
    isVisible: props.isVisible,
    onFeedbackSubmitted: showFeedbackToast,
  })

  // Bookmark functionality - inline save/unsave with elegant state feedback
  const modal = useModal()
  const bookmarksQuery = useBookmarks()
  const createBookmark = useCreateBookmark()
  const deleteBookmark = useDeleteBookmark()
  const { getDefaultCollectionId } = useDefaultCollection()

  const isBookmarked = () => {
    if (bookmarksQuery.isLoading) return false
    const bookmarks = bookmarksQuery.data || []
    return bookmarks.some((b) => b.conversation_id === props.pairID)
  }

  const bookmarkId = () => {
    if (bookmarksQuery.isLoading) return null
    const bookmarks = bookmarksQuery.data || []
    const bookmark = bookmarks.find((b) => b.conversation_id === props.pairID)
    return bookmark?.id || null
  }

  const handleToggleBookmark = async () => {
    triggerLightHaptic()
    track("conversation", {
      action: isBookmarked() ? "unbookmark" : "bookmark",
    })

    if (isBookmarked()) {
      // Quick unbookmark
      const id = bookmarkId()
      if (id) {
        deleteBookmark.mutate(id)
      }
    } else {
      // Get or create default "Bookmarked" collection and save immediately
      try {
        const collectionId = await getDefaultCollectionId()

        // Fetch the full conversation pair to get both user and assistant messages
        const pair = await fetchSingleMemory(props.pairID)

        // Extract text content from input and output
        const extractText = (parts: any[] | undefined): string | undefined => {
          if (!parts || parts.length === 0) return undefined
          return parts
            .filter((p) => p.type === "text")
            .map((p) => p.content)
            .join("")
        }

        const userMessage = extractText(pair.input)
        const assistantMessage = extractText(pair.output)

        createBookmark.mutate(
          {
            collection_id: collectionId,
            conversation_id: props.pairID,
            user_message: userMessage,
            assistant_message: assistantMessage,
          },
          {
            onSuccess: () => {
              toast.success("Saved to Bookmarked", {
                action: {
                  label: "View Library",
                  onClick: () => modal.createOpenHandler(ModalId.library)(),
                },
              })
            },
          }
        )
      } catch (error) {
        console.error("Failed to bookmark:", error)
        toast.error("Failed to bookmark conversation")
      }
    }
  }

  const handleCopy = async () => {
    triggerLightHaptic()
    track("conversation", { action: "copy" })
    const success = await props.onCopy()
    if (success) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const handleFeedbackClick = (type: FeedbackType) => {
    triggerLightHaptic()
    // Submit feedback immediately - toggleFeedback handles both add and remove
    feedback.toggleFeedback(type)
  }

  const handleCommentSubmit = async (comment: string) => {
    const success = await feedback.addComment(comment)
    if (success) {
      setCommentDialogOpen(false)
      toast.success("Comment added!")
    }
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

        {/* Bookmark button - saves conversation pairs for later reference */}
        <Button
          variant="ghost"
          size="icon"
          class={cn(
            "h-8 w-8 transition-all duration-200",
            isBookmarked()
              ? "text-amber-500 hover:text-amber-600 hover:bg-amber-500/10"
              : "text-foreground/70 hover:text-amber-500 hover:bg-background/20",
            props.isOptimistic && "opacity-40 pointer-events-none"
          )}
          onClick={handleToggleBookmark}
          disabled={props.isOptimistic}
          aria-label={
            isBookmarked() ? "Remove bookmark" : "Bookmark this conversation"
          }
        >
          <Show when={isBookmarked()} fallback={<Bookmark class="h-5 w-5" />}>
            <BookmarkCheck class="h-5 w-5 fill-current" />
          </Show>
        </Button>

        {/* Feedback buttons - only for assistant messages, hidden when optimistic */}
        <Show when={!props.isUser && !props.hideActions.feedback}>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-8 w-8 text-foreground/70 hover:bg-background/20 hover:text-green-500 transition-colors",
              feedback.feedbackType() === "like" && "text-green-500",
              props.isOptimistic && "opacity-40 pointer-events-none"
            )}
            onClick={() => handleFeedbackClick("like")}
            disabled={props.isOptimistic || feedback.isSubmitting()}
            aria-label={
              feedback.feedbackType() === "like"
                ? "Remove like"
                : "Like response"
            }
          >
            <ThumbsUp
              class={cn(
                "h-5 w-5 transition-all",
                feedback.feedbackType() === "like" && "fill-current"
              )}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-8 w-8 text-foreground/70 hover:bg-background/20 hover:text-red-500 transition-colors",
              feedback.feedbackType() === "dislike" && "text-red-500",
              props.isOptimistic && "opacity-40 pointer-events-none"
            )}
            onClick={() => handleFeedbackClick("dislike")}
            disabled={props.isOptimistic || feedback.isSubmitting()}
            aria-label={
              feedback.feedbackType() === "dislike"
                ? "Remove dislike"
                : "Dislike response"
            }
          >
            <ThumbsDown
              class={cn(
                "h-5 w-5 transition-all",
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
            track("memory_graph", { action: "view", entry: "inline" })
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
            track("conversation", { action: "delete" })
            props.onDelete()
          }}
          disabled={props.hideActions.delete || props.isOptimistic}
          aria-label="Delete message"
        >
          <Trash class="h-5 w-5" />
        </Button>
      </div>

      {/* Comment dialog - shown after user clicks "Add comment" in toast */}
      <FeedbackCommentDialog
        open={commentDialogOpen()}
        feedbackType={feedback.feedbackType()}
        onSubmit={handleCommentSubmit}
        onClose={() => setCommentDialogOpen(false)}
      />
    </div>
  )
}

export default MessageActions
