/** Historical scopes and resource URLs must reconnect, never upgrade in place. */
export function isRetiredPartnerRequest(
  scope?: string,
  resource?: string
): boolean {
  if (scope?.trim().split(/\s+/).includes("partner:guide")) return true
  try {
    return (
      !!resource &&
      new URL(resource).pathname.replace(/\/+$/, "") === "/mcp/partners"
    )
  } catch {
    return false
  }
}

/** Match the narrow scope set accepted by the partner MCP audience. */
export function isPartnerGuideScope(scope?: string): boolean {
  const scopes = scope?.trim().split(/\s+/).filter(Boolean) ?? []
  return (
    scopes.includes("partner:guide") &&
    scopes.every(
      (value) => value === "partner:guide" || value === "offline_access"
    )
  )
}
