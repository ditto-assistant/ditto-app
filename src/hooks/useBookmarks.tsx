import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor } from "solid-js"
import { toast } from "sonner-solid"
import { z } from "zod"
import {
  createBookmark as apiCreateBookmark,
  createCollection as apiCreateCollection,
  deleteBookmark as apiDeleteBookmark,
  deleteCollection as apiDeleteCollection,
  getBookmarks as apiGetBookmarks,
  getCollections as apiGetCollections,
  updateCollection as apiUpdateCollection,
  type BookmarkedPair,
  BookmarkedPairSchema,
  type PairCollection,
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
 * Fetch bookmarks, optionally filtered by collection
 * @param collectionId - Reactive accessor for collection ID to enable reactive query keys. If undefined, fetches ALL bookmarks.
 */
export function useBookmarks(collectionId?: Accessor<string | null>) {
  const id = collectionId?.()
  return useDittoQuery({
    queryKey: ["bookmarks", id],
    url: (userId) => {
      const params = id ? `?collection_id=${encodeURIComponent(id)}` : ""
      return `/api/v4/users/${userId}/bookmarks${params}`
    },
    schema: GetBookmarksResponseSchema,
    transform: (data) => data.bookmarks,
    // If no collectionId accessor provided, fetch all bookmarks
    // If collectionId accessor provided, only fetch when it's not null
    enabled: () => collectionId === undefined || collectionId() !== null,
    // Bookmarks rarely change — aggressive caching prevents refetch storms
    // that destabilize scroll position. MessageActions calls useBookmarks()
    // per-message, so N messages = N subscribers. Without staleTime, every
    // window focus or mount triggers N refetches that cascade through the
    // For loop and reset scrollTop.
    staleTime: 5 * 60 * 1000, // 5 minutes
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  })
}

/**
 * Append a new bookmark into all cached bookmark query entries.
 *
 * useDittoQuery appends userId to the queryKey, and useBookmarks can be called
 * with or without a collectionId — so there are multiple cache entries starting
 * with ["bookmarks"]. We iterate all of them and surgically append so no refetch
 * is triggered and ChatFeed scroll position is preserved.
 */
function appendToBookmarksCache(
  queryClient: ReturnType<typeof useQueryClient>,
  newBookmark: BookmarkedPair
) {
  queryClient
    .getQueryCache()
    .findAll({ queryKey: ["bookmarks"] })
    .forEach(({ queryKey }) => {
      // Only append to the "all bookmarks" query or the matching collection query.
      // queryKey shape: ["bookmarks", collectionId | undefined, userId]
      const collectionId = queryKey[1] as string | undefined
      if (
        collectionId === undefined ||
        collectionId === newBookmark.collection_id
      ) {
        queryClient.setQueryData(
          queryKey,
          (old: BookmarkedPair[] | undefined) =>
            old ? [...old, newBookmark] : [newBookmark]
        )
      }
    })
}

/**
 * Create a bookmark
 *
 * Uses setQueryData instead of invalidateQueries to avoid triggering refetch
 * storms that reset ChatFeed scrollTop. useBookmarks() is mounted per-message
 * (N subscribers), so any invalidation cascades through the SolidJS For loop,
 * replaces all object references, and causes the browser to clamp scrollTop to 0.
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
    onSuccess: (newBookmark) => {
      appendToBookmarksCache(queryClient, newBookmark)
      // Toast with action is handled by BookmarkButton
    },
    onError: (error) => {
      console.error("Failed to create bookmark:", error)
      toast.error("Failed to bookmark pair")
    },
  }))
}

/**
 * Delete a bookmark
 *
 * Uses setQueryData instead of invalidateQueries — same reason as useCreateBookmark.
 * Filters the deleted bookmark out of every cached bookmarks list so no refetch
 * is triggered and ChatFeed scroll position is preserved.
 */
export function useDeleteBookmark() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (bookmarkId: string) => apiDeleteBookmark(bookmarkId),
    onSuccess: (_, bookmarkId) => {
      // Remove from all cached bookmark queries (all-bookmarks + per-collection)
      queryClient
        .getQueryCache()
        .findAll({ queryKey: ["bookmarks"] })
        .forEach(({ queryKey }) => {
          queryClient.setQueryData(
            queryKey,
            (old: BookmarkedPair[] | undefined) =>
              old ? old.filter((b) => b.id !== bookmarkId) : old
          )
        })
      toast.success("Bookmark removed")
    },
    onError: (error) => {
      console.error("Failed to delete bookmark:", error)
      toast.error("Failed to remove bookmark")
    },
  }))
}

/**
 * Get or create the default "Bookmarked" collection
 * Returns the collection ID of the default collection
 */
export function useDefaultCollection() {
  const collectionsQuery = useCollections()
  const createCollection = useCreateCollection()

  const getDefaultCollectionId = async (): Promise<string> => {
    // Wait for collections to load
    if (collectionsQuery.isLoading) {
      await new Promise((resolve) => {
        const interval = setInterval(() => {
          if (!collectionsQuery.isLoading) {
            clearInterval(interval)
            resolve(undefined)
          }
        }, 100)
      })
    }

    const collections = collectionsQuery.data || []

    // Look for existing "Bookmarked" collection
    const defaultCollection = collections.find((c) => c.title === "Bookmarked")

    if (defaultCollection) {
      return defaultCollection.id
    }

    // Create default collection
    const newCollection = await createCollection.mutateAsync({
      title: "Bookmarked",
      description: "Quick saves from conversations",
    })

    return newCollection.id
  }

  return { getDefaultCollectionId }
}
