import { z } from "zod"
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
  userCode: string
): Promise<Result<{ success: boolean; message: string }>> {
  return fetchDittoAPI(
    "/api/v2/mcp/device-verify",
    DeviceVerifyResponseSchema,
    {
      method: "POST",
      body: { user_code: userCode },
    }
  )
}
