import { createContext, createEffect, useContext } from "solid-js"
import { toast } from "@/lib/toast"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import {
  useAgentArtifactsInfinite,
  useCreateAgentArtifact,
  useDeleteAgentArtifact,
} from "@/hooks/useAgentArtifacts"
import { msg, useT } from "@/i18n"
import { requestArtifactWorkspaceMode } from "@/hooks/useArtifactViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { isConnectionError } from "@/lib/errors"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import type { JSX } from "@solidjs/web"

interface BookmarkContextType {
  /** Check if a conversation pair is bookmarked (reactive, guarded by isLoading) */
  isBookmarked: (pairId: string) => boolean
  /** Toggle bookmark on/off for a conversation pair */
  toggleBookmark: (pairId: string) => Promise<void>
}

const BookmarkContext = createContext<BookmarkContextType | null>(null)

/**
 * Provides a single shared bookmark query + mutations for the entire app.
 * Without this, each MessageActions instance (N per N messages) would create
 * its own query subscriber, causing N refetches on invalidation and scroll jank.
 */
export function BookmarkProvider(props: { children: JSX.Element }) {
  const t = useT()
  const { activeThreadId } = useThreads()
  const agentId = () => activeThreadId() ?? "main"
  const artifactsQuery = useAgentArtifactsInfinite(
    agentId,
    () => ({ artifactType: "bookmark" }),
    () => 100,
    { enabled: () => !isOptimisticAgentId(agentId()) }
  )
  const createArtifact = useCreateAgentArtifact({ failOffline: true })
  const deleteArtifact = useDeleteAgentArtifact()
  const modal = useModal()

  /**
   * Bookmarks have no home in the V2 Folders surface — every V2 file category
   * filters them out — so the saved-conversation library is still the legacy
   * artifact browser. What this must NOT do is what it used to: above 1280px
   * it flipped `rightSidebarOpen`, a signal nothing has rendered since
   * `DesktopLayout` was removed, so the notice's link silently did nothing on a
   * desktop window.
   */
  const openBookmarksLibrary = () => {
    requestArtifactWorkspaceMode("bookmarks")
    modal.createOpenHandler(ModalId.artifacts, "bookmarks")()
  }

  const bookmarkArtifacts = () =>
    (artifactsQuery.isPending
      ? []
      : (artifactsQuery.data?.pages.flatMap((page) => page.items) ?? [])
    ).filter(
      (artifact) =>
        artifact.artifactType === "bookmark" || artifact.fileType === "bookmark"
    )

  createEffect(
    () =>
      !artifactsQuery.isPending &&
      artifactsQuery.hasNextPage &&
      !artifactsQuery.isFetchingNextPage,
    (fetchNext) => {
      if (fetchNext) void artifactsQuery.fetchNextPage()
    }
  )

  const bookmarkConversationId = (artifact: {
    metadata?: Record<string, unknown>
  }) => {
    const value = artifact.metadata?.conversationId
    return typeof value === "string" ? value : ""
  }

  const isBookmarked = (pairId: string): boolean => {
    if (artifactsQuery.isPending) return false
    return bookmarkArtifacts().some(
      (artifact) => bookmarkConversationId(artifact) === pairId
    )
  }

  const getBookmarkId = (pairId: string): string | null => {
    if (artifactsQuery.isPending) return null
    const bookmark = bookmarkArtifacts().find(
      (artifact) => bookmarkConversationId(artifact) === pairId
    )
    return bookmark?.id || null
  }

  const toggleBookmark = async (pairId: string) => {
    triggerHaptic(HapticPattern.Light)
    track("conversation", {
      action: isBookmarked(pairId) ? "unbookmark" : "bookmark",
    })

    if (isBookmarked(pairId)) {
      const id = getBookmarkId(pairId)
      if (id) {
        deleteArtifact.mutate({
          agentId: agentId(),
          artifactId: id,
          bookmark: true,
        })
      }
    } else {
      try {
        const pair = await fetchSingleMemory(pairId)

        const extractText = (parts: any[] | undefined): string | undefined => {
          if (!parts || parts.length === 0) return undefined
          return parts
            .filter((p) => p.type === "text")
            .map((p) => p.content)
            .join("")
        }

        const userMessage = extractText(pair.input)
        const assistantMessage = extractText(pair.output)

        await createArtifact.mutate({
          agentId: agentId(),
          artifactType: "bookmark",
          conversationId: pairId,
          userMessage,
          assistantMessage,
          title: userMessage || assistantMessage || "Saved conversation",
          metadata: { source: "ditto-app" },
          // The catch below names the bookmark; the default says "file".
          suppressErrorToast: true,
        })
        toast.success(t(msg("Bookmark saved")), {
          action: {
            label: t(msg("View bookmarks")),
            onClick: openBookmarksLibrary,
          },
        })
      } catch (error) {
        console.error("Failed to bookmark:", error)
        toast.error(
          isConnectionError(error)
            ? t(
                msg(
                  "Couldn't bookmark the message. Check your connection and try again."
                )
              )
            : t(msg("Couldn't bookmark the message. Try again."))
        )
      }
    }
  }

  return (
    <BookmarkContext value={{ isBookmarked, toggleBookmark }}>
      {props.children}
    </BookmarkContext>
  )
}

export function useBookmarkContext(options?: { optional: boolean }) {
  const ctx = useContext(BookmarkContext)
  if (!ctx) {
    if (options?.optional) {
      return {
        isBookmarked: () => false,
        toggleBookmark: async () => {},
      } satisfies BookmarkContextType
    }
    throw new Error("useBookmarkContext must be used within BookmarkProvider")
  }
  return ctx
}
