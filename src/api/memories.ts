import { MessageContextSchema } from "@/types/messageContext"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { formatTimestamp } from "@/lib/time"
// Import shared types
import type { ContentV2, Memory } from "@/types/memory"
import type { StoredContentType } from "@/types/content"
import {
  MentionChainSchema,
  MessageMentionSchema,
  PairMetadataSchema,
  RespondingAgentSchema,
} from "@/api/workflowSuggestions"
import { MemoryFeedSummarySchema } from "@/api/conversationFeedSummary"

// Re-export types for backwards compatibility
export type { Memory } from "@/types/memory"

// ============================================================================
// Zod schemas for ContentV2 (replaces z.any() — see issue #901)
// ============================================================================

const ToolCallDataSchema = z
  .object({
    id: z.coerce.string().optional().default(""),
    name: z.string().optional().default(""),
    args: z.string().optional().default(""),
    rawArguments: z.string().optional(),
  })
  .passthrough()

const ToolCallResponseSchema = z
  .object({
    id: z.coerce.string().optional().default(""),
    output: z.string().optional().default(""),
    originToolName: z.string().optional(),
  })
  .passthrough()

const ContentSafetySchema = z
  .object({
    flagged: z.boolean().optional(),
    explicit: z.boolean().optional(),
    code: z.string().optional(),
    blockedCategories: z.array(z.string()).optional(),
    source: z.string().optional(),
    androidDisplayBlocked: z.boolean().optional(),
  })
  .passthrough()

const OptionalContentStringSchema = z.string().optional().default("")

/** Validates ContentV2 objects from the backend. Uses z.string() for `type`
 *  to stay forward-compatible with new content types (audio MIME types, etc).
 *  Cast to ZodType<ContentV2> so downstream schemas infer the correct type. */
export const ContentV2Schema: z.ZodType<ContentV2> = z
  .object({
    type: z.string() as z.ZodType<StoredContentType>,
    content: OptionalContentStringSchema,
    toolCall: ToolCallDataSchema.optional(),
    toolCallResponse: ToolCallResponseSchema.optional(),
    annotations: z.unknown().optional(),
    id: z.coerce.string().optional(),
    originalFilename: z.string().optional(),
    artifactId: z.string().optional(),
    messageId: z.string().optional(),
    alt: z.string().optional(),
    isStreaming: z.boolean().optional(),
    safety: ContentSafetySchema.optional(),
    a2ui: z
      .object({
        uiId: z.string(),
        actionId: z.string().optional(),
        cardTitle: z.string().optional(),
        actionLabel: z.string().optional(),
      })
      .optional(),
  })
  .passthrough()

const MemoryMatchKindSchema = z
  .enum([
    "direct",
    "entity_bridge",
    "graph_hop",
    "date_backlink",
    "descriptive_echo",
    "relationship_chain",
    "fuzzy_match",
    "entity_timeline",
    "temporal_anchor",
    "taxonomic_match",
    "canonical_gloss",
  ])
  .optional()
  .catch(undefined)

const DisambiguatedNameSchema = z
  .object({
    mention: z.string().catch(""),
    resolved_full_name: z.string().catch(""),
  })
  .catch({ mention: "", resolved_full_name: "" })

const MemoryTemporalStateSchema = z
  .enum(["current", "historical", "superseded", "rival"])
  .optional()
  .catch(undefined)

// ============================================================================
// V3 Memories API
// ============================================================================

export const MemorySchema: z.ZodType<Memory> = z.object({
  id: z.string(),
  score: z.number().optional().default(0),
  timestamp: z.coerce.date(),
  vector_distance: z.number().optional().default(0),
  depth: z.number().optional().default(0),
  similarity: z.number().optional(),
  // Author attribution for shared (company) group-chat feeds — the UID of the
  // member who wrote this turn. Omitted/"" on personal feeds and legacy rows.
  authorUID: z.string().optional(),
  kgID: z.string().optional(),
  sessionID: z.string().optional(),
  source: z.string().optional(),
  sourceContext: z.string().optional(),
  // Backend-computed agent-saved provenance (see Memory.agentSaved). Optional
  // so pre-flag backend responses still validate.
  agentSaved: z.boolean().optional(),
  // Server-owned delivery provenance ("mcp", "app_connected", "agent_welcome",
  // "chat_platform", "approval_outcome", "system_notification"); see
  // Memory.messageOrigin.
  messageContext: MessageContextSchema.optional().catch(undefined),
  messageOrigin: z
    .enum([
      "mcp",
      "app_connected",
      "agent_welcome",
      "chat_platform",
      "approval_outcome",
      "workflow_authoring",
      "away_digest",
      "system_notification",
      "background_task",
    ])
    .optional()
    .catch(undefined),
  // Per-arm retrieval provenance on a search result (see Memory.retrievedBy).
  retrievedBy: z.enum(["vector", "lexical", "hybrid"]).optional(),
  lexicalSnippet: z.string().optional(),
  lexicalRank: z.number().optional(),
  lexicalTerms: z.number().optional(),
  matchKind: MemoryMatchKindSchema,
  bridgeTerm: z.string().optional(),
  linkedDate: z.string().optional(),
  temporalState: MemoryTemporalStateSchema,
  supersededBy: z.string().optional(),
  correctsMemoryID: z.string().optional(),
  correctedByMemoryID: z.string().optional(),
  disambiguated_names: z
    .array(DisambiguatedNameSchema)
    .optional()
    .catch(undefined),
  children: z.array(z.lazy(() => MemorySchema)).optional(),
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
        recencyExp: z.number().optional(),
        subjectSemMatch: z.number().optional(),
        sessionContinuity: z.number().optional(),
        neighborDensity: z.number().optional(),
        reranked: z.boolean().optional(),
        crossEncoderScore: z.number().optional(),
        rankBefore: z.number().optional(),
        rankAfter: z.number().optional(),
        // Which candidate arm found this memory (semantic / keyword / both) and
        // its position in each. Unknown keys are stripped by zod, so a field
        // missing here never reaches the retrieval panel.
        retrievedBy: z.enum(["vector", "lexical", "hybrid"]).optional(),
        lexicalScore: z.number().optional(),
        vectorRank: z.number().optional(),
        lexicalRank: z.number().optional(),
        lexicalSnippet: z.string().optional(),
        lexicalTerms: z.number().optional(),
        matchKind: MemoryMatchKindSchema,
        bridgeTerm: z.string().optional(),
        linkedDate: z.string().optional(),
        temporalState: MemoryTemporalStateSchema,
        supersededBy: z.string().optional(),
        correctsMemoryID: z.string().optional(),
        correctedByMemoryID: z.string().optional(),
        disambiguated_names: z
          .array(DisambiguatedNameSchema)
          .optional()
          .catch(undefined),
      })
    )
    .optional(),
  retrievalMetadata: z
    .object({
      w1Similarity: z.number(),
      w2Recency: z.number(),
      w3Frequency: z.number(),
      predictedIntent: z.string(),
      v2Cosine: z.number().optional(),
      v2RecencyLinear: z.number().optional(),
      v2RecencyExp: z.number().optional(),
      v2SubjectFrequency: z.number().optional(),
      v2SubjectSemMatch: z.number().optional(),
      v2SessionContinuity: z.number().optional(),
      v2NeighborDensity: z.number().optional(),
      v2Scale: z.number().optional(),
      variant: z.string().optional(),
      reranked: z.boolean().optional(),
      hybrid: z.boolean().optional(),
      lexicalHits: z.number().optional(),
      multiHopHits: z.number().optional(),
    })
    .optional(),
  tokenUsage: z
    .object({
      pairID: z.string().optional(),
      model: z.string(),
      agentTurns: z.number(),
      inputTokens: z.number(),
      cachedInputTokens: z.number().optional(),
      outputTokens: z.number(),
      reasoningTokens: z.number().optional(),
      embeddingCharacters: z.number().optional(),
      costCredits: z.number(),
      planShare: z.number().optional(),
      walletCredits: z.number().optional(),
      coveredCostCredits: z.number().optional(),
      billed: z.boolean(),
      costAvailable: z.boolean(),
      coveredByDitto: z.boolean().optional(),
      byok: z.boolean().optional(),
      // The user stopped this turn; its saved output is the partial answer.
      stopped: z.boolean().optional(),
      execution: z
        .object({
          orchestration: z
            .object({
              mode: z.string(),
              mainModel: z.string(),
              costNanoUsd: z.number().nonnegative(),
              limitNanoUsd: z.number().nonnegative(),
              steps: z.array(
                z.object({
                  role: z.string(),
                  model: z.string(),
                  costNanoUsd: z.number().nonnegative(),
                  elapsedMs: z.number().nonnegative(),
                  usagePending: z.boolean().optional(),
                })
              ),
            })
            .optional()
            .catch(undefined),
          requestID: z.string().optional(),
          // Display-only. A record with an odd routing block drops just that
          // block: one unparseable pair would fail the whole conversations page.
          routing: z
            .object({
              // Auto's own choice, so a finished reply's header matches the
              // one announced while it streamed.
              model: z.string().optional(),
              effort: z.string().optional(),
              mode: z.string().default(""),
              level: z.string().default(""),
              tier: z.string().default(""),
              reason: z.string().default(""),
              decisionMs: z.number().optional().default(0),
            })
            .optional()
            .catch(undefined),
          requestedModel: z.string(),
          finalModel: z.string().optional(),
          finalProvider: z.string().optional(),
          receiptID: z.string().optional(),
          receiptCost: z.number().optional(),
          totalAttempts: z.number(),
          // A failed turn (totalAttempts: 0, e.g. a BYOK provider credit error)
          // serializes `attempts` as null, which a bare z.array() rejects — and
          // one unparseable pair fails the WHOLE conversations page, blanking the
          // thread. Coerce null/undefined to [] so a failed turn can't blank it.
          attempts: z.preprocess(
            (v) => v ?? [],
            z.array(
              z.object({
                ordinal: z.number(),
                routeKind: z.string(),
                requestedModel: z.string(),
                canonicalModel: z.string(),
                providerModel: z.string().optional(),
                provider: z.string(),
                apiSurface: z.string().optional(),
                reasoningEffort: z.string().optional(),
                toolCapable: z.boolean().optional(),
                toolUsed: z.boolean().optional(),
                startedAt: z.string().optional(),
                endedAt: z.string().optional(),
                durationMs: z.number().optional(),
                outcome: z.string(),
                errorCategory: z.string().optional(),
                errorCode: z.string().optional(),
                errorStatus: z.number().optional(),
                errorSummary: z.string().optional(),
                fallbackReason: z.string().optional(),
                preFirstToken: z.boolean().optional(),
                finalBilled: z.boolean().optional(),
                byok: z.boolean().optional(),
              })
            )
          ),
        })
        .optional(),
      routedToolGroups: z
        .array(
          z.object({
            server: z.string(),
            active: z.number(),
            total: z.number(),
            expanded: z.boolean().optional(),
            reason: z.string().optional(),
          })
        )
        .optional()
        .catch(undefined),
      revokedTools: z.array(z.string()).optional().catch(undefined),
      excludedToolGroups: z.array(z.string()).optional().catch(undefined),
      blockedSideEffects: z
        .array(
          z.object({
            toolName: z.string(),
            reason: z.string(),
          })
        )
        .optional()
        .catch(undefined),
      memoryComputation: z
        .object({
          memoriesAnalyzed: z.number(),
          summary: z.string(),
          operation: z.string().optional(),
          details: z.array(z.string()).optional(),
          durationMs: z.number(),
          verified: z.boolean(),
        })
        .optional()
        .catch(undefined),
      longPrompt: z
        .object({
          thresholdTokens: z.number(),
          inputRateMultiplier: z.number(),
        })
        .optional()
        .catch(undefined),
      estimatedInputBreakdown: z
        .object({
          systemPromptTokens: z.number(),
          toolSchemaTokens: z.number(),
          historyTokens: z.number(),
        })
        .optional(),
    })
    .optional(),
  // Pair metadata: caller-owned data such as `conversationStart`
  // (@/lib/conversationStart) and the end-of-turn `workflowSuggestion`. Other
  // keys pass through. Absent or null on older pairs; a malformed value is
  // dropped rather than failing the whole page.
  metadata: PairMetadataSchema.optional().catch(undefined),
  mentions: z.array(MessageMentionSchema).optional().catch(undefined),
  respondingAgent: RespondingAgentSchema.optional().catch(undefined),
  mentionChain: MentionChainSchema.optional().catch(undefined),
  feedbackType: z.enum(["like", "dislike"]).optional(),
  feedbackComment: z.string().optional(),
  hasImages: z.boolean().optional(),
  imageUrls: z.array(z.string()).optional(),
  // Set by the v5 feed reader (feedItemToMemory), kept on re-parse so a
  // restored row still knows what it left out.
  feed: MemoryFeedSummarySchema.optional().catch(undefined),
})

const MemoriesResponseSchema = z.object({
  memories: z.array(MemorySchema).nullable(),
})

// Schema that extracts memories array and handles null
const MemoryArraySchema = MemoriesResponseSchema.transform(
  (data) => data.memories ?? []
)

/**
 * Get a memory and its related memories by pairID.
 * GET endpoint - browser cacheable for 24 hours.
 *
 * @example
 * const result = await getMemoryById("userId", "pairId123")
 */
export async function getMemoryById(
  pairID: string,
  options: { stripImages?: boolean; kg?: string } = {}
) {
  const params = new URLSearchParams()
  if (options.stripImages) {
    params.set("stripImages", "true")
  }
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  if (options.kg && options.kg !== "main") {
    params.set("kg", options.kg)
  }
  const queryString = params.toString()
  const url = (userId: string) =>
    `/api/v3/users/${userId}/memories/${pairID}${queryString ? `?${queryString}` : ""}`
  return await fetchDittoAPIOrThrow(url, MemoryArraySchema)
}

// ============================================================================
// Combined Search with Details (full response)
// ============================================================================

// Schema for pair subject in search response
const SearchWithDetailsPairSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number().default(0),
  isKeySubject: z.boolean(),
})

// Schema for pair details in search response
const SearchWithDetailsPairSchema = z
  .object({
    id: z.string(),
    firestorePairId: z.string().optional(),
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    timestamp: z.string().nullable(),
    subjects: z.array(SearchWithDetailsPairSubjectSchema).default([]),
  })
  .transform((data) => ({
    ...data,
    title: data.title ?? "Memory",
    description: data.description ?? "",
    timestampFormatted: formatTimestamp(data.timestamp),
  }))

// Schema for external memories (from MCP save_memory)
const ExternalMemorySchema = z.object({
  id: z.string(),
  content: z.string(),
  source: z.string(),
  sourceContext: z.string().optional(),
  description: z.string().optional(),
  timestamp: z.string(),
  similarity: z.number().optional(),
})

export type ExternalMemory = z.infer<typeof ExternalMemorySchema>

// Schema for paginated external memories list
const ExternalMemoryListResultSchema = z.object({
  id: z.string(),
  content: z.string(),
  source: z.string(),
  sourceContext: z.string().optional(),
  description: z.string().optional(),
  timestamp: z.string(),
  subjectsGenerated: z.boolean().default(false),
  kgLinked: z.boolean().default(false),
})

export type ExternalMemoryListResult = z.infer<
  typeof ExternalMemoryListResultSchema
>

// Matches backend `pagination.Paginated[ExternalMemoryListResult]`:
// items, page, nextPage (always page+1), prevPage (omitted when 0), pageSize.
const PaginatedExternalMemoriesSchema = z.object({
  items: z.array(ExternalMemoryListResultSchema),
  page: z.number(),
  nextPage: z.number(),
  prevPage: z.number().optional(),
  pageSize: z.number(),
})

export async function getExternalMemories(
  options: { page?: number; pageSize?: number } = {}
) {
  const params = new URLSearchParams()
  if (options.page && options.page !== 1)
    params.set("page", String(options.page))
  if (options.pageSize && options.pageSize !== 50)
    params.set("pageSize", String(options.pageSize))
  const queryString = params.toString()
  const url = (userId: string) =>
    `/api/v4/users/${userId}/memories/external${queryString ? `?${queryString}` : ""}`
  return await fetchDittoAPIOrThrow(url, PaginatedExternalMemoriesSchema)
}

export async function deleteExternalMemory(id: string) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/memories/external/${id}`
  return await fetchDittoAPIOrThrow(url, z.object({ success: z.boolean() }), {
    method: "DELETE",
  })
}

// Full response schema with memories and details
export const SearchWithDetailsResponseSchema = z.object({
  memories: z.array(MemorySchema),
  details: z.record(z.string(), SearchWithDetailsPairSchema),
  externalMemories: z.array(ExternalMemorySchema).optional().default([]),
})

/**
 * Search memories and get full memory objects with pair details in a single request.
 * Returns complete Memory objects and comprehensive pair details.
 *
 * @example
 * const result = await searchMemoriesWithDetails("userId", ["cooking recipes"])
 * // result.ok.memories contains full Memory objects
 * // result.ok.details contains pair details keyed by firestorePairId
 */
export async function searchMemoriesWithDetails(
  queries: string[],
  options: {
    alreadyFoundPairIDs?: string[]
    stripImages?: boolean
    kg?: string
  } = {}
) {
  if (!queries || queries.length === 0) {
    return { memories: [], details: {}, externalMemories: [] }
  }
  const params = new URLSearchParams()
  // Sort queries alphabetically for consistent cache keys
  const sortedQueries = [...queries].sort()
  params.set("queries", sortedQueries.join(","))
  if (options.alreadyFoundPairIDs && options.alreadyFoundPairIDs.length > 0) {
    // Sort pair IDs alphabetically for consistent cache keys
    const sortedPairIDs = [...options.alreadyFoundPairIDs].sort()
    params.set("alreadyFoundPairIDs", sortedPairIDs.join(","))
  }
  if (options.stripImages) {
    params.set("stripImages", "true")
  }
  // Knowledge graph alias to scope to. Omitted/"main" -> the user's main KG.
  if (options.kg && options.kg !== "main") {
    params.set("kg", options.kg)
  }
  const url = (userID: string) =>
    `/api/v4/users/${userID}/memories/search-with-details?${params.toString()}`
  return fetchDittoAPIOrThrow(url, SearchWithDetailsResponseSchema)
}

// ============================================================================
// Top Memory Subjects (full response)
// ============================================================================
