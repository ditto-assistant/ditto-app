/** Historical scopes and resource URLs must reconnect, never upgrade in place. */
export function isRetiredPartnerRequest(
  scope?: string,
  resource?: string
): boolean {
  if (scope?.trim().split(/\s+/).includes("partner:guide")) return true
  try {
    if (!resource) return false
    const url = new URL(resource)
    const hostname = url.hostname.replace(/\.$/, "")
    return (
      (/(^|\.)heyditto\.ai$/i.test(hostname) ||
        ["localhost", "127.0.0.1", "[::1]"].includes(hostname)) &&
      url.pathname.replace(/\/+$/, "") === "/mcp/partners"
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
