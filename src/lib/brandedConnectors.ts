import { getAPIBaseURL } from "@/lib/apiBase"
import type { BrandedConnector } from "@/lib/brandedConnectorSchema"
import { mcpServerMentionToken } from "@/lib/contextMentions"

export {
  type BrandedConnector,
  BrandedConnectorSchema,
  BrandedConnectorsResponseSchema,
} from "@/lib/brandedConnectorSchema"

/** The connector's logo as an absolute URL (the API serves it). */
export function brandedConnectorLogoURL(
  connector: BrandedConnector | undefined
): string | undefined {
  const path = connector?.logo_url
  if (!path) return undefined
  if (/^https?:\/\//i.test(path)) return path
  return `${getAPIBaseURL()}${path}`
}

type BrandedServer = {
  id: string
  name: string
  connector?: BrandedConnector
}

// A sent message keeps an MCP mention as its token (`@mcp:<name>-<id>`), and
// the renderers that draw it (MarkdownRenderer, ContextMentionText) see only
// that token. The person's server list is indexed here by token as it loads,
// so those renderers can draw a branded connector's mention as its app.
const mentionIndex = new Map<string, BrandedConnector>()

/** Index the person's servers' branded connectors by mention token. */
export function rememberBrandedMcpServers(servers: readonly BrandedServer[]) {
  mentionIndex.clear()
  for (const server of servers) {
    if (!server.connector) continue
    const token = mcpServerMentionToken(server.name, server.id)
    mentionIndex.set(token.slice("@mcp:".length), server.connector)
  }
}

/** The branded connector behind a serialized `@mcp:` mention id, if any. */
export function brandedConnectorForMcpMention(
  id: string
): BrandedConnector | undefined {
  return mentionIndex.get(id)
}
