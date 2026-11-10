import type { SimulatorRoute } from "./router"
import { workspaceCompanyRoutes } from "./workspaceCompanyRoutes"
import { workspaceGraphRoutes } from "./workspaceGraphRoutes"
import { workspaceModelRoutes } from "./workspaceModels"
import { workspaceRouterRoutes } from "./workspaceRouterRoutes"
import { workspaceSpaceTemplateRoutes } from "./workspaceSpaceTemplateRoutes"

/**
 * Companies, developer apps and dedicated graphs, Router endpoints and keys,
 * provider model catalogs and credit packs. State lives in workspaceState.ts
 * so every list reflects the writes made through these routes.
 */
export const workspaceRoutes: SimulatorRoute[] = [
  ...workspaceCompanyRoutes,
  ...workspaceGraphRoutes,
  ...workspaceSpaceTemplateRoutes,
  ...workspaceRouterRoutes,
  ...workspaceModelRoutes,
]
