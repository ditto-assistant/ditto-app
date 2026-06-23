import { createSignal } from "solid-js"
import type { SettingsFocusTarget } from "@/lib/settingsTargets"

export type MainSurface =
  | "new-chat"
  | "chat"
  | "files"
  | "settings"
  | "agent-tasks"
  | "memories"
  | "code"
type SettingsReturnSurface = Exclude<MainSurface, "settings">
type FilesReturnSurface = Exclude<MainSurface, "files">

export interface RequestFilesOptions {
  workspaceId?: string | null
}

const [mainSurface, setMainSurface] = createSignal<MainSurface>("new-chat")
const [settingsReturnSurface, setSettingsReturnSurface] =
  createSignal<SettingsReturnSurface>("new-chat")
const [filesReturnSurface, setFilesReturnSurface] =
  createSignal<FilesReturnSurface>("new-chat")
const [requestedFilesWorkspaceId, setRequestedFilesWorkspaceId] = createSignal<
  string | null | undefined
>(undefined)
const isHomeVisible = () => mainSurface() === "new-chat"

const requestNewChat = () => setMainSurface("new-chat")
const requestMainAgent = () => setMainSurface("chat")
const requestFiles = (options: RequestFilesOptions = {}) => {
  const currentSurface = mainSurface()
  if (currentSurface !== "files") {
    setFilesReturnSurface(currentSurface)
  }
  setRequestedFilesWorkspaceId(
    "workspaceId" in options ? options.workspaceId : undefined
  )
  setMainSurface("files")
}
const requestSettings = () => {
  const currentSurface = mainSurface()
  if (currentSurface !== "settings") {
    setSettingsReturnSurface(currentSurface)
  }
  setMainSurface("settings")
}
const returnFromSettings = () => setMainSurface(settingsReturnSurface())
const returnFromFiles = () => setMainSurface(filesReturnSurface())
const requestAgentTasks = () => setMainSurface("agent-tasks")
const requestMemories = () => setMainSurface("memories")
const requestCodeWorkspace = () => setMainSurface("code")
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

// Open a subject in the Memories surface's "Subjects" tab. Subjects always
// live inside the Memories surface now; there is no separate full-page subject
// view. Used by external entry points (quick search, chat subject links).
const requestSubjectView = (subject: ActiveSubjectData) => {
  setActiveSubjectData(subject)
  setMemoriesTab("subjects")
  setMainSurface("memories")
}

// Select a subject without leaving the current surface (used by the Memories
// "Subjects" subtab, where the browser is embedded rather than full-screen).
const setActiveSubject = (subject: ActiveSubjectData | null) =>
  setActiveSubjectData(subject)

export { activeSubjectData }

export type SettingsSurfaceTab =
  | "general"
  | "preferences"
  | "friends"
  | "graphs"
  | "usage"
  | "apps"
  | "agents"
  | "archived"
  | "ditto-code"
  | "models"
  | "memory"
  | "voice"
  | "mcp"
  | "developer"
  | "import"
  | "passport"
  | "dev"
  | "about"
  | "danger"

export const normalizeSettingsSurfaceTab = (
  value: string | null | undefined
): SettingsSurfaceTab | null => {
  switch (value) {
    case "general":
    case "preferences":
    case "friends":
    case "graphs":
    case "usage":
    case "apps":
    case "agents":
    case "archived":
    case "ditto-code":
    case "models":
    case "memory":
    case "voice":
    case "mcp":
    case "developer":
    case "import":
    case "passport":
    case "dev":
    case "about":
    case "danger":
      return value
    case "account":
      return "general"
    // Personality moved out of Settings into the Memories → Insights tab; send
    // any lingering deep-link to the closest surviving Settings tab.
    case "personality":
      return "memory"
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
export interface SettingsFocusRequest {
  target: SettingsFocusTarget
  nonce: number
}

let settingsFocusNonce = 0
const [settingsFocusRequest, setSettingsFocusRequest] =
  createSignal<SettingsFocusRequest | null>(null)

const setSettingsSurfaceTab = (tab: SettingsSurfaceTab) => {
  setSettingsSurfaceTabSignal(tab)
  if (typeof window === "undefined") return
  try {
    localStorage.setItem("settings:lastTab", tab)
  } catch {
    // localStorage not available
  }
}

const requestSettingsFocus = (
  target: SettingsFocusTarget | null | undefined
) => {
  if (!target) return
  settingsFocusNonce += 1
  setSettingsFocusRequest({ target, nonce: settingsFocusNonce })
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

// Which knowledge graph the Memories tab is browsing. "main" is the user's
// primary KG (the default); any other value is an app KG alias (the app id).
// All Memories data hooks read this and pass it as the ?kg= param so switching
// graphs refetches scoped data. App KGs are session-only — we always start on
// main and never persist the selection.
const [selectedKgAlias, setSelectedKgAliasSignal] = createSignal<string>("main")

const setSelectedKgAlias = (alias: string) => {
  setSelectedKgAliasSignal(alias || "main")
}

// Subjects-tab view filter. "ingesting" narrows the list to subjects still
// awaiting graph ingestion (their edges aren't built yet).
export type SubjectsFilter = "all" | "ingesting"

const [subjectsFilter, setSubjectsFilter] = createSignal<SubjectsFilter>("all")

// Jump to the Subjects tab pre-filtered to the currently-ingesting subjects.
// Used by the Atlas pipeline indicator so a user can drill from "N ingesting"
// straight into the list of those subjects.
const showIngestingSubjects = () => {
  setSubjectsFilter("ingesting")
  setMemoriesTab("subjects")
}

export {
  isHomeVisible,
  mainSurface,
  memoriesTab,
  normalizeMemoriesTab,
  requestedFilesWorkspaceId,
  requestAgentTasks,
  requestCodeWorkspace,
  requestFiles,
  requestHome,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestSubjectView,
  requestThreadView,
  returnFromFiles,
  returnFromSettings,
  setActiveSubject,
  setMemoriesTab,
  settingsSurfaceTab,
  setSettingsSurfaceTab,
  setMainSurface,
  selectedKgAlias,
  setSelectedKgAlias,
  subjectsFilter,
  setSubjectsFilter,
  showIngestingSubjects,
  settingsFocusRequest,
  requestSettingsFocus,
}
