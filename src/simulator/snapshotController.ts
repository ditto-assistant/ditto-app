import {
  requestArtifactViewer,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import {
  normalizeSettingsSurfaceTab,
  requestFiles,
  requestMainAgent,
  requestNewChat,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import type { useThreads } from "@/hooks/useThreads"

function markSnapshotReady() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.documentElement.setAttribute("data-snapshot-ready", "true")
    })
  })
}

type ThreadsContext = ReturnType<typeof useThreads>

const defaultFilesSnapshotArtifactId = "sim-artifact-markdown"

export function installSimulatorSnapshotController(threads: ThreadsContext) {
  if (typeof window === "undefined") return

  const params = new URL(window.location.href).searchParams
  const snapshot = params.get("snapshot")
  if (!snapshot) return

  try {
    setRightSidebarOpen(false)

    if (snapshot === "files" || snapshot === "mobile-files") {
      threads.setActiveThreadId(null, { invalidateConversations: false })
      requestFiles()
      requestArtifactViewer(defaultFilesSnapshotArtifactId)
      window.setTimeout(markSnapshotReady, 800)
      return
    }

    if (snapshot === "chat" || snapshot === "mobile-chat") {
      threads.setActiveThreadId("main", { invalidateConversations: false })
      requestMainAgent()
      markSnapshotReady()
      return
    }

    // Settings-tab appshots: "settings:<tab>" opens the Settings surface to a
    // specific tab (e.g. settings:developer, settings:graphs, settings:agents,
    // settings:apps). Each tab still needs its API endpoints mocked in the
    // simulator (SW/scenario) to render populated content. Unknown tabs fall
    // through to the tab's own empty/loading state.
    if (snapshot.startsWith("settings:")) {
      const tab = normalizeSettingsSurfaceTab(
        snapshot.slice("settings:".length)
      )
      if (tab) setSettingsSurfaceTab(tab)
      requestSettings()
      window.setTimeout(markSnapshotReady, 800)
      return
    }

    requestNewChat()
    markSnapshotReady()
  } catch (error) {
    console.error("Failed to prepare simulator snapshot", error)
    markSnapshotReady()
  }
}
