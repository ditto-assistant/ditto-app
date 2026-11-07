import { msg } from "@/i18n"
import type { MainSurface } from "@/hooks/useHomeScreen"

/**
 * The name of the place Settings and Customize return to, as a msg()-marked
 * source string. Every exit control on those pages ("Back to Chats") uses it,
 * so the header button and the sidebar row agree (ditto-app#2962).
 */
export function settingsReturnLabel(surface: MainSurface) {
  switch (surface) {
    // Hopping between Settings and Customize returns to the previous page
    // first (useHomeScreen keeps that tab), so the label says so.
    case "settings":
      return msg("Settings")
    case "ai":
    case "connections":
      return msg("Customize")
    case "archived":
      return msg("Archived chats")
    case "friends":
      return msg("Friends")
    case "files":
    case "memories":
      return msg("Files")
    case "temporary":
      return msg("Temporary chat")
    case "agent-tasks":
      return msg("Tasks")
    default:
      return msg("Chats")
  }
}
