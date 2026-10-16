/**
 * Simulator REST routes that no legacy handler answers. mockFetch.ts consults
 * this table last, immediately before a request would reach the network.
 * Group routes by the product surface that issues them.
 */
import { agentRoutes } from "./agents"
import { billingRoutes } from "./billing"
import { connectionRoutes } from "./connections"
import { memoryRoutes } from "./memory"
import { memoryFactRoutes } from "./memoryFacts"
import { onboardingProfileRoutes } from "./onboarding"
import { createRouter } from "./router"
import { workspaceRoutes } from "./workspace"

export const handleSimulatorRoutes = createRouter([
  ...memoryRoutes,
  ...memoryFactRoutes,
  ...agentRoutes,
  ...billingRoutes,
  ...workspaceRoutes,
  ...connectionRoutes,
  ...onboardingProfileRoutes,
])
