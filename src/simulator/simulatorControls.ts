import type { QueryClient } from "@tanstack/solid-query"
import type { ConnectorTypingAction } from "@/api/connectors"
import { recordConnectorTyping } from "@/lib/connectorTyping"
import { simulatorTypingPingsFor } from "@/simulator/mockChatState"
import { requestArtifactWorkspaceMode } from "@/hooks/useArtifactViewer"
import {
  requestAgentTasks,
  requestFiles,
  requestMainAgent,
  requestNewChat,
  requestSettings,
  setSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import type { useThreads } from "@/hooks/useThreads"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { requestV2FilePreview } from "@/lib/v2FilePreview"
import { connectSimulatorGoogle } from "./mockGoogleState"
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
import { configureSimulatorGitHub } from "./simulatorGitHub"

type ThreadsContext = ReturnType<typeof useThreads>

type SimulatorQueryState = {
  queryKey: readonly unknown[]
  status: string
  fetchStatus: string
  hasData: boolean
  observerCount: number
}

declare global {
  interface Window {
    __dittoSimulator?: {
      openThread: (threadId: string | null) => void
      openMainThread: () => void
      openNewChat: () => void
      openFilesSurface: () => void
      openFilesSurfacePreservingThread: () => void
      openFilesPreview: (artifactId?: string, agentId?: string) => void
      openSettingsTab: (tab: SettingsSurfaceTab) => void
      invalidateConversations: () => Promise<void>
      resetConversations: () => Promise<void>
      refetchConversations: () => Promise<void>
      refetchAdminFeatureFlags: () => Promise<void>
      resetAdminFeatureFlags: () => Promise<void>
      /**
       * Refetch the Settings -> Developer "My apps" list (["adminApps"]) in the
       * background — used by the stability harness to assert the panel keeps
       * scroll, focus, and input drafts across a refetch of its own query.
       */
      refetchDeveloperApps: () => Promise<void>
      /**
       * Refetch the two query-backed Settings -> MCP sections together. This
       * mirrors the cache invalidations triggered by MCP key/server writes and
       * OAuth popup completion.
       */
      refetchMCPSettings: () => Promise<void>
      /** Clear the MCP key query so Setup Instructions exercise a cold load. */
      resetMCPKeys: () => Promise<void>
      /** Clear the MCP server query so the server controls exercise a cold load. */
      resetMCPServers: () => Promise<void>
      refetchAppReview: () => Promise<void>
      refetchFeatures: () => Promise<void>
      /**
       * Push a typing notice into a connector thread, as the realtime socket
       * would. The simulator is offline, so this is the only way to drive the
       * indicator — and the indicator is precisely the thing that is hard to
       * eyeball without a second Telegram account.
       */
      /** Outbound typing pings the composer has sent for one thread. */
      connectorTypingPings: (sessionId: string) => {
        typing: number
        cancel: number
      }
      connectorTyping: (input: {
        sessionId: string
        senderName?: string
        senderId?: string
        action?: ConnectorTypingAction
        expiresInMs?: number
      }) => void
      /**
       * Complete a Google connection the way a finished OAuth round trip
       * would, so the onboarding deck's connected state and completion card
       * are drivable without a real provider.
       */
      connectGoogle: () => Promise<void>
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
      /** Seed GitHub query state for repo-mention interaction scenarios. */
      configureGitHub: (options: {
        connected: boolean
        repos?: Array<{
          id: number
          name: string
          fullName: string
          private: boolean
          description: string
          htmlUrl: string
          cloneUrl: string
          language: string
          defaultBranch: string
        }>
        repoDelayMs?: number
      }) => Promise<void>
      /** Open the agent-tasks panel (right pane) deterministically. */
      openAgentTasks: () => void
      /** Open one exact task in the contextual desktop pane. */
      openAgentTask: (jobId: string) => void
      /** Refetch the agent jobs + workflows queries (background — keeps data). */
      refetchAgentTasks: () => Promise<void>
      /**
       * Reset the agent jobs + workflows queries — clears cached data so the
       * next fetch is a *first load*. Use with an active error override to
       * exercise the no-data error state (vs `refetchAgentTasks`, which keeps
       * the last data and models a background-poll failure).
       */
      resetAgentTasks: () => Promise<void>
      /** Snapshot query cache state for simulator stability diagnostics. */
      queryStates: () => SimulatorQueryState[]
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
      requestMainAgent()
      threads.setActiveThreadId(threadId === "main" ? null : threadId)
    },
    openMainThread: () => {
      requestMainAgent()
      threads.setActiveThreadId(null)
    },
    openNewChat: () => {
      requestNewChat()
      threads.setActiveThreadId(null, { invalidateConversations: false })
    },
    openFilesSurface: () => {
      requestFiles()
      threads.setActiveThreadId(null, { invalidateConversations: false })
    },
    openFilesSurfacePreservingThread: () => {
      requestFiles()
    },
    openFilesPreview: (artifactId, agentId) => {
      // With an id this is the by-id route every chat-feed artifact card,
      // markdown ditto:// link, agent-task output and share notification
      // takes: publish the request and let the Folders surface open it.
      if (artifactId) {
        requestV2FilePreview(artifactId, agentId ?? null)
        return
      }
      requestArtifactWorkspaceMode("artifacts")
      withScrollPreservationSync(() => requestFiles())
    },
    openSettingsTab: (tab) => {
      setSettingsSurfaceTab(tab)
      requestSettings()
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
    refetchAdminFeatureFlags: async () => {
      await queryClient.refetchQueries({ queryKey: ["adminFeatureFlags"] })
    },
    resetAdminFeatureFlags: async () => {
      await queryClient.resetQueries({ queryKey: ["adminFeatureFlags"] })
    },
    refetchDeveloperApps: async () => {
      await queryClient.refetchQueries({ queryKey: ["adminApps"] })
    },
    refetchMCPSettings: async () => {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["mcpKeys"] }),
        queryClient.refetchQueries({ queryKey: ["mcpServers"] }),
      ])
    },
    resetMCPKeys: async () => {
      await queryClient.resetQueries({ queryKey: ["mcpKeys"] })
    },
    resetMCPServers: async () => {
      await queryClient.resetQueries({ queryKey: ["mcpServers"] })
    },
    refetchAppReview: async () => {
      await queryClient.refetchQueries({ queryKey: ["appReview"] })
    },
    refetchFeatures: async () => {
      await queryClient.refetchQueries({ queryKey: ["features"] })
    },
    connectorTypingPings: (sessionId: string) =>
      simulatorTypingPingsFor(sessionId),
    connectorTyping: ({
      sessionId,
      senderName = "Maya Chen",
      senderId = "11",
      action = "typing",
      expiresInMs = 6000,
    }) => {
      recordConnectorTyping([
        { sessionId, senderId, senderName, action, expiresInMs },
      ])
    },
    connectGoogle: async () => {
      connectSimulatorGoogle()
      await queryClient.invalidateQueries({ queryKey: ["google-status"] })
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
    setEndpointOverride: (matcher, override) =>
      setSimulatorOverride(matcher, override),
    clearEndpointOverride: (matcher) => clearSimulatorOverride(matcher),
    clearEndpointOverrides: () => clearSimulatorOverrides(),
    listEndpointOverrides: () => listSimulatorOverrides(),
    configureGitHub: async (options) => {
      configureSimulatorGitHub(options)
      await queryClient.resetQueries({
        queryKey: ["github-status", SIMULATOR_USER_ID],
      })
      await queryClient.resetQueries({
        queryKey: ["github-repos", SIMULATOR_USER_ID],
      })
    },
    openAgentTasks: () => {
      requestAgentTasks()
    },
    openAgentTask: (jobId) => {
      requestAgentTask({
        jobId,
        userId: SIMULATOR_USER_ID,
        kgID: "",
      })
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
    queryStates: () =>
      queryClient
        .getQueryCache()
        .getAll()
        .map((query) => ({
          queryKey: query.queryKey,
          status: query.state.status,
          fetchStatus: query.state.fetchStatus,
          hasData: query.state.data !== undefined,
          observerCount: query.getObserversCount(),
        })),
  }
}
