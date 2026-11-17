import { createSignal } from "solid-js"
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

// Every branded connector the app has been told about, from the catalog and
// from the person's server rows, so surfaces that only hold a key or a
// serialized mention (logos by key, sent messages) can still draw the brand.
// The maps are always current; `version` is what a reactive reader tracks, so
// a mention or logo drawn before its data arrived redraws when it does. Ids
// are stored lowercase (the registry's are already lowercase slugs).
const catalogById = new Map<string, BrandedConnector>()
const serversById = new Map<string, BrandedConnector>()
// A sent message keeps an MCP mention as `@mcp:<name>-<id>`, where <id> is the
// first eight characters of the server id. The exact token resolves first;
// the id part alone is the fallback, so a mention written before the server
// was renamed still resolves, unless two servers share that id part.
const byMentionToken = new Map<string, BrandedConnector>()
const byMentionId = new Map<string, BrandedConnector | null>()
const [version, setVersion] = createSignal(0)
const changed = () => setVersion((v) => v + 1)

const mentionIdOf = (token: string) => token.slice(token.lastIndexOf("-") + 1)

/**
 * Index the catalog (GET /api/v5/branded-connectors) as it loads. Each load
 * replaces the last: a connector the registry drops stops being drawn.
 */
export function rememberBrandedConnectors(
  connectors: readonly BrandedConnector[]
) {
  catalogById.clear()
  for (const connector of connectors)
    catalogById.set(connector.id.toLowerCase(), connector)
  changed()
}

/**
 * Index the person's servers as their list loads. A server that is no longer
 * branded (its URL changed) is forgotten; a deleted server's old mentions
 * keep the brand they were written with.
 */
export function rememberBrandedMcpServers(servers: readonly BrandedServer[]) {
  serversById.clear()
  for (const server of servers) {
    const token = mcpServerMentionToken(server.name, server.id).slice(
      "@mcp:".length
    )
    const id = mentionIdOf(token)
    const connector = server.connector
    if (!connector) {
      byMentionToken.delete(token)
      if (byMentionId.has(id)) byMentionId.set(id, null)
      continue
    }
    serversById.set(connector.id.toLowerCase(), connector)
    byMentionToken.set(token, connector)
    // Two servers sharing an id part make that fallback ambiguous: drop it.
    const known = byMentionId.get(id)
    byMentionId.set(
      id,
      known === undefined || known?.id === connector.id ? connector : null
    )
  }
  changed()
}

/** Changes whenever the index does: read it to redraw when a brand arrives. */
export const brandedConnectorsVersion = version

/** The branded connector behind a serialized `@mcp:` mention id, if any. */
export function brandedConnectorForMcpMention(
  id: string
): BrandedConnector | undefined {
  version()
  return byMentionToken.get(id) ?? byMentionId.get(mentionIdOf(id)) ?? undefined
}

/**
 * The branded connector a logo key names: its id, or the Connect apps
 * sheet's `mcp-<id>` slug.
 */
export function brandedConnectorForKey(
  key: string | undefined
): BrandedConnector | undefined {
  version()
  const normalized = key?.trim().toLowerCase()
  if (!normalized) return undefined
  for (const id of [normalized, normalized.replace(/^mcp-/, "")]) {
    const found = catalogById.get(id) ?? serversById.get(id)
    if (found) return found
  }
  return undefined
}
