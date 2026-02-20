import { createContext, type JSX, useContext } from "solid-js"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import {
  useBookmarks,
  useCreateBookmark,
  useDefaultCollection,
  useDeleteBookmark,
} from "@/hooks/useBookmarks"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"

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
  const bookmarksQuery = useBookmarks()
  const createBookmark = useCreateBookmark()
  const deleteBookmark = useDeleteBookmark()
  const { getDefaultCollectionId } = useDefaultCollection()
  const modal = useModal()

  const isBookmarked = (pairId: string): boolean => {
    if (bookmarksQuery.isLoading) return false
    const bookmarks = bookmarksQuery.data || []
    return bookmarks.some((b) => b.conversation_id === pairId)
  }

  const getBookmarkId = (pairId: string): string | null => {
    if (bookmarksQuery.isLoading) return null
    const bookmarks = bookmarksQuery.data || []
    const bookmark = bookmarks.find((b) => b.conversation_id === pairId)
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
        deleteBookmark.mutate(id)
      }
    } else {
      try {
        const collectionId = await getDefaultCollectionId()
        const pair = await fetchSingleMemory(pairId)

        const extractText = (parts: any[] | undefined): string | undefined => {
          if (!parts || parts.length === 0) return undefined
          return parts
            .filter((p) => p.type === "text")
            .map((p) => p.content)
            .join("")
        }

        createBookmark.mutate(
          {
            collection_id: collectionId,
            conversation_id: pairId,
            user_message: extractText(pair.input),
            assistant_message: extractText(pair.output),
          },
          {
            onSuccess: () => {
              toast.success("Saved to Bookmarked", {
                action: {
                  label: "View Library",
                  onClick: () =>
                    modal.createOpenHandler(ModalId.artifacts, "library")(),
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
