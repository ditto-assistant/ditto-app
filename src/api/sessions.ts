import { z } from "zod"

const SessionMetadataSchema = z.object({
  thought_train_id: z.number().optional(),
})

const SessionSchema = z.object({
  id: z.string(),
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
