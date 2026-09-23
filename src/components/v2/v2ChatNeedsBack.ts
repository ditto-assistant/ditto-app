import type { MainSurface } from "@/hooks/useHomeScreen"

/** Main drafts are the home screen; only conversations and agent subflows need Back. */
export function v2ChatNeedsBack(
  surface: MainSurface,
  pendingAgentId: string | undefined,
  mainAgentId: string
): boolean {
  if (surface === "chat") return true
  return (
    surface === "new-chat" &&
    !!pendingAgentId &&
    pendingAgentId !== "main" &&
    pendingAgentId !== mainAgentId
  )
}
