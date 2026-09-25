import { z } from "zod"

export const SessionMetadataSchema = z
  .object({
    thought_train_id: z.number().optional(),
    allowed_tools: z.array(z.string()).optional(),
    // Connector-backed external threads (chatconnect) carry their origin so the
    // sidebar can render the service's brand mark instead of the generic external
    // glyph. Keep compact display metadata from the bounded sidebar API too.
    provider: z.string().optional(),
    logoKey: z.string().optional(),
    connector: z.string().optional(),
    source: z.string().optional(),
    chat: z.string().optional(),
    contactName: z.string().optional(),
    contactHandle: z.string().optional(),
    connectorThreadKind: z.string().optional(),
    latestSenderName: z.string().optional(),
    // Inference-endpoint threads (the OpenAI/Anthropic-compatible gateway) carry
    // their endpoint identity here. This — not the "inference:<slug>" default
    // title — is what identifies the thread, so renames never break it.
    kind: z.string().optional(),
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
        // Working-state capsule for Remote Control cloud continuation.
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

// Backend normalizes to "chat" | "external" (sessioncache/thread_types.go).
// Default to "chat" for defensiveness against older cached payloads.
const SessionTypeSchema = z
  .enum(["chat", "external"])
  .optional()
  .default("chat")

/**
 * Where a thread sits inside its agent: the agent's `main` thread (today's
 * "agent" row), a `normal` thread the user or a session opened under it, or a
 * `subagent` thread. Older payloads omit it; treat those as main threads.
 */
export const ThreadKindSchema = z.enum([
  "main",
  "normal",
  "subagent",
  "mcp_session",
  "router_session",
])
export type ThreadKind = z.infer<typeof ThreadKindSchema>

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
  threadKind: ThreadKindSchema.optional(),
  createdAt: z.string().datetime({ offset: true }).or(z.string()),
  updatedAt: z.string().datetime({ offset: true }).or(z.string()),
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
  allowedTools?: string[]
}

export type UpdateSessionParams = {
  title?: string
  status?: string
  pinned?: boolean
  metadata?: Record<string, unknown>
  allowedTools?: string[]
}
