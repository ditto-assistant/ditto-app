import { setRightSidebarOpen } from "@/hooks/useArtifactViewer"
import {
  requestFiles,
  requestMainAgent,
  requestNewChat,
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
      markSnapshotReady()
      return
    }

    if (snapshot === "chat" || snapshot === "mobile-chat") {
      threads.setActiveThreadId("main", { invalidateConversations: false })
      requestMainAgent()
      markSnapshotReady()
      return
    }

    requestNewChat()
    markSnapshotReady()
  } catch (error) {
    console.error("Failed to prepare simulator snapshot", error)
    markSnapshotReady()
  }
}
