import { APIError, fetchDitto } from "@heyditto/console-core";
import type { AgentAccount, ChatAgent, ChatAgentConnection, MCPKey } from "./types";

const enc = encodeURIComponent;

export const CONNECTION_DURATIONS = [
  "1h",
  "8h",
  "1d",
  "1w",
  "1mo",
  "3mo",
  "6mo",
  "1y",
  "never",
] as const;
export type ConnectionDuration = (typeof CONNECTION_DURATIONS)[number];
export const SESSION_COOLDOWNS = [300, 600, 1800] as const;

function normalizeAgentAccount(raw: Partial<AgentAccount>): AgentAccount {
  return {
    id: raw.id ?? "",
    agentUserID: raw.agentUserID ?? "",
    agentCaller: raw.agentCaller ?? "",
    status: raw.status ?? "active",
    readonly: raw.readonly ?? false,
    readScope: raw.readScope ?? "all",
    createdAt: raw.createdAt ?? "",
    claimedAt: raw.claimedAt ?? null,
    lastUsedAt: raw.lastUsedAt ?? null,
    threadGrantCount: raw.threadGrantCount ?? 0,
  };
}

/** Agent accounts: standalone Ditto identities claimed by an agent harness. */
export const agentAccountAPI = {
  async list(): Promise<AgentAccount[]> {
    const res = await fetchDitto<{ agents?: Partial<AgentAccount>[] }>("/api/v5/agents");
    return (res.agents ?? []).map(normalizeAgentAccount);
  },
  async pause(id: string) {
    return normalizeAgentAccount(
      await fetchDitto<Partial<AgentAccount>>(`/api/v5/agents/${enc(id)}/pause`, {
        method: "POST",
      }),
    );
  },
  async resume(id: string) {
    return normalizeAgentAccount(
      await fetchDitto<Partial<AgentAccount>>(`/api/v5/agents/${enc(id)}/resume`, {
        method: "POST",
      }),
    );
  },
  async revoke(id: string) {
    return normalizeAgentAccount(
      await fetchDitto<Partial<AgentAccount>>(`/api/v5/agents/${enc(id)}/revoke`, {
        method: "POST",
      }),
    );
  },
  async update(id: string, input: { readonly?: boolean; readScope?: "all" | "restricted" }) {
    return normalizeAgentAccount(
      await fetchDitto<Partial<AgentAccount>>(`/api/v5/agents/${enc(id)}`, {
        method: "PATCH",
        body: input,
      }),
    );
  },
  async threads(id: string): Promise<string[]> {
    const res = await fetchDitto<{ threadIds?: string[] }>(`/api/v5/agents/${enc(id)}/threads`);
    return res.threadIds ?? [];
  },
  async setThreads(id: string, threadIds: string[]): Promise<string[]> {
    const res = await fetchDitto<{ threadIds?: string[] }>(`/api/v5/agents/${enc(id)}/threads`, {
      method: "PUT",
      body: { threadIds },
    });
    return res.threadIds ?? [];
  },
};

function normalizeConnection(raw: Partial<ChatAgentConnection>): ChatAgentConnection {
  return {
    id: raw.id ?? "",
    agentId: raw.agentId ?? "",
    kind: raw.kind ?? "mcp_api_key",
    refId: raw.refId ?? "",
    name: raw.name ?? "",
    sessionCooldownSeconds: raw.sessionCooldownSeconds ?? 600,
    createdAt: raw.createdAt ?? "",
    lastUsedAt: raw.lastUsedAt ?? null,
    expiresAt: raw.expiresAt ?? null,
    revokedAt: raw.revokedAt ?? null,
    key: raw.key,
  };
}

function normalizeChatAgent(raw: Partial<ChatAgent>): ChatAgent {
  return {
    id: raw.id ?? "",
    kind: raw.kind ?? "chat",
    name: raw.name ?? "",
    mainThreadId: raw.mainThreadId ?? "",
    kgId: raw.kgId ?? "",
    status: raw.status ?? "active",
    pinned: raw.pinned ?? false,
    threadCount: raw.threadCount ?? 0,
    lastActivityAt: raw.lastActivityAt ?? null,
    createdAt: raw.createdAt ?? "",
    updatedAt: raw.updatedAt ?? "",
    metadata: raw.metadata ?? {},
    connections: (raw.connections ?? []).map(normalizeConnection),
  };
}

/** Chat agents: first-class agents that own threads; connections write into them. */
export const chatAgentAPI = {
  async pendingTransfer(agentId: string, kg: string) {
    try {
      return await fetchDitto<{ transferId: number }>(
        `/api/v5/chat-agents/${enc(agentId)}/transfer?kg=${enc(kg || "main")}`,
      );
    } catch (cause) {
      if (cause instanceof APIError && cause.status === 404) return null;
      throw cause;
    }
  },
  createTransfer(agentId: string, kg: string, target: string) {
    return fetchDitto<{ transferId: number }>(
      `/api/v5/chat-agents/${enc(agentId)}/transfer?kg=${enc(kg || "main")}`,
      { method: "POST", body: { target } },
    );
  },
  move(agentId: string, kg: string, targetKg: string) {
    return fetchDitto(`/api/v5/chat-agents/${enc(agentId)}/move?kg=${enc(kg)}`, {
      method: "POST",
      body: { targetKg: targetKg || "main" },
    });
  },
  async list(options: { kg?: string; status?: string } = {}): Promise<ChatAgent[]> {
    const params = new URLSearchParams();
    if (options.kg) params.set("kg", options.kg);
    if (options.status) params.set("status", options.status);
    const query = params.toString();
    const res = await fetchDitto<{ agents?: Partial<ChatAgent>[] }>(
      `/api/v5/chat-agents${query ? `?${query}` : ""}`,
    );
    return (res.agents ?? []).map(normalizeChatAgent);
  },
  async create(input: { name: string; kg?: string }) {
    return normalizeChatAgent(
      await fetchDitto<Partial<ChatAgent>>("/api/v5/chat-agents", { method: "POST", body: input }),
    );
  },
  async update(agentId: string, input: { name?: string; status?: string; pinned?: boolean }) {
    return normalizeChatAgent(
      await fetchDitto<Partial<ChatAgent>>(`/api/v5/chat-agents/${enc(agentId)}`, {
        method: "PATCH",
        body: input,
      }),
    );
  },
  async connections(agentId: string): Promise<ChatAgentConnection[]> {
    const res = await fetchDitto<{ connections?: Partial<ChatAgentConnection>[] }>(
      `/api/v5/chat-agents/${enc(agentId)}/connections`,
    );
    return (res.connections ?? []).map(normalizeConnection);
  },
  async createConnection(
    agentId: string,
    input: {
      kind: string;
      name: string;
      sessionCooldownSeconds?: number;
      keyId?: number;
      mint?: { name: string; expiresIn: ConnectionDuration };
    },
  ) {
    return normalizeConnection(
      await fetchDitto<Partial<ChatAgentConnection>>(
        `/api/v5/chat-agents/${enc(agentId)}/connections`,
        {
          method: "POST",
          body: input,
        },
      ),
    );
  },
  async updateConnection(
    agentId: string,
    connectionId: string,
    input: { name?: string; sessionCooldownSeconds?: number; agentId?: string },
  ) {
    return normalizeConnection(
      await fetchDitto<Partial<ChatAgentConnection>>(
        `/api/v5/chat-agents/${enc(agentId)}/connections/${enc(connectionId)}`,
        { method: "PATCH", body: input },
      ),
    );
  },
  deleteConnection(agentId: string, connectionId: string) {
    return fetchDitto<unknown>(
      `/api/v5/chat-agents/${enc(agentId)}/connections/${enc(connectionId)}`,
      { method: "DELETE" },
    );
  },
};

function normalizeMCPKey(raw: Partial<MCPKey>): MCPKey {
  return {
    id: raw.id ?? 0,
    name: raw.name ?? "",
    key: raw.key,
    createdAt: raw.createdAt ?? "",
    lastUsedAt: raw.lastUsedAt ?? null,
    revokedAt: raw.revokedAt ?? null,
    expiresAt: raw.expiresAt ?? null,
    agentId: raw.agentId ?? null,
  };
}

/** Account-wide MCP keys (the credential coding agents use for memory). */
export const mcpKeyAPI = {
  async list(): Promise<MCPKey[]> {
    const res = await fetchDitto<{ keys?: Partial<MCPKey>[] }>("/api/v2/mcp/keys");
    return (res.keys ?? []).map(normalizeMCPKey);
  },
  async create(input: {
    name?: string;
    expiresIn?: ConnectionDuration;
    agentId?: string;
    sessionCooldownSeconds?: number;
  }) {
    const body: Record<string, unknown> = {};
    if (input.name?.trim()) body.name = input.name.trim();
    if (input.expiresIn && input.expiresIn !== "never") body.expiresIn = input.expiresIn;
    if (input.agentId) body.agentId = input.agentId;
    if (input.sessionCooldownSeconds) body.sessionCooldownSeconds = input.sessionCooldownSeconds;
    return normalizeMCPKey(
      await fetchDitto<Partial<MCPKey>>("/api/v2/mcp/keys", {
        method: "POST",
        body: Object.keys(body).length > 0 ? body : {},
      }),
    );
  },
  revoke(keyId: number) {
    return fetchDitto<{ success: boolean; message: string }>(`/api/v2/mcp/keys/${keyId}`, {
      method: "DELETE",
    });
  },
};
