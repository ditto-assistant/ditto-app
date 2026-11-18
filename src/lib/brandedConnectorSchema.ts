import { z } from "zod"

/**
 * A branded connector: a partner app Ditto connects through the partner's own
 * hosted MCP server (Leadpoet, HighLevel, Granola…). The backend registry
 * (backend pkg/mcp/connectors, docs/branded-connectors.md) is the only list.
 * It serves the catalog at /api/v5/branded-connectors and stamps the entry on
 * every MCP server row whose URL it matches (`MCPServer.connector`). Nothing
 * in the app names a partner: a surface that shows a server, a tool or a
 * mention draws the partner's app whenever `connector` is present, and a
 * custom MCP server only when it is absent.
 */
export const BrandedConnectorSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  categories: z.array(z.string()),
  auth: z.string(),
  url: z.string(),
  logo_url: z.string().optional(),
  tools: z.object({
    expose: z.array(z.string()).optional(),
    holds_undeclared_writes: z.boolean(),
  }),
})

export type BrandedConnector = z.infer<typeof BrandedConnectorSchema>

export const BrandedConnectorsResponseSchema = z.object({
  connectors: z.array(BrandedConnectorSchema),
})
