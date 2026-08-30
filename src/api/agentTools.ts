import { z } from "zod"

export const AgentToolSchema = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string().optional().default(""),
  group: z.enum(["ditto", "settings", "google", "github", "mcp"]),
  connectionId: z.string().optional().default(""),
  connectionName: z.string().optional().default(""),
  personalConnection: z.boolean().optional().default(false),
  available: z.boolean(),
  blockedReason: z.string().optional().default(""),
})

export type AgentTool = z.infer<typeof AgentToolSchema>

export const AgentToolsResponseSchema = z.object({
  tools: z.array(AgentToolSchema),
  workspaceKind: z.enum(["personal", "company"]),
  personalConnectionPolicy: z.enum(["allow_all", "deny"]),
})

export type AgentToolsResponse = z.infer<typeof AgentToolsResponseSchema>
