import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { ContentV2Schema } from "@/api/memories"
import { MessageContextSchema } from "@/types/messageContext"

// Schema for single memory response from GET /api/v2/users/{user_id}/conversations/{pair_id}
const SingleMemorySchema = z.object({
  id: z.string(),
  timestamp: z.coerce.date(),
  // The graph the memory is in.
  kgID: z.string().optional(),
  // The chat it is from.
  sessionID: z.string().optional(),
  // Where this memory came from (e.g. an MCP `source` like a CI run, agent, or
  // app). The backend already returns these; the FE schema was dropping them.
  source: z.string().optional(),
  sourceContext: z.string().optional(),
  agentSaved: z.boolean().optional(),
  messageContext: MessageContextSchema.optional().catch(undefined),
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
        // Which candidate arm found this memory (semantic / keyword / both).
        retrievedBy: z.enum(["vector", "lexical", "hybrid"]).optional(),
        lexicalScore: z.number().optional(),
        vectorRank: z.number().optional(),
        lexicalRank: z.number().optional(),
        lexicalSnippet: z.string().optional(),
        lexicalTerms: z.number().optional(),
      })
    )
    .optional(),
  retrievalMetadata: z
    .object({
      w1Similarity: z.number(),
      w2Recency: z.number(),
      w3Frequency: z.number(),
      predictedIntent: z.string(),
      hybrid: z.boolean().optional(),
      lexicalHits: z.number().optional(),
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

// fetchMemoryByPairID opens a memory by its firestore_pair_id (the id recall/
// search cards carry) via the KG-aware v5 read. Unlike the legacy v2
// conversations read (self-scoped: WHERE user_id=caller), this resolves the
// owning graph the caller can READ — so a memory recalled from a subscribed/
// shared graph (which the caller does NOT own) opens instead of 404'ing.
//
// Pass the active graph kg_id (from useActiveGraphKgID) as `graph` so the read
// is scoped to the graph the user is viewing; "" (main KG) sends no graph param.
export function fetchMemoryByPairID(
  pairID: string,
  graphKgID?: string,
  options: { cache?: RequestCache } = {}
) {
  const query = graphKgID ? `?graph=${encodeURIComponent(graphKgID)}` : ""
  return fetchDittoAPIOrThrow(
    (userID) =>
      `/api/v5/users/${userID}/conversations/${encodeURIComponent(pairID)}${query}`,
    V5MemoryResponseSchema,
    options
  )
}
