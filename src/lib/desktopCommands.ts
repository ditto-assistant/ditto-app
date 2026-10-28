import { requestNewChat, requestSettings } from "@/hooks/useHomeScreen"
import type { DittoDesktopAPI, DittoDesktopCommand } from "@/types/desktop"

interface DesktopCommandHandlerOptions {
  desktopAPI?: DittoDesktopAPI
  requestNewChatFn?: () => void
  requestSettingsFn?: () => void
  setActiveThreadId: (threadId: string | null) => void
}

export function installDesktopCommandHandler({
  desktopAPI = typeof window === "undefined" ? undefined : window.dittoDesktop,
  requestNewChatFn = requestNewChat,
  requestSettingsFn = requestSettings,
  setActiveThreadId,
}: DesktopCommandHandlerOptions): () => void {
  if (!desktopAPI) return () => {}

  return desktopAPI.onCommand((command: DittoDesktopCommand) => {
    if (command === "new-chat") {
      setActiveThreadId(null)
      requestNewChatFn()
      return
    }

    if (command === "settings") {
      requestSettingsFn()
    }
  })
}
