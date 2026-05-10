import { createMemo, createSignal } from "solid-js"

export type MainSurface =
  | "new-chat"
  | "chat"
  | "files"
  | "projects"
  | "settings"
  | "subject"

const [mainSurface, setMainSurface] = createSignal<MainSurface>("new-chat")
const isHomeVisible = createMemo(() => mainSurface() === "new-chat")

const requestNewChat = () => setMainSurface("new-chat")
const requestMainAgent = () => setMainSurface("chat")
const requestFiles = () => setMainSurface("files")
const requestProjects = () => setMainSurface("projects")
const requestSettings = () => setMainSurface("settings")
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
  settingsSurfaceTab,
  setSettingsSurfaceTab,
  setMainSurface,
}
