/**
 * Simulator REST routes that no legacy handler answers. mockFetch.ts consults
 * this table last, immediately before a request would reach the network.
 * Group routes by the product surface that issues them.
 */
import { accountMergeRoutes } from "./accountMerge"
import { agentRoutes } from "./agents"
import { billingRoutes } from "./billing"
import { connectionRoutes } from "./connections"
import { homeDataRoutes } from "./homeData"
import { documentAssistantRoutes } from "./documentAssistant"
import { dreamDiffRoutes } from "./dreamDiff"
import { memoryRoutes } from "./memory"
import { memoryFactRoutes } from "./memoryFacts"
import { crossToolRoutes } from "./crossTool"
import { onboardingProfileRoutes } from "./onboarding"
import { orchestrationRoutes } from "./orchestration"
import { roastRoutes } from "./roast"
import { createRouter } from "./router"
import { weekChordsRoutes } from "./weekChords"
import { workspaceRoutes } from "./workspace"

export const handleSimulatorRoutes = createRouter([
  ...memoryRoutes,
  ...memoryFactRoutes,
  ...documentAssistantRoutes,
  ...homeDataRoutes,
  ...dreamDiffRoutes,
  ...weekChordsRoutes,
  ...agentRoutes,
  ...billingRoutes,
  // Before workspaceRoutes: /graphs/:id/merge sits under its graph paths.
  ...accountMergeRoutes,
  ...workspaceRoutes,
  ...connectionRoutes,
  ...onboardingProfileRoutes,
  ...crossToolRoutes,
  ...orchestrationRoutes,
  ...roastRoutes,
])
