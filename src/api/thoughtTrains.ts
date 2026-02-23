/**
 * Thought Trains API - Backend storage for user-curated context seeds
 *
 * Thought trains are named collections of subjects and memories that users
 * drag into a workspace. The active thought train is injected into the agent's
 * system prompt as additional context.
 *
 * Endpoints:
 *   POST   /api/v4/users/{user_id}/thought-trains                              - Create train
 *   GET    /api/v4/users/{user_id}/thought-trains                              - List all trains
 *   PATCH  /api/v4/users/{user_id}/thought-trains/{train_id}                   - Update train
 *   DELETE /api/v4/users/{user_id}/thought-trains/{train_id}                   - Delete train
 *   POST   /api/v4/users/{user_id}/thought-trains/{train_id}/items             - Add item
 *   DELETE /api/v4/users/{user_id}/thought-trains/{train_id}/items/{item_id}   - Remove item
 *   POST   /api/v4/users/{user_id}/thought-trains/{train_id}/items/reorder     - Reorder items
 *   POST   /api/v4/users/{user_id}/thought-trains/set-active                   - Set/clear active
 */

import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ============================================================================
// Types
// ============================================================================

export const ThoughtTrainItemSchema = z.object({
  id: z.number(),
  thought_train_id: z.number(),
  item_type: z.enum(["subject", "memory"]),
  reference_id: z.string(),
  label: z.string(),
  position: z.number(),
  created_at: z.string(),
})

export const ThoughtTrainSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  name: z.string(),
  is_active: z.boolean(),
  items: z.array(ThoughtTrainItemSchema),
  created_at: z.string(),
  updated_at: z.string(),
})

export const GetThoughtTrainsResponseSchema = z.object({
  thought_trains: z.array(ThoughtTrainSchema),
})

export type ThoughtTrainItem = z.infer<typeof ThoughtTrainItemSchema>
export type ThoughtTrain = z.infer<typeof ThoughtTrainSchema>

export const MAX_THOUGHT_TRAINS = 10
export const MAX_ITEMS_PER_TRAIN = 20

// ============================================================================
// API Functions
// ============================================================================

/**
 * Fetch all thought trains for the current user.
 */
export async function getThoughtTrains(): Promise<ThoughtTrain[]> {
  const data = await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains`,
    GetThoughtTrainsResponseSchema
  )
  return data.thought_trains
}

/**
 * Create a new thought train.
 */
export async function createThoughtTrain(
  name: string
): Promise<ThoughtTrain> {
  return await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains`,
    ThoughtTrainSchema,
    {
      method: "POST",
      body: { name },
    }
  )
}

/**
 * Update a thought train's name.
 */
export async function updateThoughtTrain(
  trainId: number,
  updates: { name?: string }
): Promise<ThoughtTrain> {
  return await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains/${trainId}`,
    ThoughtTrainSchema,
    {
      method: "PATCH",
      body: updates,
    }
  )
}

/**
 * Delete a thought train permanently.
 */
export async function deleteThoughtTrain(trainId: number): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains/${trainId}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

/**
 * Add an item (subject or memory) to a thought train.
 */
export async function addThoughtTrainItem(
  trainId: number,
  item: {
    item_type: "subject" | "memory"
    reference_id: string
    label: string
  }
): Promise<ThoughtTrainItem> {
  return await fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/thought-trains/${trainId}/items`,
    ThoughtTrainItemSchema,
    {
      method: "POST",
      body: item,
    }
  )
}

/**
 * Remove an item from a thought train.
 */
export async function removeThoughtTrainItem(
  trainId: number,
  itemId: number
): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/thought-trains/${trainId}/items/${itemId}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

/**
 * Reorder items within a thought train.
 */
export async function reorderThoughtTrainItems(
  trainId: number,
  itemIds: number[]
): Promise<ThoughtTrain> {
  return await fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/thought-trains/${trainId}/items/reorder`,
    ThoughtTrainSchema,
    {
      method: "POST",
      body: { item_ids: itemIds },
    }
  )
}

/**
 * Set or clear the active thought train.
 * Pass null to deactivate all trains.
 */
export async function setActiveThoughtTrain(
  trainId: number | null
): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains/set-active`,
    z.unknown(),
    {
      method: "POST",
      body: { thought_train_id: trainId },
    }
  )
}
