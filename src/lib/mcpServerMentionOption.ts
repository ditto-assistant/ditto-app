import type { MCPServer } from "@/api/mcpServers"
import type { MentionOption } from "@/components/RepoMentionPopover"
import type { TranslateFn } from "@/i18n"
import { brandedConnectorLogoURL } from "@/lib/brandedConnectors"
import { mcpServerMentionToken } from "@/lib/contextMentions"

/**
 * The composer @-mention option for one of the person's MCP servers.
 *
 * A server on a branded connector (`server.connector`, lib/brandedConnectors.ts)
 * is offered as the partner's app: its name, logo and copy, under Apps. Only
 * a custom server is offered under MCP servers. Either way the mention sent
 * is the same `mcp_server` mention of this server, so what the agent can use
 * and what restricted agents are offered (mentionPolicyTarget) do not change.
 */
export function mcpServerMentionOption(
  server: MCPServer,
  t: TranslateFn
): MentionOption {
  const token = mcpServerMentionToken(server.name, server.id)
  const base = {
    key: `mcp:${server.id}`,
    token,
    contextMention: { type: "mcp_server" as const, id: server.id, token },
  }
  const connector = server.connector
  if (connector) {
    return {
      ...base,
      kind: "app",
      label: connector.name,
      detail: t(connector.description),
      iconUrl: brandedConnectorLogoURL(connector),
    }
  }
  return {
    ...base,
    kind: "mcp_server",
    label: server.name,
    detail: server.description?.trim() || "Connected MCP server",
  }
}
