import { getOwner, runWithOwner } from "solid-js"
import { ensureConversationMemoryShare } from "@/api/memoryShares"
import {
  Bookmark,
  BookmarkCheck,
  ClipboardCopy,
  Copy,
  Edit3,
  Link2,
  Reply,
  Trash,
  Volume2,
} from "@/components/shell/AppIcons"
import {
  type ContextMenuEntry,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "@/components/ui/context-menu"
import { useBookmarkContext } from "@/contexts/BookmarkContext"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { useReadAloud } from "@/hooks/useReadAloud"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { isClientPlaceholderPairId } from "@/lib/memory-utils"
import { canLinkMemoryInGraph } from "@/lib/memoryLinks"
import { toast } from "@/lib/toast"
import { markdownSourceToPlainText } from "./MessageActions"

export type MessageContextMenuInput = {
  pairID: string
  /** The chat it is shown in; left out for one opened on its own. */
  sessionID?: string
  kgID?: string
  isUser: boolean
  isOptimistic?: boolean
  canCopy: boolean
  canCopyUnformatted?: boolean
  plainTextSource?: string
  getPlainTextSource?: () => string | Promise<string>
  canEdit?: boolean
  canReply?: boolean
  canDelete?: boolean
  hideDelete?: boolean
  onCopy: () => Promise<boolean>
  onEdit?: () => void
  onReply?: () => void
  onDelete: () => void
  /**
   * Direct delete handler invoked after the inline two-step menu confirmation
   * succeeds, avoiding a second modal/banner prompt.
   */
  onDeleteDirect?: () => void
  onBeforeOpen?: () => void
}

/**
 * Right-click context menu for chat messages (non-phone-sheet desktop surfaces).
 * Automatically defers to the browser's native menu whenever text is selected,
 * inside inputs, or on Shift+Right-Click. Resolves provider hooks lazily on
 * first right-click so large chat transcripts pay zero render-time overhead.
 */
export function useMessageContextMenu() {
  const t = useT()
  const contextMenu = useContextMenu()
  const owner = getOwner()

  type ResolvedDeps = {
    isWritable: ReturnType<typeof useSelectedKgWritable>
    auth: ReturnType<typeof useAuth>
    bookmarks: ReturnType<typeof useBookmarkContext>
    readAloud: ReturnType<typeof useReadAloud>
  }

  let cachedDeps: ResolvedDeps | undefined
  const getDeps = (): ResolvedDeps => {
    if (cachedDeps) return cachedDeps
    cachedDeps = runWithOwner(owner, () => ({
      isWritable: useSelectedKgWritable(),
      auth: useAuth(),
      bookmarks: useBookmarkContext({ optional: true }),
      readAloud: useReadAloud(),
    }))
    return cachedDeps
  }

  const openMessageContextMenu = (
    event: MouseEvent,
    input: MessageContextMenuInput
  ): boolean => {
    // Interactive controls (links, buttons, code copy buttons) keep their native behavior.
    const target = event.target
    if (
      target instanceof Element &&
      target.closest('a[href], button, [role="button"], [role="link"]')
    ) {
      return false
    }
    // Check native-menu guard before resolving providers or triggering full-text loads.
    if (shouldAllowNativeContextMenu(event)) {
      return false
    }

    const deps = getDeps()
    input.onBeforeOpen?.()

    const readTarget = input.isUser ? "prompt" : "response"
    const isThisPlaying = () =>
      deps.readAloud.currentPairId() === input.pairID &&
      deps.readAloud.currentTarget() === readTarget &&
      deps.readAloud.isPlaying()
    const bookmarks = deps.bookmarks
    const isBookmarked = bookmarks
      ? bookmarks.isBookmarked(input.pairID)
      : false
    const canLinkMemory =
      !!input.pairID &&
      !input.isOptimistic &&
      !isClientPlaceholderPairId(input.pairID) &&
      canLinkMemoryInGraph(input.kgID, deps.auth.user()?.uid)

    const entries: ContextMenuEntry[] = []

    if (input.canReply && deps.isWritable() && input.onReply) {
      entries.push({
        kind: "item",
        id: "reply-message",
        label: t(msg("Reply")),
        icon: () => <Reply size={15} />,
        disabled: input.isOptimistic,
        onSelect: () => {
          triggerHaptic(HapticPattern.Light)
          track("conversation", { action: "reply", entry: "context_menu" })
          input.onReply?.()
        },
      })
    }

    if (input.canCopy) {
      entries.push({
        kind: "item",
        id: "copy-message",
        label: t(msg("Copy message")),
        icon: () => <Copy size={15} />,
        onSelect: async () => {
          triggerHaptic(HapticPattern.Light)
          track("conversation", { action: "copy", entry: "context_menu" })
          const ok = await input.onCopy()
          if (ok) toast.success(t(msg("Copied to clipboard")))
        },
      })
    }

    if (
      !input.isUser &&
      input.canCopyUnformatted &&
      (input.getPlainTextSource || input.plainTextSource?.trim())
    ) {
      entries.push({
        kind: "item",
        id: "copy-unformatted",
        label: t(msg("Copy unformatted")),
        icon: () => <ClipboardCopy size={15} />,
        disabled: input.isOptimistic,
        onSelect: async () => {
          triggerHaptic(HapticPattern.Light)
          try {
            const source = input.getPlainTextSource
              ? await input.getPlainTextSource()
              : (input.plainTextSource ?? "")
            const plain = markdownSourceToPlainText(source)
            if (plain && (await copyTextToClipboard(plain))) {
              toast.success(t(msg("Copied to clipboard")))
            } else {
              toast.error(t(msg("Failed to copy to clipboard")))
            }
          } catch {
            toast.error(t(msg("Failed to copy to clipboard")))
          }
        },
      })
    }

    if (input.isUser && input.canEdit && deps.isWritable() && input.onEdit) {
      entries.push({
        kind: "item",
        id: "edit-message",
        label: t(msg("Edit message")),
        icon: () => <Edit3 size={15} />,
        disabled: input.isOptimistic,
        onSelect: () => {
          triggerHaptic(HapticPattern.Light)
          track("conversation", { action: "edit", entry: "context_menu" })
          input.onEdit?.()
        },
      })
    }

    if (deps.readAloud.isSupported() && input.canCopy) {
      entries.push({
        kind: "item",
        id: "read-aloud",
        label: isThisPlaying()
          ? t(msg("Pause read aloud"))
          : t(msg("Read aloud")),
        icon: () => <Volume2 size={15} />,
        disabled: input.isOptimistic,
        onSelect: () => {
          triggerHaptic(HapticPattern.Light)
          if (isThisPlaying()) deps.readAloud.pause()
          else void deps.readAloud.play(input.pairID, readTarget)
        },
      })
    }

    if (bookmarks) {
      entries.push({
        kind: "item",
        id: "toggle-bookmark",
        label: isBookmarked ? t(msg("Remove bookmark")) : t(msg("Bookmark")),
        icon: () =>
          isBookmarked ? <BookmarkCheck size={15} /> : <Bookmark size={15} />,
        disabled: input.isOptimistic,
        onSelect: () => {
          triggerHaptic(HapticPattern.Light)
          void bookmarks.toggleBookmark(input.pairID, {
            kgID: input.kgID,
            sessionID: input.sessionID,
          })
        },
      })
    }

    if (canLinkMemory) {
      entries.push({
        kind: "item",
        id: "copy-link",
        label: t(msg("Copy link")),
        icon: () => <Link2 size={15} />,
        onSelect: async () => {
          triggerHaptic(HapticPattern.Light)
          try {
            const share = await ensureConversationMemoryShare(input.pairID)
            if (
              share.publicUrl &&
              (await copyTextToClipboard(share.publicUrl))
            ) {
              track("conversation", {
                action: "copy_link",
                entry: "context_menu",
              })
              toast.success(t(msg("Link copied")))
            } else {
              toast.error(t(msg("Could not copy a link to this message")))
            }
          } catch (error) {
            notifyError(error, t, {
              operation: t(msg("Could not copy a link to this message")),
            })
          }
        },
      })
    }

    if (!input.hideDelete && input.canDelete !== false) {
      entries.push(
        { kind: "separator" },
        {
          kind: "item",
          id: "delete-message",
          label: t(msg("Delete")),
          icon: () => <Trash size={15} />,
          danger: true,
          confirm: { label: t(msg("Confirm delete?")) },
          disabled: input.isOptimistic,
          onSelect: () => {
            triggerHaptic(HapticPattern.Light)
            track("conversation", { action: "delete", entry: "context_menu" })
            ;(input.onDeleteDirect ?? input.onDelete)()
          },
        }
      )
    }

    return contextMenu.openFromEvent(event, entries, {
      ariaLabel: t(msg("Message actions")),
    })
  }

  return { openMessageContextMenu }
}
