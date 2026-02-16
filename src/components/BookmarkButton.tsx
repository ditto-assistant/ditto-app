import { Bookmark, BookmarkCheck, Folder } from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { useBookmarkContext } from "@/contexts/BookmarkContext"
import {
  useBookmarks,
  useCollections,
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
 * YouTube-style UX:
 * - Saves to last-used collection (or "Bookmarked" default)
 * - Shows toast with dropdown to move to different collection
 * - Remembers last collection choice for session
 */
const BookmarkButton: Component<BookmarkButtonProps> = (props) => {
  // Fetch all bookmarks to check if this pair is already bookmarked
  const bookmarksQuery = useBookmarks()
  const collectionsQuery = useCollections()
  const createBookmark = useCreateBookmark()
  const deleteBookmark = useDeleteBookmark()
  const { getDefaultCollectionId } = useDefaultCollection()
  const { lastUsedCollectionId, setLastUsedCollectionId } = useBookmarkContext()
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
      // Determine which collection to use: last-used or default
      try {
        let targetCollectionId: string

        // Wait for collections to load before proceeding
        if (collectionsQuery.isLoading) {
          toast.error("Loading collections...")
          return
        }

        const collections = collectionsQuery.data || []

        // If we have a last-used collection, verify it still exists
        if (lastUsedCollectionId()) {
          const lastUsedExists = collections.find(
            (c) => c.id === lastUsedCollectionId()
          )
          if (lastUsedExists) {
            targetCollectionId = lastUsedCollectionId()!
          } else {
            // Last-used collection was deleted, get default instead
            targetCollectionId = await getDefaultCollectionId()
          }
        } else {
          // Otherwise, get or create the default "Bookmarked" collection
          targetCollectionId = await getDefaultCollectionId()
        }

        // Find the collection name for the toast
        const targetCollection = collections.find(
          (c) => c.id === targetCollectionId
        )
        const collectionName = targetCollection?.title || "Bookmarked"

        createBookmark.mutate(
          {
            collection_id: targetCollectionId,
            conversation_id: props.conversationId,
            user_message: props.userMessage,
            assistant_message: props.assistantMessage,
          },
          {
            onSuccess: (createdBookmark) => {
              // Remember this collection for next time
              setLastUsedCollectionId(targetCollectionId)

              // Create state for dropdown
              const [showDropdown, setShowDropdown] = createSignal(false)

              // Show YouTube-style toast with collection dropdown and Library button
              toast.success(
                <div class="flex items-center gap-3">
                  <span>Saved to {collectionName}</span>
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
                        <div class="absolute bottom-full left-0 mb-2 bg-background border border-border rounded-lg shadow-lg max-h-48 overflow-y-auto min-w-[160px] z-[100]">
                          <For
                            each={collections.filter(
                              (c) => c.id !== targetCollectionId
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
                                onClick={async () => {
                                  // Move bookmark by deleting and recreating
                                  try {
                                    await deleteBookmark.mutateAsync(
                                      createdBookmark.id
                                    )
                                    await createBookmark.mutateAsync({
                                      collection_id: collection.id,
                                      conversation_id: props.conversationId,
                                      user_message: props.userMessage,
                                      assistant_message: props.assistantMessage,
                                    })
                                    setLastUsedCollectionId(collection.id)
                                    setShowDropdown(false)
                                    toast.success(
                                      `Moved to ${collection.title}`
                                    )
                                  } catch (error) {
                                    console.error(
                                      "Failed to move bookmark:",
                                      error
                                    )
                                    toast.error("Failed to move bookmark")
                                  }
                                }}
                              >
                                <div class="flex items-center gap-2">
                                  <Folder class="h-3 w-3 flex-shrink-0" />
                                  <span class="truncate">
                                    {collection.title}
                                  </span>
                                </div>
                              </button>
                            )}
                          </For>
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
