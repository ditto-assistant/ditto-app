import type { QueryClient } from "@tanstack/solid-query"
import {
  requestArtifactWorkspaceMode,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import {
  requestFiles,
  requestMainAgent,
  requestNewChat,
} from "@/hooks/useHomeScreen"
import type { useThreads } from "@/hooks/useThreads"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

type ThreadsContext = ReturnType<typeof useThreads>

declare global {
  interface Window {
    __dittoSimulator?: {
      openThread: (threadId: string | null) => void
      openMainThread: () => void
      openNewChat: () => void
      openFilesSurface: () => void
      openFilesPreview: () => void
      invalidateConversations: () => Promise<void>
      resetConversations: () => Promise<void>
      refetchConversations: () => Promise<void>
    }
  }
}

const conversationsQueryKey = () => ["conversations", SIMULATOR_USER_ID]

export function installSimulatorControls(
  threads: ThreadsContext,
  queryClient: QueryClient
) {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return

  window.__dittoSimulator = {
    openThread: (threadId) => {
      setRightSidebarOpen(false)
      requestMainAgent()
      threads.setActiveThreadId(threadId === "main" ? null : threadId)
    },
    openMainThread: () => {
      setRightSidebarOpen(false)
      requestMainAgent()
      threads.setActiveThreadId(null)
    },
    openNewChat: () => {
      setRightSidebarOpen(false)
      requestNewChat()
      threads.setActiveThreadId(null, { invalidateConversations: false })
    },
    openFilesSurface: () => {
      setRightSidebarOpen(false)
      requestFiles()
      threads.setActiveThreadId(null, { invalidateConversations: false })
    },
    openFilesPreview: () => {
      requestArtifactWorkspaceMode("artifacts")
      withScrollPreservation(() => setRightSidebarOpen(true))
    },
    invalidateConversations: async () => {
      await queryClient.invalidateQueries({
        queryKey: conversationsQueryKey(),
      })
    },
    resetConversations: async () => {
      await queryClient.resetQueries({
        queryKey: conversationsQueryKey(),
      })
    },
    refetchConversations: async () => {
      await queryClient.refetchQueries({
        queryKey: conversationsQueryKey(),
      })
    },
  }
}
