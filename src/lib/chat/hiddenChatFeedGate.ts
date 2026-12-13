import type { MainSurface } from "@/hooks/useHomeScreen"

/**
 * Returns true when the primary chat transcript surface is active.
 */
export function isChatSurfaceActive(surface: MainSurface): boolean {
  return surface === "chat" || surface === "new-chat"
}

/**
 * Returns true when ChatFeed should skip background reactive projections and
 * queue queries because a non-chat surface (such as Code, Files, Memories, or
 * Settings) is currently active and the rollout flag is enabled.
 */
export function shouldDeferHiddenChatWork(
  surface: MainSurface,
  deferFlagEnabled: boolean
): boolean {
  return deferFlagEnabled && !isChatSurfaceActive(surface)
}
