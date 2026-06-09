import { createSignal } from "solid-js"

export type WorkspacePanel = "chat" | "files" | "tasks" | "code" | "memories"

const LEGACY_MODE_STORAGE_KEY = "ditto:workspace-mode"
const PANEL_STORAGE_KEY = "ditto:workspace-panel"

const normalizePanel = (value: string | null | undefined): WorkspacePanel => {
  switch (value) {
    case "files":
    case "tasks":
    case "code":
    case "memories":
      return value
    default:
      return "chat"
  }
}

const readStoredPanel = (): WorkspacePanel => {
  if (typeof window === "undefined") return "chat"
  try {
    return normalizePanel(localStorage.getItem(PANEL_STORAGE_KEY))
  } catch {
    return "chat"
  }
}

const clearStoredMode = () => {
  if (typeof window === "undefined") return
  try {
    localStorage.removeItem(LEGACY_MODE_STORAGE_KEY)
  } catch {
    // localStorage may be unavailable in restricted contexts.
  }
}

const [workspacePanelSignal, setWorkspacePanelSignal] =
  createSignal<WorkspacePanel>(readStoredPanel())

clearStoredMode()

const persist = (key: string, value: string) => {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(key, value)
  } catch {
    // localStorage may be unavailable in restricted contexts.
  }
}

export const workspacePanel = workspacePanelSignal

export const setWorkspacePanel = (panel: WorkspacePanel) => {
  setWorkspacePanelSignal(panel)
  persist(PANEL_STORAGE_KEY, panel)
}
