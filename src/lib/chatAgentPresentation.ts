import type { AgentConnection, ChatAgent } from "@/api/chatAgents"

export type ChatAgentIcon =
  | { type: "ditto"; key: "ditto" }
  | {
      type: "connector"
      key:
        | "slack"
        | "telegram"
        | "discord"
        | "github"
        | "google"
        | "googlemessages"
        | "messenger"
        | "signal"
        | "whatsapp"
    }
  | {
      type: "brand"
      key:
        | "claude"
        | "codex"
        | "cursor"
        | "openai"
        | "anthropic"
        | "openclaw"
        | "hermes"
    }
  | {
      type: "symbol"
      key:
        | "agents-settings"
        | "mcp-settings"
        | "models"
        | "connections-settings"
        | "code-mode"
    }

export interface ChatAgentPresentation {
  icon: ChatAgentIcon
  sourceLabel: string
  category: "ditto" | "connected" | "endpoint"
}

type SourceIdentity = Pick<ChatAgentPresentation, "icon" | "sourceLabel">

const SOURCES: Record<string, SourceIdentity> = {
  cli: { icon: { type: "symbol", key: "code-mode" }, sourceLabel: "CLI" },
  terminal: { icon: { type: "symbol", key: "code-mode" }, sourceLabel: "CLI" },
  mcp: { icon: { type: "symbol", key: "mcp-settings" }, sourceLabel: "MCP" },
  slack: { icon: { type: "connector", key: "slack" }, sourceLabel: "Slack" },
  telegram: {
    icon: { type: "connector", key: "telegram" },
    sourceLabel: "Telegram",
  },
  discord: {
    icon: { type: "connector", key: "discord" },
    sourceLabel: "Discord",
  },
  github: { icon: { type: "connector", key: "github" }, sourceLabel: "GitHub" },
  google: { icon: { type: "connector", key: "google" }, sourceLabel: "Google" },
  googlemessages: {
    icon: { type: "connector", key: "googlemessages" },
    sourceLabel: "Google Messages",
  },
  messenger: {
    icon: { type: "connector", key: "messenger" },
    sourceLabel: "Messenger",
  },
  signal: { icon: { type: "connector", key: "signal" }, sourceLabel: "Signal" },
  whatsapp: {
    icon: { type: "connector", key: "whatsapp" },
    sourceLabel: "WhatsApp",
  },
  claude: { icon: { type: "brand", key: "claude" }, sourceLabel: "Claude" },
  "claude-code": {
    icon: { type: "brand", key: "claude" },
    sourceLabel: "Claude Code",
  },
  codex: { icon: { type: "brand", key: "codex" }, sourceLabel: "Codex" },
  cursor: { icon: { type: "brand", key: "cursor" }, sourceLabel: "Cursor" },
  openai: { icon: { type: "brand", key: "openai" }, sourceLabel: "OpenAI" },
  anthropic: {
    icon: { type: "brand", key: "anthropic" },
    sourceLabel: "Anthropic",
  },
  openclaw: {
    icon: { type: "brand", key: "openclaw" },
    sourceLabel: "OpenClaw",
  },
  hermes: {
    icon: { type: "brand", key: "hermes" },
    sourceLabel: "Hermes Agent",
  },
}

const SOURCE_ALIASES: Record<string, string> = {
  "google-messages": "googlemessages",
  "claude-cli": "claude-code",
  "@anthropic-ai/claude-code": "claude-code",
  "codex-cli": "codex",
  "openai-codex": "codex",
  "@openai/codex": "codex",
  "hermes-agent": "hermes",
}

function sourceIdentity(
  metadata: ChatAgent["metadata"]
): SourceIdentity | undefined {
  let generic: SourceIdentity | undefined
  // These fields describe the connection's source. Names/titles are editable
  // by the user and must never turn an unrelated agent into a vendor logo.
  for (const field of [
    "logoKey",
    "provider",
    "source",
    "clientName",
    "client_name",
  ]) {
    const value = metadata[field]
    if (typeof value !== "string") continue
    const key = value
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "-")
    const sourceKey = Object.hasOwn(SOURCE_ALIASES, key)
      ? SOURCE_ALIASES[key]
      : key
    const match = Object.hasOwn(SOURCES, sourceKey)
      ? SOURCES[sourceKey]
      : undefined
    if (!match) continue
    // A generic CLI/MCP logo does not conceal a specific client identity.
    if (match.icon.type === "symbol") generic ??= match
    else return match
  }
  return generic
}

function liveConnection(
  connection: AgentConnection,
  agentId: string,
  now: number
): boolean {
  // Persisted query-cache dates arrive as ISO strings without a schema pass.
  // Only missing/null means "never expires"; malformed values fail closed.
  const expiresAt: unknown = connection.expiresAt
  const expiry =
    expiresAt instanceof Date
      ? expiresAt.getTime()
      : typeof expiresAt === "string"
        ? Date.parse(expiresAt)
        : Number.NaN
  return (
    connection.agentId === agentId &&
    !connection.revokedAt &&
    (expiresAt == null || (Number.isFinite(expiry) && expiry > now))
  )
}

function legacyConnectorIdentity(agent: ChatAgent): SourceIdentity | undefined {
  if (agent.kind !== "connector") return undefined
  // Older registry responses omit provider metadata, but their canonical main
  // thread preserves the connector namespace. Never inspect a title or infer
  // an external provider for a local Ditto/MCP agent from a name that looks
  // like a thread ID.
  const match = /^external:([a-z]+)[-:]\S+$/.exec(agent.mainThreadId)
  const provider = match?.[1]
  const source =
    provider && Object.hasOwn(SOURCES, provider) ? SOURCES[provider] : undefined
  return source?.icon.type === "connector" ? source : undefined
}

function connectionFallback(kind: string): SourceIdentity {
  if (["mcp", "mcp_api_key", "mcp_oauth"].includes(kind))
    return { icon: { type: "symbol", key: "mcp-settings" }, sourceLabel: "MCP" }
  if (kind === "cli")
    return { icon: { type: "symbol", key: "code-mode" }, sourceLabel: "CLI" }
  if (kind === "inference_endpoint")
    return {
      icon: { type: "symbol", key: "models" },
      sourceLabel: "Model endpoint",
    }
  if (kind === "connector")
    return {
      icon: { type: "symbol", key: "connections-settings" },
      sourceLabel: "Connected conversation",
    }
  return {
    icon: { type: "symbol", key: "connections-settings" },
    sourceLabel: "Connected agent",
  }
}

/** Resolve a real source from already-loaded metadata, with no directory fetch. */
export function resolveChatAgentPresentation(
  agent: ChatAgent,
  now = Date.now()
): ChatAgentPresentation {
  const category =
    agent.kind === "main" || agent.kind === "chat"
      ? "ditto"
      : agent.kind === "inference_endpoint"
        ? "endpoint"
        : "connected"
  const active = agent.connections.filter((connection) =>
    liveConnection(connection, agent.id, now)
  )
  const owners = active.filter((connection) => connection.isWriteOwner)
  // The write owner identifies the source that fronts an agent. Other attached
  // connections may only supply tools and must not override its identity.
  if (owners.length === 1) {
    const owner = owners[0]
    return {
      ...(sourceIdentity(owner.metadata ?? {}) ??
        sourceIdentity(agent.metadata) ??
        legacyConnectorIdentity(agent) ??
        connectionFallback(owner.kind)),
      category,
    }
  }
  const declared = sourceIdentity(agent.metadata)
  if (declared) return { ...declared, category }

  const sources = active.map((connection) =>
    sourceIdentity(connection.metadata ?? {})
  )
  const first = sources[0]
  // No arbitrary "first connection wins" when several sources share an agent.
  if (
    first &&
    sources.every(
      (source) =>
        source?.icon.type === first.icon.type &&
        source.icon.key === first.icon.key
    )
  )
    return { ...first, category }

  const legacyConnector = legacyConnectorIdentity(agent)
  if (legacyConnector) return { ...legacyConnector, category }

  const fallback =
    category === "ditto"
      ? { icon: { type: "ditto", key: "ditto" } as const, sourceLabel: "Ditto" }
      : connectionFallback(agent.kind)
  return { ...fallback, category }
}
