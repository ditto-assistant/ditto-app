/**
 * Thought Trains API - Backend storage for user-curated context seeds
 *
 * Thought trains are named collections of subjects and memories arranged on
 * a 2D canvas with arrow connections between nodes. The active thought train
 * is injected into the agent's system prompt as additional context.
 */

import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ============================================================================
// Types
// ============================================================================

export const ThoughtTrainItemSchema = z.object({
  id: z.number(),
  thought_train_id: z.number(),
  item_type: z.enum(["subject", "memory", "note"]),
  reference_id: z.string(),
  label: z.string(),
  position: z.number(),
  x: z.number(),
  y: z.number(),
  content: z.string().optional(),
  created_at: z.string(),
})

export const ThoughtTrainEdgeSchema = z.object({
  id: z.number(),
  thought_train_id: z.number(),
  source_item_id: z.number(),
  target_item_id: z.number(),
  created_at: z.string(),
})

export const ThoughtTrainSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  name: z.string(),
  is_active: z.boolean(),
  items: z.array(ThoughtTrainItemSchema),
  edges: z.array(ThoughtTrainEdgeSchema),
  created_at: z.string(),
  updated_at: z.string(),
})

export const GetThoughtTrainsResponseSchema = z.object({
  thought_trains: z.array(ThoughtTrainSchema),
})

export type ThoughtTrainItem = z.infer<typeof ThoughtTrainItemSchema>
export type ThoughtTrainEdge = z.infer<typeof ThoughtTrainEdgeSchema>
export type ThoughtTrain = z.infer<typeof ThoughtTrainSchema>

export const MAX_THOUGHT_TRAINS = 10
export const MAX_ITEMS_PER_TRAIN = 20

// ============================================================================
// API Functions
// ============================================================================

export async function getThoughtTrains(): Promise<ThoughtTrain[]> {
  const data = await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains`,
    GetThoughtTrainsResponseSchema
  )
  return data.thought_trains
}

export async function createThoughtTrain(name: string): Promise<ThoughtTrain> {
  return await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains`,
    ThoughtTrainSchema,
    {
      method: "POST",
      body: { name },
    }
  )
}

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

export async function deleteThoughtTrain(trainId: number): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains/${trainId}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export async function addThoughtTrainItem(
  trainId: number,
  item: {
    item_type: "subject" | "memory" | "note"
    reference_id: string
    label: string
    x?: number
    y?: number
    content?: string
  }
): Promise<ThoughtTrainItem> {
  return await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains/${trainId}/items`,
    ThoughtTrainItemSchema,
    {
      method: "POST",
      body: item,
    }
  )
}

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

export async function updateItemPosition(
  trainId: number,
  itemId: number,
  x: number,
  y: number
): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/thought-trains/${trainId}/items/${itemId}/position`,
    z.unknown(),
    {
      method: "PATCH",
      body: { x, y },
    }
  )
}

export async function createThoughtTrainEdge(
  trainId: number,
  sourceItemId: number,
  targetItemId: number
): Promise<ThoughtTrainEdge> {
  return await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/thought-trains/${trainId}/edges`,
    ThoughtTrainEdgeSchema,
    {
      method: "POST",
      body: { source_item_id: sourceItemId, target_item_id: targetItemId },
    }
  )
}

export async function deleteThoughtTrainEdge(
  trainId: number,
  edgeId: number
): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/thought-trains/${trainId}/edges/${edgeId}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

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

export async function updateNoteContent(
  trainId: number,
  itemId: number,
  content: string,
  label: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v4/users/${userId}/thought-trains/${trainId}/items/${itemId}/content`,
    z.unknown(),
    {
      method: "PATCH",
      body: { content, label },
    }
  )
}
