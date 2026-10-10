import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

export const MCPServerTransportSchema = z.enum(["sse", "streamable_http"])

export const MCPServerAuthTypeSchema = z.enum(["headers", "oauth"])

export const MCPServerConfigSchema = z.object({
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  // "headers" (default) sends the static headers above; "oauth" runs the MCP
  // OAuth authorization flow — the backend manages the tokens.
  auth_type: MCPServerAuthTypeSchema.optional(),
})

export const MCPServerOAuthStatusSchema = z.enum([
  "not_connected",
  "connected",
  "expired",
])

export const MCPServerSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  transport: MCPServerTransportSchema,
  config: MCPServerConfigSchema,
  enabled: z.boolean(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  last_used_at: z.coerce.date().optional().nullable(),
  metadata: z.record(z.string(), z.any()).optional(),
  // Present only for servers with config.auth_type === "oauth"
  oauth_status: MCPServerOAuthStatusSchema.optional(),
})

export const MCPServerListResponseSchema = z.object({
  servers: z.array(MCPServerSchema),
})

export const MCPToolSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.any()),
})

export const MCPServerToolsResponseSchema = z.object({
  tools: z.array(MCPToolSchema),
})

export const CreateMCPServerRequestSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  transport: MCPServerTransportSchema,
  config: MCPServerConfigSchema,
  enabled: z.boolean().default(true),
  metadata: z.record(z.string(), z.any()).optional(),
})

export const UpdateMCPServerRequestSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  config: MCPServerConfigSchema.optional(),
  enabled: z.boolean().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
})

export const StartMCPServerOAuthResponseSchema = z.object({
  authorization_url: z.string(),
})

// --- Types ---

export type MCPServer = z.infer<typeof MCPServerSchema>
export type MCPServerOAuthStatus = z.infer<typeof MCPServerOAuthStatusSchema>
export type StartMCPServerOAuthResponse = z.infer<
  typeof StartMCPServerOAuthResponseSchema
>
type MCPServerListResponse = z.infer<typeof MCPServerListResponseSchema>
type MCPServerToolsResponse = z.infer<typeof MCPServerToolsResponseSchema>
export type CreateMCPServerRequest = z.infer<
  typeof CreateMCPServerRequestSchema
>
export type UpdateMCPServerRequest = z.infer<
  typeof UpdateMCPServerRequestSchema
>

// --- API Functions ---

export function listMCPServers(): Promise<Result<MCPServerListResponse>> {
  return fetchDittoAPI("/api/v2/mcp/servers", MCPServerListResponseSchema)
}

export function createMCPServer(
  request: CreateMCPServerRequest
): Promise<Result<MCPServer>> {
  return fetchDittoAPI("/api/v2/mcp/servers", MCPServerSchema, {
    method: "POST",
    body: request,
  })
}

export function getMCPServer(id: string): Promise<Result<MCPServer>> {
  return fetchDittoAPI(`/api/v2/mcp/servers/${id}`, MCPServerSchema)
}

export function updateMCPServer(
  id: string,
  request: UpdateMCPServerRequest
): Promise<Result<MCPServer>> {
  return fetchDittoAPI(`/api/v2/mcp/servers/${id}`, MCPServerSchema, {
    method: "PATCH",
    body: request,
  })
}

export function deleteMCPServer(
  id: string
): Promise<Result<{ success: boolean; message: string }>> {
  return fetchDittoAPI(
    `/api/v2/mcp/servers/${id}`,
    z.object({ success: z.boolean(), message: z.string() }),
    { method: "DELETE" }
  )
}

export function listMCPServerTools(
  id: string
): Promise<Result<MCPServerToolsResponse>> {
  return fetchDittoAPI(
    `/api/v2/mcp/servers/${id}/tools`,
    MCPServerToolsResponseSchema
  )
}

/** Authenticated, read-only balance check; discovery alone is public. */
export function validateEphemerisConnection(id: string) {
  return fetchDittoAPI(
    `/api/v2/mcp/servers/${encodeURIComponent(id)}/ephemeris/validate`,
    z.object({ connected: z.literal(true) }),
    { method: "POST" }
  )
}

/** Validate a candidate without replacing a working saved key. */
export function validateEphemerisKey(apiKey: string) {
  return fetchDittoAPI(
    "/api/v2/mcp/ephemeris/validate",
    z.object({ connected: z.literal(true) }),
    { method: "POST", body: { api_key: apiKey } }
  )
}

export function startMCPServerOAuth(
  id: string
): Promise<Result<StartMCPServerOAuthResponse>> {
  return fetchDittoAPI(
    `/api/v2/mcp/servers/${id}/oauth/start`,
    StartMCPServerOAuthResponseSchema,
    { method: "POST" }
  )
}

export function disconnectMCPServerOAuth(
  id: string
): Promise<Result<{ success: boolean; message: string }>> {
  return fetchDittoAPI(
    `/api/v2/mcp/servers/${id}/oauth`,
    z.object({ success: z.boolean(), message: z.string() }),
    { method: "DELETE" }
  )
}
