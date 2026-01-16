import { z } from "zod"
import type { Memory } from "@/api/getMemories"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

// Schema for Memory - using passthrough() to allow additional fields
// while validating the core structure
const MemorySchema: z.ZodType<Memory> = z.object({
  id: z.string(),
  score: z.number(),
  timestamp: z.coerce.date(),
  vector_distance: z.number(),
  depth: z.number(),
  similarity: z.number().optional(),
  children: z.lazy(() => z.array(MemorySchema)).optional(),
  input: z.array(z.any()).optional(),
  output: z.array(z.any()).optional(),
  seedMemories: z
    .array(
      z.object({
        pairID: z.string(),
        parent: z.string().optional(),
        preview: z.string().optional(),
        timestamp: z.string().optional(),
      })
    )
    .optional(),
  hasImages: z.boolean().optional(),
  imageUrls: z.array(z.string()).optional(),
})

export function fetchSingleMemory(pairID: string) {
  return fetchDittoAPI(
    (userID) => `/api/v2/users/${userID}/conversations/${pairID}`,
    MemorySchema
  )
}
