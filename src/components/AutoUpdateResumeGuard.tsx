import { onCleanup } from "solid-js"
import { notificationsPopoverOpen } from "@/components/notifications/notificationList"
import { temporaryChatStreaming } from "@/components/shell/temporaryChatComposer"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { topDrawerDialogOpen } from "@/lib/topDrawer"
import { registerAutoUpdateBlocker } from "@/lib/updateAutoApplyRegistry"

/**
 * Blocks silent service worker auto-apply on resume whenever the user has an
 * active chat stream, Live Mode session, or open notification/top-drawer UI.
 * Renders nothing.
 */
export default function AutoUpdateResumeGuard() {
  const { streamingThreadIds } = useThreadStreaming()
  const liveMode = useLiveMode()

  const unregister = registerAutoUpdateBlocker(() => {
    if (streamingThreadIds().length > 0) return true
    if (temporaryChatStreaming()) return true
    if (
      liveMode.state() !== "resume_unavailable" &&
      (liveMode.isActive() || liveMode.state() !== "idle")
    )
      return true
    if (topDrawerDialogOpen()) return true
    if (notificationsPopoverOpen()) return true
    return false
  })

  onCleanup(unregister)
  return null
}
