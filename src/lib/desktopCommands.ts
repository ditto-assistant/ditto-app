import type { DittoDesktopAPI, DittoDesktopCommand } from "@/types/desktop"

interface DesktopCommandHandlerOptions {
  desktopAPI?: DittoDesktopAPI
  openNewChat: () => void
  openSettings: () => void
}

export function installDesktopCommandHandler({
  desktopAPI = typeof window === "undefined" ? undefined : window.dittoDesktop,
  openNewChat,
  openSettings,
}: DesktopCommandHandlerOptions): () => void {
  if (!desktopAPI) return () => {}

  return desktopAPI.onCommand((command: DittoDesktopCommand) => {
    if (command === "new-chat") {
      openNewChat()
      return
    }

    if (command === "settings") {
      openSettings()
    }
  })
}
