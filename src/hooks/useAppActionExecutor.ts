import {
  requestCodeWorkspace,
  requestFiles,
  requestMainAgent,
  requestMemories,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { setWorkspacePanel } from "@/hooks/useWorkspaceMode"
import { track } from "@/lib/analytics"
import type { AppAction } from "@/lib/appActions"

export function useAppActionExecutor() {
  const executeAppAction = (action: AppAction) => {
    track("chat_action_clicked", {
      action_id: action.id,
      action_kind: action.kind,
      source: action.source ?? "chat",
    })

    switch (action.kind) {
      case "open_settings_tab":
        setSettingsSurfaceTab(action.tab)
        requestSettings()
        return
      case "navigate":
        window.location.assign(action.path)
        return
      case "open_surface":
        setWorkspacePanel(action.surface)
        switch (action.surface) {
          case "chat":
            requestMainAgent()
            return
          case "files":
            requestFiles()
            return
          case "code":
            requestCodeWorkspace()
            return
          case "memories":
            requestMemories()
            return
        }
    }
  }

  return { executeAppAction }
}
