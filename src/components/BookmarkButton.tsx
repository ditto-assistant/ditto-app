import { Bookmark, BookmarkCheck } from "lucide-solid"
import { type Component, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import {
  useBookmarks,
  useCreateBookmark,
  useDefaultCollection,
  useDeleteBookmark,
} from "@/hooks/useBookmarks"
import { ModalId, useModal } from "@/hooks/useModal"

interface BookmarkButtonProps {
  conversationId: string
  userMessage?: string
  assistantMessage?: string
  className?: string
}

/**
 * BookmarkButton - Toggle bookmark state for a conversation pair
 *
 * Displays a bookmark icon that can be clicked to save/unsave a conversation pair.
 * Shows filled icon when bookmarked, outlined when not bookmarked.
 */
const BookmarkButton: Component<BookmarkButtonProps> = (props) => {
  // Fetch all bookmarks to check if this pair is already bookmarked
  const bookmarksQuery = useBookmarks()
  const createBookmark = useCreateBookmark()
  const deleteBookmark = useDeleteBookmark()
  const { getDefaultCollectionId } = useDefaultCollection()
  const { createOpenHandler } = useModal()
  const openLibraryModal = createOpenHandler(ModalId.library)

  // Check if this conversation is bookmarked
  const isBookmarked = () => {
    if (bookmarksQuery.isLoading) return false
    const bookmarks = bookmarksQuery.data || []
    return bookmarks.some((b) => b.conversation_id === props.conversationId)
  }

  // Get the bookmark ID if bookmarked
  const bookmarkId = () => {
    if (bookmarksQuery.isLoading) return null
    const bookmarks = bookmarksQuery.data || []
    const bookmark = bookmarks.find(
      (b) => b.conversation_id === props.conversationId
    )
    return bookmark?.id || null
  }

  const handleToggleBookmark = async () => {
    if (isBookmarked()) {
      // Remove bookmark
      const id = bookmarkId()
      if (id) {
        deleteBookmark.mutate(id)
      }
    } else {
      // Get or create default "Bookmarked" collection
      try {
        const collectionId = await getDefaultCollectionId()
        createBookmark.mutate(
          {
            collection_id: collectionId,
            conversation_id: props.conversationId,
            user_message: props.userMessage,
            assistant_message: props.assistantMessage,
          },
          {
            onSuccess: () => {
              // Show toast with action button to open Library modal (YouTube-style)
              toast.success("Saved to Bookmarked", {
                action: {
                  label: "View Library",
                  onClick: openLibraryModal,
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
    <Button
      variant="ghost"
      size="sm"
      onClick={handleToggleBookmark}
      class={props.className}
      aria-label={isBookmarked() ? "Remove bookmark" : "Bookmark this pair"}
    >
      <Show when={isBookmarked()} fallback={<Bookmark class="h-4 w-4" />}>
        <BookmarkCheck class="h-4 w-4 fill-current" />
      </Show>
    </Button>
  )
}

export default BookmarkButton
