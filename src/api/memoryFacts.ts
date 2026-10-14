import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * What Ditto knows about you: the facts that hold now for the signed-in
 * person, read from their memories or written by them here. Ditto carries them
 * into every chat. Mirrors backend pkg/api/v2/memory_facts.go.
 */

/** Who a fact is about when it is about the person themselves. */
export const FACT_ENTITY_SELF = "self"

const MemoryFactTopicSchema = z.object({
  key: z.string(),
  label: z.string(),
  /** Several values can hold at once (health conditions); a new one is added. */
  multiple: z.boolean(),
})
export type MemoryFactTopic = z.infer<typeof MemoryFactTopicSchema>

const MemoryFactSchema = z.object({
  id: z.string(),
  topic: z.string(),
  /** Who or what the fact is about: "self", or a label such as "daughter". */
  entity: z.string(),
  value: z.string(),
  statement: z.string().optional(),
  /** When the person said it, or wrote it here (RFC 3339). */
  since: z.string(),
  origin: z.enum(["extracted", "user"]),
  /** The memory an extracted fact was read from. */
  sourceMemoryId: z.string().optional(),
})
export type MemoryFact = z.infer<typeof MemoryFactSchema>

export const MemoryFactListSchema = z.object({
  topics: z.array(MemoryFactTopicSchema),
  facts: z.array(MemoryFactSchema),
  /**
   * Conversations from before Ditto kept facts are still being read, so the
   * list is not yet everything it will know. Absent on an older backend.
   */
  historyPending: z.boolean().optional(),
})
export type MemoryFactList = z.infer<typeof MemoryFactListSchema>

export const memoryFactsPath = (userId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}/memory-facts`

/** The backend answers this code when the feature is off for the account. */
export const MEMORY_FACTS_UNAVAILABLE_CODE = "memory_facts_unavailable"

export interface SaveMemoryFactInput {
  topic: string
  /** Empty means the person themselves. */
  entity: string
  value: string
}

/** Add a fact, or replace the current value of a one-value topic. */
export function saveMemoryFact(
  userId: string,
  input: SaveMemoryFactInput
): Promise<Result<MemoryFact>> {
  return fetchDittoAPI(memoryFactsPath(userId), MemoryFactSchema, {
    method: "POST",
    body: input,
  })
}

const RemoveMemoryFactSchema = z.object({ removalId: z.string() })

/**
 * Stop Ditto using a fact. Its memories are left alone. The answer carries the
 * id that takes the removal back.
 */
export function removeMemoryFact(
  userId: string,
  id: string
): Promise<Result<z.infer<typeof RemoveMemoryFactSchema>>> {
  return fetchDittoAPI(
    `${memoryFactsPath(userId)}/${encodeURIComponent(id)}`,
    RemoveMemoryFactSchema,
    { method: "DELETE" }
  )
}

/**
 * Take a removal back: the fact returns exactly as it was, still linked to the
 * memory it came from.
 */
export function undoMemoryFactRemoval(
  userId: string,
  removalId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `${memoryFactsPath(userId)}/removals/${encodeURIComponent(removalId)}/undo`,
    z.unknown(),
    { method: "POST" }
  )
}
