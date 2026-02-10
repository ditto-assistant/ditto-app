import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

export const MCPAPIKeySchema = z.object({
  id: z.number(),
  key: z.string().optional(),
  name: z.string().optional(),
  createdAt: z.coerce.date(),
})

export const MCPAPIKeyListItemSchema = z.object({
  id: z.number(),
  name: z.string().optional(),
  createdAt: z.coerce.date(),
  lastUsedAt: z.coerce.date().optional().nullable(),
  revokedAt: z.coerce.date().optional().nullable(),
})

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
export type MCPAPIKeyListResponse = z.infer<typeof MCPAPIKeyListResponseSchema>

// --- API Functions ---

export function createMCPKey(
  name?: string
): Promise<Result<MCPAPIKey>> {
  return fetchDittoAPI("/api/v2/mcp/keys", MCPAPIKeySchema, {
    method: "POST",
    body: name ? { name } : undefined,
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
