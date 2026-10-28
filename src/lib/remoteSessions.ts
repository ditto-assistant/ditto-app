import type { Session } from "@/api/sessions"
import { codeThreadJobId, isCodeThreadMetadata } from "@/lib/codeThreads"

/** Control addresses the host's launch id, not the Router transcript's hash.
 * A team graph stores transcripts under its own principal, so asking the
 * host API to rediscover that id from the current user's partition fails.
 */
export function remoteSessionId(
  session: Session | undefined
): string | undefined {
  if (
    !session ||
    isCodeThreadMetadata(session.metadata) ||
    codeThreadJobId(session.id)
  )
    return undefined
  const remote = session.metadata?.remoteControl
  return remote?.sessionId || session.metadata?.inference?.session || undefined
}

export function sessionConnectionLabel(session: Session): string | undefined {
  const remote = session.metadata?.remoteControl
  if (remote?.inference === "native")
    return remote.transport === "channels"
      ? "MCP only · Channels"
      : "MCP only · CLI"
  if (remote?.inference === "router")
    return remote.transport === "channels"
      ? "Router · Channels"
      : "Router · CLI"
  if (session.metadata?.inference?.session) return "Router"
  if (session.threadKind === "mcp_session") return "MCP session"
  return undefined
}
