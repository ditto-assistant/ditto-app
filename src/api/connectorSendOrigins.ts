import { z } from "zod"

/**
 * Which agent, workflow or API client sent one of the owner's own messages,
 * and what let it send. Ditto keeps this for the owner; the person who got the
 * message never sees it. A `name` is absent once its agent is deleted.
 */
export const ConnectorSendOriginSchema = z.object({
  kind: z.enum(["agent", "workflow", "endpoint"]).catch("agent"),
  name: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  threadId: z.string().optional().default(""),
  // The graph the thread belongs to; empty for the personal Main memory.
  kgId: z.string().optional().default(""),
  authorization: z.string().optional().default(""),
})
export type ConnectorSendOrigin = z.infer<typeof ConnectorSendOriginSchema>

/** Keyed by the provider's message id. */
export const ConnectorSendOriginsSchema = z.object({
  origins: z
    .record(z.string(), ConnectorSendOriginSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? {}),
})
