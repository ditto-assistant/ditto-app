import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

export const SigningCommandsSchema = z.looseObject({
  netuid: z.number().int(),
  remark: z.string(),
  ownerColdkeyBtcli: z.string(),
  ownerProxyNote: z.string(),
  ownerProxyPython: z.string(),
  ownerProxyBtcli: z.string(),
  hardwareLedgerBtcli: z.string(),
  hardwareExtensionBtcli: z.string(),
  pythonSdkDirect: z.string(),
})
export type SigningCommands = z.infer<typeof SigningCommandsSchema>

export const GatewayWebhookStateSchema = z.looseObject({
  url: z.string().optional().default(""),
  auth_header_name: z.string().optional().default(""),
  signature_header: z.string().optional().default(""),
  signature_format: z.string().optional().default(""),
  has_auth_header: z.boolean().optional().default(false),
  has_signing_secret: z.boolean().optional().default(false),
  auto_mention_role: z.boolean().optional().default(true),
  mention_role_id: z.string().optional().default(""),
  mention_role_name: z.string().optional().default(""),
  mention_role_color: z.number().int().nullable().optional(),
  mention_role_icon_applied: z.boolean().optional().default(false),
  mention_role_icon_source: z.string().optional().default(""),
  mention_role_icon_url: z.string().optional().default(""),
  only_when_mentioned: z.boolean().optional().default(false),
  ignore_self: z.boolean().optional().default(true),
  ignore_bots: z.boolean().optional().default(true),
  include_threads: z.boolean().optional().default(true),
  debounce_ms: z.number().int().optional().default(1500),
  last_delivery_at: z.string().nullable().optional(),
  last_status_code: z.number().int().nullable().optional(),
  last_error: z.string().nullable().optional(),
  consecutive_failures: z.number().int().optional().default(0),
  total_delivered: z.number().int().optional().default(0),
  total_failed: z.number().int().optional().default(0),
  pending_debounced_messages: z.number().int().optional().default(0),
})
export type GatewayWebhookState = z.infer<typeof GatewayWebhookStateSchema>

export const BittensorDiscordConnectionSchema = z.looseObject({
  id: z.string(),
  netuid: z.number().int(),
  status: z.string(),
  challengeId: z.string().optional().default(""),
  challengeRemark: z.string().optional().default(""),
  challengeExpiresAt: z.string().nullable().optional(),
  signingCommands: SigningCommandsSchema.nullable().optional(),
  webhookUrl: z.string().optional().default(""),
  webhookAuthHeaderName: z.string().optional().default(""),
  webhookSignatureHeader: z.string().optional().default(""),
  webhookSignatureFormat: z.string().optional().default(""),
  agentId: z.string().optional().default("main"),
  kgId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? ""),
  mentionRoleName: z.string().optional().default(""),
  mentionRoleId: z.string().optional().default(""),
  mentionRoleColor: z.number().int().nullable().optional(),
  mentionRoleIconUrl: z.string().optional().default(""),
  onlyWhenMentioned: z.boolean().optional().default(false),
  ignoreSelf: z.boolean().optional().default(true),
  ignoreBots: z.boolean().optional().default(true),
  includeThreads: z.boolean().optional().default(true),
  debounceMs: z.number().int().optional().default(1500),
  instructions: z.string().optional().default(""),
  channelId: z.string().optional().default(""),
  channelName: z.string().optional().default(""),
  guildId: z.string().optional().default(""),
  subnetName: z.string().optional().default(""),
  scopes: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  lastError: z.string().optional().default(""),
  lastWebhookTestOk: z.boolean().nullable().optional(),
  lastWebhookTestAt: z.string().nullable().optional(),
  lastEventAt: z.string().nullable().optional(),
  webhookHealth: GatewayWebhookStateSchema.nullable().optional(),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})
export type BittensorDiscordConnection = z.infer<
  typeof BittensorDiscordConnectionSchema
>

export const BittensorDiscordConnectionsListSchema = z.looseObject({
  connections: z
    .array(BittensorDiscordConnectionSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})

export const StartChallengeResultSchema = z.looseObject({
  connection: BittensorDiscordConnectionSchema,
  challengeId: z.string(),
  netuid: z.number().int(),
  remark: z.string(),
  expiresAt: z.string(),
  ttlSeconds: z.number().int().optional().default(900),
  signingCommands: SigningCommandsSchema,
})
export type StartChallengeResult = z.infer<typeof StartChallengeResultSchema>

export const TestWebhookResponseSchema = z.looseObject({
  ok: z.boolean(),
  status_code: z.number().int().optional().default(0),
  latency_ms: z.number().optional().default(0),
  error: z.string().optional().default(""),
  event_id: z.string().optional().default(""),
})
export type TestWebhookResponse = z.infer<typeof TestWebhookResponseSchema>

export const ConfirmResultSchema = z.looseObject({
  status: z.string(),
  connection: BittensorDiscordConnectionSchema,
  webhookSynced: z.boolean().optional().default(false),
  webhookWarning: z.string().optional().default(""),
  webhookTest: TestWebhookResponseSchema.nullable().optional(),
  webhookHealth: GatewayWebhookStateSchema.nullable().optional(),
})
export type ConfirmResult = z.infer<typeof ConfirmResultSchema>

const SingleConnectionResponseSchema = z.looseObject({
  connection: BittensorDiscordConnectionSchema,
})

export const TestConnectionResponseSchema = z.looseObject({
  test: TestWebhookResponseSchema,
  connection: BittensorDiscordConnectionSchema,
})
export type TestConnectionResponse = z.infer<
  typeof TestConnectionResponseSchema
>

export const DisconnectResultSchema = z.looseObject({
  disconnected: z.boolean(),
  webhookDeleted: z.boolean().optional().default(false),
  tokenRevoked: z.boolean().optional().default(false),
  warning: z.string().optional().default(""),
})
export type DisconnectResult = z.infer<typeof DisconnectResultSchema>

export interface StartBittensorDiscordChallengeInput {
  netuid: number
  agentId?: string
  kgId?: string
  mentionRoleName?: string
  onlyWhenMentioned?: boolean
  ignoreSelf?: boolean
  ignoreBots?: boolean
  includeThreads?: boolean
  debounceMs?: number
  instructions?: string
}

export interface UpdateBittensorDiscordInput {
  agentId?: string
  kgId?: string
  mentionRoleName?: string
  onlyWhenMentioned?: boolean
  ignoreSelf?: boolean
  ignoreBots?: boolean
  includeThreads?: boolean
  debounceMs?: number
  instructions?: string
}

export function bittensorDiscordConnectionsUrl(
  uid: string,
  live = false
): string {
  const qs = live ? "?live=true" : ""
  return `/api/v5/users/${encodeURIComponent(uid)}/bittensor-discord/connections${qs}`
}

export function listBittensorDiscordConnections(
  uid: string,
  live = false
): Promise<Result<BittensorDiscordConnection[]>> {
  return fetchDittoAPI(
    () => bittensorDiscordConnectionsUrl(uid, live),
    BittensorDiscordConnectionsListSchema
  ).then((r) => (r.err ? r : { ok: r.ok.connections }))
}

export function startBittensorDiscordChallenge(
  uid: string,
  input: StartBittensorDiscordChallengeInput
): Promise<Result<StartChallengeResult>> {
  return fetchDittoAPI(
    () =>
      `/api/v5/users/${encodeURIComponent(uid)}/bittensor-discord/challenges`,
    StartChallengeResultSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export function confirmBittensorDiscordConnection(
  uid: string,
  connectionId: string
): Promise<Result<ConfirmResult>> {
  return fetchDittoAPI(
    () =>
      `/api/v5/users/${encodeURIComponent(uid)}/bittensor-discord/connections/${encodeURIComponent(connectionId)}/confirm`,
    ConfirmResultSchema,
    { method: "POST" }
  )
}

export function getBittensorDiscordConnectionStatus(
  uid: string,
  connectionId: string
): Promise<Result<BittensorDiscordConnection>> {
  return fetchDittoAPI(
    () =>
      `/api/v5/users/${encodeURIComponent(uid)}/bittensor-discord/connections/${encodeURIComponent(connectionId)}/status`,
    SingleConnectionResponseSchema
  ).then((r) => (r.err ? r : { ok: r.ok.connection }))
}

export function updateBittensorDiscordConnection(
  uid: string,
  connectionId: string,
  input: UpdateBittensorDiscordInput
): Promise<Result<BittensorDiscordConnection>> {
  return fetchDittoAPI(
    () =>
      `/api/v5/users/${encodeURIComponent(uid)}/bittensor-discord/connections/${encodeURIComponent(connectionId)}`,
    SingleConnectionResponseSchema,
    {
      method: "PATCH",
      body: input,
    }
  ).then((r) => (r.err ? r : { ok: r.ok.connection }))
}

export function testBittensorDiscordWebhook(
  uid: string,
  connectionId: string
): Promise<Result<TestConnectionResponse>> {
  return fetchDittoAPI(
    () =>
      `/api/v5/users/${encodeURIComponent(uid)}/bittensor-discord/connections/${encodeURIComponent(connectionId)}/test`,
    TestConnectionResponseSchema,
    { method: "POST" }
  )
}

export function disconnectBittensorDiscordConnection(
  uid: string,
  connectionId: string,
  deleteMentionRole = true
): Promise<Result<DisconnectResult>> {
  return fetchDittoAPI(
    () =>
      `/api/v5/users/${encodeURIComponent(uid)}/bittensor-discord/connections/${encodeURIComponent(connectionId)}?delete_mention_role=${String(deleteMentionRole)}`,
    DisconnectResultSchema,
    { method: "DELETE" }
  )
}
