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
  if (remote?.sessionId) return remote.sessionId
  if (session.threadKind === "mcp_session") return undefined
  return session.metadata?.inference?.session || undefined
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
  if (session.threadKind === "mcp_session") return "MCP session"
  if (session.metadata?.inference?.session) return "Router"
  return undefined
}
