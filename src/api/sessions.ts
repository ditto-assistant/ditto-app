import { z } from "zod"

export const SearchCardMetadataSchema = z.object({
  version: z.literal(1),
  state: z
    .enum(["active", "completed", "dismissed"])
    .optional()
    .default("active"),
})

const SessionMetadataSchema = z.object({
  thought_train_id: z.number().optional(),
  allowed_tools: z.array(z.string()).optional(),
  // Connector-backed external threads (chatconnect) carry their origin so the
  // sidebar can render the service's brand mark instead of the generic external
  // glyph. Unknown keys are stripped by Zod, so these must be declared to survive.
  provider: z.string().optional(),
  logoKey: z.string().optional(),
  connector: z.string().optional(),
  source: z.string().optional(),
  chat: z.string().optional(),
  // Identity of the conversation on the connector's own side. Two threads can
  // legitimately carry the same title (a group and a supergroup both named
  // "Ditto Board"), and an unnamed DM falls back to a literal placeholder, so
  // these are what let the sidebar tell such rows apart. Zod strips undeclared
  // keys, so omitting them here would silently drop them from every session.
  threadKind: z.string().optional(),
  threadId: z.string().optional(),
  // Search cards use the existing session as their stable chat target. Keeping
  // the marker in backend-owned session metadata lets the Cards surface
  // rehydrate without inventing a second message or persistence API.
  searchCard: SearchCardMetadataSchema.optional(),
})

// Backend normalizes to "chat" | "external" (sessioncache/thread_types.go).
// Default to "chat" for defensiveness against older cached payloads.
const SessionTypeSchema = z
  .enum(["chat", "external"])
  .optional()
  .default("chat")

export const SessionSchema = z.object({
  id: z.string(),
  type: SessionTypeSchema,
  title: z.string(),
  status: z.string(),
  pinned: z.boolean().optional().default(false),
  metadata: SessionMetadataSchema.optional().nullable(),
  createdAt: z.string().datetime({ offset: true }).or(z.string()),
  updatedAt: z.string().datetime({ offset: true }).or(z.string()),
})
export type Session = z.infer<typeof SessionSchema>
export type SearchCardState = z.infer<typeof SearchCardMetadataSchema>["state"]
export type ConversationSurfaceContext = {
  kind: "search_card"
  version: 1
}

export const SEARCH_CARD_SURFACE_CONTEXT: ConversationSurfaceContext =
  Object.freeze({
    kind: "search_card",
    version: 1,
  })

export const SessionListSchema = z.object({
  items: z.array(SessionSchema),
  nextCursor: z.string().optional().default(""),
})

export type ThoughtTrainSeedItem = {
  type: "subject" | "memory" | "note"
  referenceId: string
  label: string
  content?: string
}

export type CreateSessionParams = {
  title?: string
  thoughtTrainItems?: ThoughtTrainSeedItem[]
  /**
   * Session metadata belongs in the create request so a Search card has its
   * durable identity before the composer can target it. Older backends may
   * ignore this field; callers can detect that from the parsed response and
   * use the existing PATCH as a compatibility fallback.
   */
  metadata?: Record<string, unknown>
  /** Client-generated idempotency key for double-click/retry-safe creation. */
  clientRequestID?: string
  allowedTools?: string[]
}

export type UpdateSessionParams = {
  title?: string
  status?: string
  pinned?: boolean
  metadata?: Record<string, unknown>
  allowedTools?: string[]
}

export const isSearchCardSession = (session: Session): boolean =>
  session.metadata?.searchCard?.version === 1

export const isActiveSearchCardSession = (session: Session): boolean =>
  isSearchCardSession(session) &&
  session.metadata?.searchCard?.state === "active"

export const withSearchCardMetadata = (
  session: Session,
  state: SearchCardState = "active"
): Session => ({
  ...session,
  metadata: {
    ...(session.metadata ?? {}),
    searchCard: { version: 1, state },
  },
})

export const searchCardSessionMetadata = (
  session: Session,
  state: SearchCardState = "active"
): Record<string, unknown> =>
  withSearchCardMetadata(session, state).metadata ?? {}

export const reusableSearchCardSession = (
  sessions: readonly Session[],
  selectedCardID: string,
  activeThreadID: string | null
): Session | undefined => {
  const activeSearchCards = sessions.filter(isActiveSearchCardSession)
  const selected = activeSearchCards.find(
    (session) => session.id === selectedCardID || session.id === activeThreadID
  )
  if (selected) return selected

  // A fresh tab/device has no sessionStorage selection. Reuse the newest
  // backend-owned active Search card instead of creating a second empty card.
  // Users get a new card after the current one is completed or dismissed.
  return activeSearchCards.reduce<Session | undefined>((newest, candidate) => {
    if (!newest) return candidate
    return Date.parse(candidate.updatedAt) > Date.parse(newest.updatedAt)
      ? candidate
      : newest
  }, undefined)
}
