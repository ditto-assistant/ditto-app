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

// A sign-in window left blank this long (Connectors could not load) is closed;
// the request itself stays, so the manager still opens once it can.
const POPUP_TIMEOUT_MS = 30_000
let popupTimeout: ReturnType<typeof setTimeout> | undefined

/** Opens Settings → Connectors with this connector's manager. */
export function requestConnectorManager(request: ConnectorManagerRequest) {
  pendingConnectorManager()?.popup?.close()
  clearTimeout(popupTimeout)
  setPendingConnectorManager(request)
  if (request.popup)
    popupTimeout = setTimeout(() => {
      if (pendingConnectorManager() !== request) return
      request.popup?.close()
      setPendingConnectorManager({ ...request, popup: undefined })
    }, POPUP_TIMEOUT_MS)
  requestSettings("apps")
}

/** The Connectors page took the request (or could not): forget it. */
export function clearConnectorManagerRequest() {
  clearTimeout(popupTimeout)
  setPendingConnectorManager(null)
}
