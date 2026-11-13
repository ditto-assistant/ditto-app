/**
 * Connections and account-data routes: MCP servers, app connect flows
 * (GitHub, Slack, Discord, Google, Composio), the secrets vault, the memory
 * passport and the account deletion request.
 *
 * Onboarding template journeys are answered by the legacy handlers in
 * mockFetchDittoAPI.ts (generalized to any journey id), and the MCP server
 * list/create calls by the legacy `/api/v2/mcp/servers` block, which shares its
 * store with connectionsMcp.ts.
 */
import { accountExportRoutes } from "./accountExports"
import { appConnectionRoutes } from "./connectionsApps"
import { nativeAppRoutes } from "./connectionsNativeApps"
import { mcpServerRoutes } from "./connectionsMcp"
import { passportRoutes } from "./connectionsPassport"
import type { SimulatorRoute } from "./router"
import { secretsRoutes } from "./connectionsSecrets"

export const connectionRoutes: SimulatorRoute[] = [
  ...nativeAppRoutes,
  ...mcpServerRoutes,
  ...appConnectionRoutes,
  ...secretsRoutes,
  ...passportRoutes,
  ...accountExportRoutes,
]
