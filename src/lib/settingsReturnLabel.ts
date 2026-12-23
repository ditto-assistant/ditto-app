import { msg } from "@/i18n"
import type { MainSurface } from "@/hooks/useHomeScreen"

/**
 * The name of the place Settings returns to, as a msg()-marked source string.
 * Every exit control on Settings ("Back to Chats") uses it, so the header
 * button and the sidebar row agree (ditto-app#2962). Settings never returns to
 * itself (DITTO-2472), so there is no "Back to Settings".
 */
export function settingsReturnLabel(surface: MainSurface) {
  switch (surface) {
    case "archived":
      return msg("Archived chats")
    case "friends":
      return msg("Friends")
    case "files":
    case "memories":
      return msg("Files")
    case "temporary":
      return msg("Temporary chat")
    case "todos":
      return msg("To-dos")
    case "agent-tasks":
      return msg("Tasks")
    default:
      return msg("Chats")
  }
}
