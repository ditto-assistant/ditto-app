import { z } from "zod"

const SessionMetadataSchema = z.object({
  thought_train_id: z.number().optional(),
})

// Backend normalizes to "chat" | "external" (sessioncache/thread_types.go).
// Default to "chat" for defensiveness against older cached payloads.
export const SessionTypeSchema = z
  .enum(["chat", "external"])
  .optional()
  .default("chat")
export type SessionType = z.infer<typeof SessionTypeSchema>

const SessionSchema = z.object({
  id: z.string(),
  type: SessionTypeSchema,
  title: z.string(),
  status: z.string(),
  metadata: SessionMetadataSchema.optional().nullable(),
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
}

export type UpdateSessionParams = {
  title?: string
  status?: string
  metadata?: Record<string, unknown>
}
