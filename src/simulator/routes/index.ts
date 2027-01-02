/**
 * Simulator REST routes that no legacy handler answers. mockFetch.ts consults
 * this table last, immediately before a request would reach the network.
 * Group routes by the product surface that issues them.
 */
import { accountMergeRoutes } from "./accountMerge"
import { agentRoutes } from "./agents"
import { billingRoutes } from "./billing"
import { alphaLockRoutes } from "./alphaLock"
import { chainGammaRoutes } from "./chainGamma"
import { conversationFeedRoutes } from "./conversationFeed"
import { googleMoveRoutes } from "./googleMove"
import { connectionRoutes } from "./connections"
import { documentAssistantRoutes } from "./documentAssistant"
import { memoryRoutes } from "./memory"
import { memoryFactRoutes } from "./memoryFacts"
import { crossToolRoutes } from "./crossTool"
import { linkPreviewRoutes } from "./linkPreviews"
import { onboardingProfileRoutes } from "./onboarding"
import { orchestrationRoutes } from "./orchestration"
import { profileIdentityRoutes } from "./profileIdentities"
import { createRouter } from "./router"
import { todoRoutes } from "./todos"
import { usageTipRoutes } from "./usageTips"
import { workspaceRoutes } from "./workspace"

export const handleSimulatorRoutes = createRouter([
  // Before memoryRoutes: its v5 single-pair read shares the path prefix.
  ...conversationFeedRoutes,
  ...memoryRoutes,
  ...memoryFactRoutes,
  ...documentAssistantRoutes,
  // Before agentRoutes: /recipes/:id/google-move sits under its recipe paths.
  ...googleMoveRoutes,
  ...agentRoutes,
  ...billingRoutes,
  ...usageTipRoutes,
  ...alphaLockRoutes,
  ...chainGammaRoutes,
  // Before workspaceRoutes: /graphs/:id/merge sits under its graph paths.
  ...accountMergeRoutes,
  ...workspaceRoutes,
  ...connectionRoutes,
  ...onboardingProfileRoutes,
  ...profileIdentityRoutes,
  ...crossToolRoutes,
  ...orchestrationRoutes,
  ...linkPreviewRoutes,
  ...todoRoutes,
])
