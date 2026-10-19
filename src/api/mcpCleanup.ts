import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const MCPCleanupProposalSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  sourceTitle: z.string(),
  action: z.enum(["move", "merge", "rename", "delete", "split"]),
  targetId: z.string(),
  targetTitle: z.string(),
  title: z.string(),
  reason: z.string(),
  status: z.enum(["pending", "applied", "dismissed", "undone"]),
  memoryCount: z.number().int().nonnegative().default(0),
  memoryPreviews: z.array(z.string()).default([]),
  createdAt: z.coerce.date(),
})
export type MCPCleanupProposal = z.infer<typeof MCPCleanupProposalSchema>
export const MCPCleanupListSchema = z.object({
  proposals: z.array(MCPCleanupProposalSchema),
  nextCursor: z.string().default(""),
})

export function mcpCleanupUrl(kg: string | undefined, suffix = ""): string {
  return `/api/v5/mcp/cleanup${suffix}${kg ? `?kg=${encodeURIComponent(kg)}` : ""}`
}

export function scanMCPCleanup(kg: string | undefined, after: string) {
  return fetchDittoAPIOrThrow(
    mcpCleanupUrl(kg, "/scan"),
    MCPCleanupListSchema,
    {
      method: "POST",
      body: { after },
    }
  )
}

export function decideMCPCleanup(
  kg: string | undefined,
  id: string,
  decision: "approve" | "dismiss" | "undo"
) {
  return fetchDittoAPIOrThrow(
    mcpCleanupUrl(kg, `/${encodeURIComponent(id)}/decide`),
    z.object({ status: z.literal("ok") }),
    { method: "POST", body: { decision } }
  )
}

const MCPClientReorgItemSchema = z.object({
  memoryId: z.string(),
  title: z.string(),
  sourceThreadId: z.string(),
  targetAgentId: z.string(),
  targetThreadId: z.string(),
  threadTitle: z.string(),
  reason: z.string(),
  confidence: z.number(),
  fingerprint: z.string(),
  client: z
    .object({ id: z.string(), name: z.string(), evidence: z.string() })
    .nullable()
    .optional(),
})
export type MCPClientReorgItem = z.infer<typeof MCPClientReorgItemSchema>
export function previewMCPClientReorg(kg: string | undefined, after: string) {
  return fetchDittoAPIOrThrow(
    mcpCleanupUrl(kg, "/client-preview"),
    z.object({
      items: z.array(MCPClientReorgItemSchema),
      nextCursor: z.string(),
      scanned: z.number().int(),
      applied: z.literal(false),
    }),
    { method: "POST", body: { after } }
  )
}
