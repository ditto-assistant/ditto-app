import {
  Bookmark,
  BookmarkCheck,
  Check,
  Copy,
  EllipsisVertical,
  Flag,
  Loader2,
  Pencil,
  ThumbsDown,
  ThumbsUp,
  Trash,
  Volume2,
} from "@/components/v2/V2AppIcons"
import { Component, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { FeedbackType } from "@/api/pairFeedback"
import { Button } from "@/components/ui/button"
import {
  V2ResponseActionIcon,
  V2ResponseActions,
} from "@/components/v2/V2ResponseActions"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useBookmarkContext } from "@/contexts/BookmarkContext"
import { msg, T, useT } from "@/i18n"
import { usePairFeedback } from "@/hooks/usePairFeedback"
import { useReadAloud } from "@/hooks/useReadAloud"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { isV2AppShell } from "@/lib/v2Shell"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { openFeedbackCommentDialog } from "./FeedbackCommentModalHost"
import FeedbackFlagDialog from "./FeedbackFlagDialog"

interface MessageActionsProps {
  isUser: boolean
  pairID: string
  /** Immutable canonical KG of the rendered source pair. */
  kgID?: string
  hideActions: {
    delete?: boolean
    feedback?: boolean
  }
  isOptimistic?: boolean
  /** Initial feedback type from the conversations endpoint */
  initialFeedbackType?: "like" | "dislike"
  /** Initial feedback comment from the conversations endpoint */
  initialFeedbackComment?: string
  onCopy: () => Promise<boolean>
  onDelete: () => void
  /** Whether the signed-in actor may delete this pair. */
  canDelete?: boolean
  /**
   * Only true for the latest user pair in the active thread — restricts the
   * Edit action so users can't edit older turns out of order.
   */
  canEdit?: boolean
  onEdit?: () => void
}

const MessageActions: Component<MessageActionsProps> = (props) => {
  const t = useT()
  // On a read-only graph (a subscribed/viewer graph you don't own) the memories
  // belong to someone else — hide write actions (delete, feedback) so you can't
  // mutate another user's graph. The backend is the real enforcement; this hides
  // the affordance + the misleading optimistic "deleted" on a no-op cross-user call.
  const isWritable = useSelectedKgWritable()
  const [copied, setCopied] = createSignal(false)
  const [flagDialogOpen, setFlagDialogOpen] = createSignal(false)
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  // Show toast with option to add comment after feedback is submitted
  const showFeedbackToast = (type: FeedbackType) => {
    const sourceKgID = props.kgID
    const isLike = type === "like"
    let toastId: string | number | undefined
    toastId = toast.success(
      isLike
        ? t(msg("Thanks for the thumbs up!"))
        : t(msg("Thanks for the thumbs down!")),
      {
        duration: 5000,
        dismissible: true,
        action: {
          label: t(msg("Add comment")),
          onClick: (event) => {
            event.preventDefault()
            event.stopPropagation()
            if (toastId !== undefined) {
              toast.dismiss(toastId)
            }
            if (sourceKgID === undefined) return
            openFeedbackCommentDialog(props.pairID, type, sourceKgID)
          },
        },
      }
    )
  }

  // Use feedback hook with initial data from conversations endpoint
  const feedback = usePairFeedback({
    pairId: props.pairID,
    kgID: props.kgID,
    initialFeedbackType: props.initialFeedbackType,
    initialFeedbackComment: props.initialFeedbackComment,
    onFeedbackSubmitted: showFeedbackToast,
  })

  // Bookmark state from shared context (single query for the entire chat feed,
  // not N queries for N messages).
  // Optional mode: MessageActions can render inside modals which are outside
  // BookmarkProvider in the component tree.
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

  const handleEditClick = () => {
    triggerLightHaptic()
    track("conversation", { action: "edit" })
    props.onEdit?.()
  }

  const handleFeedbackClick = (type: FeedbackType) => {
    triggerLightHaptic()
    feedback.toggleFeedback(type)
  }

  const handleFlagSubmit = async (
    reason: Parameters<typeof feedback.submitFlag>[0],
    details?: string
  ) => {
    const success = await feedback.submitFlag(reason, details)
    if (success) {
      setFlagDialogOpen(false)
      toast.success(t(msg("Report submitted. Thank you.")))
    }
    return success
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

  return (
    <div class={cn("flex flex-col gap-2 w-full", props.isUser && "items-end")}>
      <V2ResponseActions isUser={props.isUser}>
        {/* Copy button - always visible, always enabled */}
        <Button
          variant="ghost"
          size="icon"
          class="h-11 w-11 text-foreground/70 hover:bg-background/20"
          onClick={handleCopy}
          aria-label={copied() ? t(msg("Copied!")) : t(msg("Copy message"))}
        >
          <Show
            when={isV2AppShell()}
            fallback={
              <Show when={copied()} fallback={<Copy class="h-5 w-5" />}>
                <Check class="h-5 w-5" />
              </Show>
            }
          >
            <V2ResponseActionIcon name={copied() ? "check" : "copy"} />
          </Show>
        </Button>

        {/* Edit button - only for the latest user message pair. Starts a
            transactional composer state; deletion is deferred until Submit so
            Cancel leaves the original pair untouched. */}
        <Show when={props.isUser && props.canEdit && isWritable()}>
          <Button
            variant="ghost"
            size="icon"
            class="h-11 w-11 text-foreground/70 hover:bg-background/20"
            onClick={handleEditClick}
            disabled={props.isOptimistic}
            aria-label={t(msg("Edit message"))}
          >
            <Show when={isV2AppShell()} fallback={<Pencil class="h-5 w-5" />}>
              <V2ResponseActionIcon name="edit" />
            </Show>
          </Button>
        </Show>

        {/* Feedback buttons - only for assistant messages, inline for quick access */}
        <Show
          when={!props.isUser && !props.hideActions.feedback && isWritable()}
        >
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-11 w-11 text-foreground/70 hover:bg-background/20 transition-colors",
              props.isOptimistic && "opacity-40 pointer-events-none"
            )}
            onClick={() => handleFeedbackClick("like")}
            disabled={props.isOptimistic || feedback.isSubmitting()}
            aria-pressed={feedback.feedbackType() === "like"}
            aria-label={
              feedback.feedbackType() === "like"
                ? t(msg("Remove like"))
                : t(msg("Like response"))
            }
          >
            <Show
              when={isV2AppShell()}
              fallback={
                <ThumbsUp
                  class={cn(
                    "h-5 w-5 transition-all",
                    feedback.feedbackType() === "like" && "fill-current"
                  )}
                />
              }
            >
              <V2ResponseActionIcon name="positive" />
            </Show>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-11 w-11 text-foreground/70 hover:bg-background/20 transition-colors",
              props.isOptimistic && "opacity-40 pointer-events-none"
            )}
            onClick={() => handleFeedbackClick("dislike")}
            disabled={props.isOptimistic || feedback.isSubmitting()}
            aria-pressed={feedback.feedbackType() === "dislike"}
            aria-label={
              feedback.feedbackType() === "dislike"
                ? t(msg("Remove dislike"))
                : t(msg("Dislike response"))
            }
          >
            <Show
              when={isV2AppShell()}
              fallback={
                <ThumbsDown
                  class={cn(
                    "h-5 w-5 transition-all",
                    feedback.feedbackType() === "dislike" && "fill-current"
                  )}
                />
              }
            >
              <V2ResponseActionIcon name="negative" />
            </Show>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-11 w-11 text-foreground/70 hover:bg-background/20 transition-colors",
              props.isOptimistic && "opacity-40 pointer-events-none"
            )}
            onClick={() => {
              triggerLightHaptic()
              setFlagDialogOpen(true)
            }}
            disabled={props.isOptimistic || feedback.isSubmitting()}
            aria-label={t(msg("Report response"))}
          >
            <Show when={isV2AppShell()} fallback={<Flag class="h-5 w-5" />}>
              <V2ResponseActionIcon name="flag" />
            </Show>
          </Button>
        </Show>

        {/* Overflow menu - secondary actions */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            as={Button}
            variant="ghost"
            size="icon"
            class="h-11 w-11 text-foreground/70 hover:bg-background/20"
            disabled={props.isOptimistic}
            aria-label={t(msg("More actions"))}
          >
            <Show
              when={isV2AppShell()}
              fallback={<EllipsisVertical class="h-5 w-5" />}
            >
              <V2ResponseActionIcon name="more" />
            </Show>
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
                      <Volume2 class="h-4 w-4" />
                    </Show>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                <span>
                  {isThisPlaying() ? (
                    <T>Pause read aloud</T>
                  ) : (
                    <T>Read aloud</T>
                  )}
                </span>
              </DropdownMenuItem>
            </Show>

            {/* Bookmark */}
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
                <BookmarkCheck class="h-4 w-4 fill-current" />
              </Show>
              <span>
                {isBookmarked() ? <T>Remove bookmark</T> : <T>Bookmark</T>}
              </span>
            </DropdownMenuItem>

            <Show
              when={
                !props.hideActions.delete &&
                props.canDelete !== false &&
                isWritable()
              }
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
                <span>
                  <T>Delete</T>
                </span>
              </DropdownMenuItem>
            </Show>
          </DropdownMenuContent>
        </DropdownMenu>
      </V2ResponseActions>
      <FeedbackFlagDialog
        open={flagDialogOpen()}
        onSubmit={handleFlagSubmit}
        onClose={() => setFlagDialogOpen(false)}
      />
    </div>
  )
}

export default MessageActions
