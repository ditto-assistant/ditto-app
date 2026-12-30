import { FLAG_DESKTOP_FILES } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import {
  clearDesktopFilesLease,
  setDesktopFilesLease,
} from "./desktopFileTools"
import { useDesktopToolsRelay } from "./useDesktopToolsRelay"

export default function DesktopFilesController() {
  const api = window.dittoDesktop?.capabilities
  const link = api?.filesRelayLink
  if (!api || !link) return null
  useDesktopToolsRelay({
    enabled: useFeature(FLAG_DESKTOP_FILES),
    scope: "files",
    reconnectOn: ["folders"],
    onEvent: (callback) => api.onEvent(callback),
    link: (uid, token, base) => link(uid, token, base),
    unlink: (uid) => api.filesRelayUnlink?.(uid),
    setLease: setDesktopFilesLease,
    clearLease: clearDesktopFilesLease,
  })
  return null
}
