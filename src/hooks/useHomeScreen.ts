import { createSignal } from "solid-js"

export type MainSurface =
  | "new-chat"
  | "chat"
  | "files"
  | "settings"
  | "subject"
  | "agent-tasks"
  | "memories"
type SettingsReturnSurface = Exclude<MainSurface, "settings">

const [mainSurface, setMainSurface] = createSignal<MainSurface>("new-chat")
const [settingsReturnSurface, setSettingsReturnSurface] =
  createSignal<SettingsReturnSurface>("new-chat")
const isHomeVisible = () => mainSurface() === "new-chat"

const requestNewChat = () => setMainSurface("new-chat")
const requestMainAgent = () => setMainSurface("chat")
const requestFiles = () => setMainSurface("files")
const requestSettings = () => {
  const currentSurface = mainSurface()
  if (currentSurface !== "settings") {
    setSettingsReturnSurface(currentSurface)
  }
  setMainSurface("settings")
}
const returnFromSettings = () => setMainSurface(settingsReturnSurface())
const requestAgentTasks = () => setMainSurface("agent-tasks")
const requestMemories = () => setMainSurface("memories")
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

// Select a subject without leaving the current surface (used by the Memories
// "Subjects" subtab, where the browser is embedded rather than full-screen).
const setActiveSubject = (subject: ActiveSubjectData | null) =>
  setActiveSubjectData(subject)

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

export const normalizeSettingsSurfaceTab = (
  value: string | null | undefined
): SettingsSurfaceTab | null => {
  switch (value) {
    case "general":
    case "preferences":
    case "usage":
    case "apps":
    case "agents":
    case "models":
    case "memory":
    case "voice":
    case "personality":
    case "mcp":
    case "dev":
    case "about":
    case "danger":
      return value
    case "account":
      return "general"
    case "api-keys":
    case "billing":
      return "usage"
    default:
      return null
  }
}

const readSettingsTab = (): SettingsSurfaceTab => {
  if (typeof window === "undefined") return "general"
  try {
    const stored = normalizeSettingsSurfaceTab(
      localStorage.getItem("settings:lastTab")
    )
    if (stored) return stored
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

// --- Memories surface subtabs ("Map" graph + "Subjects" browser + "Insights") ---
export type MemoriesTab = "map" | "subjects" | "insights"

const normalizeMemoriesTab = (
  value: string | null | undefined
): MemoriesTab | null =>
  value === "map" || value === "subjects" || value === "insights" ? value : null

const readMemoriesTab = (): MemoriesTab => {
  if (typeof window === "undefined") return "map"
  try {
    const stored = normalizeMemoriesTab(
      localStorage.getItem("memories:lastTab")
    )
    if (stored) return stored
  } catch {
    // localStorage not available
  }
  return "map"
}

const [memoriesTab, setMemoriesTabSignal] =
  createSignal<MemoriesTab>(readMemoriesTab())

const setMemoriesTab = (tab: MemoriesTab) => {
  setMemoriesTabSignal(tab)
  if (typeof window === "undefined") return
  try {
    localStorage.setItem("memories:lastTab", tab)
  } catch {
    // localStorage not available
  }
}

export {
  isHomeVisible,
  mainSurface,
  memoriesTab,
  requestAgentTasks,
  requestFiles,
  requestHome,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestSubjectView,
  requestThreadView,
  returnFromSettings,
  setActiveSubject,
  setMemoriesTab,
  settingsSurfaceTab,
  setSettingsSurfaceTab,
  setMainSurface,
}
