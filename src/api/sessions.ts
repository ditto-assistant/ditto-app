import { z } from "zod"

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
    })
    .optional(),
})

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
export const ThreadKindSchema = z.enum(["main", "normal", "subagent"])
export type ThreadKind = z.infer<typeof ThreadKindSchema>

const SessionSchema = z.object({
  id: z.string(),
  type: SessionTypeSchema,
  title: z.string(),
  status: z.string(),
  pinned: z.boolean().optional().default(false),
  metadata: SessionMetadataSchema.optional().nullable(),
  // First-class agents: every thread belongs to one. Absent on payloads from a
  // backend without chat_agents, in which case the thread is its own agent.
  agentId: z.string().optional(),
  threadKind: ThreadKindSchema.optional(),
  createdAt: z.string().datetime({ offset: true }).or(z.string()),
  updatedAt: z.string().datetime({ offset: true }).or(z.string()),
})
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
