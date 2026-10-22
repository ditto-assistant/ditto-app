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
