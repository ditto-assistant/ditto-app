import { createMemo, createSignal } from "solid-js"

export type MainSurface =
  | "new-chat"
  | "chat"
  | "dashboard"
  | "files"
  | "settings"

const [mainSurface, setMainSurface] = createSignal<MainSurface>("new-chat")
const isHomeVisible = createMemo(() => mainSurface() === "new-chat")

const requestNewChat = () => setMainSurface("new-chat")
const requestMainAgent = () => setMainSurface("chat")
const requestDashboard = () => setMainSurface("dashboard")
const requestFiles = () => setMainSurface("files")
const requestSettings = () => setMainSurface("settings")
const requestHome = requestNewChat
const requestThreadView = requestMainAgent

export type SettingsSurfaceTab =
  | "general"
  | "apps"
  | "models"
  | "memory"
  | "voice"
  | "personality"
  | "mcp"
  | "dev"
  | "danger"

const readSettingsTab = (): SettingsSurfaceTab => {
  if (typeof window === "undefined") return "general"
  try {
    const stored = localStorage.getItem("settings:lastTab")
    if (
      stored === "general" ||
      stored === "apps" ||
      stored === "models" ||
      stored === "memory" ||
      stored === "voice" ||
      stored === "personality" ||
      stored === "mcp" ||
      stored === "dev" ||
      stored === "danger"
    ) {
      return stored
    }
  } catch {
    // localStorage not available
  }
  return "general"
}

const [settingsSurfaceTab, setSettingsSurfaceTabSignal] =
  createSignal<SettingsSurfaceTab>(readSettingsTab())

const setSettingsSurfaceTab = (tab: SettingsSurfaceTab) => {
  setSettingsSurfaceTabSignal(tab)
  if (typeof window === "undefined") return
  try {
    localStorage.setItem("settings:lastTab", tab)
  } catch {
    // localStorage not available
  }
}

/**
 * requestedDashboardView: set by NewChat/QuickSearch to tell
 * DesktopLayout/MemoriesOverlay what view to open.
 * Accepts either a string type (e.g. "home", "subjects") or a full
 * DashboardView object (e.g. { type: "subject-graph", subject }).
 * DesktopLayout consumes and clears it when opening the sidebar.
 */
const [requestedDashboardView, setRequestedDashboardView] = createSignal<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  string | Record<string, any> | null
>(null)

export {
  isHomeVisible,
  mainSurface,
  requestDashboard,
  requestFiles,
  requestHome,
  requestMainAgent,
  requestNewChat,
  requestSettings,
  requestThreadView,
  settingsSurfaceTab,
  setSettingsSurfaceTab,
  setMainSurface,
  requestedDashboardView,
  setRequestedDashboardView,
}
