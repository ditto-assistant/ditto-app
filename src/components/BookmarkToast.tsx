import { Folder } from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useBookmarkContext } from "@/contexts/BookmarkContext"
import {
  useCollections,
  useCreateBookmark,
  useDeleteBookmark,
} from "@/hooks/useBookmarks"
import { ModalId, useModal } from "@/hooks/useModal"

interface BookmarkToastProps {
  bookmarkId: string
  currentCollectionId: string
  currentCollectionName: string
  conversationId: string
  userMessage?: string
  assistantMessage?: string
}

/**
 * BookmarkToast - YouTube-style toast with collection dropdown
 *
 * Features:
 * - Shows current collection
 * - Dropdown to quickly move to different collection
 * - "Open Library" button for full management
 */
const BookmarkToast: Component<BookmarkToastProps> = (props) => {
  const [showDropdown, setShowDropdown] = createSignal(false)
  const collectionsQuery = useCollections()
  const deleteBookmark = useDeleteBookmark()
  const createBookmark = useCreateBookmark()
  const { setLastUsedCollectionId } = useBookmarkContext()
  const { createOpenHandler } = useModal()
  const openLibraryModal = createOpenHandler(ModalId.library)

  const handleMoveBookmark = async (newCollectionId: string) => {
    // Move bookmark by deleting and recreating (no PATCH endpoint yet)
    try {
      await deleteBookmark.mutateAsync(props.bookmarkId)
      await createBookmark.mutateAsync({
        collection_id: newCollectionId,
        conversation_id: props.conversationId,
        user_message: props.userMessage,
        assistant_message: props.assistantMessage,
      })
      setLastUsedCollectionId(newCollectionId)
      setShowDropdown(false)
    } catch (error) {
      console.error("Failed to move bookmark:", error)
    }
  }

  return (
    <div class="flex items-center gap-3">
      <span class="text-sm">Saved to {props.currentCollectionName}</span>

      <div class="flex items-center gap-2">
        {/* Collection Dropdown */}
        <div class="relative">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowDropdown(!showDropdown())}
            class="h-7 px-2"
          >
            <Folder class="h-3 w-3 mr-1" />
            Change
          </Button>

          <Show when={showDropdown()}>
            <div class="absolute bottom-full left-0 mb-2 bg-background border border-border rounded-lg shadow-lg max-h-48 overflow-y-auto min-w-[160px] z-50">
              <Show when={collectionsQuery.isLoading}>
                <p class="text-xs text-muted-foreground px-3 py-2">
                  Loading...
                </p>
              </Show>

              <Show when={!collectionsQuery.isLoading && collectionsQuery.data}>
                <For
                  each={collectionsQuery.data?.filter(
                    (c) => c.id !== props.currentCollectionId
                  )}
                  fallback={
                    <p class="text-xs text-muted-foreground px-3 py-2">
                      No other collections
                    </p>
                  }
                >
                  {(collection) => (
                    <button
                      class="w-full text-left px-3 py-2 text-sm hover:bg-muted/50 transition-colors"
                      onClick={() => handleMoveBookmark(collection.id)}
                    >
                      <div class="flex items-center gap-2">
                        <Folder class="h-3 w-3 flex-shrink-0" />
                        <span class="truncate">{collection.title}</span>
                      </div>
                    </button>
                  )}
                </For>
              </Show>
            </div>
          </Show>
        </div>

        {/* Open Library Button */}
        <Button
          size="sm"
          variant="default"
          onClick={openLibraryModal}
          class="h-7 px-3"
        >
          Open Library
        </Button>
      </div>
    </div>
  )
}

export default BookmarkToast
