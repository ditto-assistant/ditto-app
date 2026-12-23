import { type DeviceCodeIntent, parseDeviceCodeIntent } from "@/api/mcpKeys"

/**
 * The device-code intent a post-login destination carries, e.g. "claude" for
 * "/device?code=ABCD-1234&intent=claude&client=heyditto-cli", or undefined
 * when the destination is not a /device link.
 */
export function deviceFunnelIntent(
  destination: string
): DeviceCodeIntent | undefined {
  if (!destination) return undefined
  let path = destination
  try {
    path = decodeURIComponent(destination)
  } catch {
    /* keep raw */
  }
  if (!path.startsWith("/device")) return undefined
  const queryStart = path.indexOf("?")
  const params = new URLSearchParams(
    queryStart >= 0 ? path.slice(queryStart + 1) : ""
  )
  return parseDeviceCodeIntent(params.get("intent"))
}

/**
 * Human label for what a CLI device-code destination is about to connect.
 * Returns "" for anything that is not a CLI /device link (including an MCP
 * account link, which has its own copy) so callers can fall through.
 */
export function deviceFunnelLabel(destination: string): string {
  switch (deviceFunnelIntent(destination)) {
    case undefined:
    case "mcp_link":
    case "mcp_inbox_recovery":
      return ""
    case "claude":
      return "Claude Code"
    case "codex":
      return "Codex"
    default:
      return "the Ditto CLI"
  }
}
