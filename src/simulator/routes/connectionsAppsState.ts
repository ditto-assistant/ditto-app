/**
 * Renamed Composio accounts. The legacy catalog handler in
 * mockFetchDittoAPI.ts rebuilds its fixture on every request, so a rename is
 * kept here and applied on read; the PATCH route lives in connectionsApps.ts.
 * No imports on purpose: the legacy module imports this one.
 */
const composioAliases = new Map<string, string>()
const composioReconnect = new Set<string>()

export function checkSimulatorConfluenceConnection(
  connectionId: string
): boolean {
  if (connectionId !== "sim-confluence") return false
  composioReconnect.add(connectionId)
  return true
}

export function setSimulatorComposioAlias(
  connectionId: string,
  alias: string
): void {
  composioAliases.set(connectionId, alias)
}

/** Chosen default account per app slug (PUT …/connections/:id/default). */
const composioDefaults = new Map<string, string>()
/** Active connection IDs per app slug, as last served by the catalog. */
const composioActiveConnections = new Map<string, Set<string>>()

/**
 * Stores the default only for an active connection of that app, like the
 * backend (which answers 404 otherwise). Returns whether it was stored.
 */
export function setSimulatorComposioDefault(
  slug: string,
  connectionId: string
): boolean {
  if (!composioActiveConnections.get(slug)?.has(connectionId)) return false
  composioDefaults.set(slug, connectionId)
  return true
}

export function withSimulatorComposioAliases<
  T extends {
    slug: string
    connections: Array<{ id: string; alias: string; status?: string }>
  },
>(app: T): T {
  // Like the backend: the stored default while it is active, else the first
  // active account.
  const active = app.connections.filter(
    (connection) => connection.status === "ACTIVE"
  )
  composioActiveConnections.set(
    app.slug,
    new Set(active.map((connection) => connection.id))
  )
  const stored = composioDefaults.get(app.slug)
  const defaultId = active.some((connection) => connection.id === stored)
    ? stored
    : active[0]?.id
  return {
    ...app,
    ...(app.connections.some((connection) =>
      composioReconnect.has(connection.id)
    )
      ? { connectionStatus: "needs_attention" }
      : {}),
    connections: app.connections.map((connection) => ({
      ...connection,
      ...(composioReconnect.has(connection.id)
        ? { status: "EXPIRED", needsReconnect: true }
        : {}),
      ...(composioAliases.has(connection.id)
        ? { alias: composioAliases.get(connection.id)! }
        : {}),
      isDefault: connection.id === defaultId,
    })),
  }
}
