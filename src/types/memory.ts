import type { MessageContext } from "@/types/messageContext"
/**
 * Shared memory type definitions for the Ditto app.
 * Single source of truth for memory-related types used across API and components.
 */

import type {
  MentionChain,
  MessageMention,
  RespondingAgent,
  TokenUsage,
} from "@/api/LLM"
import type { PairMetadata } from "@/api/workflowSuggestions"
import { StoredContentType } from "@/types/content"
import type {
  FeedPartMarkers,
  FeedSummary,
} from "@/api/conversationFeedSummary"

// ============================================================================
// Content Types (shared across memories API)
// ============================================================================

export type ContentTypeV2 = StoredContentType

export interface ToolCallData {
  id: string
  name: string
  args: string
  rawArguments?: string // Raw streaming text before JSON parsing
}

export interface ToolCallResponse {
  id: string
  output: string // JSON string or plain text
  // Backend-authored tool identity for frontend-only Code Mode results.
  originToolName?: string
}

export interface ContentSafety {
  flagged?: boolean
  explicit?: boolean
  code?: string
  blockedCategories?: string[]
  source?: string
  androidDisplayBlocked?: boolean
  [key: string]: unknown
}

export interface ContentV2 {
  type: ContentTypeV2
  content: string
  // optional fields present in some tool/file responses
  toolCall?: ToolCallData
  toolCallResponse?: ToolCallResponse
  annotations?: unknown
  id?: string
  originalFilename?: string
  // artifactId links a file/attachment part to its materialized agent artifact
  // (set by the backend on read), so the app can open it as an editable artifact
  // instead of a download-only file.
  artifactId?: string
  /** On a `user_message` part: the turn id the message had on its own. */
  messageId?: string
  // image-specific properties
  alt?: string
  // reasoning-specific properties
  isStreaming?: boolean
  // safety metadata supplied by backend moderation for display decisions
  safety?: ContentSafety
  // Present on the first text part of a user turn that answered a generated
  // (gen_ui) card. Stamped by the backend at save time — see backend#2224 —
  // so the sent bubble's link back to its card survives reloads.
  a2ui?: A2UIPairProvenance
  // Bounded v5 feed markers (DITTO-2802): the part's index in the stored
  // array, and whether its body was cut (`truncated`) or left out
  // (`deferred`). Absent on v2 history and on streamed parts.
  index?: FeedPartMarkers["index"]
  truncated?: FeedPartMarkers["truncated"]
  deferred?: FeedPartMarkers["deferred"]
  // On a kept tool result whose call the feed left out: that call's name.
  callName?: FeedPartMarkers["callName"]
  callIndex?: FeedPartMarkers["callIndex"]
}

// Which generated card a user turn answered. cardTitle/actionLabel are
// display copy captured at submit time; they are optional because older
// clients (and the current one, until every backend accepts the extra
// context keys) submit without them.
export interface A2UIPairProvenance {
  uiId: string
  actionId?: string
  cardTitle?: string
  actionLabel?: string
}

// ============================================================================
// Memory Types
// ============================================================================

export type MemoryMatchKind =
  | "direct"
  | "entity_bridge"
  | "graph_hop"
  | "date_backlink"
  | "descriptive_echo"
  | "relationship_chain"
  | "fuzzy_match"
  | "entity_timeline"
  | "temporal_anchor"
  | "taxonomic_match"
  | "canonical_gloss"

export interface DisambiguatedName {
  mention: string
  resolved_full_name: string
}

export type MemoryTemporalState =
  | "current"
  | "historical"
  | "superseded"
  | "rival"

export interface Memory {
  id: string
  timestamp: Date
  // The graph this memory is in; "" is the person's main graph. Absent when
  // the read didn't say.
  kgID?: string
  // The chat this memory is from ("main" is the person's own main chat).
  sessionID?: string
  // Client-only: the reply failed after part of it streamed. The partial
  // answer stays where the reader saw it, with a Retry, until the server's
  // copy of the conversation replaces it.
  interrupted?: boolean
  // UID of the member who authored this turn. Populated by the v2 conversations
  // feed on kg-scoped SHARED (company) feeds so group chats can attribute each
  // message; absent ("" / undefined) means the feed owner authored it (legacy
  // rows and personal feeds).
  authorUID?: string
  // Source identifies the origin of this memory (e.g. "realtime" for live mode summaries)
  source?: string
  // Additional provenance context for the source (e.g. an MCP sourceContext like a CI run or app)
  sourceContext?: string
  // Backend-computed provenance: true when this pair was written by an
  // agent/import save path (MCP save_memory, automation, passport import)
  // rather than typed chat. Always present on new backends (false is
  // authoritative); absent only on pre-flag backends.
  agentSaved?: boolean
  // Server-owned delivery provenance: "mcp" for a turn sent through Ditto MCP,
  // "app_connected" for the turn Ditto runs right after an app is connected
  // (drawn as a marker, not a user bubble), "agent_welcome" for a new agent's
  // greeting (likewise a marker), "system_notification" for Ditto speaking
  // first from account state (likewise a marker). Absent for an ordinary
  // typed turn.
  messageContext?: MessageContext
  messageOrigin?: string
  // Content arrays - use getMemoryText() from @/lib/memory-utils to extract text
  input?: ContentV2[]
  output?: ContentV2[]
  seedMemories?: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
    cosineSim?: number
    recencyScore?: number
    frequencyScore?: number
    compositeScore?: number
    // Cross-encoder rerank provenance (present only when reranked)
    reranked?: boolean
    crossEncoderScore?: number
    rankBefore?: number
    rankAfter?: number
    // Which candidate arm surfaced this memory — "vector" (semantic embedding
    // search), "lexical" (full-text keyword search), or "hybrid" (both) — with
    // its 1-based position in each arm. lexicalScore is a raw ts_rank: an
    // ordering, not a 0-1 relevance.
    retrievedBy?: "vector" | "lexical" | "hybrid"
    lexicalScore?: number
    vectorRank?: number
    lexicalRank?: number
    // The matched span, matched terms wrapped in U+E000/U+E001 (not markup).
    lexicalSnippet?: string
    lexicalTerms?: number
    // Optional multi-hop discovery provenance & chronological trail state.
    matchKind?: MemoryMatchKind
    bridgeTerm?: string
    linkedDate?: string
    temporalState?: MemoryTemporalState
    supersededBy?: string
    correctsMemoryID?: string
    correctedByMemoryID?: string
    disambiguated_names?: DisambiguatedName[]
  }> // Seed memory IDs with optional composite + rerank scores
  retrievalMetadata?: {
    w1Similarity: number
    w2Recency: number
    w3Frequency: number
    predictedIntent: string
    // True when the cross-encoder reordered the candidate pool
    reranked?: boolean
    // True when the keyword (full-text) arm ran and was fused with the
    // semantic one; lexicalHits is how many recalled memories it surfaced.
    hybrid?: boolean
    lexicalHits?: number
    multiHopHits?: number
  }
  // Persisted per-message token/cost snapshot (same shape as the chat.usage
  // SSE event) — populated by the conversations endpoint for pairs saved after
  // usage persistence shipped; older pairs omit it.
  tokenUsage?: TokenUsage
  // Caller-owned structured data saved with the pair (v2 conversations
  // history). Chat turns use it for `conversationStart` (see
  // @/lib/conversationStart) and it carries the end-of-turn "save this as a
  // workflow?" offer as `workflowSuggestion`; agent saves may carry anything,
  // so read other keys through a helper that checks the shape.
  metadata?: PairMetadata
  // Structured @agent / @user mentions validated server-side.
  mentions?: MessageMention[]
  // Server-resolved agent that produced this turn's assistant reply.
  respondingAgent?: RespondingAgent
  // Server-resolved agent-to-agent mention hop metadata.
  mentionChain?: MentionChain
  // Feedback data (populated by conversations endpoint)
  feedbackType?: "like" | "dislike"
  feedbackComment?: string
  // Which candidate arm surfaced this memory in a SEARCH result — "vector"
  // (semantic), "lexical" (keyword), or "hybrid" (both). Populated by the
  // retrieval path, absent on plain history reads. lexicalSnippet is the matched
  // span with terms wrapped in U+E000/U+E001 (not markup).
  retrievedBy?: "vector" | "lexical" | "hybrid"
  lexicalSnippet?: string
  lexicalRank?: number
  lexicalTerms?: number
  matchKind?: MemoryMatchKind
  bridgeTerm?: string
  linkedDate?: string
  temporalState?: MemoryTemporalState
  supersededBy?: string
  correctsMemoryID?: string
  correctedByMemoryID?: string
  disambiguated_names?: DisambiguatedName[]
  // Fields populated by memory search endpoints (not single memory fetch)
  score?: number
  vector_distance?: number
  depth?: number
  children?: Memory[]
  // Present only on a turn read from the bounded v5 feed (DITTO-2802): what
  // it left out (counts, activity summary, revision) and where to read it.
  // A turn without it carries every part, as v2 history and live streams do.
  feed?: FeedSummary
}
