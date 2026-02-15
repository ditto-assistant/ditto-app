import { BookmarkCheck, Folder, Plus, Trash2 } from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  useBookmarks,
  useCollections,
  useCreateCollection,
  useDeleteCollection,
} from "@/hooks/useBookmarks"

interface LibraryModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * LibraryModal - Browse and manage bookmarked conversation pairs
 *
 * Features:
 * - View all collections (folders)
 * - Create new collections
 * - Browse bookmarked pairs by collection
 * - Delete collections
 */
const LibraryModal: Component<LibraryModalProps> = (props) => {
  const [selectedCollectionId, setSelectedCollectionId] = createSignal<
    string | null
  >(null)
  const [newCollectionTitle, setNewCollectionTitle] = createSignal("")
  const [newCollectionDescription, setNewCollectionDescription] =
    createSignal("")
  const [showCreateForm, setShowCreateForm] = createSignal(false)

  const collectionsQuery = useCollections()
  const createCollection = useCreateCollection()
  const deleteCollection = useDeleteCollection()
  const bookmarksQuery = useBookmarks(selectedCollectionId() || undefined)

  const handleCreateCollection = async () => {
    const title = newCollectionTitle().trim()
    if (!title) return

    await createCollection.mutateAsync({
      title,
      description: newCollectionDescription().trim() || undefined,
    })

    // Reset form
    setNewCollectionTitle("")
    setNewCollectionDescription("")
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

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-4xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bookmark Library</DialogTitle>
          <DialogDescription>
            Organize and browse your saved conversation pairs
          </DialogDescription>
        </DialogHeader>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
          {/* Left Sidebar - Collections */}
          <div class="md:col-span-1 border-r pr-4">
            <div class="flex items-center justify-between mb-4">
              <h3 class="text-lg font-semibold">Collections</h3>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowCreateForm(!showCreateForm())}
              >
                <Plus class="h-4 w-4" />
              </Button>
            </div>

            {/* Create Collection Form */}
            <Show when={showCreateForm()}>
              <Card class="mb-4">
                <CardHeader>
                  <CardTitle class="text-sm">New Collection</CardTitle>
                </CardHeader>
                <CardContent class="space-y-2">
                  <div>
                    <Label for="collection-title">Title</Label>
                    <Input
                      id="collection-title"
                      value={newCollectionTitle()}
                      onInput={(e) =>
                        setNewCollectionTitle(e.currentTarget.value)
                      }
                      placeholder="e.g., Coding Tips"
                    />
                  </div>
                  <div>
                    <Label for="collection-description">
                      Description (optional)
                    </Label>
                    <Input
                      id="collection-description"
                      value={newCollectionDescription()}
                      onInput={(e) =>
                        setNewCollectionDescription(e.currentTarget.value)
                      }
                      placeholder="Helpful programming discussions"
                    />
                  </div>
                  <div class="flex gap-2">
                    <Button
                      size="sm"
                      onClick={handleCreateCollection}
                      disabled={
                        !newCollectionTitle().trim() ||
                        createCollection.isPending
                      }
                    >
                      Create
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setShowCreateForm(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </Show>

            {/* Collections List */}
            <div class="space-y-2">
              <Show when={collectionsQuery.isLoading}>
                <p class="text-sm text-muted-foreground">
                  Loading collections...
                </p>
              </Show>

              <Show when={!collectionsQuery.isLoading && collectionsQuery.data}>
                <For
                  each={collectionsQuery.data}
                  fallback={
                    <p class="text-sm text-muted-foreground">
                      No collections yet. Create one to organize your bookmarks!
                    </p>
                  }
                >
                  {(collection) => (
                    <Card
                      class={`cursor-pointer transition-colors ${
                        selectedCollectionId() === collection.id
                          ? "border-primary"
                          : "hover:border-gray-400"
                      }`}
                      onClick={() => setSelectedCollectionId(collection.id)}
                    >
                      <CardHeader class="p-3">
                        <div class="flex items-start justify-between">
                          <div class="flex items-center gap-2">
                            <Folder class="h-4 w-4" />
                            <div>
                              <CardTitle class="text-sm">
                                {collection.title}
                              </CardTitle>
                              <Show when={collection.description}>
                                <CardDescription class="text-xs">
                                  {collection.description}
                                </CardDescription>
                              </Show>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteCollection(collection.id)
                            }}
                          >
                            <Trash2 class="h-3 w-3" />
                          </Button>
                        </div>
                      </CardHeader>
                    </Card>
                  )}
                </For>
              </Show>
            </div>
          </div>

          {/* Right Panel - Bookmarked Pairs */}
          <div class="md:col-span-2">
            <Show
              when={selectedCollectionId()}
              fallback={
                <div class="flex items-center justify-center h-full text-muted-foreground">
                  <p>Select a collection to view bookmarks</p>
                </div>
              }
            >
              <h3 class="text-lg font-semibold mb-4 flex items-center gap-2">
                <BookmarkCheck class="h-5 w-5" />
                Bookmarked Pairs
              </h3>

              <Show when={bookmarksQuery.isLoading}>
                <p class="text-sm text-muted-foreground">
                  Loading bookmarks...
                </p>
              </Show>

              <Show when={!bookmarksQuery.isLoading && bookmarksQuery.data}>
                <div class="space-y-4">
                  <For
                    each={bookmarksQuery.data}
                    fallback={
                      <p class="text-sm text-muted-foreground">
                        No bookmarks in this collection yet.
                      </p>
                    }
                  >
                    {(bookmark) => (
                      <Card>
                        <CardHeader>
                          <CardDescription class="text-xs">
                            {new Date(
                              bookmark.bookmarked_at
                            ).toLocaleDateString()}
                          </CardDescription>
                        </CardHeader>
                        <CardContent class="space-y-2">
                          <Show when={bookmark.user_message}>
                            <div>
                              <p class="text-xs font-semibold text-muted-foreground">
                                You
                              </p>
                              <p class="text-sm">{bookmark.user_message}</p>
                            </div>
                          </Show>
                          <Show when={bookmark.assistant_message}>
                            <div>
                              <p class="text-xs font-semibold text-muted-foreground">
                                Assistant
                              </p>
                              <p class="text-sm">
                                {bookmark.assistant_message}
                              </p>
                            </div>
                          </Show>
                        </CardContent>
                      </Card>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default LibraryModal
