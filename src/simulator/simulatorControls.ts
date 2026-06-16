import type { QueryClient } from "@tanstack/solid-query"
import {
  requestArtifactWorkspaceMode,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import {
  requestFiles,
  requestMainAgent,
  requestNewChat,
} from "@/hooks/useHomeScreen"
import {
  captureChatScrollState,
  getChatStreamReaderSnapshot,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import type { useThreads } from "@/hooks/useThreads"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import { simulatorConversationsBySession } from "./mockChatState"
import {
  clearSimulatorOverride,
  clearSimulatorOverrides,
  listSimulatorOverrides,
  setSimulatorOverride,
  type SimulatorOverride,
  type SimulatorOverrideMatcher,
} from "./simulatorOverrides"

type ThreadsContext = ReturnType<typeof useThreads>

declare global {
  interface Window {
    __dittoSimulator?: {
      openThread: (threadId: string | null) => void
      openMainThread: () => void
      openNewChat: () => void
      openFilesSurface: () => void
      openFilesSurfacePreservingThread: () => void
      openFilesPreview: () => void
      invalidateConversations: () => Promise<void>
      resetConversations: () => Promise<void>
      refetchConversations: () => Promise<void>
      /**
       * Simulate an image content mutation in a conversation message.
       * Changes the image URL of the first image part in the specified message,
       * then invalidates the conversation query to trigger a DOM update.
       * Used to test scroll preservation during image edits.
       */
      mutateImageInConversation: (params: {
        threadId: string
        messageId: string
        newImageUrl: string
      }) => Promise<void>
      /**
       * Force a simulated endpoint to return a custom status/body — the failure
       * scenarios. `matcher` is a path substring or RegExp; `override` controls
       * the status, body, method filter, and optional `times` auto-expiry. See
       * simulatorOverrides.ts. Call `refetchAgentTasks()` (or trigger a poll) to
       * make the UI pick up the change.
       */
      setEndpointOverride: (
        matcher: SimulatorOverrideMatcher,
        override: SimulatorOverride
      ) => void
      /** Remove a single override (by matcher), restoring its success scenario. */
      clearEndpointOverride: (matcher: SimulatorOverrideMatcher) => void
      /** Remove every override (reset to the pure success scenario). */
      clearEndpointOverrides: () => void
      /** Snapshot of active overrides, for assertions. */
      listEndpointOverrides: () => ReturnType<typeof listSimulatorOverrides>
      /** Open the agent-tasks panel (right pane) deterministically. */
      openAgentTasks: () => void
      /** Refetch the agent jobs + workflows queries (background — keeps data). */
      refetchAgentTasks: () => Promise<void>
      /**
       * Reset the agent jobs + workflows queries — clears cached data so the
       * next fetch is a *first load*. Use with an active error override to
       * exercise the no-data error state (vs `refetchAgentTasks`, which keeps
       * the last data and models a background-poll failure).
       */
      resetAgentTasks: () => Promise<void>
    }
  }
}

const conversationsQueryKey = () => ["conversations", SIMULATOR_USER_ID]

const restoreSimulatorReaderScroll = (
  snapshot: ReturnType<typeof captureChatScrollState>
) => {
  restoreReaderScrollAfterLayout(snapshot, { frames: 1 })
  requestAnimationFrame(() => restoreReaderScrollAfterLayout(snapshot))
  const start = performance.now()
  const guard = () => {
    restoreReaderScrollAfterLayout(snapshot, { frames: 0 })
    if (performance.now() - start < 1000) {
      requestAnimationFrame(guard)
    }
  }
  requestAnimationFrame(guard)
  window.setTimeout(
    () => restoreReaderScrollAfterLayout(snapshot, { frames: 1 }),
    120
  )
  window.setTimeout(
    () => restoreReaderScrollAfterLayout(snapshot, { frames: 1 }),
    360
  )
}

const preserveSimulatorReaderScroll = async (action: () => Promise<void>) => {
  const snapshot = getChatStreamReaderSnapshot() ?? captureChatScrollState()
  await action()
  restoreSimulatorReaderScroll(snapshot)
}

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
    openFilesSurfacePreservingThread: () => {
      setRightSidebarOpen(false)
      requestFiles()
    },
    openFilesPreview: () => {
      requestArtifactWorkspaceMode("artifacts")
      withScrollPreservationSync(() => setRightSidebarOpen(true))
    },
    invalidateConversations: async () => {
      await preserveSimulatorReaderScroll(async () => {
        await queryClient.invalidateQueries({
          queryKey: conversationsQueryKey(),
        })
      })
    },
    resetConversations: async () => {
      await preserveSimulatorReaderScroll(async () => {
        await queryClient.resetQueries({
          queryKey: conversationsQueryKey(),
        })
      })
    },
    refetchConversations: async () => {
      await queryClient.refetchQueries({
        queryKey: conversationsQueryKey(),
      })
    },
    mutateImageInConversation: async ({ threadId, messageId, newImageUrl }) => {
      const conversations = simulatorConversationsBySession.get(threadId)
      if (!conversations) return

      const message = conversations.find((m) => m.id === messageId)
      if (!message) return

      // Mutate the first image part in the message output
      for (const part of message.output ?? []) {
        if (part.type === "image" && part.content) {
          part.content = newImageUrl
          break
        }
      }

      // Also check input for image parts
      for (const part of message.input ?? []) {
        if (part.type === "image" && part.content) {
          part.content = newImageUrl
          break
        }
      }

      await preserveSimulatorReaderScroll(async () => {
        await queryClient.invalidateQueries({
          queryKey: conversationsQueryKey(),
        })
      })
    },
    setEndpointOverride: (matcher, override) =>
      setSimulatorOverride(matcher, override),
    clearEndpointOverride: (matcher) => clearSimulatorOverride(matcher),
    clearEndpointOverrides: () => clearSimulatorOverrides(),
    listEndpointOverrides: () => listSimulatorOverrides(),
    openAgentTasks: () => {
      setRightPaneTab("agent-tasks")
      setRightSidebarOpen(true)
    },
    refetchAgentTasks: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent-jobs"] }),
        queryClient.invalidateQueries({ queryKey: ["agent-workflows"] }),
      ])
    },
    resetAgentTasks: async () => {
      await Promise.all([
        queryClient.resetQueries({ queryKey: ["agent-jobs"] }),
        queryClient.resetQueries({ queryKey: ["agent-workflows"] }),
      ])
    },
  }
}
