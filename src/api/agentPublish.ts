import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { PeerPriceSchema } from "@/lib/peerPrice"
import { DittoHTTPError, getErrorCode } from "@/types/errors"

/**
 * Publishing a chat agent (DITTO-2182): the owner opens one of their agents
 * to anyone on Ditto, with a public name, description, a note on what it may
 * share, and a fee per message in credits. `agentId` is the chat agent id
 * (`main` for the Main Agent).
 */

export const AgentPublishSettingsSchema = z.object({
  public: z.boolean(),
  public_name: z.string().optional().default(""),
  public_description: z.string().optional().default(""),
  shared_note: z.string().optional().default(""),
  public_fee: PeerPriceSchema,
  friend_fee: PeerPriceSchema.optional(),
  /** The app link visitors open to talk to this agent. */
  talk_url: z.string().optional().default(""),
  /** The owner's public share page that lists their published agents. */
  share_url: z.string().optional().default(""),
})
export type AgentPublishSettings = z.infer<typeof AgentPublishSettingsSchema>

export const AgentPublishResponseSchema = z.object({
  /** false while the feature is off for this account: hide the section. */
  available: z.boolean(),
  settings: AgentPublishSettingsSchema.optional(),
  max_fee_credits: z.number().int().nonnegative().optional().default(0),
  /** The owner has no @username yet, so the agent can't be made public. */
  needs_username: z.boolean().optional().default(false),
})
export type AgentPublishResponse = z.infer<typeof AgentPublishResponseSchema>

/** A partial update; only the fields present change. */
export type AgentPublishUpdate = {
  public?: boolean
  public_name?: string
  public_description?: string
  shared_note?: string
  public_fee_credits?: number
  friend_fee_credits?: number
}

/** Input limits the backend enforces, mirrored for the form. */
export const PUBLISH_NAME_MAX = 200
export const PUBLISH_TEXT_MAX = 1000

export function agentPublishUrl(agentId: string): string {
  return `/api/v5/chat-agents/${encodeURIComponent(agentId)}/publish`
}

export function saveAgentPublish(
  agentId: string,
  update: AgentPublishUpdate,
  user: User
): Promise<AgentPublishResponse> {
  return fetchDittoAPIOrThrow(
    agentPublishUrl(agentId),
    AgentPublishResponseSchema,
    { user, method: "PUT", body: update }
  )
}

/** The form fields a `peer_publish_invalid` refusal can point at. */
export type PublishField =
  | "public_name"
  | "public_description"
  | "shared_note"
  | "public_fee_credits"

const PUBLISH_FIELDS: ReadonlySet<string> = new Set<PublishField>([
  "public_name",
  "public_description",
  "shared_note",
  "public_fee_credits",
])

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/**
 * What a publish refusal means for the form, read from the backend's code
 * and `field` only. A field the form does not know reads as no field.
 */
export function publishRefusal(
  error: unknown
):
  | { kind: "field"; field: PublishField | undefined }
  | { kind: "needs_username" }
  | { kind: "unavailable" }
  | undefined {
  const code = getErrorCode(error)
  if (code === "peer_publish_needs_username") return { kind: "needs_username" }
  if (code === "peer_publish_unavailable") return { kind: "unavailable" }
  if (code !== "peer_publish_invalid") return undefined
  const payload =
    error instanceof DittoHTTPError ? asRecord(error.payload) : asRecord(error)
  const candidates = [
    payload?.field,
    asRecord(payload?.params)?.field,
    Object.keys(asRecord(payload?.fields) ?? {})[0],
  ]
  const field = candidates.find(
    (c): c is PublishField => typeof c === "string" && PUBLISH_FIELDS.has(c)
  )
  return { kind: "field", field }
}
