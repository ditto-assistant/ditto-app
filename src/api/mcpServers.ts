import { z } from "zod"
import {
  BrandedConnectorSchema,
  rememberBrandedMcpServers,
} from "@/lib/brandedConnectors"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

// The backend stores either transport (user_mcp_servers_transport_check);
// connect_mcp_server and newer servers record "streamable_http". Accepting
// only "sse" failed the whole server list for anyone with one such server.
export const MCPServerTransportSchema = z.enum(["sse", "streamable_http"])

export const MCPServerAuthTypeSchema = z.enum(["headers", "oauth"])
const MCPServerReadAuthTypeSchema = z.enum(["", "headers", "oauth"])

export const MCPServerConfigSchema = z.object({
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  // "headers" (default) sends the static headers above; "oauth" runs the MCP
  // OAuth authorization flow — the backend manages the tokens.
  auth_type: MCPServerAuthTypeSchema.optional(),
})

const MCPServerReadConfigSchema = MCPServerConfigSchema.extend({
  auth_type: MCPServerReadAuthTypeSchema.optional(),
})

export const MCPServerOAuthStatusSchema = z.enum([
  "not_connected",
  "connected",
  "expired",
])

// A recent connect failure the backend knows about (process-local, best
// effort): absent means nothing is known, not that the server is healthy.
// `reason` is a fixed, credential-free backend phrase.
export const MCPServerConnectionHealthSchema = z.object({
  status: z.string(),
  reason: z.string().optional(),
  failures: z.number().optional(),
})

export const MCPServerSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  transport: MCPServerTransportSchema,
  config: MCPServerReadConfigSchema,
  enabled: z.boolean(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  last_used_at: z.coerce.date().optional().nullable(),
  tool_count: z.number().int().nonnegative().optional(),
  tools_refreshed_at: z.coerce.date().optional().nullable(),
  metadata: z.record(z.string(), z.any()).optional(),
  // Present only for servers with config.auth_type === "oauth"
  oauth_status: MCPServerOAuthStatusSchema.optional(),
  // The branded connector this server's URL belongs to (see
  // lib/brandedConnectors.ts). Present: draw the partner's app. Absent: a
  // custom MCP server.
  connector: BrandedConnectorSchema.optional(),
  connection_health:
    MCPServerConnectionHealthSchema.optional().catch(undefined),
})

export const MCPServerListResponseSchema = z
  .object({
    servers: z.array(MCPServerSchema),
  })
  .transform((list) => {
    // Every loaded list re-indexes sent-message mentions of these servers.
    rememberBrandedMcpServers(list.servers)
    return list
  })

export const MCPToolSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.any()),
})

export const MCPServerToolsResponseSchema = z.object({
  tools: z.array(MCPToolSchema),
})

export const RefreshMCPServerToolsResponseSchema = z.object({
  server_id: z.string(),
  server_name: z.string(),
  added: z.array(z.string()),
  updated: z.array(z.string()),
  removed: z.array(z.string()),
  total: z.number().int().nonnegative(),
  refreshedAt: z.coerce.date(),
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

export const StartMCPServerOAuthResponseSchema = z
  .object({
    authorization_url: z.string(),
    // MCP OAuth loopback relay (backend docs/mcp-oauth-loopback-relay.md):
    // "web" is the usual callback, "loopback" means the desktop relay catches
    // the redirect, "paste" means the person pastes the page address back.
    // A mode this build does not know is refused rather than treated as "web":
    // its sign-in would wait on a callback that never comes.
    redirect_mode: z.enum(["web", "loopback", "paste"]).default("web"),
    redirect_uri: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.redirect_mode !== "web" && !value.redirect_uri) {
      ctx.addIssue({
        code: "custom",
        path: ["redirect_uri"],
        message: "redirect_uri is required for loopback and paste mode",
      })
    }
  })

export const CompleteMCPServerOAuthResponseSchema = z.object({
  success: z.boolean(),
  message: z.string().optional(),
})

// --- Types ---

export type MCPServer = z.infer<typeof MCPServerSchema>
export type MCPServerOAuthStatus = z.infer<typeof MCPServerOAuthStatusSchema>
export type StartMCPServerOAuthResponse = z.infer<
  typeof StartMCPServerOAuthResponseSchema
>
type MCPServerListResponse = z.infer<typeof MCPServerListResponseSchema>
type MCPServerToolsResponse = z.infer<typeof MCPServerToolsResponseSchema>
export type RefreshMCPServerToolsResponse = z.infer<
  typeof RefreshMCPServerToolsResponseSchema
>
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

export function refreshMCPServerTools(
  id: string
): Promise<Result<RefreshMCPServerToolsResponse>> {
  return fetchDittoAPI(
    `/api/v2/mcp/servers/${encodeURIComponent(id)}/refresh`,
    RefreshMCPServerToolsResponseSchema,
    { method: "POST" }
  )
}

export function startMCPServerOAuth(
  id: string,
  options: { loopbackPort?: number } = {}
): Promise<Result<StartMCPServerOAuthResponse>> {
  return fetchDittoAPI(
    `/api/v2/mcp/servers/${id}/oauth/start`,
    StartMCPServerOAuthResponseSchema,
    {
      method: "POST",
      ...(options.loopbackPort
        ? { body: { loopback_port: options.loopbackPort } }
        : {}),
      // Lets the response set the cookie that shows, when the sign-in comes
      // back, that this browser began it. Without it the person has to confirm.
      credentials: "include",
    }
  )
}

/**
 * Finishes a paste-mode loopback sign-in with the address the browser landed
 * on (http://127.0.0.1:<port>/callback?...).
 */
export function completeMCPServerOAuth(
  pastedURL: string,
  options: { companyId?: string } = {}
): Promise<Result<z.infer<typeof CompleteMCPServerOAuthResponseSchema>>> {
  const query = options.companyId
    ? `?company_id=${encodeURIComponent(options.companyId)}`
    : ""
  return fetchDittoAPI(
    `/api/v2/mcp/oauth/complete${query}`,
    CompleteMCPServerOAuthResponseSchema,
    { method: "POST", body: { url: pastedURL } }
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
