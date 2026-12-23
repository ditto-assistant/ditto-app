import type { Owner } from "solid-js"
import { installSimulatorFeedbackReview } from "./feedbackReview"
import { requestArtifactViewer } from "@/hooks/useArtifactViewer"
import {
  normalizeMemoriesTab,
  normalizeSettingsSurfaceTab,
  requestFiles,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  setMemoriesTab,
} from "@/hooks/useHomeScreen"
import type { useThreads } from "@/hooks/useThreads"
import { toggleNotificationsPopover } from "@/components/notifications/notificationList"
import { getUpdateState, UPDATE_READY } from "@/lib/updateService"

function markSnapshotReady() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.documentElement.setAttribute("data-snapshot-ready", "true")
    })
  })
}

type ThreadsContext = ReturnType<typeof useThreads>

const defaultFilesSnapshotArtifactId = "sim-artifact-markdown"

export function installSimulatorSnapshotController(
  threads: ThreadsContext,
  // The component owner that review views render under. Solid 2 forbids
  // creating a root inside an onSettled owner, which is where this installs.
  owner?: Owner | null
) {
  if (typeof window === "undefined") return

  const params = new URL(window.location.href).searchParams
  // Passed through as given: undefined (omitted) lets the review harness use
  // getOwner(), and an explicit null is kept as "no owner".
  installSimulatorFeedbackReview(params.get("feedback"), owner)
  const snapshot = params.get("snapshot")
  if (!snapshot) return

  try {
    // Visual update-state review without depending on service-worker timing.
    // Keep this fixture simulator-only; it exercises the real update listener,
    // notification store, bell badge, and drawer.
    if (import.meta.env.VITE_SIMULATOR && params.get("update") === "ready") {
      const state = getUpdateState()
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent(UPDATE_READY, {
            detail: { ...state, status: "update-ready", needsRefresh: true },
          })
        )
        toggleNotificationsPopover(true)
      }, 300)
    }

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

    // Memories snapshots: "memories" or "memories:<tab>" (map | subjects |
    // insights) opens the Memories surface, optionally on a specific tab.
    // Used by the docs screen-render pipeline.
    if (snapshot === "memories" || snapshot.startsWith("memories:")) {
      const tab = normalizeMemoriesTab(snapshot.slice("memories:".length))
      if (tab) setMemoriesTab(tab)
      requestMemories()
      window.setTimeout(markSnapshotReady, 800)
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
      requestSettings(tab ?? undefined)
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
