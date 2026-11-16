/**
 * Simulator REST routes that no legacy handler answers. mockFetch.ts consults
 * this table last, immediately before a request would reach the network.
 * Group routes by the product surface that issues them.
 */
import { accountMergeRoutes } from "./accountMerge"
import { agentRoutes } from "./agents"
import { billingRoutes } from "./billing"
import { conversationFeedRoutes } from "./conversationFeed"
import { connectionRoutes } from "./connections"
import { homeDataRoutes } from "./homeData"
import { documentAssistantRoutes } from "./documentAssistant"
import { memoryRoutes } from "./memory"
import { memoryFactRoutes } from "./memoryFacts"
import { crossToolRoutes } from "./crossTool"
import { onboardingProfileRoutes } from "./onboarding"
import { orchestrationRoutes } from "./orchestration"
import { roastRoutes } from "./roast"
import { createRouter } from "./router"
import { workspaceRoutes } from "./workspace"

export const handleSimulatorRoutes = createRouter([
  // Before memoryRoutes: its v5 single-pair read shares the path prefix.
  ...conversationFeedRoutes,
  ...memoryRoutes,
  ...memoryFactRoutes,
  ...documentAssistantRoutes,
  ...homeDataRoutes,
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
