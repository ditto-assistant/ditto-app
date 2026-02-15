import { Bookmark, BookmarkCheck } from "lucide-solid"
import { type Component, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { useBookmarks, useDeleteBookmark } from "@/hooks/useBookmarks"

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
  const deleteBookmark = useDeleteBookmark()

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
      // TODO: For now, use a default "Quick Saves" collection
      // In the future, show collection picker modal
      // For MVP, we need to create a default collection or use an existing one
      toast.info("Bookmark feature coming soon - select collection in Library")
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
