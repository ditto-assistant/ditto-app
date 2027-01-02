import { z } from "zod"
import { ChatAppSelectedSchema } from "@/api/mcpChatApps"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

export const MCPAPIKeySchema = z.object({
  id: z.number(),
  key: z.string().optional(),
  name: z.string().optional(),
  createdAt: z.coerce.date(),
  expiresAt: z.coerce.date().optional().nullable(),
  // The chat agent this key writes into (stateful connection). Absent = legacy
  // source-based routing.
  agentId: z.string().optional().nullable(),
})

export const MCPAPIKeyListItemSchema = z.object({
  id: z.number(),
  name: z.string().optional(),
  createdAt: z.coerce.date(),
  lastUsedAt: z.coerce.date().optional().nullable(),
  revokedAt: z.coerce.date().optional().nullable(),
  expiresAt: z.coerce.date().optional().nullable(),
  agentId: z.string().optional().nullable(),
  /** Tool allowlist; empty = every tool except the connected-chat ones. */
  tools: z.array(z.string()).default([]),
  /** Chat apps this key may read (DITTO-2804). */
  chatConnections: z.array(ChatAppSelectedSchema).default([]),
})

/** Key expiry vocabulary shared with inference keys and agent connections. */
export type MCPKeyExpiry =
  | "1h"
  | "8h"
  | "1d"
  | "1w"
  | "1mo"
  | "3mo"
  | "6mo"
  | "1y"
  | "never"

export interface CreateMCPKeyInput {
  name?: string
  expiresIn?: MCPKeyExpiry
  /** Attach the key to a chat agent so its saves land in that agent's threads. */
  agentId?: string
  sessionCooldownSeconds?: number
}

export const MCPAPIKeyListResponseSchema = z.object({
  keys: z.array(MCPAPIKeyListItemSchema),
})

export const MCPKeyRevokeResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
})

export const DeviceVerifyResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
})

/**
 * Actions a device code can carry (FUNNEL-CONTRACT §1). `mcp_link` is not the
 * CLI: an MCP connection's `link_account` tool asks the approving account to
 * join that connection. `keys` is a login whose key may also save, replace,
 * turn off and remove the account's provider keys (never read them).
 */
export const DEVICE_CODE_INTENTS = [
  "login",
  "claude",
  "codex",
  "mcp_link",
  "mcp_inbox_recovery",
  "keys",
] as const
export const DeviceCodeIntentSchema = z.enum(DEVICE_CODE_INTENTS)
export type DeviceCodeIntent = z.infer<typeof DeviceCodeIntentSchema>

export function parseDeviceCodeIntent(raw: unknown): DeviceCodeIntent {
  const parsed = DeviceCodeIntentSchema.safeParse(raw)
  return parsed.success ? parsed.data : "login"
}

/** The coding harnesses pick an inference endpoint; login and links do not. */
export function deviceIntentWantsEndpoint(intent: DeviceCodeIntent): boolean {
  return intent === "claude" || intent === "codex"
}

/** Context the backend stored when the CLI requested the device code. */
export const DeviceCodeContextSchema = z.object({
  user_code: z.string(),
  status: z.enum(["pending", "approved", "denied", "expired"]),
  intent: z.string().default("login"),
  client: z.string().default(""),
  client_version: z.string().default(""),
  hostname: z.string().default(""),
  expires_in: z.number().int().default(0),
  wants_endpoint: z.boolean().default(false),
  previous_inbox: z
    .object({ address: z.string(), name: z.string() })
    .optional(),
  current_inbox: z.object({ address: z.string(), name: z.string() }).optional(),
  client_unverified: z.boolean().optional(),
  network_mismatch: z.boolean().optional(),
  requested_ip: z.string().optional(),
})

export type DeviceCodeContext = z.infer<typeof DeviceCodeContextSchema>

export interface VerifyDeviceCodeOptions {
  /** Inference endpoint the CLI should launch against. */
  endpointId?: string
  /** Ask the CLI to remember that endpoint as its default. */
  setDefault?: boolean
  inboxRecovery?: { previousAddress: string; currentAddress: string }
  /**
   * What the backend said the code is for, as shown to the person. The backend
   * refuses the approval when its own record says something else.
   */
  confirmedIntent?: string
}

// --- Types ---

export type MCPAPIKey = z.infer<typeof MCPAPIKeySchema>
export type MCPAPIKeyListItem = z.infer<typeof MCPAPIKeyListItemSchema>
type MCPAPIKeyListResponse = z.infer<typeof MCPAPIKeyListResponseSchema>

// --- API Functions ---

export function createMCPKey(
  input?: string | CreateMCPKeyInput
): Promise<Result<MCPAPIKey>> {
  const req: CreateMCPKeyInput =
    typeof input === "string" ? { name: input } : { ...(input ?? {}) }
  const body: Record<string, unknown> = {}
  if (req.name?.trim()) body.name = req.name.trim()
  if (req.expiresIn && req.expiresIn !== "never") body.expiresIn = req.expiresIn
  if (req.agentId) body.agentId = req.agentId
  if (req.sessionCooldownSeconds) {
    body.sessionCooldownSeconds = req.sessionCooldownSeconds
  }
  return fetchDittoAPI("/api/v2/mcp/keys", MCPAPIKeySchema, {
    method: "POST",
    body: Object.keys(body).length > 0 ? body : undefined,
  })
}

export function listMCPKeys(): Promise<Result<MCPAPIKeyListResponse>> {
  return fetchDittoAPI("/api/v2/mcp/keys", MCPAPIKeyListResponseSchema)
}

export function revokeMCPKey(
  keyId: number
): Promise<Result<{ success: boolean; message: string }>> {
  return fetchDittoAPI(
    `/api/v2/mcp/keys/${keyId}`,
    MCPKeyRevokeResponseSchema,
    { method: "DELETE" }
  )
}

export function verifyDeviceCode(
  userCode: string,
  options: VerifyDeviceCodeOptions = {}
): Promise<Result<{ success: boolean; message: string }>> {
  const body: Record<string, unknown> = { user_code: userCode }
  if (options.endpointId) {
    body.endpoint_id = options.endpointId
    body.set_default = options.setDefault === true
  }
  if (options.inboxRecovery) {
    body.inbox_recovery = {
      previous_address: options.inboxRecovery.previousAddress,
      current_address: options.inboxRecovery.currentAddress,
    }
  }
  if (options.confirmedIntent) body.confirmed_intent = options.confirmedIntent
  return fetchDittoAPI(
    "/api/v2/mcp/device-verify",
    DeviceVerifyResponseSchema,
    {
      method: "POST",
      body,
    }
  )
}

export function getDeviceCodeContext(
  userCode: string
): Promise<Result<DeviceCodeContext>> {
  return fetchDittoAPI(
    `/api/v2/mcp/device-code/${encodeURIComponent(userCode)}`,
    DeviceCodeContextSchema
  )
}
