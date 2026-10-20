/** Display only server-attributed MCP harnesses, never infer from agent titles
 * or the caller-controlled memory source. Keep ids aligned with mcprouting. */
const MCP_HARNESSES: Readonly<
  Record<string, { name: string; logoKey: string }>
> = {
  codex: { name: "Codex", logoKey: "codex" },
  "claude-code": { name: "Claude Code", logoKey: "claude" },
  cursor: { name: "Cursor", logoKey: "cursor" },
  chatgpt: { name: "ChatGPT", logoKey: "openai" },
  claude: { name: "Claude", logoKey: "claude" },
  "gemini-cli": { name: "Gemini CLI", logoKey: "gemini" },
  opencode: { name: "OpenCode", logoKey: "opencode" },
  antigravity: { name: "Antigravity", logoKey: "antigravity" },
}

type MCPIdentity = { name: string; logoKey: string; logoUri?: string }

export function mcpHarnessIdentity(
  metadata: Record<string, unknown> | undefined
): MCPIdentity | undefined {
  const value = metadata?.mcpHarness
  if (!value || typeof value !== "object") return undefined
  const identity = value as Record<string, unknown>
  if (
    typeof identity.id !== "string" ||
    typeof identity.evidence !== "string" ||
    !identity.evidence
  )
    return undefined
  if (
    identity.evidence === "oauth_profile" &&
    typeof identity.name === "string" &&
    identity.name.trim()
  ) {
    return {
      name: identity.name,
      logoKey:
        typeof identity.logoKey === "string" && identity.logoKey
          ? identity.logoKey
          : "mcp",
      logoUri:
        typeof identity.logoUri === "string" ? identity.logoUri : undefined,
    }
  }
  return Object.hasOwn(MCP_HARNESSES, identity.id)
    ? MCP_HARNESSES[identity.id]
    : undefined
}
