import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createRoot } from "solid-js"
import { toast } from "sonner-solid"
import { z } from "zod"
import {
  type BookmarkedPair,
  createBookmark as apiCreateBookmark,
  createCollection as apiCreateCollection,
  deleteBookmark as apiDeleteBookmark,
  deleteCollection as apiDeleteCollection,
  moveBookmark as apiMoveBookmark,
  BookmarkedPairSchema,
  PairCollectionSchema,
} from "@/api/bookmarks"
import { useDittoQuery } from "@/lib/useDittoQuery"

// ============================================================================
// Collections Hooks
// ============================================================================

const GetCollectionsResponseSchema = z.object({
  collections: z.array(PairCollectionSchema),
})

const GetBookmarksResponseSchema = z.object({
  bookmarks: z.array(BookmarkedPairSchema),
})

/**
 * Fetch all collections for the current user
 */
export function useCollections() {
  return useDittoQuery({
    queryKey: ["collections"],
    url: (userId) => `/api/v4/users/${userId}/collections`,
    schema: GetCollectionsResponseSchema,
    transform: (data) => data.collections,
  })
}

/**
 * Create a new collection
 */
export function useCreateCollection() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (data: { title: string; description?: string }) =>
      apiCreateCollection(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collections"] })
      toast.success("Collection created")
    },
    onError: (error) => {
      console.error("Failed to create collection:", error)
      toast.error("Failed to create collection")
    },
  }))
}

/**
 * Delete a collection
 */
export function useDeleteCollection() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (collectionId: string) => apiDeleteCollection(collectionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collections"] })
      queryClient.invalidateQueries({ queryKey: ["bookmarks"] })
      toast.success("Collection deleted")
    },
    onError: (error) => {
      console.error("Failed to delete collection:", error)
      toast.error("Failed to remove collection")
    },
  }))
}

// ============================================================================
// Bookmarks Hooks
// ============================================================================

/**
 * Fetch bookmarks, optionally filtered by collection.
 * @param collectionId - Reactive accessor for collection ID. If undefined, fetches ALL bookmarks.
 */
export function useBookmarks(collectionId?: Accessor<string | null>) {
  return useDittoQuery({
    // queryKey uses a getter so it's re-evaluated inside useDittoQuery's
    // reactive factory (solid-query's useQuery(() => ...)) rather than
    // being frozen at hook creation time.
    get queryKey() {
      return collectionId
        ? ["bookmarks", collectionId()]
        : (["bookmarks"] as const)
    },
    url: (userId) => {
      const id = collectionId?.()
      const params = id ? `?collection_id=${encodeURIComponent(id)}` : ""
      return `/api/v4/users/${userId}/bookmarks${params}`
    },
    schema: GetBookmarksResponseSchema,
    transform: (data) => data.bookmarks,
    enabled: () => collectionId === undefined || collectionId() !== null,
    staleTime: 5 * 60 * 1000,
  })
}

/**
 * Create a bookmark
 */
export function useCreateBookmark() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (data: {
      collection_id: string
      conversation_id: string
      user_message?: string
      assistant_message?: string
    }) => apiCreateBookmark(data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["bookmarks"] })
      queryClient.invalidateQueries({
        queryKey: ["bookmarks", variables.collection_id],
      })
      // Toast is handled by BookmarkContext.toggleBookmark
    },
    onError: (error) => {
      console.error("Failed to create bookmark:", error)
      toast.error("Failed to bookmark pair")
    },
  }))
}

/**
 * Delete a bookmark
 */
export function useDeleteBookmark() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (bookmarkId: string) => apiDeleteBookmark(bookmarkId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bookmarks"] })
      toast.success("Bookmark removed")
    },
    onError: (error) => {
      console.error("Failed to delete bookmark:", error)
      toast.error("Failed to remove bookmark")
    },
  }))
}

/**
 * Move a bookmark to a different collection
 */
export function useMoveBookmark() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({
      bookmark,
      targetCollectionId,
    }: {
      bookmark: BookmarkedPair
      targetCollectionId: string
    }) => apiMoveBookmark(bookmark.id, targetCollectionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bookmarks"] })
      toast.success("Bookmark moved")
    },
    onError: (error) => {
      console.error("Failed to move bookmark:", error)
      toast.error("Failed to move bookmark")
    },
  }))
}

/**
 * Get or create the default "Bookmarked" collection.
 * Returns the collection ID of the default collection.
 */
export function useDefaultCollection() {
  const collectionsQuery = useCollections()
  const createCollection = useCreateCollection()

  const getDefaultCollectionId = async (): Promise<string> => {
    // Wait for collections query to settle using a reactive effect instead of polling.
    // 10s timeout guards against infinite hang if query errors or gets stuck.
    if (collectionsQuery.isLoading) {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          dispose()
          reject(new Error("Timed out waiting for collections to load"))
        }, 10_000)

        const dispose = createRoot((disposeRoot) => {
          createEffect(() => {
            if (!collectionsQuery.isLoading) {
              clearTimeout(timeout)
              resolve()
              disposeRoot()
            }
          })
          return disposeRoot
        })
      })
    }

    // Surface query errors rather than silently using an empty array
    if (collectionsQuery.error) {
      throw new Error(
        `Failed to load collections: ${collectionsQuery.error.message}`
      )
    }

    const collections = collectionsQuery.data || []
    const defaultCollection = collections.find((c) => c.title === "Bookmarked")

    if (defaultCollection) {
      return defaultCollection.id
    }

    const newCollection = await createCollection.mutateAsync({
      title: "Bookmarked",
      description: "Quick saves from conversations",
    })

    return newCollection.id
  }

  return { getDefaultCollectionId }
}
