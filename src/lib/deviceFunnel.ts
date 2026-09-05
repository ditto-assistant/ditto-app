import { parseDeviceCodeIntent } from "@/api/mcpKeys"

/**
 * Human label for what a CLI device-code destination is about to connect.
 * `destination` is the post-login redirect target, e.g.
 * "/device?code=ABCD-1234&intent=claude&client=heyditto-cli". Returns "" for
 * anything that is not a /device link so callers can fall through to their
 * generic copy.
 */
export function deviceFunnelLabel(destination: string): string {
  if (!destination) return ""
  let path = destination
  try {
    path = decodeURIComponent(destination)
  } catch {
    /* keep raw */
  }
  if (!path.startsWith("/device")) return ""
  const queryStart = path.indexOf("?")
  const params = new URLSearchParams(
    queryStart >= 0 ? path.slice(queryStart + 1) : ""
  )
  switch (parseDeviceCodeIntent(params.get("intent"))) {
    case "claude":
      return "Claude Code"
    case "codex":
      return "Codex"
    default:
      return "the Ditto CLI"
  }
}
