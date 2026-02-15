import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

export const MCPServerTransportSchema = z.enum(["sse", "stdio"])

export const MCPServerConfigSchema = z.object({
  // SSE transport fields
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  // Stdio transport fields
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.array(z.string()).optional(),
})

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

// --- Types ---

export type MCPServerTransport = z.infer<typeof MCPServerTransportSchema>
export type MCPServerConfig = z.infer<typeof MCPServerConfigSchema>
export type MCPServer = z.infer<typeof MCPServerSchema>
export type MCPServerListResponse = z.infer<typeof MCPServerListResponseSchema>
export type MCPTool = z.infer<typeof MCPToolSchema>
export type MCPServerToolsResponse = z.infer<
  typeof MCPServerToolsResponseSchema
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
