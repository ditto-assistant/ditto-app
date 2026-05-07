import { createMemo, createSignal } from "solid-js"

export type MainSurface = "new-chat" | "chat" | "dashboard" | "files"

const [mainSurface, setMainSurface] = createSignal<MainSurface>("new-chat")
const isHomeVisible = createMemo(() => mainSurface() === "new-chat")

const requestNewChat = () => setMainSurface("new-chat")
const requestMainAgent = () => setMainSurface("chat")
const requestDashboard = () => setMainSurface("dashboard")
const requestFiles = () => setMainSurface("files")
const requestHome = requestNewChat
const requestThreadView = requestMainAgent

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
  requestThreadView,
  setMainSurface,
  requestedDashboardView,
  setRequestedDashboardView,
}
