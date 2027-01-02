import { createContext, createEffect, useContext } from "solid-js"
import { toast } from "@/lib/toast"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import {
  useAgentArtifactsInfinite,
  useBookmarkedMessages,
  useCreateAgentArtifact,
  useDeleteAgentArtifact,
} from "@/hooks/useAgentArtifacts"
import { msg, useT } from "@/i18n"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { isConnectionError } from "@/lib/errors"
import {
  isMessageGone,
  MESSAGE_GONE,
  type MessageScope,
} from "@/lib/goneMessage"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { loadedPages } from "@/lib/queryData"
import { parsePathToView } from "@/lib/viewRoutes"
import type { JSX } from "@solidjs/web"

interface BookmarkContextType {
  /** Check if a conversation pair is bookmarked (reactive, guarded by isLoading) */
  isBookmarked: (pairId: string) => boolean
  /** Toggle bookmark on/off for a conversation pair */
  toggleBookmark: (pairId: string, scope?: MessageScope) => Promise<void>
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
  // What the Library's Bookmarks page has loaded. A message opened from there
  // can be from any chat, and its menu must know that it is bookmarked.
  const everyChatQuery = useBookmarkedMessages(() => false)
  const surfaces = useSurfaceCoordinator()

  const openBookmarksLibrary = () => {
    surfaces.applyView(parsePathToView("/files/bookmarks"), { announce: true })
  }

  const bookmarkArtifacts = () =>
    [artifactsQuery, everyChatQuery]
      .flatMap((query) => loadedPages(query).flatMap((page) => page.items))
      .filter(
        (artifact) =>
          artifact.artifactType === "bookmark" ||
          artifact.fileType === "bookmark"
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

  const bookmarkOf = (pairId: string) =>
    bookmarkArtifacts().find(
      (artifact) => bookmarkConversationId(artifact) === pairId
    )
  const isBookmarked = (pairId: string): boolean => !!bookmarkOf(pairId)

  const toggleBookmark = async (pairId: string, scope: MessageScope = {}) => {
    triggerHaptic(HapticPattern.Light)
    track("conversation", {
      action: isBookmarked(pairId) ? "unbookmark" : "bookmark",
    })

    if (isBookmarked(pairId)) {
      const bookmark = bookmarkOf(pairId)
      if (bookmark) {
        deleteArtifact.mutate({
          // The chat it was saved in, which may not be the open one.
          agentId: bookmark.agentId,
          artifactId: bookmark.id,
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
        if (await isMessageGone(error, pairId, scope)) {
          toast.error(t(MESSAGE_GONE))
          dispatchMemoryUpdated({
            memoryId: pairId,
            action: "deleted",
            ...(scope.kgID !== undefined ? { kgID: scope.kgID } : {}),
          })
          return
        }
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
