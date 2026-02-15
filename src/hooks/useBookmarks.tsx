import {
  createMutation,
  createQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  createBookmark as apiCreateBookmark,
  createCollection as apiCreateCollection,
  deleteBookmark as apiDeleteBookmark,
  deleteCollection as apiDeleteCollection,
  getBookmarks as apiGetBookmarks,
  getCollections as apiGetCollections,
  updateCollection as apiUpdateCollection,
  type BookmarkedPair,
  type PairCollection,
} from "@/api/bookmarks"

// ============================================================================
// Collections Hooks
// ============================================================================

/**
 * Fetch all collections for the current user
 */
export function useCollections() {
  return createQuery(() => ({
    queryKey: ["collections"],
    queryFn: async () => {
      const result = await apiGetCollections()
      return result.collections
    },
  }))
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
 * Update a collection
 */
export function useUpdateCollection() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({
      collectionId,
      data,
    }: {
      collectionId: string
      data: { title?: string; description?: string }
    }) => apiUpdateCollection(collectionId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collections"] })
      toast.success("Collection updated")
    },
    onError: (error) => {
      console.error("Failed to update collection:", error)
      toast.error("Failed to update collection")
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
      toast.error("Failed to delete collection")
    },
  }))
}

// ============================================================================
// Bookmarks Hooks
// ============================================================================

/**
 * Fetch bookmarks, optionally filtered by collection
 */
export function useBookmarks(collectionId?: string) {
  return createQuery(() => ({
    queryKey: ["bookmarks", collectionId],
    queryFn: async () => {
      const result = await apiGetBookmarks(collectionId)
      return result.bookmarks
    },
  }))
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
      toast.success("Pair bookmarked")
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
