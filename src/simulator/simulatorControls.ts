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
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import { simulatorConversationsBySession } from "./mockChatState"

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
      withScrollPreservationSync(() => setRightSidebarOpen(true))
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

      await queryClient.invalidateQueries({
        queryKey: conversationsQueryKey(),
      })
    },
  }
}
