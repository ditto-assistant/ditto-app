import { z } from "zod"
import { BrandedConnectorSchema } from "@/lib/brandedConnectorSchema"

export const AgentToolSchema = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string().optional().default(""),
  // Provider-backed apps add new groups without requiring an app release.
  // Keep this open-ended and let the picker render unfamiliar groups by name.
  group: z.string(),
  connectionId: z.string().optional().default(""),
  // The Google product this tool works on, when its connection covers several.
  product: z.string().optional(),
  connectionName: z.string().optional().default(""),
  // The branded connector an MCP tool's connection belongs to: draw the
  // partner's app (lib/brandedConnectors.ts).
  connector: BrandedConnectorSchema.optional(),
  personalConnection: z.boolean().optional().default(false),
  access: z.enum(["read_only", "write", "destructive"]).optional(),
  available: z.boolean(),
  blockedReason: z.string().optional().default(""),
})

export type AgentTool = z.infer<typeof AgentToolSchema>

export const AgentConnectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional().default(""),
  group: z.literal("mcp"),
  connector: BrandedConnectorSchema.optional(),
  accessStatus: z.enum([
    "available",
    "requestable",
    "pending",
    "approved",
    "denied",
  ]),
})

export type AgentConnection = z.infer<typeof AgentConnectionSchema>

export const AgentToolsResponseSchema = z.object({
  tools: z.array(AgentToolSchema),
  connections: z.array(AgentConnectionSchema).default([]),
  workspaceKind: z.enum(["personal", "company"]),
  personalConnectionPolicy: z.enum(["allow_all", "deny"]),
  companyId: z.string().optional().default(""),
  companyRole: z.string().optional().default(""),
})

export type AgentToolsResponse = z.infer<typeof AgentToolsResponseSchema>

export const AgentConnectionAccessRequestSchema = z.object({
  id: z.string().optional().default(""),
  status: z.enum(["pending", "approved", "available"]),
})
