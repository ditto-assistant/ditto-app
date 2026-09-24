import { createSignal } from "solid-js"

export type MainSurface =
  | "new-chat"
  | "chat"
  | "browser"
  | "files"
  | "settings"
  | "agent-tasks"
  | "memories"
type SettingsReturnSurface = Exclude<MainSurface, "settings">
type FilesReturnSurface = Exclude<MainSurface, "files">

export interface RequestFilesOptions {
  workspaceId?: string | null
}

const [mainSurface, setMainSurface] = createSignal<MainSurface>("new-chat")
const [browserOpen, setBrowserOpen] = createSignal(false)
// Ditto pops the live browser open by itself when a browser tool runs. A user
// who closes it mid-run means it, so a close suppresses further auto-opens
// until they ask for something new; their next turn re-arms it.
const [browserAutoOpenSuppressed, setBrowserAutoOpenSuppressed] =
  createSignal(false)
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
const requestBrowser = () => {
  setBrowserAutoOpenSuppressed(false)
  setBrowserOpen(true)
}
const closeBrowser = () => {
  setBrowserAutoOpenSuppressed(true)
  setBrowserOpen(false)
}
/** Open the live browser for an agent-driven browser tool call. */
const autoOpenBrowser = () => {
  if (browserAutoOpenSuppressed()) return
  setBrowserOpen(true)
}
/** A new user turn earns a fresh auto-open. */
const rearmBrowserAutoOpen = () => setBrowserAutoOpenSuppressed(false)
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
// Workflows (formerly Automations + Recipes) lives as a Settings tab; opening it
// selects that tab.
const requestAutomations = () => {
  setSettingsSurfaceTab("workflows")
  requestSettings()
}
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
  | "keyboard"
  | "friends"
  | "groups"
  | "usage"
  | "feedback"
  | "apps"
  | "agents"
  | "workflows"
  | "code-mode"
  | "archived"
  | "ditto-code"
  | "models"
  | "voice"
  | "storage"
  | "teleport"
  | "mcp"
  | "endpoints"
  | "developer"
  | "companies"
  | "import"
  | "passport"
  | "connections"
  | "dev"
  | "about"
  | "danger"

export const normalizeSettingsSurfaceTab = (
  value: string | null | undefined
): SettingsSurfaceTab | null => {
  switch (value) {
    case "general":
    case "preferences":
    case "keyboard":
    case "friends":
    case "groups":
    case "usage":
    case "feedback":
    case "apps":
    case "agents":
    case "workflows":
    case "code-mode":
    case "archived":
    case "ditto-code":
    case "models":
    case "voice":
    case "storage":
    case "teleport":
    case "mcp":
    case "endpoints":
    case "developer":
    case "companies":
    case "import":
    case "passport":
    case "connections":
    case "dev":
    case "about":
    case "danger":
      return value
    // Automations and Recipes were consolidated into a single "Workflows" tab
    // (a workflow is a one-time or scheduled unit of work). Redirect any lingering
    // deep-link/stored value (incl. the in-chat Apply cards' /settings/... links).
    case "automations":
    case "recipes":
      return "workflows"
    // The inference-endpoints tab is branded "Router". Its canonical URL is
    // /settings/router (see buildViewPath), while the internal tab id stays
    // "endpoints". Resolve the new segment, and keep the legacy
    // /settings/endpoints deep links/bookmarks working by canonicalizing them
    // to the same tab.
    case "router":
      return "endpoints"
    // The Graphs settings tab was renamed to Groups. Keep old deep links and
    // stored tab values working while canonicalizing them to the new URL.
    case "dittos":
    case "graphs":
      return "groups"
    // Code Mode docs used to be a standalone surface ("code-mode-docs"); map any
    // lingering deep-link/stored value to the new Settings tab.
    case "code-mode-docs":
      return "code-mode"
    case "account":
      return "general"
    // Personality moved out of Settings into the Memories → Insights tab, and the
    // Memory tab (the short-term memory slider) was removed once the short-term
    // window became elastic and auto-adjusting. Send lingering deep links and
    // stored tab values to the default Settings tab.
    case "personality":
    case "memory":
      return "general"
    case "api-keys":
    case "billing":
      return "usage"
    case "hippius":
    case "private-storage":
      return "storage"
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

// The active knowledge graph now lives in the URL as ?graph= (single source of
// truth) — see hooks/activeGraphParam.ts (activeGraphAlias/setActiveGraphAlias).
// It used to be a module signal here; that mirrored-signal approach raced the
// router and dropped the param on navigation.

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
  requestAutomations,
  requestBrowser,
  autoOpenBrowser,
  browserOpen,
  closeBrowser,
  rearmBrowserAutoOpen,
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
  subjectsFilter,
  setSubjectsFilter,
  showIngestingSubjects,
}
