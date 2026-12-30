import { FLAG_OBSIDIAN } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import {
  clearDesktopObsidianLease,
  setDesktopObsidianLease,
} from "./desktopObsidianTools"
import { useDesktopToolsRelay } from "./useDesktopToolsRelay"

export default function DesktopObsidianController() {
  const api = window.dittoDesktop?.capabilities
  const link = api?.obsidianRelayLink
  if (!api || !link) return null
  useDesktopToolsRelay({
    enabled: useFeature(FLAG_OBSIDIAN),
    scope: "obsidian",
    reconnectOn: ["access", "vaults"],
    onEvent: (callback) => api.onEvent(callback),
    link: (uid, token, base) => link(uid, token, base),
    unlink: (uid) => api.obsidianRelayUnlink?.(uid),
    setLease: setDesktopObsidianLease,
    clearLease: clearDesktopObsidianLease,
  })
  return null
}
