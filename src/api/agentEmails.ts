import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { DittoHTTPError, getErrorCode } from "@/types/errors"

/**
 * Per-agent unique email addresses (`/api/v5/chat-agents/{agentId}/email`,
 * DITTO-3137): each Ditto agent can claim `<local>@<handle>.agents.heyditto.ai`
 * backed by AWS SES, subject to plan limits (Plus: 1, Pro: 10).
 */

export const AGENT_EMAIL_POLICIES = [
  "owner_only",
  "allowlist",
  "anyone",
] as const
export const AgentEmailPolicySchema = z.enum(AGENT_EMAIL_POLICIES)
export type AgentEmailPolicy = z.infer<typeof AgentEmailPolicySchema>

export const AgentEmailQuotaSchema = z.object({
  used: z.number().int().nonnegative().default(0),
  limit: z.number().int().default(-1),
  planKey: z.string().optional().default(""),
})
export type AgentEmailQuota = z.infer<typeof AgentEmailQuotaSchema>

export const AgentEmailRecordSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  kgId: z.string().optional().default(""),
  subdomain: z.string(),
  localPart: z.string(),
  domain: z.string(),
  address: z.string(),
  displayName: z.string().optional().default(""),
  senderPolicy: AgentEmailPolicySchema.or(z.string()).default("owner_only"),
  allowlist: z.array(z.string()).default([]),
  autoReplyEnabled: z.boolean().default(false),
  status: z
    .enum(["active", "paused", "deleted"])
    .or(z.string())
    .default("active"),
  pauseReason: z.string().optional().default(""),
  dailySendLimit: z.number().int().nonnegative().default(50),
  bounceCount: z.number().int().nonnegative().default(0),
  complaintCount: z.number().int().nonnegative().default(0),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type AgentEmailRecord = z.infer<typeof AgentEmailRecordSchema>

export const AgentEmailMessageSchema = z.object({
  id: z.string(),
  agentEmailId: z.string(),
  agentId: z.string(),
  direction: z.enum(["inbound", "outbound"]).or(z.string()),
  providerMessageId: z.string().optional().default(""),
  rfcMessageId: z.string().optional().default(""),
  inReplyTo: z.string().optional().default(""),
  fromAddress: z.string(),
  toAddresses: z.array(z.string()).default([]),
  ccAddresses: z.array(z.string()).default([]),
  subject: z.string().optional().default(""),
  textBody: z.string().optional().default(""),
  policyDecision: z.string().optional().default("accepted"),
  deliveryStatus: z.string().optional().default("received"),
  createdAt: z.coerce.date(),
})
export type AgentEmailMessage = z.infer<typeof AgentEmailMessageSchema>

export const AgentEmailViewSchema = z.object({
  available: z.boolean(),
  domain: z.string().optional().default("agents.heyditto.ai"),
  handleSubdomain: z.string().optional().default(""),
  subdomainBound: z.boolean().optional().default(false),
  needsUsername: z.boolean().optional().default(false),
  suggestedLocalPart: z.string().optional().default("agent"),
  quota: AgentEmailQuotaSchema.optional(),
  email: AgentEmailRecordSchema.nullable().optional(),
  recentMessages: z.array(AgentEmailMessageSchema).optional().default([]),
})
export type AgentEmailView = z.infer<typeof AgentEmailViewSchema>

const CreateAgentEmailResponseSchema = z.object({
  email: AgentEmailRecordSchema,
  quota: AgentEmailQuotaSchema.optional(),
})

const UpdateAgentEmailResponseSchema = z.object({
  email: AgentEmailRecordSchema,
})

const DeleteAgentEmailResponseSchema = z.object({
  deleted: z.boolean(),
  quota: AgentEmailQuotaSchema.optional(),
})

const SendAgentEmailResponseSchema = z.object({
  message: AgentEmailMessageSchema,
})

export function agentEmailUrl(agentId: string): string {
  return `/api/v5/chat-agents/${encodeURIComponent(agentId)}/email`
}

export type CreateAgentEmailInput = {
  localPart: string
  displayName?: string
  senderPolicy?: AgentEmailPolicy
  allowlist?: string[]
  autoReplyEnabled?: boolean
}

export type UpdateAgentEmailInput = {
  displayName?: string
  senderPolicy?: AgentEmailPolicy
  allowlist?: string[]
  autoReplyEnabled?: boolean
  status?: "active" | "paused"
}

export type SendAgentEmailInput = {
  to: string[]
  subject: string
  body: string
  inReplyTo?: string
}

export function createAgentEmail(
  agentId: string,
  input: CreateAgentEmailInput,
  user: User
) {
  return fetchDittoAPIOrThrow(
    agentEmailUrl(agentId),
    CreateAgentEmailResponseSchema,
    { user, method: "POST", body: input }
  )
}

export function updateAgentEmail(
  agentId: string,
  input: UpdateAgentEmailInput,
  user: User
) {
  return fetchDittoAPIOrThrow(
    agentEmailUrl(agentId),
    UpdateAgentEmailResponseSchema,
    { user, method: "PATCH", body: input }
  )
}

export function deleteAgentEmail(agentId: string, user: User) {
  return fetchDittoAPIOrThrow(
    agentEmailUrl(agentId),
    DeleteAgentEmailResponseSchema,
    { user, method: "DELETE" }
  )
}

export function sendAgentEmail(
  agentId: string,
  input: SendAgentEmailInput,
  user: User
) {
  return fetchDittoAPIOrThrow(
    `${agentEmailUrl(agentId)}/send`,
    SendAgentEmailResponseSchema,
    { user, method: "POST", body: input }
  )
}

export function agentEmailRefusalCode(error: unknown): string | undefined {
  const code = getErrorCode(error)
  if (code) return code
  if (error instanceof DittoHTTPError && error.status === 402) {
    return "agent_email_limit_reached"
  }
  return undefined
}
