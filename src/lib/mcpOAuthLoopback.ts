import { createSignal } from "solid-js"
import {
  startMCPServerOAuth,
  type StartMCPServerOAuthResponse,
} from "@/api/mcpServers"
import { getAPIBaseURL } from "@/lib/apiBase"
import type { Result } from "@/types/common"

/**
 * MCP OAuth loopback relay (backend docs/mcp-oauth-loopback-relay.md).
 *
 * Some MCP authorization servers accept only allowlisted web callbacks plus
 * loopback ones. For those connectors (switched on per connector in Backroom)
 * the backend sends a loopback redirect:
 *
 * - On desktop the main process listens on 127.0.0.1 and relays the
 *   authorization response to Ditto's callback ("loopback" mode), so the usual
 *   completion watcher sees the connection turn connected.
 * - Anywhere else nothing can listen ("paste" mode): the browser lands on a
 *   page that can't load, and the paste dialog asks for its address.
 */

/** A pending paste-mode sign-in, shown by MCPOAuthPasteHost. */
export interface MCPOAuthPasteRequest {
  /** Where the browser lands, e.g. http://127.0.0.1:53682/callback. */
  redirectURI: string
  /** The organization the connection belongs to, when it is one. */
  companyId?: string
}

const [pasteRequest, setPasteRequest] = createSignal<
  MCPOAuthPasteRequest | undefined
>()

export { pasteRequest as mcpOAuthPasteRequest }

export function openMCPOAuthPaste(request: MCPOAuthPasteRequest): void {
  setPasteRequest(request)
}

export function closeMCPOAuthPaste(): void {
  setPasteRequest(undefined)
}

/** Starts a desktop relay, or returns undefined where none can run. */
async function offerLoopbackPort(): Promise<number | undefined> {
  const relay =
    typeof window !== "undefined"
      ? window.dittoDesktop?.oauthLoopback
      : undefined
  if (!relay) return undefined
  try {
    const started = await relay.start(getAPIBaseURL())
    return started.ok ? started.port : undefined
  } catch {
    return undefined
  }
}

function releaseLoopbackPort(port: number | undefined): void {
  if (port === undefined) return
  void window.dittoDesktop?.oauthLoopback?.stop(port).catch(() => undefined)
}

/**
 * startMCPServerOAuth plus the loopback relay: offers a desktop port when one
 * can listen, releases it when the backend did not choose loopback, and opens
 * the paste dialog for a paste-mode flow. Callers open the authorization URL
 * exactly as before.
 */
export async function startMCPServerOAuthWithRelay(
  id: string,
  options: { companyId?: string } = {}
): Promise<Result<StartMCPServerOAuthResponse>> {
  const port = await offerLoopbackPort()
  let result: Result<StartMCPServerOAuthResponse>
  try {
    result = await startMCPServerOAuth(id, { loopbackPort: port })
  } catch (error) {
    releaseLoopbackPort(port)
    throw error
  }
  if (result.err || !result.ok || result.ok.redirect_mode !== "loopback")
    releaseLoopbackPort(port)
  if (result.ok?.redirect_mode === "paste" && result.ok.redirect_uri)
    openMCPOAuthPaste({
      redirectURI: result.ok.redirect_uri,
      companyId: options.companyId,
    })
  return result
}
