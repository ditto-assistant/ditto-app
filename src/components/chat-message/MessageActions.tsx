import {
  Bookmark,
  BookmarkCheck,
  ChevronRight,
  ClipboardCopy,
  FileText,
  Info,
  Link2,
  Loader2,
  Reply,
  Share2,
  Trash,
  Volume2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createMemo,
  createSignal,
  lazy,
  Loading,
  onSettled,
  Show,
} from "solid-js"
import { marked } from "marked"
import { toast } from "@/lib/toast"
import { FeedbackType } from "@/api/pairFeedback"
import { Button } from "@/components/ui/button"
import {
  ResponseActionIcon,
  ResponseActions,
} from "@/components/shell/ResponseActions"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useBookmarkContext } from "@/contexts/BookmarkContext"
import { msg, T, useT, Var } from "@/i18n"
import { type ReportHandler, usePairFeedback } from "@/hooks/usePairFeedback"
import { useReadAloud } from "@/hooks/useReadAloud"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import { engagement } from "@/lib/engagement"
import { restoreMathSource, withMath } from "@/lib/markdownMath"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { useDialogOverlayMount } from "@/lib/overlayMount"
import { cn } from "@/lib/utils"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { ensureConversationMemoryShare } from "@/api/memoryShares"
import { useAuth } from "@/hooks/useAuth"
import { notifyError } from "@/lib/errors"
import { isClientPlaceholderPairId } from "@/lib/memory-utils"
import { canLinkMemoryInGraph } from "@/lib/memoryLinks"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import ForwardToAgentMenu from "./ForwardToAgentMenu"
import { openFeedbackCommentDialog } from "./FeedbackCommentModalHost"
import FeedbackFlagDialog from "./FeedbackFlagDialog"
import { useResponseDocument } from "./useResponseDocument"
import { usageCostLabel } from "./usageCostLabel"
import {
  autoEffortLabel,
  autoTierName,
  modelNameReader,
  savedAutoDecision,
  useOptionalQueryClient,
} from "@/lib/autoDecision"
import type { TokenUsage } from "@/api/LLM"

interface MessageActionsProps {
  isUser: boolean
  /** Readable sent time remains available through the keyboard/touch menu. */
  timestampLabel?: string
  /** Exact model provenance stays available without repeating it above each answer. */
  modelLabel?: string
  /**
   * The reply's usage. Its model and cost head the ⋯ menu, which opens the
   * full breakdown; nothing about cost is drawn on the reply itself.
   */
  usage?: TokenUsage
  /**
   * Input tokens of a reply that used unusually many. Adds an info button that
   * explains why long chats cost more; the feed itself carries no text for it.
   */
  highInputTokens?: number
  /**
   * Name the model that answered beside the actions when Auto chose it. The
   * user did not pick that model, so nothing else on the reply says which it
   * was. The name opens the usage details; it never carries a cost.
   */
  showAutoModel?: boolean
  /** Ordinary user messages keep Copy and Edit in the single More menu. */
  compactUser?: boolean
  /** Ordinary replies offer document actions once, through More. */
  menuOnlyDocumentAction?: boolean
  /** Keep Copy absent when this row contains no readable text. */
  canCopy?: boolean
  /** A rating requires an actual output to evaluate, not activity alone. */
  canEvaluate?: boolean
  /** Assistant default: Copy + More. */
  compact?: boolean
  /**
   * Report lives in this overflow menu on web and desktop. The phone action
   * sheet has its own Report response row, so the sheet hides this duplicate.
   */
  reportInMenu?: boolean
  /** Opens the report dialog from the phone action sheet, which stays mounted. */
  onBindReport?: (open: () => void) => void
  /** The phone sheet closes once a report is stored. */
  onReportSubmitted?: () => void
  /** Whether this row currently contains rendered Markdown that can be flattened. */
  canCopyUnformatted?: boolean
  /** Canonical final-answer Markdown, used even when its disclosure is collapsed. */
  copyUnformattedSource?: string
  /** Save the actual answer, never rendered tool metadata. */
  saveResponseSource?: string
  /**
   * The message text another agent can be handed ("Send to another agent").
   * Only the chat feed passes it: the menu needs the chat shell around it.
   */
  forwardSource?: string
  /**
   * The overflow menu opened. A feed message whose text was cut reads its whole
   * text here, on intent, so the menu's text actions can use it.
   */
  onMenuOpen?: () => void
  pairID: string
  /** Copies count as engagement with a model's reply (src/lib/engagement.ts). */
  tracksEngagement?: boolean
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
  /** Completed user/assistant messages with readable text can be replied to. */
  canReply?: boolean
  onReply?: () => void
  /** Stores a report itself, for replies that are never saved as a pair. */
  reportHandler?: ReportHandler
}

const MemoryShareDialog = lazy(() => import("./MemoryShareDialog"))
const UsageDetailsDialog = lazy(() => import("./UsageDetailsDialog"))

const paragraphTags = "h1, h2, h3, h4, h5, h6, p, blockquote, pre, table"

/**
 * Extract the text people see after Markdown rendering. Using the semantic DOM
 * keeps source punctuation out of the clipboard while retaining useful block
 * spacing and link destinations for plain-text destinations such as email.
 */
export const renderedMarkdownToPlainText = (element: HTMLElement): string => {
  const clone = element.cloneNode(true) as HTMLElement
  // Math copies as the TeX it was written in, not KaTeX's glyph spans.
  restoreMathSource(clone)

  clone
    .querySelectorAll("script, style, [aria-hidden='true']")
    .forEach((node) => node.remove())
  clone
    .querySelectorAll(".copy-button, .quote-copy-button, .inline-copy-button")
    .forEach((button) => button.remove())
  clone.querySelectorAll("button").forEach((button) => {
    button.replaceWith(document.createTextNode(button.textContent ?? ""))
  })
  clone.querySelectorAll("img").forEach((image) => {
    image.replaceWith(document.createTextNode(image.getAttribute("alt") ?? ""))
  })
  clone.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((link) => {
    const label = (link.textContent ?? "").trim()
    const href = (link.getAttribute("href") ?? "").trim()
    const text = !href || href === label ? label : `${label} (${href})`
    link.replaceWith(document.createTextNode(text))
  })
  clone
    .querySelectorAll("br")
    .forEach((lineBreak) => lineBreak.replaceWith("\n"))
  clone.querySelectorAll("th, td").forEach((cell) => cell.append("\t"))
  clone.querySelectorAll("tr").forEach((row) => row.append("\n"))
  clone.querySelectorAll(paragraphTags).forEach((block) => block.append("\n\n"))
  clone.querySelectorAll("li").forEach((item) => item.append("\n"))
  clone.querySelectorAll("ul, ol").forEach((list) => list.append("\n"))

  return (clone.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export const markdownSourceToPlainText = (source: string): string => {
  // Parse in an inert document: this markup is never sanitized for display,
  // and a live-document element would load its images and run their handlers.
  const root = document.implementation
    .createHTMLDocument("")
    .createElement("div")
  root.innerHTML = withMath(
    () => marked.parse(source, { async: false }) as string
  )
  return renderedMarkdownToPlainText(root)
}

const MessageActions: Component<MessageActionsProps> = (props) => {
  const t = useT()
  // On a read-only graph (a subscribed/viewer graph you don't own) the memories
  // belong to someone else — hide write actions (delete, feedback) so you can't
  // mutate another user's graph. The backend is the real enforcement; this hides
  // the affordance + the misleading optimistic "deleted" on a no-op cross-user call.
  const isWritable = useSelectedKgWritable()
  const responseDocument = useResponseDocument(() => ({
    markdown: props.isUser ? undefined : props.saveResponseSource,
    pairID: props.pairID,
    kgID: props.kgID,
    isOptimistic: props.isOptimistic,
  }))
  const [copied, setCopied] = createSignal(false)
  const [flagDialogOpen, setFlagDialogOpen] = createSignal(false)
  const [shareDialogOpen, setShareDialogOpen] = createSignal(false)
  const [usageDialogOpen, setUsageDialogOpen] = createSignal(false)
  // Every reply carries these menus, but few are ever opened: mount each
  // dialog on its first open (then keep it, so closing still animates).
  const openedOnce = (open: () => boolean) => {
    let opened = false
    return createMemo(() => (opened ||= open()))
  }
  const shareDialogMounted = openedOnce(shareDialogOpen)
  const usageDialogMounted = openedOnce(usageDialogOpen)
  const flagDialogMounted = openedOnce(flagDialogOpen)
  // The model that answered, named as the model picker names it, and the price.
  const readModelName = modelNameReader(useOptionalQueryClient())
  const answeringModel = () => {
    const usage = props.usage
    return usage
      ? readModelName(usage.execution?.finalModel ?? usage.model)
      : ""
  }
  const usageSummary = () => {
    const usage = props.usage
    return usage ? `${answeringModel()} · ${usageCostLabel(usage, t)}` : ""
  }
  // The model that answered, not the one Auto asked for: they differ when a
  // fallback served the turn.
  const autoModelName = () =>
    props.showAutoModel && !props.isUser && savedAutoDecision(props.usage)
      ? answeringModel()
      : ""
  // How Ditto tuned the request, when Auto did: the reply no longer carries it.
  const tunedSummary = () => {
    const decision = savedAutoDecision(props.usage)
    if (!decision) return ""
    const parts = [
      autoTierName(decision.tier, t),
      autoEffortLabel(decision.effort, t),
    ].filter(Boolean)
    return parts.length
      ? t(msg("Tuned by Auto · {{choice}}"), { choice: parts.join(" · ") })
      : t(msg("Tuned by Auto"))
  }
  const [linkPending, setLinkPending] = createSignal(false)
  const { user } = useAuth()
  // A memory link names one saved turn in the viewer's personal graph. Rows
  // still streaming (optimistic) have no saved pair yet, and a finished row can
  // briefly keep its client placeholder id (`pending-*`/`remote-*`) until the
  // durable pair id is swapped in; linking either would 404.
  const linkableRow = () =>
    !!props.pairID &&
    !props.isOptimistic &&
    canLinkMemoryInGraph(props.kgID, user()?.uid)
  const linkStillSaving = () =>
    linkableRow() && isClientPlaceholderPairId(props.pairID)
  const canLinkMemory = () => linkableRow() && !linkStillSaving()
  let actionsRoot: HTMLDivElement | undefined
  let moreActionsTrigger: HTMLButtonElement | undefined
  let autoModelTrigger: HTMLButtonElement | undefined
  let usageFromModel = false
  let editFromMenu = false
  let replyFromMenu = false
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)
  const handleReplyClick = () => {
    triggerLightHaptic()
    track("conversation", { action: "reply" })
    props.onReply?.()
  }
  const compactUserActions = () => props.isUser && props.compactUser === true
  const inEnclosingDialog = Boolean(useDialogOverlayMount())

  const handleCopyLink = async () => {
    triggerLightHaptic()
    setLinkPending(true)
    try {
      const share = await ensureConversationMemoryShare(props.pairID)
      // An empty URL would "copy" as a no-op; show the dialog instead.
      if (share.publicUrl && (await copyTextToClipboard(share.publicUrl))) {
        track("conversation", { action: "copy_link" })
        toast.success(t(msg("Link copied")), {
          description:
            share.visibility === "shared"
              ? t(msg("Only you and people you give access can open it."))
              : undefined,
        })
      } else {
        // Some browsers refuse a clipboard write after the network wait; show
        // the link where it can be copied by hand.
        setShareDialogOpen(true)
      }
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't copy a link to this message")),
      })
    } finally {
      setLinkPending(false)
    }
  }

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

  const handlePlainTextCopy = async () => {
    triggerLightHaptic()
    track("conversation", { action: "copy_unformatted" })

    const source = props.copyUnformattedSource?.trim()
    const messageRow = actionsRoot?.closest<HTMLElement>(".chat-message-row")
    const markdownElements = messageRow?.querySelectorAll<HTMLElement>(
      ".chat-message-bubble .markdown-content"
    )
    const plainText = source
      ? markdownSourceToPlainText(source)
      : Array.from(markdownElements ?? [])
          .filter((element) => !element.closest(".chat-activity-group"))
          .map(renderedMarkdownToPlainText)
          .filter(Boolean)
          .join("\n\n")

    if (!plainText || !(await copyTextToClipboard(plainText))) {
      toast.error(t(msg("Failed to copy to clipboard")))
      return
    }
    if (props.tracksEngagement) engagement.recordCopy(props.pairID)

    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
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

  const canReport = () =>
    !props.isUser &&
    (!!props.reportHandler || (!props.hideActions.feedback && isWritable()))

  const openReportDialog = () => {
    triggerLightHaptic()
    setFlagDialogOpen(true)
  }
  // Bound after mount so the phone sheet can open this dialog without a
  // second feedback hook. onSettled is a write location; setup is not.
  onSettled(() => {
    props.onBindReport?.(openReportDialog)
  })

  const handleFlagSubmit = async (
    reason: Parameters<typeof feedback.submitFlag>[0],
    details?: string
  ) => {
    const success = await (props.reportHandler
      ? props.reportHandler.submit(reason, details)
      : feedback.submitFlag(reason, details))
    if (success) {
      setFlagDialogOpen(false)
      props.onReportSubmitted?.()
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
    <div
      ref={(element) => {
        actionsRoot = element
      }}
      class={cn(
        // shrink-0: the rail carries fixed 44px tap targets that cannot
        // compress, so it must never be the flex item that gives way. On a
        // narrow phone the timestamp truncates instead of the overflow "…"
        // button being clipped off the edge of the row.
        "flex flex-col gap-2 shrink-0",
        props.isUser && "items-end"
      )}
    >
      <ResponseActions isUser={props.isUser}>
        <Show
          when={
            !props.isUser &&
            props.compact &&
            !props.menuOnlyDocumentAction &&
            ((props.saveResponseSource?.length ?? 0) > 600 ||
              /^#{1,3}\s/m.test(props.saveResponseSource ?? "")) &&
            (responseDocument.canSave() || responseDocument.saved())
          }
        >
          <button
            type="button"
            class="response-save-document"
            disabled={responseDocument.pending()}
            onClick={() =>
              responseDocument.saved()
                ? responseDocument.open()
                : void responseDocument.save()
            }
          >
            <FileText size={14} aria-hidden="true" />
            {responseDocument.saved()
              ? "Open document"
              : responseDocument.pending()
                ? "Saving…"
                : responseDocument.error()
                  ? "Retry saving"
                  : "Save as document"}
          </button>
        </Show>
        <Show when={props.canCopy !== false && !compactUserActions()}>
          <Button
            variant="ghost"
            size="icon"
            class="h-11 w-11 text-foreground/70 transition-transform duration-150 ease-out motion-safe:active:scale-95 hover:bg-background/20"
            onClick={handleCopy}
            aria-label={copied() ? t(msg("Copied!")) : t(msg("Copy message"))}
          >
            <Show when={copied()} fallback={<ResponseActionIcon name="copy" />}>
              <ResponseActionIcon
                name="check"
                class="motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-200"
              />
            </Show>
          </Button>
        </Show>

        {/* Reply button - quick inline action on completed user/assistant messages */}
        <Show
          when={
            props.canReply &&
            props.onReply &&
            isWritable() &&
            !compactUserActions()
          }
        >
          <Button
            variant="ghost"
            size="icon"
            class="h-11 w-11 text-foreground/70 hover:bg-background/20"
            data-testid="message-reply-action"
            onClick={handleReplyClick}
            disabled={props.isOptimistic}
            aria-label={t(msg("Reply to message"))}
          >
            <Reply size={16} aria-hidden="true" />
          </Button>
        </Show>

        {/* Edit button - only for the latest user message pair. Starts a
            transactional composer state; deletion is deferred until Submit so
            Cancel leaves the original pair untouched. */}
        <Show
          when={
            props.isUser &&
            props.canEdit &&
            isWritable() &&
            !compactUserActions()
          }
        >
          <Button
            variant="ghost"
            size="icon"
            class="h-11 w-11 text-foreground/70 hover:bg-background/20"
            onClick={handleEditClick}
            disabled={props.isOptimistic}
            aria-label={t(msg("Edit message"))}
          >
            <ResponseActionIcon name="edit" />
          </Button>
        </Show>

        {/* Feedback buttons - only for assistant messages, inline for quick access */}
        <Show
          when={
            !props.isUser &&
            !props.compact &&
            props.canEvaluate !== false &&
            !props.hideActions.feedback &&
            isWritable()
          }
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
            aria-pressed={feedback.feedbackType() === "like" ? "true" : "false"}
            aria-label={
              feedback.feedbackType() === "like"
                ? t(msg("Remove like"))
                : t(msg("Like response"))
            }
          >
            <ResponseActionIcon name="positive" />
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
            aria-pressed={
              feedback.feedbackType() === "dislike" ? "true" : "false"
            }
            aria-label={
              feedback.feedbackType() === "dislike"
                ? t(msg("Remove dislike"))
                : t(msg("Dislike response"))
            }
          >
            <ResponseActionIcon name="negative" />
          </Button>
        </Show>

        {/* Ahead of the overflow button, which a mouse user only sees on hover:
            after it, the name would float past an empty gap. */}
        <Show when={autoModelName()}>
          <button
            ref={(element) => {
              autoModelTrigger = element
            }}
            type="button"
            class="response-model"
            data-testid="message-auto-model"
            onClick={() => {
              triggerLightHaptic()
              usageFromModel = true
              setUsageDialogOpen(true)
            }}
          >
            <span>{autoModelName()}</span>{" "}
            <span class="sr-only">
              <T>Usage details</T>
            </span>
          </button>
        </Show>

        <Show when={props.highInputTokens}>
          {(tokens) => (
            <Popover placement="top-start" onOpenChange={triggerLightHaptic}>
              <PopoverTrigger
                as={Button}
                variant="ghost"
                size="icon"
                class="response-usage-hint h-11 w-11 text-foreground/70 hover:bg-background/20 data-[expanded]:bg-background/30 data-[expanded]:text-foreground transition-colors"
                data-testid="message-usage-hint"
                aria-label={t(msg("Understand long-chat costs"))}
              >
                <Info size={16} aria-hidden="true" />
              </PopoverTrigger>
              <PopoverPortal>
                <PopoverContent
                  class="p-3 text-xs leading-relaxed"
                  aria-label={t(msg("Understand long-chat costs"))}
                >
                  <T>
                    This reply used <Var>{tokens().toLocaleString()}</Var> input
                    tokens. Long chats can cost more because earlier messages
                    and tool results may be sent again. Start a new chat to
                    leave this history behind.
                  </T>
                </PopoverContent>
              </PopoverPortal>
            </Popover>
          )}
        </Show>

        {/* Overflow menu - secondary actions. When opened inside a modal dialog
            or phone action sheet, keep modal={true} so the menu un-hides itself
            from the parent dialog's aria-hide-outside isolation. */}
        <DropdownMenu
          modal={inEnclosingDialog}
          gutter={6}
          onOpenChange={(open) => {
            if (open) props.onMenuOpen?.()
          }}
        >
          <DropdownMenuTrigger
            ref={(element: HTMLButtonElement) => {
              moreActionsTrigger = element
            }}
            as={Button}
            variant="ghost"
            size="icon"
            class="h-11 w-11 text-foreground/70 hover:bg-background/20 active:bg-background/30 data-[expanded]:bg-background/30 data-[expanded]:text-foreground transition-colors"
            disabled={props.isOptimistic && !compactUserActions()}
            aria-label={t(msg("More actions"))}
          >
            <ResponseActionIcon name="more" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={props.isUser ? "end" : "start"}
            class="min-w-[160px]"
            onCloseAutoFocus={(event) => {
              // The report dialog or composer owns focus after its menu item is selected.
              if (
                flagDialogOpen() ||
                shareDialogOpen() ||
                usageDialogOpen() ||
                editFromMenu ||
                replyFromMenu
              )
                event.preventDefault()
              editFromMenu = false
              replyFromMenu = false
            }}
          >
            <Show when={props.usage}>
              {/* The menu's metadata header, made the way into the receipt:
                  it adds no row of its own to a menu that is already long. */}
              <DropdownMenuItem
                class="chat-message-menu-metadata gap-2 text-xs text-muted-foreground"
                data-testid="message-usage-menu-item"
                onSelect={() => {
                  usageFromModel = false
                  setUsageDialogOpen(true)
                }}
              >
                <span class="min-w-0 flex-1 space-y-1">
                  <Show when={props.timestampLabel}>
                    <span class="block">{props.timestampLabel}</span>
                  </Show>
                  <span class="block wrap-anywhere tabular-nums text-foreground/80">
                    {usageSummary()}
                  </span>
                  <Show when={tunedSummary()}>
                    <span
                      class="block wrap-anywhere"
                      data-testid="message-usage-tuned"
                    >
                      {tunedSummary()}
                    </span>
                  </Show>
                  <span class="sr-only">
                    <T>Usage details</T>
                  </span>
                </span>
                <ChevronRight class="h-3.5 w-3.5 flex-none" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </Show>
            <Show
              when={!props.usage && (props.timestampLabel || props.modelLabel)}
            >
              <div class="chat-message-menu-metadata max-w-72 space-y-1 px-2 py-1.5 text-xs font-normal text-muted-foreground">
                <Show when={props.timestampLabel}>
                  <div>{props.timestampLabel}</div>
                </Show>
                <Show when={props.modelLabel}>
                  <div class="wrap-anywhere">
                    <T>
                      Model: <Var>{props.modelLabel}</Var>
                    </T>
                  </div>
                </Show>
              </div>
              <DropdownMenuSeparator />
            </Show>
            <Show when={props.canReply && props.onReply && isWritable()}>
              <DropdownMenuItem
                class="gap-2"
                data-testid="message-reply-menu-item"
                disabled={props.isOptimistic}
                onSelect={() => {
                  replyFromMenu = true
                  handleReplyClick()
                }}
              >
                <Reply class="h-4 w-4" aria-hidden="true" />
                <span>
                  <T>Reply</T>
                </span>
              </DropdownMenuItem>
            </Show>
            <Show when={compactUserActions()}>
              <Show when={props.canCopy !== false}>
                <DropdownMenuItem
                  class="gap-2"
                  onSelect={() => void handleCopy()}
                >
                  <ResponseActionIcon name={copied() ? "check" : "copy"} />
                  <span>{copied() ? <T>Copied!</T> : <T>Copy message</T>}</span>
                </DropdownMenuItem>
              </Show>
              <Show when={props.canEdit && isWritable()}>
                <DropdownMenuItem
                  class="gap-2"
                  disabled={props.isOptimistic}
                  onSelect={() => {
                    editFromMenu = true
                    handleEditClick()
                  }}
                >
                  <ResponseActionIcon name="edit" />
                  <span>
                    <T>Edit message</T>
                  </span>
                </DropdownMenuItem>
              </Show>
            </Show>
            <Show when={!props.isUser && props.canCopyUnformatted}>
              <DropdownMenuItem
                class="gap-2"
                disabled={props.isOptimistic}
                onSelect={() => void handlePlainTextCopy()}
              >
                <ClipboardCopy class="h-4 w-4" />
                <span>
                  <T>Copy unformatted</T>
                </span>
              </DropdownMenuItem>
            </Show>

            <Show when={responseDocument.canSave() || responseDocument.saved()}>
              <DropdownMenuItem
                class="gap-2"
                disabled={responseDocument.pending()}
                onSelect={() => {
                  if (responseDocument.saved()) responseDocument.open()
                  else void responseDocument.save()
                }}
              >
                <FileText class="h-4 w-4" />
                <span>
                  {responseDocument.saved() ? (
                    <T>Open saved document</T>
                  ) : responseDocument.pending() ? (
                    <T>Saving document…</T>
                  ) : responseDocument.error() ? (
                    <T>Retry saving document</T>
                  ) : (
                    <T>Save as document</T>
                  )}
                </span>
              </DropdownMenuItem>
            </Show>

            {/* Read Aloud */}
            <Show when={readAloud.isSupported() && props.canCopy !== false}>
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

            <Show when={linkStillSaving()}>
              <DropdownMenuItem class="gap-2" disabled>
                <Loader2 class="h-4 w-4 animate-spin" />
                <span>
                  <T>Still saving…</T>
                </span>
              </DropdownMenuItem>
            </Show>
            <Show when={canLinkMemory()}>
              <DropdownMenuItem
                class="gap-2"
                disabled={linkPending()}
                onSelect={() => void handleCopyLink()}
              >
                <Link2 class="h-4 w-4" />
                <span>
                  <T>Copy link</T>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                class="gap-2"
                onSelect={() => {
                  triggerLightHaptic()
                  setShareDialogOpen(true)
                }}
              >
                <Share2 class="h-4 w-4" />
                <span>
                  <T>Share</T>
                </span>
              </DropdownMenuItem>
            </Show>

            <Show when={props.forwardSource?.trim()}>
              <ForwardToAgentMenu
                text={() => props.forwardSource ?? ""}
                disabled={props.isOptimistic}
              />
            </Show>

            {/* Play AI-Generated Content policy: every assistant reply must
                be reportable from this menu (DITTO-3674). */}
            <Show when={canReport() && props.reportInMenu !== false}>
              <DropdownMenuItem
                class="gap-2"
                data-testid="message-report-menu-item"
                disabled={props.isOptimistic || feedback.isSubmitting()}
                onSelect={openReportDialog}
              >
                <ResponseActionIcon name="flag" />
                <span>
                  <T>Report response</T>
                </span>
              </DropdownMenuItem>
            </Show>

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
      </ResponseActions>
      <Show when={compactUserActions() && copied()}>
        <span class="sr-only" role="status">
          <T>Copied!</T>
        </span>
      </Show>
      <Show when={responseDocument.pending()}>
        <span class="text-xs text-muted-foreground" role="status">
          <T>Saving document…</T>
        </span>
      </Show>
      <Show when={responseDocument.saved()}>
        <div
          class="flex items-center gap-1 text-xs text-muted-foreground"
          role="status"
        >
          <span>
            <T>Document saved</T>
          </span>
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 px-2"
            onClick={responseDocument.open}
          >
            <T>Open document</T>
          </Button>
        </div>
      </Show>
      <Show when={responseDocument.error()}>
        <div
          class="flex items-center gap-1 text-xs text-muted-foreground"
          role="status"
        >
          <span>
            <T>Document could not be saved.</T>
          </span>
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 px-2"
            disabled={!responseDocument.canSave() || responseDocument.pending()}
            onClick={() => void responseDocument.save()}
          >
            <T>Try again</T>
          </Button>
        </div>
      </Show>
      <Show when={canLinkMemory() && shareDialogMounted()}>
        <OptionalLazyBoundary name="MemoryShareDialog">
          <Loading fallback={null}>
            <MemoryShareDialog
              open={shareDialogOpen()}
              pairID={props.pairID}
              onClose={() => setShareDialogOpen(false)}
              returnFocus={() => moreActionsTrigger}
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
      <Show when={flagDialogMounted()}>
        <FeedbackFlagDialog
          open={flagDialogOpen()}
          note={props.reportHandler?.note}
          onSubmit={handleFlagSubmit}
          onClose={() => setFlagDialogOpen(false)}
          returnFocus={() => {
            const sheetReport = document.querySelector<HTMLElement>(
              "[data-testid='message-action-sheet-report']"
            )
            if (sheetReport?.isConnected) return sheetReport
            return moreActionsTrigger
          }}
        />
      </Show>
      <Show when={usageDialogMounted() && props.usage}>
        {(usage) => (
          <OptionalLazyBoundary name="UsageDetailsDialog">
            <Loading fallback={null}>
              <UsageDetailsDialog
                open={usageDialogOpen()}
                usage={usage()}
                onClose={() => setUsageDialogOpen(false)}
                returnFocus={() =>
                  usageFromModel && autoModelTrigger?.isConnected
                    ? autoModelTrigger
                    : moreActionsTrigger
                }
              />
            </Loading>
          </OptionalLazyBoundary>
        )}
      </Show>
    </div>
  )
}

export default MessageActions
