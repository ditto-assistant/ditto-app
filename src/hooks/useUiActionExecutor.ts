import { useAppearance } from "@/components/appearance-provider"
import {
  requestAgentTasks,
  requestCodeWorkspace,
  requestFiles,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestSettingsFocus,
  setMemoriesTab,
  setSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useUserPreferences } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import {
  getSettingsTabForFocusTarget,
  type SettingsFocusTarget,
} from "@/lib/settingsTargets"
import type { UiAction } from "@/lib/uiActions"

export function useUiActionExecutor() {
  const appearance = useAppearance()
  const preferencesMutation = useUserPreferences()

  const applyPreferences = (
    action: Extract<UiAction, { type: "apply_preferences" }>
  ) =>
    new Promise<void>((resolve, reject) => {
      if (action.patch.appearance) {
        appearance.setAppearance(action.patch.appearance)
      }

      preferencesMutation.mutate(action.patch, {
        onSuccess: () => resolve(),
        onError: (error) => reject(error),
      })
    })

  const openSurface = (action: Extract<UiAction, { type: "open_surface" }>) => {
    switch (action.surface) {
      case "new-chat":
        requestNewChat()
        return
      case "chat":
        requestMainAgent()
        return
      case "files":
        requestFiles({ workspaceId: action.workspaceId })
        return
      case "settings":
        if (action.settingsTarget) {
          openSettingsTarget(action.settingsTarget, action.settingsTab)
          return
        }
        openSettingsTab(action.settingsTab)
        return
      case "agent-tasks":
        requestAgentTasks()
        return
      case "memories":
        if (action.memoriesTab) setMemoriesTab(action.memoriesTab)
        requestMemories()
        return
      case "code":
        requestCodeWorkspace()
        return
    }
  }

  const openSettingsTab = (tab: SettingsSurfaceTab | undefined) => {
    if (tab) setSettingsSurfaceTab(tab)
    requestSettings()
  }

  const openSettingsTarget = (
    target: SettingsFocusTarget,
    tab?: SettingsSurfaceTab
  ) => {
    setSettingsSurfaceTab(tab ?? getSettingsTabForFocusTarget(target))
    requestSettings()
    requestSettingsFocus(target)
  }

  const executeUiAction = async (action: UiAction) => {
    track("ui_action_executed", {
      action_type: action.type,
      action_id: action.id ?? "",
      source: "chat_tool_result",
    })

    switch (action.type) {
      case "open_surface":
        openSurface(action)
        return
      case "open_settings_tab":
        if (action.target) {
          openSettingsTarget(action.target, action.tab)
          return
        }
        openSettingsTab(action.tab)
        return
      case "open_setting":
        openSettingsTarget(action.target)
        return
      case "open_memories_tab":
        setMemoriesTab(action.tab)
        requestMemories()
        return
      case "open_files":
        requestFiles({ workspaceId: action.workspaceId })
        return
      case "apply_preferences":
        await applyPreferences(action)
        return
    }
  }

  return { executeUiAction }
}
