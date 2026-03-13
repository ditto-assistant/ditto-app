import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ============================================================================
// Types
// ============================================================================

export const PairCollectionSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
})

export const BookmarkedPairSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  collection_id: z.string(),
  conversation_id: z.string(),
  bookmarked_at: z.coerce.date(),
  user_message: z.string().optional(),
  assistant_message: z.string().optional(),
})

export type PairCollection = z.infer<typeof PairCollectionSchema>
export type BookmarkedPair = z.infer<typeof BookmarkedPairSchema>

const GetCollectionsResponseSchema = z.object({
  collections: z.array(PairCollectionSchema),
})

const GetBookmarksResponseSchema = z.object({
  bookmarks: z.array(BookmarkedPairSchema),
})

// ============================================================================
// Collections API
// ============================================================================

/**
 * Create a new collection for organizing bookmarked pairs
 * @example
 * const collection = await createCollection({ title: "Coding Help", description: "Helpful programming discussions" })
 */
export async function createCollection(data: {
  title: string
  description?: string
}) {
  const url = (userId: string) => `/api/v4/users/${userId}/collections`
  return await fetchDittoAPIOrThrow(url, PairCollectionSchema, {
    method: "POST",
    body: data,
  })
}

/**
 * Get all collections for the current user
 * @example
 * const { collections } = await getCollections()
 */
export async function getCollections() {
  const url = (userId: string) => `/api/v4/users/${userId}/collections`
  return await fetchDittoAPIOrThrow(url, GetCollectionsResponseSchema)
}

/**
 * Update a collection's title or description
 * @example
 * const updated = await updateCollection("collection-id", { title: "New Title" })
 */
export async function updateCollection(
  collectionId: string,
  data: { title?: string; description?: string }
) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/collections/${collectionId}`
  return await fetchDittoAPIOrThrow(url, PairCollectionSchema, {
    method: "PATCH",
    body: data,
  })
}

/**
 * Delete a collection and all its bookmarks
 * @example
 * await deleteCollection("collection-id")
 */
export async function deleteCollection(collectionId: string) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/collections/${collectionId}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
}

// ============================================================================
// Bookmarks API
// ============================================================================

/**
 * Bookmark a conversation pair
 * @example
 * const bookmark = await createBookmark({
 *   collection_id: "my-collection",
 *   conversation_id: "pair-123",
 *   user_message: "How do I...",
 *   assistant_message: "Here's how..."
 * })
 */
export async function createBookmark(data: {
  collection_id: string
  conversation_id: string
  user_message?: string
  assistant_message?: string
}) {
  const url = (userId: string) => `/api/v4/users/${userId}/bookmarks`
  return await fetchDittoAPIOrThrow(url, BookmarkedPairSchema, {
    method: "POST",
    body: data,
  })
}

/**
 * Get bookmarks, optionally filtered by collection
 * @example
 * const { bookmarks } = await getBookmarks() // All bookmarks
 * const { bookmarks } = await getBookmarks("collection-id") // Bookmarks in a specific collection
 */
export async function getBookmarks(collectionId?: string) {
  const params = collectionId
    ? `?collection_id=${encodeURIComponent(collectionId)}`
    : ""
  const url = (userId: string) => `/api/v4/users/${userId}/bookmarks${params}`
  return await fetchDittoAPIOrThrow(url, GetBookmarksResponseSchema)
}

/**
 * Remove a bookmark
 * @example
 * await deleteBookmark("bookmark-id")
 */
export async function deleteBookmark(bookmarkId: string) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/bookmarks/${bookmarkId}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
}

/**
 * Move a bookmark to a different collection.
 * Implemented as delete + create since the backend has no PATCH endpoint.
 */
export async function moveBookmark(
  bookmark: BookmarkedPair,
  targetCollectionId: string
) {
  await deleteBookmark(bookmark.id)
  return await createBookmark({
    collection_id: targetCollectionId,
    conversation_id: bookmark.conversation_id,
    user_message: bookmark.user_message,
    assistant_message: bookmark.assistant_message,
  })
}
