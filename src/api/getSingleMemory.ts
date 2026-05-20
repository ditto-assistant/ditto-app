import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { ContentV2Schema } from "@/api/memories"

// Schema for single memory response from GET /api/v2/users/{user_id}/conversations/{pair_id}
const SingleMemorySchema = z.object({
  id: z.string(),
  timestamp: z.coerce.date(),
  input: z.array(ContentV2Schema).optional(),
  output: z.array(ContentV2Schema).optional(),
  seedMemories: z
    .array(
      z.object({
        pairID: z.string(),
        parent: z.string().optional(),
        preview: z.string().optional(),
        timestamp: z.string().optional(),
        cosineSim: z.number().optional(),
        recencyScore: z.number().optional(),
        frequencyScore: z.number().optional(),
        compositeScore: z.number().optional(),
      })
    )
    .optional(),
  retrievalMetadata: z
    .object({
      w1Similarity: z.number(),
      w2Recency: z.number(),
      w3Frequency: z.number(),
      predictedIntent: z.string(),
    })
    .optional(),
})

const V5MemoryResponseSchema = z
  .object({
    memory: SingleMemorySchema,
  })
  .transform((response) => response.memory)

export function fetchSingleMemory(pairID: string) {
  return fetchDittoAPIOrThrow(
    (userID) => `/api/v2/users/${userID}/conversations/${pairID}`,
    SingleMemorySchema
  )
}

export function fetchMemoryBySourcePairID(sourcePairID: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/memories/${encodeURIComponent(sourcePairID)}`,
    V5MemoryResponseSchema
  )
}
