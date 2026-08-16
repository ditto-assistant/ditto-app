import {
  createContext,
  createEffect,
  type JSX,
  onCleanup,
  useContext,
} from "solid-js"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import {
  useAgentArtifactsInfinite,
  useCreateAgentArtifact,
  useDeleteAgentArtifact,
} from "@/hooks/useAgentArtifacts"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, useT } from "@/i18n"
import {
  requestArtifactWorkspaceMode,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { isNativeIOSPlatform } from "@/lib/platform"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { schedulePostInteractiveWork } from "@/lib/startupScheduling"

interface BookmarkContextType {
  /** Check if a conversation pair is bookmarked (reactive, guarded by isLoading) */
  isBookmarked: (pairId: string) => boolean
  /** Toggle bookmark on/off for a conversation pair */
  toggleBookmark: (pairId: string) => Promise<void>
}

const BookmarkContext = createContext<BookmarkContextType>()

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
    () => 100
  )
  const createArtifact = useCreateAgentArtifact()
  const deleteArtifact = useDeleteAgentArtifact()
  const modal = useModal()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  const openBookmarksLibrary = () => {
    if (isWidescreen()) {
      requestArtifactWorkspaceMode("bookmarks")
      withScrollPreservation(() => {
        setRightSidebarOpen(true)
      })
      return
    }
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

  let cancelScheduledPage = () => {}
  createEffect(() => {
    cancelScheduledPage()
    cancelScheduledPage = () => {}
    if (!artifactsQuery.hasNextPage || artifactsQuery.isFetchingNextPage) return
    if (!isNativeIOSPlatform()) {
      void artifactsQuery.fetchNextPage()
      return
    }

    // Keep bookmark state eventually complete without issuing every artifact
    // page request as a burst during iOS launch. Each completed page schedules
    // the next one in a later idle window.
    cancelScheduledPage = schedulePostInteractiveWork(
      () => void artifactsQuery.fetchNextPage(),
      { timeoutMs: 5_000, fallbackDelayMs: 1_500 }
    )
  })
  onCleanup(() => cancelScheduledPage())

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
        deleteArtifact.mutate({ agentId: agentId(), artifactId: id })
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

        createArtifact.mutate(
          {
            agentId: agentId(),
            artifactType: "bookmark",
            conversationId: pairId,
            userMessage,
            assistantMessage,
            title: userMessage || assistantMessage || "Saved conversation",
            metadata: { source: "ditto-app" },
          },
          {
            onSuccess: () => {
              toast.success(t(msg("Saved to artifacts")), {
                action: {
                  label: t(msg("View Library")),
                  onClick: openBookmarksLibrary,
                },
              })
            },
          }
        )
      } catch (error) {
        console.error("Failed to bookmark:", error)
        toast.error(t(msg("Failed to bookmark conversation")))
      }
    }
  }

  return (
    <BookmarkContext.Provider value={{ isBookmarked, toggleBookmark }}>
      {props.children}
    </BookmarkContext.Provider>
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
