import { createSignal } from "solid-js"
import { requestSettings } from "@/hooks/useHomeScreen"

/**
 * A request, from outside the Connectors page, to open a branded connector's
 * manager there. Branded connectors live only on Connectors, so a notice or
 * a link that names one of their servers (an MCP "reconnect this server"
 * link, a server added by hand at a partner's URL) lands here instead.
 */
export type ConnectorManagerRequest = {
  connectorId: string
  /** The connection the request is about (a server id). */
  serverId?: string
  /**
   * Start that connection's sign-in in this window, opened by the click that
   * asked for it. Without it the manager opens with Sign in focused, so the
   * person's own click starts it (a window opened later is blocked).
   */
  popup?: Window | null
}

const [pendingConnectorManager, setPendingConnectorManager] =
  createSignal<ConnectorManagerRequest | null>(null)

export { pendingConnectorManager }

/** Opens Settings → Connectors with this connector's manager. */
export function requestConnectorManager(request: ConnectorManagerRequest) {
  pendingConnectorManager()?.popup?.close()
  setPendingConnectorManager(request)
  requestSettings("apps")
}

/** The Connectors page took the request (or could not): forget it. */
export function clearConnectorManagerRequest() {
  setPendingConnectorManager(null)
}
