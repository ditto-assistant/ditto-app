import type { ConnectorPrivateExchange } from "./connectorChat"

/** Local stream outcomes supplement history without inventing a server status. */
export interface ConnectorPrivateResult extends ConnectorPrivateExchange {
  outcome?: "answer" | "empty" | "failed"
  errorMessage?: string
}

export type ConnectorPrivateOutcome =
  | "streaming"
  | "answer"
  | "empty"
  | "failed"
  | "unavailable"

export function connectorPrivateOutcome(
  exchange: ConnectorPrivateResult
): ConnectorPrivateOutcome {
  if (exchange.pending) return "streaming"
  if (exchange.outcome === "failed") return "failed"
  if (exchange.response.trim()) return "answer"
  // A live stream that completed empty is different from an old saved pair
  // whose final status is not included in the history API.
  return exchange.outcome === "empty" ? "empty" : "unavailable"
}
