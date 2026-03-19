import {
  Bookmark,
  BookmarkCheck,
  Check,
  Copy,
  EllipsisVertical,
  Loader2,
  MessageSquarePlus,
  Network,
  ThumbsDown,
  ThumbsUp,
  Trash,
  Volume2,
} from "lucide-solid"
import { Accessor, Component, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { FeedbackType } from "@/api/pairFeedback"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useBookmarkContext } from "@/contexts/BookmarkContext"
import { useDevicePreferences } from "@/hooks/useDevicePreferences"
import { usePairFeedback } from "@/hooks/usePairFeedback"
import { useReadAloud } from "@/hooks/useReadAloud"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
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
  const devicePreferences = useDevicePreferences()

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

  // Bookmark state from shared context (single query for the entire chat feed,
  // not N queries for N messages).
  // Optional mode: MessageActions can render inside modals (e.g. MemoryNodeModal)
  // which are outside BookmarkProvider in the component tree.
  const bookmarks = useBookmarkContext({ optional: true })
  const isBookmarked = () => bookmarks.isBookmarked(props.pairID)

  // Read aloud from shared context
  const readAloud = useReadAloud()
  const readTarget = (): "prompt" | "response" =>
    props.isUser ? "prompt" : "response"
  const isThisPlaying = () =>
    readAloud.currentPairId() === props.pairID &&
    readAloud.currentTarget() === readTarget() &&
    readAloud.isPlaying()
  const isThisLoading = () =>
    readAloud.currentPairId() === props.pairID &&
    readAloud.currentTarget() === readTarget() &&
    readAloud.isLoading()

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
    feedback.toggleFeedback(type)
  }

  const handleCommentSubmit = async (comment: string) => {
    const success = await feedback.addComment(comment)
    if (success) {
      setCommentDialogOpen(false)
      toast.success("Comment added!")
    }
  }

  const handleReadAloud = () => {
    triggerLightHaptic()
    if (isThisPlaying()) {
      readAloud.pause()
    } else {
      track("media", { action: "play", context: "read_aloud" })
      void readAloud.play(props.pairID, readTarget())
    }
  }

  const inlineActionIds = () => devicePreferences.getInlineMessageActionIds()
  const showInlineAction = (
    actionId: "copy" | "bookmark" | "show_memories" | "delete"
  ) => inlineActionIds().includes(actionId)

  return (
    <div class={cn("flex flex-col gap-2 w-full", props.isUser && "items-end")}>
      <div
        class={cn(
          "flex items-center gap-1",
          props.isUser && "flex-row-reverse"
        )}
      >
        <Show when={showInlineAction("copy")}>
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
        </Show>

        <Show when={showInlineAction("bookmark")}>
          <Button
            variant="ghost"
            size="icon"
            class="h-8 w-8 text-foreground/70 hover:bg-background/20"
            disabled={props.isOptimistic}
            onClick={() => {
              triggerLightHaptic()
              bookmarks.toggleBookmark(props.pairID)
            }}
            aria-label={isBookmarked() ? "Remove bookmark" : "Bookmark"}
          >
            <Show when={isBookmarked()} fallback={<Bookmark class="h-5 w-5" />}>
              <BookmarkCheck class="h-5 w-5 text-amber-500 fill-current" />
            </Show>
          </Button>
        </Show>

        <Show
          when={
            showInlineAction("show_memories") && !props.hideActions.memories
          }
        >
          <Button
            variant="ghost"
            size="icon"
            class="h-8 w-8 text-foreground/70 hover:bg-background/20"
            disabled={props.isOptimistic}
            onClick={() => {
              triggerLightHaptic()
              track("memory_graph", { action: "view", entry: "inline" })
              props.onShowMemories()
            }}
            aria-label="Show memories"
          >
            <Network class="h-5 w-5" />
          </Button>
        </Show>

        <Show when={showInlineAction("delete") && !props.hideActions.delete}>
          <Button
            variant="ghost"
            size="icon"
            class="h-8 w-8 text-foreground/70 hover:bg-background/20"
            disabled={props.isOptimistic}
            onClick={() => {
              triggerLightHaptic()
              track("conversation", { action: "delete" })
              props.onDelete()
            }}
            aria-label="Delete"
          >
            <Trash class="h-5 w-5" />
          </Button>
        </Show>

        {/* Feedback buttons - only for assistant messages, inline for quick access */}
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

        {/* Overflow menu - secondary actions */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            as={Button}
            variant="ghost"
            size="icon"
            class="h-8 w-8 text-foreground/70 hover:bg-background/20"
            disabled={props.isOptimistic}
            aria-label="More actions"
          >
            <EllipsisVertical class="h-5 w-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={props.isUser ? "end" : "start"}
            class="min-w-[160px]"
          >
            {/* Read Aloud */}
            <Show when={readAloud.isSupported()}>
              <DropdownMenuItem
                class="gap-2"
                closeOnSelect={false}
                disabled={isThisLoading() || props.isOptimistic}
                onSelect={handleReadAloud}
              >
                <Show
                  when={isThisLoading()}
                  fallback={
                    <Show
                      when={isThisPlaying()}
                      fallback={<Volume2 class="h-4 w-4" />}
                    >
                      <Volume2 class="h-4 w-4 text-blue-500" />
                    </Show>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                <span>
                  {isThisPlaying() ? "Pause read aloud" : "Read aloud"}
                </span>
              </DropdownMenuItem>
            </Show>

            <Show when={!showInlineAction("copy")}>
              <DropdownMenuItem
                class="gap-2"
                disabled={props.isOptimistic}
                onSelect={handleCopy}
              >
                <Copy class="h-4 w-4" />
                <span>{copied() ? "Copied!" : "Copy"}</span>
              </DropdownMenuItem>
            </Show>

            <Show when={!showInlineAction("bookmark")}>
              <DropdownMenuItem
                class="gap-2"
                disabled={props.isOptimistic}
                onSelect={() => {
                  triggerLightHaptic()
                  bookmarks.toggleBookmark(props.pairID)
                }}
              >
                <Show
                  when={isBookmarked()}
                  fallback={<Bookmark class="h-4 w-4" />}
                >
                  <BookmarkCheck class="h-4 w-4 text-amber-500 fill-current" />
                </Show>
                <span>{isBookmarked() ? "Remove bookmark" : "Bookmark"}</span>
              </DropdownMenuItem>
            </Show>

            <Show
              when={
                !showInlineAction("show_memories") &&
                !props.hideActions.memories
              }
            >
              <DropdownMenuItem
                class="gap-2"
                disabled={props.isOptimistic}
                onSelect={() => {
                  triggerLightHaptic()
                  track("memory_graph", { action: "view", entry: "inline" })
                  props.onShowMemories()
                }}
              >
                <Network class="h-4 w-4" />
                <span>Show memories</span>
              </DropdownMenuItem>
            </Show>

            <Show
              when={!showInlineAction("delete") && !props.hideActions.delete}
            >
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                class="gap-2"
                disabled={props.isOptimistic}
                onSelect={() => {
                  triggerLightHaptic()
                  track("conversation", { action: "delete" })
                  props.onDelete()
                }}
              >
                <Trash class="h-4 w-4" />
                <span>Delete</span>
              </DropdownMenuItem>
            </Show>
          </DropdownMenuContent>
        </DropdownMenu>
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
