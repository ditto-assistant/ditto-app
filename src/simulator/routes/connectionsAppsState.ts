/**
 * Renamed Composio accounts. The legacy catalog handler in
 * mockFetchDittoAPI.ts rebuilds its fixture on every request, so a rename is
 * kept here and applied on read; the PATCH route lives in connectionsApps.ts.
 * No imports on purpose: the legacy module imports this one.
 */
const composioAliases = new Map<string, string>()

export function setSimulatorComposioAlias(
  connectionId: string,
  alias: string
): void {
  composioAliases.set(connectionId, alias)
}

export function withSimulatorComposioAliases<
  T extends { connections: Array<{ id: string; alias: string }> },
>(app: T): T {
  if (composioAliases.size === 0) return app
  return {
    ...app,
    connections: app.connections.map((connection) =>
      composioAliases.has(connection.id)
        ? { ...connection, alias: composioAliases.get(connection.id)! }
        : connection
    ),
  }
}
