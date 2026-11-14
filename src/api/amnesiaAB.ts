import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Wire contract of POST /api/v5/amnesia-ab (backend pkg/services/amnesiaab). */
export const AmnesiaMemorySchema = z.object({
  id: z.string(),
  title: z.string(),
  source: z.string().optional(),
  timestamp: z.string().optional(),
})

export const AmnesiaSegmentSchema = z.object({
  text: z.string(),
  memoryIds: z.array(z.string()).default([]),
})

export const AmnesiaResultSchema = z.object({
  question: z.string(),
  stranger: z.string(),
  segments: z.array(AmnesiaSegmentSchema),
  memories: z.array(AmnesiaMemorySchema),
  usedIds: z.array(z.string()),
  model: z.string().optional(),
})

export type AmnesiaMemory = z.infer<typeof AmnesiaMemorySchema>
export type AmnesiaSegment = z.infer<typeof AmnesiaSegmentSchema>
export type AmnesiaResult = z.infer<typeof AmnesiaResultSchema>

/** The backend's question limit, mirrored so the composer can say so first. */
export const AMNESIA_MAX_QUESTION = 500

/**
 * Ask one question twice: without memory, and with what Ditto retrieved from
 * the active graph. `graph` is the resolved kg id ("" for Main).
 */
export function compareWithAndWithoutMemory(
  question: string,
  graph: string,
  signal?: AbortSignal
): Promise<AmnesiaResult> {
  return fetchDittoAPIOrThrow("/api/v5/amnesia-ab", AmnesiaResultSchema, {
    method: "POST",
    body: graph ? { question, graph } : { question },
    signal,
  })
}
