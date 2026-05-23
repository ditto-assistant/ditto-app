import { createSignal } from "solid-js"

export type MainSurface =
  | "new-chat"
  | "chat"
  | "files"
  | "projects"
  | "settings"
  | "subject"
type SettingsReturnSurface = Exclude<MainSurface, "settings">

const readInitialMainSurface = (): MainSurface => {
  if (typeof window === "undefined") return "new-chat"
  const surface = new URL(window.location.href).searchParams.get("surface")
  return surface === "chat" ||
    surface === "files" ||
    surface === "projects" ||
    surface === "settings" ||
    surface === "subject"
    ? surface
    : "new-chat"
}

const [mainSurface, setMainSurface] = createSignal<MainSurface>(
  readInitialMainSurface()
)
const [settingsReturnSurface, setSettingsReturnSurface] =
  createSignal<SettingsReturnSurface>("new-chat")
const isHomeVisible = () => mainSurface() === "new-chat"

const requestNewChat = () => setMainSurface("new-chat")
const requestMainAgent = () => setMainSurface("chat")
const requestFiles = () => setMainSurface("files")
const requestProjects = () => setMainSurface("projects")
const requestSettings = () => {
  const currentSurface = mainSurface()
  if (currentSurface !== "settings") {
    setSettingsReturnSurface(currentSurface)
  }
  setMainSurface("settings")
}
const returnFromSettings = () => setMainSurface(settingsReturnSurface())
const requestHome = requestNewChat
const requestThreadView = requestMainAgent

export interface ActiveSubjectData {
  id: string
  name: string
  description?: string | null
  pairCount?: number
}

const [activeSubjectData, setActiveSubjectData] =
  createSignal<ActiveSubjectData | null>(null)

const requestSubjectView = (subject: ActiveSubjectData) => {
  setActiveSubjectData(subject)
  setMainSurface("subject")
}

export { activeSubjectData }

export type SettingsSurfaceTab =
  | "general"
  | "preferences"
  | "usage"
  | "apps"
  | "agents"
  | "models"
  | "memory"
  | "voice"
  | "personality"
  | "mcp"
  | "dev"
  | "about"
  | "danger"

const readSettingsTab = (): SettingsSurfaceTab => {
  if (typeof window === "undefined") return "general"
  try {
    const stored = localStorage.getItem("settings:lastTab")
    if (
      stored === "general" ||
      stored === "preferences" ||
      stored === "usage" ||
      stored === "apps" ||
      stored === "agents" ||
      stored === "models" ||
      stored === "memory" ||
      stored === "voice" ||
      stored === "personality" ||
      stored === "mcp" ||
      stored === "dev" ||
      stored === "about" ||
      stored === "danger"
    ) {
      return stored
    }
    if (stored === "billing" || stored === "api-keys") return "usage"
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

export {
  isHomeVisible,
  mainSurface,
  requestFiles,
  requestHome,
  requestMainAgent,
  requestNewChat,
  requestProjects,
  requestSettings,
  requestSubjectView,
  requestThreadView,
  returnFromSettings,
  settingsSurfaceTab,
  setSettingsSurfaceTab,
  setMainSurface,
}
