import { fetchDitto } from "@heyditto/console-core";
import type {
  MCPConnection,
  MCPConnectionConfig,
  MCPConnectionInput,
  MCPConnectionList,
} from "./types";

const enc = encodeURIComponent;

/**
 * MCP connections an organization owns.
 *
 * The same act as adding a key to the organization's provider vault: a manager
 * connects a tool server, the organization owns it, and the organization's
 * endpoints execute it. Personal connections live in ditto-app's settings and
 * are not managed here — a console is for organization assets.
 *
 * Header VALUES never come back from the API. A read tells you WHICH headers are
 * set (`headerNames`), never what is in them, so opening this page can never
 * disclose a credential someone typed into it.
 */

export const MCP_TRANSPORTS = ["streamable_http", "sse"] as const;
export type MCPTransport = (typeof MCP_TRANSPORTS)[number];

export const MCP_AUTH_TYPES = ["oauth", "headers"] as const;
export type MCPAuthType = (typeof MCP_AUTH_TYPES)[number];

/**
 * Streamable HTTP is the specification's current transport; SSE is the legacy
 * one Ditto still accepts. The client autodetects at connect time either way, so
 * this is a record of how the connection was configured rather than a decision
 * about how it will be reached.
 */
export function transportLabel(transport: string): string {
  return transport === "sse" ? "SSE (legacy)" : "Streamable HTTP";
}

export function authTypeLabel(authType: string): string {
  return authType === "headers" ? "API key or headers" : "OAuth";
}

/**
 * A connection's live state, in the words a person needs to decide what to do
 * about it. "Expired" is the one that matters: the connection still exists and
 * its tools will fail until someone reconnects it.
 */
export function connectionStatusLabel(connection: MCPConnection): string {
  if (!connection.enabled) return "Paused";
  if (connection.config.authType !== "oauth") return "Ready";
  switch (connection.oauthStatus) {
    case "connected":
      return "Connected";
    case "expired":
      return "Needs reconnecting";
    default:
      return "Not connected";
  }
}

export function connectionIsUsable(connection: MCPConnection): boolean {
  if (!connection.enabled) return false;
  if (connection.config.authType !== "oauth") return true;
  return connection.oauthStatus === "connected";
}

function normalizeConnection(raw: Partial<MCPConnection>): MCPConnection {
  const config: Partial<MCPConnectionConfig> = raw.config ?? {};
  return {
    id: raw.id ?? "",
    companyId: raw.companyId ?? "",
    name: raw.name ?? "",
    description: raw.description ?? "",
    transport: raw.transport ?? "streamable_http",
    // A backend that predates the stored prefix serves none; falling back to
    // the empty string is honest — the caller must not invent one, because the
    // prefix is what an endpoint's tool allowlist is keyed on.
    prefix: raw.prefix ?? "",
    connectedByUid: raw.connectedByUid ?? "",
    oauthStatus: raw.oauthStatus ?? "",
    enabled: raw.enabled ?? true,
    createdAt: raw.createdAt ?? "",
    updatedAt: raw.updatedAt ?? "",
    lastUsedAt: raw.lastUsedAt,
    config: {
      url: config.url ?? "",
      authType: config.authType ?? "oauth",
      headerNames: config.headerNames ?? [],
    },
  };
}

export const mcpConnectionAPI = {
  async list(companyId: string): Promise<MCPConnectionList> {
    const res = await fetchDitto<{
      servers?: Partial<MCPConnection>[];
      canManage?: boolean;
    }>(`/api/v5/companies/${enc(companyId)}/mcp-servers`);
    return {
      connections: (res.servers ?? []).map(normalizeConnection),
      canManage: res.canManage ?? false,
    };
  },

  async create(companyId: string, input: MCPConnectionInput): Promise<MCPConnection> {
    return normalizeConnection(
      await fetchDitto<Partial<MCPConnection>>(`/api/v5/companies/${enc(companyId)}/mcp-servers`, {
        method: "POST",
        body: input,
      }),
    );
  },

  async update(
    companyId: string,
    serverId: string,
    input: Partial<MCPConnectionInput>,
  ): Promise<MCPConnection> {
    return normalizeConnection(
      await fetchDitto<Partial<MCPConnection>>(
        `/api/v5/companies/${enc(companyId)}/mcp-servers/${enc(serverId)}`,
        { method: "PATCH", body: input },
      ),
    );
  },

  async remove(companyId: string, serverId: string): Promise<void> {
    await fetchDitto<void>(`/api/v5/companies/${enc(companyId)}/mcp-servers/${enc(serverId)}`, {
      method: "DELETE",
    });
  },

  /**
   * Start the OAuth flow and return the authorization URL to open.
   *
   * The console never talks to the MCP server or its authorization server
   * itself — the Worker's CSP forbids it, and brokering discovery, dynamic
   * client registration and the token exchange on the backend is where the
   * client secret belongs anyway. All the browser does is visit the URL this
   * returns and land back on Ditto's callback.
   */
  async startOAuth(companyId: string, serverId: string): Promise<string> {
    const res = await fetchDitto<{ authorization_url?: string }>(
      `/api/v2/mcp/servers/${enc(serverId)}/oauth/start?company_id=${enc(companyId)}`,
      { method: "POST" },
    );
    return res.authorization_url ?? "";
  },

  async disconnectOAuth(companyId: string, serverId: string): Promise<void> {
    await fetchDitto<void>(
      `/api/v2/mcp/servers/${enc(serverId)}/oauth?company_id=${enc(companyId)}`,
      { method: "DELETE" },
    );
  },
};
