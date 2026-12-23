/** Display only server-attributed MCP harnesses, never infer from agent titles
 * or the caller-controlled memory source. Keep ids aligned with mcprouting. */
const MCP_HARNESSES: Readonly<
  Record<string, { name: string; logoKey: string }>
> = {
  grok: { name: "Grok", logoKey: "grok" },
  codex: { name: "Codex", logoKey: "codex" },
  "claude-code": { name: "Claude Code", logoKey: "claude" },
  cursor: { name: "Cursor", logoKey: "cursor" },
  chatgpt: { name: "ChatGPT", logoKey: "openai" },
  claude: { name: "Claude", logoKey: "claude" },
  "gemini-cli": { name: "Gemini CLI", logoKey: "gemini" },
  opencode: { name: "OpenCode", logoKey: "opencode" },
  antigravity: { name: "Antigravity", logoKey: "antigravity" },
  // The heyditto CLI as a first-party client (DITTO-3930, behind the
  // backend's heyditto_cli_channel flag).
  "heyditto-cli": { name: "Ditto CLI", logoKey: "ditto" },
}

export function mcpHarnessIdentity(
  metadata: Record<string, unknown> | undefined
) {
  const value = metadata?.mcpHarness
  if (!value || typeof value !== "object") return undefined
  const identity = value as Record<string, unknown>
  if (
    typeof identity.id !== "string" ||
    typeof identity.evidence !== "string" ||
    !identity.evidence
  )
    return undefined
  return Object.hasOwn(MCP_HARNESSES, identity.id)
    ? MCP_HARNESSES[identity.id]
    : undefined
}

/**
 * The named OAuth connection a save came through (DITTO-2489), as recorded by
 * the server in `_dittoMCPConnection`. Callers cannot set that marker, so the
 * name is the one the person approved on the consent screen or gave the
 * connection later, e.g. "Claude (personal)". It outranks the harness: a
 * connector wrapped in another client's SDK is shown by its own name.
 */
export function mcpConnectionName(
  metadata: Record<string, unknown> | undefined
): string | undefined {
  const value = metadata?._dittoMCPConnection
  if (!value || typeof value !== "object") return undefined
  const name = (value as Record<string, unknown>).name
  if (typeof name !== "string") return undefined
  const trimmed = name.replace(/\s+/g, " ").trim()
  // By code point, so a name cut at 120 never ends in half an emoji.
  return trimmed ? Array.from(trimmed).slice(0, 120).join("") : undefined
}

/**
 * Who sent an MCP exchange (send_message_to_agent), as the server recorded it
 * in `_dittoMCPSender` (DITTO-2489): the named connection, else a client Ditto
 * recognizes. A client's self-reported name that Ditto does not recognize is
 * never shown; the row then keeps its generic "Agent message via MCP" label.
 */
export function mcpSenderName(
  metadata: Record<string, unknown> | undefined
): string | undefined {
  const value = metadata?._dittoMCPSender
  if (!value || typeof value !== "object") return undefined
  const sender = value as Record<string, unknown>
  const connection = mcpConnectionName({
    _dittoMCPConnection: { name: sender.connection },
  })
  if (connection) return connection
  return mcpHarnessIdentity({
    mcpHarness: { id: sender.harness, evidence: "server" },
  })?.name
}
