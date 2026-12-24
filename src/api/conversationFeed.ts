/**
 * The bounded v5 conversation feed (DITTO-2802) and its lazy reads.
 *
 * `GET /api/v5/users/{uid}/conversations` returns each turn with only what the
 * chat renders before anyone clicks, inside hard byte caps, plus summaries of
 * what it left out. Everything else is read on demand, by pair and part index:
 * `/parts`, `/parts/{index}`, `/recall` and `/activity`. The contract is
 * backend `docs/conversation-feed-api.md` (ditto-assistant/backend#4590).
 *
 * Owner's rule for this work: if it is not visible, don't load it.
 *
 * Older backends do not have the v5 route. Rather than probing first (one
 * more round trip in front of every cold thread), the history fetch asks v5
 * and, on a router 404 or an HTML app-shell response, falls back to v2 for
 * the rest of the session. Contract errors are still surfaced. The two share
 * selectors and cursors, so a thread can continue across the switch.
 */
import { z } from "zod"
import {
  getSharedAgentForThread,
  isSharedAgentsLoading,
  waitForSharedAgentsRegistry,
} from "@/api/agentShares"
import { MemorySchema } from "@/api/memories"
import { getAPIBaseURL } from "@/lib/apiBase"
import { type ChatCardState, ChatCardStateSchema } from "@/lib/chatCardState"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  DittoBackendError,
  DittoHTTPError,
  NonJSONResponseError,
} from "@/types/errors"
import type { ContentV2, Memory } from "@/types/memory"

import {
  FeedFieldsSchema,
  type FeedPartMarkers,
  FeedMoreSchema as MoreSchema,
} from "@/api/conversationFeedSummary"

export type {
  FeedActivitySummary,
  FeedPartMarkers,
  FeedSummary,
} from "@/api/conversationFeedSummary"

// --- Schemas ------------------------------------------------------------------

const CardStatesMapSchema = z.record(z.string(), ChatCardStateSchema).optional()

const FeedPageSchema = z.object({
  items: z.array(z.unknown()).nullable().default([]),
  nextCursor: z.string().optional().default(""),
  pageLimitedByBytes: z.boolean().optional(),
  cardStates: CardStatesMapSchema,
})

const nullToEmpty = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? {
        ...(value as Record<string, unknown>),
        input: (value as { input?: unknown }).input ?? [],
        output: (value as { output?: unknown }).output ?? [],
      }
    : value

/** One feed item as a Memory: the v2 fields plus its `feed` summary. */
export function feedItemToMemory(
  raw: unknown,
  scope: { graph: string; session: string }
): Memory {
  const item = nullToEmpty(raw)
  const memory = MemorySchema.parse(item)
  const fields = FeedFieldsSchema.parse(item)
  return { ...memory, feed: { ...fields, ...scope } }
}

// --- History page --------------------------------------------------------------

export type ConversationHistoryPage = {
  items: Memory[]
  nextCursor: string
  cardStates?: Record<string, ChatCardState>
}

const V2ResponseSchema = z.object({
  items: z.array(MemorySchema),
  nextCursor: z.string().optional().default(""),
  cardStates: CardStatesMapSchema,
})

// Backends (API base URLs) that answered the v5 route with the router's own
// 404 or an HTML app shell. The backend is chosen per app, not per account,
// so one answer covers every account on it; another backend asks v5 again.
const feedV5Missing = new Set<string>()
const feedV5Unavailable = () => feedV5Missing.has(getAPIBaseURL())

/** Test seam: forget that the v5 route was missing. */
export function resetConversationFeedAvailability() {
  feedV5Missing.clear()
}

/** A 404 from the router itself, not a contract error from the feed. */
export function isMissingRoute(error: unknown): boolean {
  if (!(error instanceof DittoHTTPError) || error.status !== 404) return false
  const code =
    error instanceof DittoBackendError ? (error.payload.code ?? "") : ""
  return !code.startsWith("conversation_")
}

function needsSharedOwnerWaitForFeed(
  graphID: string,
  sessionID: string
): boolean {
  if (graphID || !sessionID || sessionID === "main") return false
  if (getSharedAgentForThread(sessionID)?.ownerUid) return false
  return isSharedAgentsLoading()
}

export async function fetchConversationHistoryPage(options: {
  /** Start or preserve a single-pair head ahead of older history. */
  compactHead?: boolean
  /** Requested rows for a bounded v5 refresh, including a partial continuation. */
  refreshSize?: number
  uid: string
  graphID: string
  sessionID: string
  cursor: string
  excludeConnectorBatches?: boolean
  signal?: AbortSignal
}): Promise<ConversationHistoryPage> {
  const { uid, graphID, sessionID, cursor, signal } = options
  if (needsSharedOwnerWaitForFeed(graphID, sessionID)) {
    await waitForSharedAgentsRegistry(undefined, signal)
  }
  // Resolve the latest answer before downloading and mounting older Markdown.
  // The scroller fills a short viewport through the normal server cursor.
  const compact = options.compactHead && !cursor && sessionID !== "main"
  const params = new URLSearchParams({ limit: compact ? "1" : "5" })
  if (cursor) params.set("cursor", cursor)
  if (sessionID !== "main") params.set("session_id", sessionID)
  if (options.excludeConnectorBatches)
    params.set("excludeConnectorBatches", "true")
  const sharedOwner = !graphID
    ? (getSharedAgentForThread(sessionID)?.ownerUid ?? "")
    : ""
  if (sharedOwner && sharedOwner !== uid) {
    params.set("agentOwner", sharedOwner)
  }
  if (!feedV5Unavailable()) {
    const v5 = new URLSearchParams(params)
    if (
      options.refreshSize &&
      Number.isSafeInteger(options.refreshSize) &&
      options.refreshSize > 0
    ) {
      v5.set("limit", String(Math.min(20, options.refreshSize)))
    }
    if (graphID) v5.set("graph", graphID)
    try {
      const page = await fetchDittoAPIOrThrow(
        () => `/api/v5/users/${uid}/conversations?${v5}`,
        FeedPageSchema,
        { signal }
      )
      const scope = { graph: graphID, session: sessionID }
      return {
        items: (page.items ?? []).map((item) => feedItemToMemory(item, scope)),
        nextCursor: page.nextCursor,
        cardStates: page.cardStates,
      }
    } catch (error) {
      const htmlFallback =
        error instanceof NonJSONResponseError &&
        error.responseStatus === 200 &&
        error.responseContentType.split(";")[0].trim().toLowerCase() ===
          "text/html"
      const missingRoute = isMissingRoute(error)
      if (!missingRoute && !htmlFallback) throw error
      // An HTML page can be a brief proxy or app shell response, so the next
      // read tries v5 again. Only the router's 404 is remembered.
      if (missingRoute) feedV5Missing.add(getAPIBaseURL())
    }
  }
  if (graphID) params.set("kg", graphID)
  return fetchDittoAPIOrThrow(
    () => `/api/v2/users/${uid}/conversations?${params}`,
    V2ResponseSchema,
    { signal }
  )
}

// --- Lazy reads ------------------------------------------------------------------

export type FeedSide = "input" | "output"

/** The pair a lazy read addresses, and the revision the caller rendered. */
export type FeedPairAddress = {
  pairId: string
  graph: string
  session: string
  revision: string
}

const pairPath = (address: FeedPairAddress, suffix: string) => (uid: string) =>
  `/api/v5/users/${uid}/conversations/${encodeURIComponent(address.pairId)}${suffix}`

const graphParams = (
  address: FeedPairAddress,
  extra: Record<string, string>
) => {
  const params = new URLSearchParams(extra)
  // An unknown revision is no revision: `revision=` is a 400.
  if (!params.get("revision")) params.delete("revision")
  if (address.graph) {
    params.set("graph", address.graph)
  } else if (address.session && address.session !== "main") {
    params.set("session_id", address.session)
    const sharedOwner = getSharedAgentForThread(address.session)?.ownerUid
    if (sharedOwner) {
      params.set("agentOwner", sharedOwner)
    }
  }
  return params
}

/** A 409: the turn changed (a Router turn grows in place). Reload the feed. */
export function isConversationChanged(error: unknown): boolean {
  if (!(error instanceof DittoBackendError) || error.status !== 409)
    return false
  const code = error.payload.code
  return code === "conversation_changed" || code === "activity_changed"
}

const ActivityEntrySchema = z.object({
  type: z.string(),
  label: z.string().default(""),
  preview: z.string().default(""),
  outputIndex: z.number(),
  position: z.number().default(0),
  resultCount: z.number().default(0),
  failed: z.boolean().optional(),
})
export type FeedActivityEntry = z.infer<typeof ActivityEntrySchema>

const ActivityPageSchema = z.object({
  items: z.array(ActivityEntrySchema).nullable().default([]),
  nextCursor: z.string().optional(),
  revision: z.coerce.string().default(""),
  total: z.number().default(0),
  filteredTotal: z.number().default(0),
  toolCallCount: z.number().default(0),
  answerStart: z.number().default(0),
})
export type FeedActivityPage = z.infer<typeof ActivityPageSchema>

export function fetchFeedActivity(
  address: FeedPairAddress,
  options: { limit: number; cursor?: string; query?: string },
  signal?: AbortSignal
): Promise<FeedActivityPage> {
  const run = () => {
    const params = graphParams(address, { limit: String(options.limit) })
    if (options.cursor) params.set("cursor", options.cursor)
    if (options.query?.trim()) params.set("q", options.query.trim())
    return fetchDittoAPIOrThrow(
      pairPath(address, `/activity?${params}`),
      ActivityPageSchema,
      { signal }
    )
  }
  if (needsSharedOwnerWaitForFeed(address.graph, address.session)) {
    return waitForSharedAgentsRegistry(undefined, signal).then(run)
  }
  return run()
}

const PartSchema = z
  .object({ index: z.number() })
  .passthrough()
  .transform((value) => value as unknown as ContentV2 & FeedPartMarkers)

const FeedContentSchema = z.unknown().transform((value, ctx) => {
  const parsed = MemorySchema.safeParse({
    id: "part",
    timestamp: 0,
    output: [value],
  })
  const part = parsed.success ? parsed.data.output?.[0] : undefined
  const index = PartSchema.safeParse(value)
  if (!part || !index.success) {
    ctx.addIssue({ code: "custom", message: "invalid conversation part" })
    return z.NEVER
  }
  return { ...index.data, ...part } as ContentV2 & FeedPartMarkers
})

const PartsPageSchema = z.object({
  more: MoreSchema.optional(),
  revision: z.coerce.string().default(""),
  side: z.enum(["input", "output"]).default("output"),
  parts: z.array(FeedContentSchema).nullable().default([]),
})
export type FeedPartsPage = z.infer<typeof PartsPageSchema>

export function fetchFeedParts(
  address: FeedPairAddress,
  options: { side: FeedSide; before?: number; limit?: number },
  signal?: AbortSignal
): Promise<FeedPartsPage> {
  const run = () => {
    const params = graphParams(address, {
      side: options.side,
      limit: String(options.limit ?? 24),
      revision: address.revision,
    })
    if (options.before !== undefined)
      params.set("before", String(options.before))
    return fetchDittoAPIOrThrow(
      pairPath(address, `/parts?${params}`),
      PartsPageSchema,
      { signal }
    )
  }
  if (needsSharedOwnerWaitForFeed(address.graph, address.session)) {
    return waitForSharedAgentsRegistry(undefined, signal).then(run)
  }
  return run()
}

const PartReadSchema = z.object({
  body: z.object({
    nextOffset: z.number().optional(),
    field: z.string(),
    offset: z.number(),
    length: z.number(),
    totalBytes: z.number(),
  }),
  revision: z.coerce.string().default(""),
  side: z.enum(["input", "output"]).default("output"),
  results: z.array(FeedContentSchema).nullable().optional(),
  omitted: z.array(z.string()).optional(),
  part: FeedContentSchema,
  resultsMore: z.number().optional(),
})
export type FeedPartRead = z.infer<typeof PartReadSchema>

export function fetchFeedPart(
  address: FeedPairAddress,
  index: number,
  options: { side: FeedSide; offset?: number },
  signal?: AbortSignal
): Promise<FeedPartRead> {
  const run = () => {
    const params = graphParams(address, {
      side: options.side,
      revision: address.revision,
    })
    if (options.offset) params.set("offset", String(options.offset))
    return fetchDittoAPIOrThrow(
      pairPath(address, `/parts/${index}?${params}`),
      PartReadSchema,
      { signal }
    )
  }
  if (needsSharedOwnerWaitForFeed(address.graph, address.session)) {
    return waitForSharedAgentsRegistry(undefined, signal).then(run)
  }
  return run()
}

/** The body field a part read chunked. */
export function partReadBody(read: FeedPartRead): string {
  const part = read.part
  if (read.body.field === "toolCall.args") return part.toolCall?.args ?? ""
  if (read.body.field === "toolCallResponse.output")
    return part.toolCallResponse?.output ?? ""
  return part.content ?? ""
}

const RecallSchema = z.object({
  revision: z.coerce.string().default(""),
  total: z.number().default(0),
  memories: z.unknown(),
  retrieval: z.unknown().optional(),
  retrievalOmitted: z.boolean().optional(),
})

export type FeedRecall = {
  total: number
  seedMemories: NonNullable<Memory["seedMemories"]>
  retrievalMetadata?: Memory["retrievalMetadata"]
  retrievalOmitted?: boolean
}

/** The memories a reply recalled, in the shape RecalledMemories renders. */
export async function fetchFeedRecall(
  address: FeedPairAddress,
  signal?: AbortSignal
): Promise<FeedRecall> {
  if (needsSharedOwnerWaitForFeed(address.graph, address.session)) {
    await waitForSharedAgentsRegistry(undefined, signal)
  }
  const params = graphParams(address, { revision: address.revision })
  const raw = await fetchDittoAPIOrThrow(
    pairPath(address, `/recall?${params}`),
    RecallSchema,
    { signal }
  )
  // Reuse the v2 seed memory and retrieval schemas rather than restating them.
  // Each node on its own: one malformed node must not reject the rest.
  const seedMemories = (
    Array.isArray(raw.memories) ? raw.memories : []
  ).flatMap(
    (node) =>
      MemorySchema.safeParse({ id: "node", timestamp: 0, seedMemories: [node] })
        .data?.seedMemories ?? []
  )
  const parsed = MemorySchema.safeParse({
    id: address.pairId,
    timestamp: 0,
    ...(raw.retrieval ? { retrievalMetadata: raw.retrieval } : {}),
  })
  return {
    total: raw.total,
    seedMemories,
    retrievalMetadata: parsed.data?.retrievalMetadata,
    retrievalOmitted: raw.retrievalOmitted,
  }
}

/** The address of a feed turn, for its lazy reads. */
export function feedAddress(
  memory: Pick<Memory, "id" | "feed">
): FeedPairAddress | undefined {
  const feed = memory.feed
  if (!feed) return undefined
  return {
    pairId: memory.id,
    graph: feed.graph,
    session: feed.session,
    revision: feed.revision,
  }
}

/**
 * The whole text of a part whose feed copy was cut (`truncated`), read in
 * chunks from its prefix. Copy and Edit need every byte; this is the only
 * caller that follows `nextOffset` to the end.
 */
export async function fetchFullPartText(
  address: FeedPairAddress,
  part: ContentV2 & FeedPartMarkers,
  side: FeedSide,
  signal?: AbortSignal
): Promise<string> {
  // A cut text continues after its prefix; a deferred one starts at zero.
  if (!part.truncated && !part.deferred) return part.content ?? ""
  if (part.index === undefined)
    throw new Error("Conversation part has no index to read it by")
  let text = part.truncated ? (part.content ?? "") : ""
  let offset: number | undefined = part.truncated?.shownBytes ?? 0
  // Bounded: every chunk advances, and the part has a known size.
  for (let guard = 0; offset !== undefined && guard < 4096; guard++) {
    const read = await fetchFeedPart(
      address,
      part.index,
      { side, offset },
      signal
    )
    text += partReadBody(read)
    if (read.body.nextOffset !== undefined && read.body.nextOffset <= offset)
      throw new Error("Conversation part read did not advance")
    offset = read.body.nextOffset
  }
  // Never hand Copy or Edit a prefix as if it were the whole text.
  if (offset !== undefined)
    throw new Error("Conversation part read did not finish")
  return text
}
