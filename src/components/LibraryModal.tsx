import { useQueryClient } from "@tanstack/solid-query"
import {
  AlertCircle,
  ArrowDownAZ,
  ArrowUpAZ,
  BookmarkCheck,
  ChevronDown,
  Folder,
  FolderInput,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { type BookmarkedPair } from "@/api/bookmarks"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  useBookmarks,
  useCollections,
  useCreateCollection,
  useDeleteBookmark,
  useDeleteCollection,
  useMoveBookmark,
} from "@/hooks/useBookmarks"
import { track } from "@/lib/analytics"

/**
 * LibraryContent - Browse and manage bookmarked conversation pairs
 *
 * Features:
 * - View all collections (folders)
 * - Create new collections
 * - Browse bookmarked pairs by collection
 * - Delete collections and bookmarks
 * - Auto-selects "Bookmarked" collection on open
 * - Mobile-friendly responsive layout
 */
type SortOrder = "newest" | "oldest"

export const LibraryContent: Component = () => {
  const [selectedCollectionId, setSelectedCollectionId] = createSignal<
    string | null
  >(null)
  const [newCollectionTitle, setNewCollectionTitle] = createSignal("")
  const [showCreateForm, setShowCreateForm] = createSignal(false)
  const [showCollectionsDropdown, setShowCollectionsDropdown] =
    createSignal(false)
  const [searchQuery, setSearchQuery] = createSignal("")
  const [sortOrder, setSortOrder] = createSignal<SortOrder>("newest")
  const [selectedBookmark, setSelectedBookmark] =
    createSignal<BookmarkedPair | null>(null)
  const [confirmDeleteCollectionId, setConfirmDeleteCollectionId] =
    createSignal<string | null>(null)
  const [confirmDeleteBookmarkId, setConfirmDeleteBookmarkId] = createSignal<
    string | null
  >(null)
  const [confirmDeleteInModal, setConfirmDeleteInModal] = createSignal(false)
  const [movingBookmarkId, setMovingBookmarkId] = createSignal<string | null>(
    null
  )

  const queryClient = useQueryClient()
  const collectionsQuery = useCollections()
  const createCollection = useCreateCollection()
  const deleteCollection = useDeleteCollection()
  const bookmarksQuery = useBookmarks(selectedCollectionId)
  const deleteBookmark = useDeleteBookmark()
  const moveBookmark = useMoveBookmark()

  const retryCollections = () =>
    queryClient.invalidateQueries({ queryKey: ["collections"] })
  const retryBookmarks = () =>
    queryClient.invalidateQueries({ queryKey: ["bookmarks"] })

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

    track("library", { action: "create_collection" })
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
    track("library", { action: "delete_collection" })
    await deleteCollection.mutateAsync(collectionId)
    if (selectedCollectionId() === collectionId) {
      setSelectedCollectionId(null)
    }
    setConfirmDeleteCollectionId(null)
  }

  const handleDeleteBookmark = async (bookmarkId: string) => {
    track("library", { action: "delete_bookmark" })
    await deleteBookmark.mutateAsync(bookmarkId)
    setConfirmDeleteBookmarkId(null)
    setConfirmDeleteInModal(false)
  }

  const handleMoveBookmark = async (
    bookmark: BookmarkedPair,
    targetCollectionId: string
  ) => {
    track("library", { action: "move_bookmark" })
    setMovingBookmarkId(null)
    await moveBookmark.mutateAsync({ bookmark, targetCollectionId })
  }

  const selectedCollection = () => {
    if (!collectionsQuery.data || !selectedCollectionId()) return null
    return collectionsQuery.data.find((c) => c.id === selectedCollectionId())
  }

  // Filter and sort bookmarks
  const filteredAndSortedBookmarks = createMemo(() => {
    if (bookmarksQuery.isLoading || !bookmarksQuery.data) return []

    let filtered = bookmarksQuery.data

    // Apply search filter
    const query = searchQuery().toLowerCase().trim()
    if (query) {
      filtered = filtered.filter((bookmark) => {
        const userMsg = (bookmark.user_message || "").toLowerCase()
        const assistantMsg = (bookmark.assistant_message || "").toLowerCase()
        return userMsg.includes(query) || assistantMsg.includes(query)
      })
    }

    // Apply sort
    const sorted = [...filtered].sort((a, b) => {
      const dateA = new Date(a.bookmarked_at).getTime()
      const dateB = new Date(b.bookmarked_at).getTime()
      return sortOrder() === "newest" ? dateB - dateA : dateA - dateB
    })

    return sorted
  })

  return (
    <>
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

                <Show when={collectionsQuery.error}>
                  <div class="px-3 py-2 flex items-center gap-2 text-destructive">
                    <AlertCircle class="h-3.5 w-3.5 flex-shrink-0" />
                    <p class="text-xs">Failed to load collections</p>
                    <Button
                      size="sm"
                      variant="ghost"
                      class="h-6 ml-auto text-xs"
                      onClick={retryCollections}
                    >
                      <RefreshCw class="h-3 w-3 mr-1" />
                      Retry
                    </Button>
                  </div>
                </Show>

                <Show
                  when={
                    !collectionsQuery.isLoading &&
                    !collectionsQuery.error &&
                    collectionsQuery.data
                  }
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
              aria-label="Create new collection"
            >
              <Plus class="h-4 w-4" />
            </Button>
          </div>

          {/* Collections List */}
          <div class="space-y-1">
            <Show when={collectionsQuery.isLoading}>
              <p class="text-sm text-muted-foreground px-3 py-2">Loading...</p>
            </Show>

            <Show when={collectionsQuery.error}>
              <div class="px-3 py-2 space-y-2">
                <div class="flex items-center gap-1.5 text-destructive">
                  <AlertCircle class="h-3.5 w-3.5 flex-shrink-0" />
                  <p class="text-xs">Failed to load</p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-7 w-full text-xs"
                  onClick={retryCollections}
                >
                  <RefreshCw class="h-3 w-3 mr-1.5" />
                  Retry
                </Button>
              </div>
            </Show>

            <Show
              when={
                !collectionsQuery.isLoading &&
                !collectionsQuery.error &&
                collectionsQuery.data
              }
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
                      <Show
                        when={confirmDeleteCollectionId() === collection.id}
                        fallback={
                          <Button
                            size="sm"
                            variant="ghost"
                            class="opacity-0 group-hover:opacity-100 transition-opacity h-6 w-6 p-0 hover:bg-destructive/10 hover:text-destructive"
                            onClick={(e) => {
                              e.stopPropagation()
                              setConfirmDeleteCollectionId(collection.id)
                            }}
                            title="Delete collection"
                            aria-label={`Delete collection ${collection.title}`}
                          >
                            <Trash2 class="h-3 w-3" />
                          </Button>
                        }
                      >
                        <div
                          class="flex gap-1 opacity-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="sm"
                            variant="destructive"
                            class="h-6 px-2 text-xs"
                            onClick={() =>
                              handleDeleteCollection(collection.id)
                            }
                            disabled={deleteCollection.isPending}
                          >
                            Yes
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            class="h-6 px-2 text-xs"
                            onClick={() => setConfirmDeleteCollectionId(null)}
                          >
                            No
                          </Button>
                        </div>
                      </Show>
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
                aria-label="Cancel collection creation"
              >
                <X class="h-4 w-4" />
              </Button>
            </div>
          </div>
        </Show>

        {/* Main Content - Bookmarked Pairs */}
        <div class="flex-1 min-w-0 flex flex-col">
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
            {/* Search and Sort Controls */}
            <div class="flex-shrink-0 px-2 md:px-4 pb-4 space-y-3">
              {/* Search Bar */}
              <div class="relative">
                <Search class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  type="text"
                  placeholder="Search bookmarks..."
                  value={searchQuery()}
                  onInput={(e) => setSearchQuery(e.currentTarget.value)}
                  class="pl-10 h-10 bg-background/80 border-border/60 focus:border-primary/50 focus:ring-primary/20"
                />
                <Show when={searchQuery()}>
                  <button
                    onClick={() => setSearchQuery("")}
                    class="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 flex items-center justify-center rounded-full hover:bg-muted transition-colors"
                    title="Clear search"
                    aria-label="Clear search"
                  >
                    <X class="h-3 w-3 text-muted-foreground" />
                  </button>
                </Show>
              </div>

              {/* Sort Controls */}
              <div class="flex items-center gap-2">
                <span class="text-xs text-muted-foreground font-medium">
                  Sort:
                </span>
                <div class="flex gap-1">
                  <Button
                    size="sm"
                    variant={sortOrder() === "newest" ? "default" : "ghost"}
                    onClick={() => setSortOrder("newest")}
                    class="h-7 px-2.5 text-xs"
                  >
                    <ArrowDownAZ class="h-3 w-3 mr-1" />
                    Newest
                  </Button>
                  <Button
                    size="sm"
                    variant={sortOrder() === "oldest" ? "default" : "ghost"}
                    onClick={() => setSortOrder("oldest")}
                    class="h-7 px-2.5 text-xs"
                  >
                    <ArrowUpAZ class="h-3 w-3 mr-1" />
                    Oldest
                  </Button>
                </div>
                <Show when={filteredAndSortedBookmarks().length > 0}>
                  <span class="text-xs text-muted-foreground ml-auto">
                    {filteredAndSortedBookmarks().length} bookmark
                    {filteredAndSortedBookmarks().length !== 1 ? "s" : ""}
                  </span>
                </Show>
              </div>
            </div>

            {/* Scrollable Content */}
            <div class="flex-1 overflow-y-auto px-2 md:px-4">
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

              <Show when={bookmarksQuery.error}>
                <div class="flex items-center justify-center h-full">
                  <div class="text-center space-y-4 max-w-xs">
                    <AlertCircle class="h-12 w-12 text-destructive/60 mx-auto" />
                    <div class="space-y-2">
                      <h3 class="font-semibold text-foreground">
                        Failed to load bookmarks
                      </h3>
                      <p class="text-muted-foreground text-sm">
                        Something went wrong. Please try again.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={retryBookmarks}
                      class="mx-auto"
                    >
                      <RefreshCw class="h-4 w-4 mr-2" />
                      Retry
                    </Button>
                  </div>
                </div>
              </Show>

              <Show
                when={
                  !bookmarksQuery.isLoading &&
                  !bookmarksQuery.error &&
                  bookmarksQuery.data
                }
              >
                <div class="space-y-4 pb-4">
                  <For
                    each={filteredAndSortedBookmarks()}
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
                      const truncateText = (
                        text: string | undefined,
                        maxLength = 200
                      ) => {
                        if (!text) return ""
                        if (text.length <= maxLength) return text
                        return text.substring(0, maxLength).trim() + "..."
                      }

                      return (
                        <div
                          class="group relative p-5 border border-border rounded-xl hover:border-primary/50 transition-all bg-gradient-to-br from-card to-card/50 hover:shadow-md backdrop-blur-sm cursor-pointer"
                          onClick={() => {
                            track("library", {
                              action: "view_bookmark",
                            })
                            setConfirmDeleteBookmarkId(null)
                            setSelectedBookmark(bookmark)
                          }}
                        >
                          {/* Action Buttons */}
                          <div class="absolute top-3 right-3 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button
                              size="sm"
                              variant="ghost"
                              class="h-7 w-7 p-0 hover:bg-primary/10 hover:text-primary"
                              onClick={(e) => {
                                e.stopPropagation()
                                setConfirmDeleteBookmarkId(null)
                                setSelectedBookmark(bookmark)
                              }}
                              title="View details"
                              aria-label="View bookmark details"
                            >
                              <MessageCircle class="h-3.5 w-3.5" />
                            </Button>
                            {/* Move to collection */}
                            <Show
                              when={
                                collectionsQuery.data &&
                                collectionsQuery.data.length > 1
                              }
                            >
                              <div class="relative">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  class="h-7 w-7 p-0 hover:bg-primary/10 hover:text-primary"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setMovingBookmarkId(
                                      movingBookmarkId() === bookmark.id
                                        ? null
                                        : bookmark.id
                                    )
                                  }}
                                  title="Move to collection"
                                  aria-label="Move bookmark to collection"
                                >
                                  <FolderInput class="h-3.5 w-3.5" />
                                </Button>
                                <Show when={movingBookmarkId() === bookmark.id}>
                                  <div
                                    class="absolute right-0 top-8 z-50 min-w-[160px] rounded-lg border border-border bg-card shadow-lg py-1"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <p class="px-3 py-1.5 text-xs font-medium text-muted-foreground">
                                      Move to...
                                    </p>
                                    <For
                                      each={collectionsQuery.data?.filter(
                                        (c) => c.id !== bookmark.collection_id
                                      )}
                                    >
                                      {(collection) => (
                                        <button
                                          class="w-full text-left px-3 py-2 text-sm hover:bg-muted/50 transition-colors flex items-center gap-2"
                                          onClick={() =>
                                            handleMoveBookmark(
                                              bookmark,
                                              collection.id
                                            )
                                          }
                                        >
                                          <Folder class="h-3.5 w-3.5 text-muted-foreground" />
                                          {collection.title}
                                        </button>
                                      )}
                                    </For>
                                  </div>
                                </Show>
                              </div>
                            </Show>
                            <Show
                              when={confirmDeleteBookmarkId() === bookmark.id}
                              fallback={
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  class="h-7 w-7 p-0 hover:bg-destructive/10 hover:text-destructive"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setConfirmDeleteBookmarkId(bookmark.id)
                                  }}
                                  title="Remove bookmark"
                                  aria-label="Remove bookmark"
                                >
                                  <X class="h-3.5 w-3.5" />
                                </Button>
                              }
                            >
                              <div
                                class="flex gap-1 opacity-100"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  class="h-7 px-2 text-xs"
                                  onClick={() =>
                                    handleDeleteBookmark(bookmark.id)
                                  }
                                  disabled={deleteBookmark.isPending}
                                >
                                  Yes
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  class="h-7 px-2 text-xs"
                                  onClick={() =>
                                    setConfirmDeleteBookmarkId(null)
                                  }
                                >
                                  No
                                </Button>
                              </div>
                            </Show>
                          </div>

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
                                  {truncateText(
                                    bookmark.assistant_message,
                                    200
                                  )}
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
            </div>
          </Show>
        </div>
      </div>

      {/* Bookmark Detail Modal */}
      <Show when={selectedBookmark()}>
        {/* Backdrop */}
        <div
          class="fixed inset-0 z-[99999] bg-black/50 backdrop-blur-sm"
          onClick={() => {
            setConfirmDeleteInModal(false)
            setSelectedBookmark(null)
          }}
        />
        {/* Modal Card */}
        <div
          class="fixed z-[100000] bg-background border border-border rounded-xl shadow-2xl max-w-2xl w-[90vw] max-h-[80vh] overflow-hidden"
          style={{
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div class="flex items-center justify-between p-4 border-b border-border bg-gradient-to-r from-primary/5 to-primary/10">
            <div class="flex items-center gap-3">
              <MessageCircle class="h-5 w-5 text-primary" />
              <h3 class="font-semibold text-foreground">Bookmark Details</h3>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setConfirmDeleteInModal(false)
                setSelectedBookmark(null)
              }}
              class="h-8 w-8 p-0 hover:bg-destructive/10 hover:text-destructive"
              aria-label="Close bookmark details"
            >
              <X class="h-4 w-4" />
            </Button>
          </div>

          {/* Content */}
          <div class="overflow-y-auto max-h-[calc(80vh-4rem)] p-6">
            <Show when={selectedBookmark()}>
              {(bookmark) => (
                <div class="space-y-6">
                  {/* Timestamp */}
                  <div class="flex items-center gap-2 text-xs text-muted-foreground">
                    <div class="h-1 w-1 rounded-full bg-primary/60" />
                    <span>
                      Saved on{" "}
                      {bookmark().bookmarked_at.toLocaleDateString("en-US", {
                        month: "long",
                        day: "numeric",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  {/* Messages with markdown rendering */}
                  <div class="space-y-4">
                    <Show when={bookmark().user_message}>
                      <div class="space-y-2">
                        <div class="flex items-center gap-2">
                          <div class="h-0.5 w-10 bg-gradient-to-r from-primary/60 to-transparent rounded-full" />
                          <span class="text-xs font-bold text-primary/80 uppercase tracking-wider">
                            You
                          </span>
                        </div>
                        <div class="bg-muted/30 rounded-xl p-4 border border-border/50">
                          <div class="prose prose-sm dark:prose-invert max-w-none">
                            <MarkdownRenderer>
                              {bookmark().user_message!}
                            </MarkdownRenderer>
                          </div>
                        </div>
                      </div>
                    </Show>

                    <Show when={bookmark().assistant_message}>
                      <div class="space-y-2">
                        <div class="flex items-center gap-2">
                          <div class="h-0.5 w-10 bg-gradient-to-r from-primary/40 to-transparent rounded-full" />
                          <span class="text-xs font-bold text-primary/60 uppercase tracking-wider">
                            Assistant
                          </span>
                        </div>
                        <div class="bg-muted/30 rounded-xl p-4 border border-border/50">
                          <div class="prose prose-sm dark:prose-invert max-w-none">
                            <MarkdownRenderer>
                              {bookmark().assistant_message!}
                            </MarkdownRenderer>
                          </div>
                        </div>
                      </div>
                    </Show>
                  </div>

                  {/* Actions */}
                  <div class="flex flex-col gap-2 pt-4 border-t border-border">
                    {/* Move to collection */}
                    <Show
                      when={
                        collectionsQuery.data &&
                        collectionsQuery.data.filter(
                          (c) => c.id !== bookmark().collection_id
                        ).length > 0
                      }
                    >
                      <div class="relative w-full">
                        <Button
                          variant="outline"
                          class="w-full justify-start"
                          onClick={() =>
                            setMovingBookmarkId(
                              movingBookmarkId() === bookmark().id
                                ? null
                                : bookmark().id
                            )
                          }
                        >
                          <FolderInput class="h-4 w-4 mr-2" />
                          Move to collection
                          <ChevronDown class="h-4 w-4 ml-auto" />
                        </Button>
                        <Show when={movingBookmarkId() === bookmark().id}>
                          <div class="absolute bottom-full left-0 right-0 z-50 mb-1 rounded-lg border border-border bg-card shadow-lg py-1">
                            <For
                              each={collectionsQuery.data?.filter(
                                (c) => c.id !== bookmark().collection_id
                              )}
                            >
                              {(collection) => (
                                <button
                                  class="w-full text-left px-3 py-2 text-sm hover:bg-muted/50 transition-colors flex items-center gap-2"
                                  onClick={() => {
                                    handleMoveBookmark(
                                      bookmark(),
                                      collection.id
                                    )
                                    setSelectedBookmark(null)
                                  }}
                                >
                                  <Folder class="h-4 w-4 text-muted-foreground" />
                                  {collection.title}
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>
                      </div>
                    </Show>
                    <div class="flex gap-2">
                      <Button
                        variant="outline"
                        onClick={() => {
                          setConfirmDeleteInModal(false)
                          setSelectedBookmark(null)
                        }}
                        class="flex-1"
                      >
                        Close
                      </Button>
                      <Show
                        when={confirmDeleteInModal()}
                        fallback={
                          <Button
                            variant="destructive"
                            onClick={() => setConfirmDeleteInModal(true)}
                            class="flex-1"
                          >
                            <Trash2 class="h-4 w-4 mr-2" />
                            Delete
                          </Button>
                        }
                      >
                        <Button
                          variant="destructive"
                          onClick={async () => {
                            await handleDeleteBookmark(bookmark().id)
                            setSelectedBookmark(null)
                          }}
                          disabled={deleteBookmark.isPending}
                          class="flex-1"
                        >
                          <Trash2 class="h-4 w-4 mr-2" />
                          Confirm Delete?
                        </Button>
                      </Show>
                    </div>
                  </div>
                </div>
              )}
            </Show>
          </div>
        </div>
      </Show>
    </>
  )
}
