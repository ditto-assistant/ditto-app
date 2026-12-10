import { z } from "zod"

/**
 * How an `auth: "api_key"` connector sends the key a person creates in the
 * partner's own app: `header: scheme key` (or the bare key when `scheme` is
 * empty). `prefix`, when set, is how every key the partner issues starts.
 */
export const BrandedConnectorAPIKeySchema = z.object({
  header: z.string().min(1),
  scheme: z.string().optional(),
  prefix: z.string().optional(),
  help: z.string().optional(),
  help_url: z.string().optional(),
})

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
  // "oauth" (the partner's sign-in) or "api_key" (a key the person pastes).
  // Kept a plain string so a mode this build does not know cannot fail the
  // whole catalog; such an entry is treated like an OAuth one.
  auth: z.string(),
  url: z.string(),
  logo_url: z.string().optional(),
  tools: z.object({
    expose: z.array(z.string()).optional(),
    holds_undeclared_writes: z.boolean(),
  }),
  // Present only when auth is "api_key". A malformed one drops rather than
  // failing the catalog.
  api_key: BrandedConnectorAPIKeySchema.optional().catch(undefined),
  // Names of the Ditto skills agents get while the connector is connected.
  skills: z.array(z.string()).optional().catch(undefined),
})

export type BrandedConnectorAPIKey = z.infer<
  typeof BrandedConnectorAPIKeySchema
>

export type BrandedConnector = z.infer<typeof BrandedConnectorSchema>

export const BrandedConnectorsResponseSchema = z.object({
  connectors: z.array(BrandedConnectorSchema),
})
