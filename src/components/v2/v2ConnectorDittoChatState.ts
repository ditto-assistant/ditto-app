import { createSignal } from "solid-js"

/**
 * The connector conversation currently using the ordinary Ditto ChatFeed.
 *
 * This lives beside the two composer implementations because they share one
 * durable draft endpoint. Both need to know which destination owns the draft
 * while the user moves between the provider thread and the private Ditto chat.
 */
const [connectorDittoChatSessionID, setConnectorDittoChatSessionID] =
  createSignal<string | null>(null)

export { connectorDittoChatSessionID }

export const openConnectorDittoChat = (sessionID: string): void => {
  setConnectorDittoChatSessionID(sessionID)
}

export const closeConnectorDittoChat = (): void => {
  setConnectorDittoChatSessionID(null)
}

export const isConnectorDittoChatSession = (sessionID: string): boolean =>
  connectorDittoChatSessionID() === sessionID
