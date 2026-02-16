import {
  BookmarkCheck,
  ChevronDown,
  Folder,
  Plus,
  Trash2,
  X,
} from "lucide-solid"
import { type Component, createEffect, createSignal, For, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  useBookmarks,
  useCollections,
  useCreateCollection,
  useDeleteBookmark,
  useDeleteCollection,
} from "@/hooks/useBookmarks"
import { ModalId } from "@/hooks/useModal"

/**
 * LibraryModal - Browse and manage bookmarked conversation pairs
 *
 * Features:
 * - View all collections (folders)
 * - Create new collections
 * - Browse bookmarked pairs by collection
 * - Delete collections and bookmarks
 * - Auto-selects "Bookmarked" collection on open
 * - Mobile-friendly responsive layout
 */
const LibraryModal: Component = () => {
  const [selectedCollectionId, setSelectedCollectionId] = createSignal<
    string | null
  >(null)
  const [newCollectionTitle, setNewCollectionTitle] = createSignal("")
  const [showCreateForm, setShowCreateForm] = createSignal(false)
  const [showCollectionsDropdown, setShowCollectionsDropdown] =
    createSignal(false)

  const collectionsQuery = useCollections()
  const createCollection = useCreateCollection()
  const deleteCollection = useDeleteCollection()
  const bookmarksQuery = useBookmarks(selectedCollectionId)
  const deleteBookmark = useDeleteBookmark()

  // Auto-select "Bookmarked" collection when modal opens
  createEffect(() => {
    if (!collectionsQuery.isLoading && collectionsQuery.data) {
      const collections = collectionsQuery.data
      // Only auto-select if nothing is selected yet
      if (!selectedCollectionId() && collections.length > 0) {
        const defaultCollection = collections.find(
          (c) => c.title === "Bookmarked"
        )
        setSelectedCollectionId(defaultCollection?.id || collections[0].id)
      }
    }
  })

  const handleCreateCollection = async () => {
    const title = newCollectionTitle().trim()
    if (!title) return

    const newCollection = await createCollection.mutateAsync({
      title,
      description: undefined,
    })

    // Auto-select the new collection
    setSelectedCollectionId(newCollection.id)

    // Reset form
    setNewCollectionTitle("")
    setShowCreateForm(false)
  }

  const handleDeleteCollection = async (collectionId: string) => {
    if (confirm("Delete this collection and all its bookmarks?")) {
      await deleteCollection.mutateAsync(collectionId)
      if (selectedCollectionId() === collectionId) {
        setSelectedCollectionId(null)
      }
    }
  }

  const handleDeleteBookmark = async (bookmarkId: string) => {
    if (confirm("Remove this bookmark?")) {
      await deleteBookmark.mutateAsync(bookmarkId)
    }
  }

  const selectedCollection = () => {
    if (!collectionsQuery.data || !selectedCollectionId()) return null
    return collectionsQuery.data.find((c) => c.id === selectedCollectionId())
  }

  return (
    <Modal
      id={ModalId.library}
      title="Library"
      icon={<BookmarkCheck class="h-5 w-5 text-primary" />}
      initialSize={{ width: 1000, height: 700 }}
    >
      <div class="flex flex-col md:flex-row h-full gap-4 md:gap-6">
        {/* Mobile Collection Dropdown */}
        <div class="md:hidden relative">
          <Button
            variant="outline"
            class="w-full justify-between"
            onClick={() =>
              setShowCollectionsDropdown(!showCollectionsDropdown())
            }
          >
            <div class="flex items-center gap-2">
              <Folder class="h-4 w-4" />
              <span class="truncate">
                {selectedCollection()?.title || "Select collection"}
              </span>
            </div>
            <ChevronDown class="h-4 w-4 ml-2" />
          </Button>

          <Show when={showCollectionsDropdown()}>
            <div class="absolute z-10 w-full mt-2 bg-background border border-border rounded-lg shadow-lg max-h-64 overflow-y-auto">
              <div class="p-2">
                <Button
                  size="sm"
                  variant="ghost"
                  class="w-full justify-start mb-2"
                  onClick={() => {
                    setShowCreateForm(!showCreateForm())
                    setShowCollectionsDropdown(false)
                  }}
                >
                  <Plus class="h-4 w-4 mr-2" />
                  New Collection
                </Button>

                <Show when={collectionsQuery.isLoading}>
                  <p class="text-sm text-muted-foreground px-3 py-2">
                    Loading...
                  </p>
                </Show>

                <Show
                  when={!collectionsQuery.isLoading && collectionsQuery.data}
                >
                  <For
                    each={collectionsQuery.data}
                    fallback={
                      <p class="text-sm text-muted-foreground px-3 py-2">
                        No collections yet
                      </p>
                    }
                  >
                    {(collection) => (
                      <button
                        class={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${
                          selectedCollectionId() === collection.id
                            ? "bg-primary/10 text-primary font-medium"
                            : "hover:bg-muted/50"
                        }`}
                        onClick={() => {
                          setSelectedCollectionId(collection.id)
                          setShowCollectionsDropdown(false)
                        }}
                      >
                        <div class="flex items-center gap-2">
                          <Folder class="h-4 w-4 flex-shrink-0" />
                          <span class="truncate">{collection.title}</span>
                        </div>
                      </button>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          </Show>
        </div>

        {/* Desktop Sidebar - Collections */}
        <div class="hidden md:block w-56 flex-shrink-0 border-r border-border pr-6">
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
              Collections
            </h3>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowCreateForm(!showCreateForm())}
              title="New collection"
            >
              <Plus class="h-4 w-4" />
            </Button>
          </div>

          {/* Collections List */}
          <div class="space-y-1">
            <Show when={collectionsQuery.isLoading}>
              <p class="text-sm text-muted-foreground px-3 py-2">Loading...</p>
            </Show>

            <Show when={!collectionsQuery.isLoading && collectionsQuery.data}>
              <For
                each={collectionsQuery.data}
                fallback={
                  <p class="text-sm text-muted-foreground px-3 py-2">
                    No collections yet
                  </p>
                }
              >
                {(collection) => (
                  <div
                    class={`group flex items-center justify-between px-3 py-2 rounded-md cursor-pointer transition-colors ${
                      selectedCollectionId() === collection.id
                        ? "bg-primary/10 text-primary font-medium"
                        : "hover:bg-muted/50 text-foreground"
                    }`}
                    onClick={() => setSelectedCollectionId(collection.id)}
                  >
                    <div class="flex items-center gap-2 flex-1 min-w-0">
                      <Folder class="h-4 w-4 flex-shrink-0" />
                      <span class="text-sm truncate">{collection.title}</span>
                    </div>
                    <Show when={collection.title !== "Bookmarked"}>
                      <Button
                        size="sm"
                        variant="ghost"
                        class="opacity-0 group-hover:opacity-100 transition-opacity h-6 w-6 p-0"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteCollection(collection.id)
                        }}
                      >
                        <Trash2 class="h-3 w-3" />
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>

        {/* Create Collection Form (shown for both mobile and desktop) */}
        <Show when={showCreateForm()}>
          <div class="mb-4 p-3 border border-border rounded-lg bg-muted/30">
            <Input
              value={newCollectionTitle()}
              onInput={(e) => setNewCollectionTitle(e.currentTarget.value)}
              placeholder="Collection name"
              class="mb-2"
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreateCollection()
                if (e.key === "Escape") setShowCreateForm(false)
              }}
              autofocus
            />
            <div class="flex gap-2">
              <Button
                size="sm"
                onClick={handleCreateCollection}
                disabled={
                  !newCollectionTitle().trim() || createCollection.isPending
                }
                class="flex-1"
              >
                Create
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowCreateForm(false)}
              >
                <X class="h-4 w-4" />
              </Button>
            </div>
          </div>
        </Show>

        {/* Main Content - Bookmarked Pairs */}
        <div class="flex-1 min-w-0 overflow-y-auto">
          <Show
            when={selectedCollectionId()}
            fallback={
              <div class="flex items-center justify-center h-full">
                <p class="text-muted-foreground">
                  Select a collection to view bookmarks
                </p>
              </div>
            }
          >
            <Show when={bookmarksQuery.isLoading}>
              <p class="text-sm text-muted-foreground">Loading bookmarks...</p>
            </Show>

            <Show when={!bookmarksQuery.isLoading && bookmarksQuery.data}>
              <div class="space-y-3">
                <For
                  each={bookmarksQuery.data}
                  fallback={
                    <div class="flex items-center justify-center h-full">
                      <p class="text-muted-foreground text-sm">
                        No bookmarks yet. Start bookmarking conversations!
                      </p>
                    </div>
                  }
                >
                  {(bookmark) => (
                    <div class="group relative p-4 border border-border rounded-lg hover:border-primary/50 transition-colors bg-card">
                      {/* Delete button */}
                      <Button
                        size="sm"
                        variant="ghost"
                        class="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity h-8 w-8 p-0"
                        onClick={() => handleDeleteBookmark(bookmark.id)}
                        title="Remove bookmark"
                      >
                        <X class="h-4 w-4" />
                      </Button>

                      {/* Timestamp */}
                      <p class="text-xs text-muted-foreground mb-3">
                        {new Date(bookmark.bookmarked_at).toLocaleDateString(
                          "en-US",
                          {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          }
                        )}
                      </p>

                      {/* Messages */}
                      <div class="space-y-3">
                        <Show when={bookmark.user_message}>
                          <div>
                            <p class="text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wide">
                              You
                            </p>
                            <p class="text-sm leading-relaxed">
                              {bookmark.user_message}
                            </p>
                          </div>
                        </Show>
                        <Show when={bookmark.assistant_message}>
                          <div>
                            <p class="text-xs font-semibold text-primary mb-1 uppercase tracking-wide">
                              Assistant
                            </p>
                            <p class="text-sm leading-relaxed text-muted-foreground">
                              {bookmark.assistant_message}
                            </p>
                          </div>
                        </Show>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </div>
    </Modal>
  )
}

export default LibraryModal
