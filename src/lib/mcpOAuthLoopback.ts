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

// The authorization URL may be opened in this same tab, and a full page load
// on return would lose an in-memory request: keep it in sessionStorage (this
// tab only) for as long as the backend's sign-in state lives.
const PASTE_REQUEST_KEY = "ditto.mcpOAuthPasteRequest"
export const MCP_OAUTH_PASTE_TTL_MS = 10 * 60 * 1000

function readStoredPasteRequest(): MCPOAuthPasteRequest | undefined {
  try {
    const raw = sessionStorage.getItem(PASTE_REQUEST_KEY)
    if (!raw) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return undefined
    const stored = parsed as Record<string, unknown>
    if (
      typeof stored.redirectURI !== "string" ||
      typeof stored.savedAt !== "number" ||
      Date.now() - stored.savedAt > MCP_OAUTH_PASTE_TTL_MS
    ) {
      sessionStorage.removeItem(PASTE_REQUEST_KEY)
      return undefined
    }
    return {
      redirectURI: stored.redirectURI,
      companyId:
        typeof stored.companyId === "string" ? stored.companyId : undefined,
    }
  } catch {
    return undefined
  }
}

const [pasteRequest, setPasteRequest] = createSignal<
  MCPOAuthPasteRequest | undefined
>(readStoredPasteRequest())

export { pasteRequest as mcpOAuthPasteRequest }

export function openMCPOAuthPaste(request: MCPOAuthPasteRequest): void {
  try {
    sessionStorage.setItem(
      PASTE_REQUEST_KEY,
      JSON.stringify({ ...request, savedAt: Date.now() })
    )
  } catch {
    // The in-memory dialog still works without storage.
  }
  setPasteRequest(request)
}

export function closeMCPOAuthPaste(): void {
  setPasteRequest(undefined)
  try {
    sessionStorage.removeItem(PASTE_REQUEST_KEY)
  } catch {
    // Nothing stored, or storage unavailable.
  }
}

/** Re-reads a stored paste request (on module load, and for tests). */
export function restoreMCPOAuthPaste(): void {
  setPasteRequest(readStoredPasteRequest())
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

/** The OAuth state in an authorization URL, if it has one. */
function authorizationState(authorizationURL: string): string | undefined {
  try {
    return new URL(authorizationURL).searchParams.get("state") || undefined
  } catch {
    return undefined
  }
}

/**
 * Arms the desktop relay with the flow's state so it relays only that
 * callback. A desktop build without the check (no expect) relays as before.
 */
async function armLoopbackPort(
  port: number,
  authorizationURL: string
): Promise<boolean> {
  const relay = window.dittoDesktop?.oauthLoopback
  if (!relay?.expect) return true
  const state = authorizationState(authorizationURL)
  if (!state) return false
  try {
    const armed = await relay.expect(port, state)
    return armed.ok
  } catch {
    return false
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
  if (result.err || !result.ok || result.ok.redirect_mode !== "loopback") {
    releaseLoopbackPort(port)
  } else if (
    port !== undefined &&
    !(await armLoopbackPort(port, result.ok.authorization_url))
  ) {
    // The relay would refuse every callback: say so now rather than leave the
    // person waiting on a sign-in that cannot finish.
    releaseLoopbackPort(port)
    return {
      err: new Error("Couldn't prepare this device to finish signing in"),
    }
  }
  if (result.ok?.redirect_mode === "paste" && result.ok.redirect_uri)
    openMCPOAuthPaste({
      redirectURI: result.ok.redirect_uri,
      companyId: options.companyId,
    })
  return result
}
