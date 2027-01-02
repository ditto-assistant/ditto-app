import { z } from "zod"

export const SearchCardMetadataSchema = z.object({
  version: z.literal(1),
  state: z
    .enum(["active", "completed", "dismissed"])
    .optional()
    .default("active"),
})

export const SessionMetadataSchema = z
  .object({
    personalPR: z.boolean().optional(),
    thought_train_id: z.number().optional(),
    allowed_tools: z.array(z.string()).optional(),
    // Connector-backed external threads (chatconnect) carry their origin so the
    // sidebar can render the service's brand mark instead of the generic external
    // glyph. Unknown keys are stripped by Zod, so these must be declared to survive.
    provider: z.string().optional(),
    connectionId: z.string().optional(),
    accountBinding: z.string().optional(),
    connectionID: z.string().optional(),
    logoKey: z.string().optional(),
    avatarUrl: z.string().optional(),
    connector: z.string().optional(),
    source: z.string().optional(),
    chat: z.string().optional(),
    contactName: z.string().optional(),
    contactHandle: z.string().optional(),
    connectorThreadKind: z.string().optional(),
    latestSenderName: z.string().optional(),
    // Identity of the conversation on the connector's own side. Two threads can
    // legitimately carry the same title (a group and a supergroup both named
    // "Ditto Board"), and an unnamed DM falls back to a literal placeholder, so
    // these are what let the sidebar tell such rows apart. Zod strips undeclared
    // keys, so omitting them here would silently drop them from every session.
    threadKind: z.string().optional(),
    threadId: z.string().optional(),
    // Discord Desktop catalog & channel structure metadata so Cloud Web and
    // Mobile render DMs, servers, categories, channels, threads, topics, and
    // server icons consistently with Ditto Desktop.
    desktopAccountId: z.string().optional(),
    desktopChannelId: z.string().optional(),
    desktopAccountLabel: z.string().optional(),
    accountId: z.string().optional(),
    guildId: z.string().optional(),
    guildName: z.string().optional(),
    guildAvatarUrl: z.string().optional(),
    guildPosition: z
      .union([z.string(), z.number().transform(String)])
      .optional(),
    categoryId: z.string().optional(),
    categoryName: z.string().optional(),
    categoryPosition: z
      .union([z.string(), z.number().transform(String)])
      .optional(),
    parentId: z.string().optional(),
    parentName: z.string().optional(),
    position: z.union([z.string(), z.number().transform(String)]).optional(),
    topic: z.string().optional(),
    // Newer agent-backed sessions can identify the account that owns their
    // resources. Keep both spellings while older backends roll forward; absent
    // ids deliberately remain absent rather than being inferred from titles.
    agentId: z.string().optional(),
    agentUserID: z.string().optional(),
    // Search cards use the existing session as their stable chat target. Keeping
    // the marker in backend-owned session metadata lets the Cards surface
    // rehydrate without inventing a second message or persistence API.
    searchCard: SearchCardMetadataSchema.optional(),
    // A chat that a conversation was moved out into records the chat it came
    // from, which is what lets the move be undone ("Move back"). An unusable
    // record reads as absent: the chat is then an ordinary one.
    movedFrom: z
      .object({ threadID: z.string().min(1), at: z.string().optional() })
      .optional()
      .catch(undefined),
    // A chat folded into its agent's main chat (DITTO-2110): when its
    // messages began and how many it holds, which place and gate its pill.
    folded: z
      .object({
        firstAt: z.string().optional(),
        lastAt: z.string().optional(),
        pairs: z.number().int().optional(),
      })
      .optional()
      .catch(undefined),
    // A Ditto Code task's thread: the task it records, and where it works.
    codeTask: z
      .object({
        jobId: z.string().optional(),
        sessionId: z.string().optional(),
        endpointId: z.string().optional(),
        repoUrls: z.array(z.string()).optional(),
        projectId: z.string().optional(),
        harness: z.string().optional(),
        parentJobId: z.string().optional(),
      })
      .passthrough()
      .optional(),
    // Inference-endpoint threads (the OpenAI/Anthropic-compatible gateway) carry
    // their endpoint identity here. This — not the "inference:<slug>" default
    // title — is what identifies the thread, so renames never break it.
    kind: z.string().optional(),
    remoteControl: z
      .object({
        sessionId: z.string(),
        harness: z.string().optional(),
        inference: z.enum(["router", "native"]),
        transport: z.enum(["cli", "channels"]),
      })
      .optional()
      .catch(undefined),
    inference: z
      .object({
        endpointId: z.string().optional(),
        slug: z.string().optional(),
        model: z.string().optional(),
        // Empty for the endpoint's main thread; set for every coding-agent
        // session, which gets its own thread nested under the endpoint.
        session: z.string().optional(),
        // "claude-code", "codex", … — the harness the gateway detected on the
        // wire (or nothing when the client declared X-Ditto-Session-Id itself).
        harness: z.string().optional(),
        // The endpoint's main thread id; present only on session threads.
        parentThreadId: z.string().optional(),
        // The inference_sessions row backing this thread (traces live there).
        sessionId: z.string().optional(),
        // "ditto-code" on the space's Ditto Code endpoint and its task
        // threads, which open in Code rather than the Chats rail.
        systemKind: z.string().optional(),
        // Set by the gateway on teleported sessions: the capsule the thread's
        // working state lives in. Remote Control uses it to continue a session
        // in the cloud when its device goes offline.
        teleport: z
          .object({
            capsuleId: z.string().optional(),
            generation: z.number().optional(),
          })
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough()

/** Human label for a coding harness detected by the inference gateway. */
export function inferenceHarnessLabel(harness: string | undefined): string {
  const value = (harness ?? "").trim()
  switch (value) {
    case "claude-code":
      return "Claude Code"
    case "codex":
      return "Codex"
    default:
      return value
  }
}

/**
 * True for a thread the inference gateway owns: an endpoint's main thread or
 * one of the coding-agent sessions nested under it. Keyed off metadata, never
 * off the "inference:<slug>" default title, which is only a display name.
 */
export const isInferenceSession = (session: Session): boolean =>
  session.metadata?.kind === "inference_endpoint" ||
  !!session.metadata?.inference ||
  (session.metadata?.source ?? "").startsWith("inference:")

// Backend normalizes to "chat" | "external" (sessioncache/thread_types.go).
// Default to "chat" for defensiveness against older cached payloads.
const SessionTypeSchema = z
  .enum(["chat", "external"])
  .optional()
  .default("chat")

/**
 * Where a thread sits inside its agent: the agent's `main` thread (today's
 * "agent" row), a `normal` thread the user or a session opened under it, or a
 * `subagent` thread, an `mcp_session` data thread created by a time-windowed
 * MCP connection, or a `router_session` thread a coding harness (or a Ditto
 * Code task) records through Ditto Router. Older payloads omit it; treat those
 * as main threads.
 */
export const ThreadKindSchema = z.enum([
  "main",
  "normal",
  "subagent",
  "mcp_session",
  "router_session",
])
export type ThreadKind = z.infer<typeof ThreadKindSchema>

/** MCP sessions belong to an agent but are data history, not human chats. */
export const isMCPSession = (session: Pick<Session, "threadKind">): boolean =>
  session.threadKind === "mcp_session"

const SessionBaseSchema = z.object({
  id: z.string(),
  type: SessionTypeSchema,
  title: z.string(),
  status: z.string(),
  pinned: z.boolean().optional().default(false),
  metadata: SessionMetadataSchema.optional().nullable(),
  unread: z.boolean().optional(),
  unreadMessages: z.number().int().optional(),
  readToken: z.string().optional(),
  // First-class agents: every thread belongs to one. Absent on payloads from a
  // backend without chat_agents, in which case the thread is its own agent.
  agentId: z.string().optional(),
  // A kind this build does not know yet must not fail the whole list: it
  // reads as absent (a main thread) instead.
  threadKind: ThreadKindSchema.optional().catch(undefined),
  // Space threads default to 'space'; per-member student/private threads are
  // 'private' and must never fold into the shared main chat (DITTO-3146).
  // Fail closed on unrecognized non-absent values so future private visibility
  // variants cannot bypass folded-chat exclusions.
  visibility: z.enum(["space", "private"]).catch("private").optional(),
  // Canonical v3 metadata carries the resolved Space for alias validation.
  kgID: z.string().optional(),
  // Connected chats only: whether the chat saves to Ditto memories, which is
  // what lets agents search it. Absent (older backends) means saving is on.
  memorySaving: z.boolean().optional(),
  // Connected chats only: the person marked this chat as one of bots or
  // alerts. The away summary lists it as updates, not as someone waiting.
  notificationChannel: z.boolean().optional(),
  // Optional snooze expiry timestamp when the thread is muted until a time.
  mutedUntil: z.string().nullable().optional(),
  createdAt: z.string().datetime({ offset: true }).or(z.string()),
  updatedAt: z.string().datetime({ offset: true }).or(z.string()),
  // Compact sidebar metadata. These fields are optional on legacy /sessions
  // responses but authoritative when returned by /chat-sidebar.
  lastActivityAt: z
    .string()
    .datetime({ offset: true })
    .or(z.string())
    .optional(),
})

/**
 * Default titles the inference gateway wrote for coding-agent session threads
 * before September 2026 led with the endpoint slug: "work · claude-code 9e9a93c3".
 * The app nests those threads under their endpoint, so the slug repeated what
 * the row's position already said and pushed the part that identifies the
 * conversation out of a narrow sidebar. The gateway no longer writes the prefix
 * and names these threads after their first turn — with the title the coding
 * harness itself generated (Claude Code / Codex ask the model for one right
 * after the first prompt, through the same endpoint), falling back to Ditto's
 * own titler. This strips the prefix from threads that predate both, so every
 * surface (V1 folders, V2 contacts) shows just the thread's name. Titles a
 * user or model produced, and endpoint main threads ("inference:work"), come
 * back unchanged.
 */
export function inferenceSessionDisplayTitle(session: {
  title: string
  metadata?: z.infer<typeof SessionMetadataSchema> | null
}): string {
  const inference = session.metadata?.inference
  if (!inference?.session) return session.title
  const title = session.title.trim()
  const slug = inference.slug?.trim()
  if (slug && title.startsWith(`${slug} · `)) {
    return title.slice(slug.length + 3)
  }
  // Slug missing from metadata (older rows): only strip a prefix that leads
  // into the gateway's "<harness> <session>" shape, never a user's own "·".
  const legacy = /^\S+ · ((?:claude-code|codex|session) \S{1,8})$/.exec(title)
  return legacy ? legacy[1] : session.title
}

export const SessionSchema = SessionBaseSchema.transform((session) => ({
  ...session,
  title: inferenceSessionDisplayTitle(session),
}))
export type Session = z.infer<typeof SessionSchema>
/**
 * Names the surface that composed a chat turn, so the backend can shape the
 * turn for it. Mirrors `conversationSurfaceContext` in the backend
 * (pkg/api/v2/chatv2-surface-context.go).
 *
 * `temporary_chat`: the turn belongs to a Temporary Chat. The backend reads
 * memories for it exactly as for any other turn but writes NOTHING — no memory
 * pair, no thread, no sync job — and skips the main thread's short-term
 * window, since the client carries this chat's own transcript in the input.
 */
export type ConversationSurfaceContext = {
  kind: "temporary_chat"
  version: 1
  spaceTrial?: import("@/lib/spaceTrial").SpaceTrial
}

export const TEMPORARY_CHAT_SURFACE_CONTEXT: ConversationSurfaceContext =
  Object.freeze({
    kind: "temporary_chat",
    version: 1,
  })

export const SessionListSchema = z.object({
  items: z.array(SessionSchema),
  nextCursor: z.string().optional().default(""),
})
export type SessionList = z.infer<typeof SessionListSchema>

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
  /**
   * A UUID for this one create. The new chat's id follows from it
   * (createdSessionIdFor), and repeating the request makes no second chat.
   */
  clientRequestID?: string
  allowedTools?: string[]
  /** Ask the new agent to speak first. */
  welcome?: boolean
}

/** A thread's stored metadata with every key kept, to write it back whole. */
export const ThreadMetadataSchema = z.object({
  metadata: z.record(z.string(), z.unknown()).nullish(),
  status: z.string().nullish(),
})

export type UpdateSessionParams = {
  title?: string
  status?: string
  pinned?: boolean
  metadata?: Record<string, unknown>
  allowedTools?: string[]
}

export const isSearchCardSession = (session: Session): boolean =>
  session.metadata?.searchCard?.version === 1
