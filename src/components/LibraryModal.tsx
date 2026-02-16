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
      <div class="flex flex-col md:flex-row h-full gap-4 md:gap-6 p-4 md:p-6">
        {/* Mobile Collection Dropdown */}
        <div class="md:hidden relative">
          <Button
            variant="outline"
            class="w-full justify-between h-11 px-4 bg-gradient-to-br from-card to-card/50 border-border/60 hover:border-primary/40"
            onClick={() =>
              setShowCollectionsDropdown(!showCollectionsDropdown())
            }
          >
            <div class="flex items-center gap-2.5">
              <Folder class="h-4 w-4 text-primary/70" />
              <span class="truncate font-medium">
                {selectedCollection()?.title || "Select collection"}
              </span>
            </div>
            <ChevronDown class="h-4 w-4 ml-2 text-muted-foreground" />
          </Button>

          <Show when={showCollectionsDropdown()}>
            <div class="absolute z-10 w-full mt-2 bg-background/95 backdrop-blur-md border border-border/60 rounded-xl shadow-xl max-h-64 overflow-y-auto">
              <div class="p-3">
                <Button
                  size="sm"
                  variant="ghost"
                  class="w-full justify-start mb-2 hover:bg-primary/10 hover:text-primary transition-colors rounded-lg h-9"
                  onClick={() => {
                    setShowCreateForm(!showCreateForm())
                    setShowCollectionsDropdown(false)
                  }}
                >
                  <Plus class="h-4 w-4 mr-2" />
                  <span class="font-medium">New Collection</span>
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
                        class={`w-full text-left px-3 py-2.5 rounded-lg text-sm transition-all ${
                          selectedCollectionId() === collection.id
                            ? "bg-gradient-to-r from-primary/10 to-primary/5 text-primary font-semibold border border-primary/20"
                            : "hover:bg-muted/50 border border-transparent"
                        }`}
                        onClick={() => {
                          setSelectedCollectionId(collection.id)
                          setShowCollectionsDropdown(false)
                        }}
                      >
                        <div class="flex items-center gap-2.5">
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
        <div class="hidden md:block w-56 flex-shrink-0 border-r border-border pr-6 pl-4">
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
                    class={`group flex items-center justify-between px-3 py-2.5 rounded-lg cursor-pointer transition-all ${
                      selectedCollectionId() === collection.id
                        ? "bg-gradient-to-r from-primary/10 to-primary/5 text-primary font-semibold border border-primary/20 shadow-sm"
                        : "hover:bg-muted/50 text-foreground border border-transparent"
                    }`}
                    onClick={() => setSelectedCollectionId(collection.id)}
                  >
                    <div class="flex items-center gap-2.5 flex-1 min-w-0">
                      <Folder class="h-4 w-4 flex-shrink-0" />
                      <span class="text-sm truncate">{collection.title}</span>
                    </div>
                    <Show when={collection.title !== "Bookmarked"}>
                      <Button
                        size="sm"
                        variant="ghost"
                        class="opacity-0 group-hover:opacity-100 transition-opacity h-6 w-6 p-0 hover:bg-destructive/10 hover:text-destructive"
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
          <div class="mb-4 p-4 border border-primary/20 rounded-xl bg-gradient-to-br from-primary/5 to-primary/10 backdrop-blur-sm shadow-sm">
            <Input
              value={newCollectionTitle()}
              onInput={(e) => setNewCollectionTitle(e.currentTarget.value)}
              placeholder="Collection name..."
              class="mb-3 h-10 bg-background/80 border-border/60 focus:border-primary/50 focus:ring-primary/20"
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
                class="flex-1 h-9 font-medium"
              >
                {createCollection.isPending ? (
                  <>
                    <div class="h-3 w-3 border-2 border-background/30 border-t-background rounded-full animate-spin mr-2" />
                    Creating...
                  </>
                ) : (
                  "Create Collection"
                )}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowCreateForm(false)}
                class="h-9 w-9 p-0 hover:bg-destructive/10 hover:text-destructive"
              >
                <X class="h-4 w-4" />
              </Button>
            </div>
          </div>
        </Show>

        {/* Main Content - Bookmarked Pairs */}
        <div class="flex-1 min-w-0 overflow-y-auto px-2 md:px-4">
          <Show
            when={selectedCollectionId()}
            fallback={
              <div class="flex items-center justify-center h-full">
                <div class="text-center space-y-3">
                  <BookmarkCheck class="h-12 w-12 text-muted-foreground/40 mx-auto" />
                  <p class="text-muted-foreground text-sm">
                    Select a collection to view bookmarks
                  </p>
                </div>
              </div>
            }
          >
            <Show when={bookmarksQuery.isLoading}>
              <div class="flex items-center justify-center h-full">
                <div class="text-center space-y-3">
                  <div class="h-8 w-8 border-2 border-primary/30 border-t-primary rounded-full animate-spin mx-auto" />
                  <p class="text-sm text-muted-foreground">
                    Loading bookmarks...
                  </p>
                </div>
              </div>
            </Show>

            <Show when={!bookmarksQuery.isLoading && bookmarksQuery.data}>
              <div class="space-y-4 pb-4">
                <For
                  each={bookmarksQuery.data}
                  fallback={
                    <div class="flex items-center justify-center h-full py-12">
                      <div class="text-center space-y-4 max-w-xs">
                        <div class="relative">
                          <BookmarkCheck class="h-16 w-16 text-muted-foreground/30 mx-auto" />
                          <div class="absolute inset-0 bg-primary/5 rounded-full blur-xl" />
                        </div>
                        <div class="space-y-2">
                          <h3 class="font-semibold text-foreground">
                            No bookmarks yet
                          </h3>
                          <p class="text-muted-foreground text-sm leading-relaxed">
                            Start bookmarking your favorite conversations to
                            save them here!
                          </p>
                        </div>
                      </div>
                    </div>
                  }
                >
                  {(bookmark) => {
                    // Truncate text like CardView - show first 200 chars with ellipsis
                    const truncateText = (text: string, maxLength = 200) => {
                      if (!text) return ""
                      if (text.length <= maxLength) return text
                      return text.substring(0, maxLength).trim() + "..."
                    }

                    return (
                      <div class="group relative p-5 border border-border rounded-xl hover:border-primary/50 transition-all bg-gradient-to-br from-card to-card/50 hover:shadow-md backdrop-blur-sm">
                        {/* Delete button */}
                        <Button
                          size="sm"
                          variant="ghost"
                          class="absolute top-3 right-3 opacity-0 group-hover:opacity-100 transition-opacity h-7 w-7 p-0 hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => handleDeleteBookmark(bookmark.id)}
                          title="Remove bookmark"
                        >
                          <X class="h-3.5 w-3.5" />
                        </Button>

                        {/* Timestamp */}
                        <div class="flex items-center gap-2 mb-4">
                          <div class="h-1 w-1 rounded-full bg-primary/60" />
                          <p class="text-xs text-muted-foreground/70 font-medium">
                            {new Date(
                              bookmark.bookmarked_at
                            ).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </p>
                        </div>

                        {/* Messages */}
                        <div class="space-y-4">
                          <Show when={bookmark.user_message}>
                            <div class="space-y-1.5">
                              <div class="flex items-center gap-2">
                                <div class="h-0.5 w-8 bg-gradient-to-r from-primary/60 to-transparent rounded-full" />
                                <p class="text-[10px] font-bold text-primary/80 uppercase tracking-wider">
                                  You
                                </p>
                              </div>
                              <p class="text-sm leading-relaxed text-foreground/90 pl-1">
                                {truncateText(bookmark.user_message, 200)}
                              </p>
                            </div>
                          </Show>
                          <Show when={bookmark.assistant_message}>
                            <div class="space-y-1.5">
                              <div class="flex items-center gap-2">
                                <div class="h-0.5 w-8 bg-gradient-to-r from-primary/40 to-transparent rounded-full" />
                                <p class="text-[10px] font-bold text-primary/60 uppercase tracking-wider">
                                  Assistant
                                </p>
                              </div>
                              <p class="text-sm leading-relaxed text-muted-foreground/90 pl-1">
                                {truncateText(bookmark.assistant_message, 200)}
                              </p>
                            </div>
                          </Show>
                        </div>
                      </div>
                    )
                  }}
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
