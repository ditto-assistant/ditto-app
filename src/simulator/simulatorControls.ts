import type { InfiniteData, QueryClient } from "@tanstack/solid-query"
import {
  ConnectorMessageSchema,
  type ConnectorMessagesPage,
} from "@/api/connectors"
import { mergeConnectorMessagePages } from "@/lib/connectorChat"
import type { OlderGoogleAgent, OlderGoogleUse } from "@/api/googleMove"
import { navigationCommand } from "@/lib/surfaceNavigation"
import {
  setSimulatorOlderGoogleAgents,
  setSimulatorOlderGoogleUses,
} from "./routes/googleMove"
import {
  type RehearsalOutcome,
  setSimulatorRehearsalScript,
  setSimulatorRehearsalUnavailable,
  simulatorRehearsalRequests,
} from "./routes/recipeRehearsals"
import {
  setSimulatorRecommendationsUnavailable,
  simulatorDraftEntries,
  simulatorSeenSuggestions,
} from "./routes/chatToWorkflow"
import { failNextSimulatorScheduleSaves } from "./routes/agentsAutomations"
import {
  failNextSimulatorTermsAccepts,
  simulatorTermsAcceptFailuresLeft,
} from "./mockFetchDittoAPI"
import {
  failNextSimulatorRun,
  setSimulatorFirstRunCheck,
  type SimulatorRunFailure,
} from "./routes/agentsRecipes"
import { setSimulatorDisconnectedApps } from "./simulatorConnectedApps"
import { setSimulatorFlags, simulatorFlagStore } from "./simulatorFlags"
import {
  applySimulatorWorkflow,
  type SimulatorWorkflowApplied,
  type SimulatorWorkflowDefinition,
} from "./workflowApply"
import { bumpSimulatorPairRevision } from "./conversationFeed"
import { chatSidebarListUrl } from "@/api/chatSidebar"
import { patchOnboardingProfile } from "@/api/onboardingProfile"
import type { ConnectorTypingAction } from "@/api/connectors"
import { recordConnectorTyping } from "@/lib/connectorTyping"
import { forgetConnectorScrollAnchors } from "@/components/shell/connectorScrollMemory"
import { cancelDraftWrites, clearAllLocalDrafts } from "@/lib/composerDrafts"
import {
  loadSimulatorGroupMePage,
  seedSimulatorConnectorThread,
  simulatorConnectorReactionsFor,
  simulatorGroupMePageState,
  simulatorTypingPingsFor,
} from "@/simulator/mockChatState"
import { requestArtifactWorkspaceMode } from "@/hooks/useArtifactViewer"
import {
  requestAgentTasks,
  requestCode,
  requestFiles,
  requestFriends,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import type { useThreads } from "@/hooks/useThreads"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { clearCodeTask, selectCodeTask } from "@/components/code/codeModeState"
import { requestFilePreview } from "@/lib/filePreview"
import { changeSimulatorSkillsElsewhere } from "./mockAgentSkills"
import {
  changeSimulatorRecipeElsewhere,
  deleteSimulatorRecipeElsewhere,
} from "./mockRecipes"
import { connectSimulatorGoogle } from "./mockGoogleState"
import { recordSimulatorConnection } from "./routes/onboarding"
import { setSimulatorAppConnectedReplies } from "./scenarios/firstSessionSetup"
import {
  emitSimulatorChatFrame,
  publishConnectorProjectionUpdated,
} from "@/api/chatSocket"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import {
  createSimulatorSession,
  hasSimulatorStoredExchange,
  simulatorConversationsBySession,
} from "./mockChatState"
import type { Memory } from "@/types/memory"
import { getDittoScenarioSim } from "./scenarioSim"
import { persistSocketNotification } from "./scenarios/notifications"
import {
  isWorkflowFromChatScenario,
  WORKFLOW_FROM_CHAT_SESSION_ID,
} from "./scenarios/workflowFromChat"
// Seeds the x-repost-demo connected chats when that scenario is open.
import "./scenarios/xRepostDemo"
// Seeds the oaxaca-trip conversation and its scripted voice line.
import "./scenarios/oaxacaTrip"
import {
  type DictationScript,
  setSimulatorDictationScript,
  simulatorDictationScript,
} from "./simulatorDictation"
import {
  clearSimulatorOverride,
  clearSimulatorOverrides,
  listSimulatorOverrides,
  setSimulatorOverride,
  type SimulatorOverride,
  type SimulatorOverrideMatcher,
  simulatorOverrides,
} from "./simulatorOverrides"
import {
  installSimControl,
  waitForSimulatorIdle,
} from "@heyditto/sim-runtime/control"
import { simulatorInFlightRequests } from "@heyditto/sim-runtime/latency"
import { configureSimulatorGitHub } from "./simulatorGitHub"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { refreshAgentDirectoryHeads } from "@/hooks/useChatAgentDirectory"
import {
  setSimulatorAgentPendingApprovals,
  simulatorSidebarRequests,
} from "./mockChatSidebar"

type ThreadsContext = ReturnType<typeof useThreads>

type SimulatorQueryState = {
  queryKey: readonly unknown[]
  status: string
  fetchStatus: string
  hasData: boolean
  /** Loaded infinite-query rows, without copying their bodies. */
  itemCount?: number
  observerCount: number
  dataUpdatedAt: number
}

type ExpandedEndpointQuery =
  | "endpoints"
  | "companies"
  | "savings"
  | "modelsSeen"
  | "tools"
  | "sessions"
  | "keys"

type AccountQuery = "user" | "aiConsent" | "features"
type FriendsQuery = "friends" | "requests"
type UsageQuery =
  | "providers"
  | "keys"
  | "companies"
  | "credits"
  | "usage"
  | "user"
  | "tiers"
type DittosQuery =
  | "accessible"
  | "companies"
  | "sharing"
  | "friendShares"
  | "sharedWithMe"
  | "subscribers"
  | "subscriptions"
  | "dedicated"
type AgentsQuery =
  | "accounts"
  | "keys"
  | "grants"
  | "chatAgents"
  | "threads"
  | "sessions"
type CompaniesQuery =
  | "companies"
  | "invitations"
  | "joinOptions"
  | "members"
  | "domains"
  | "invites"
  | "mcpRequests"
  | "graphs"
  | "inviteLinks"
  | "metrics"
  | "lifecycle"
  | "user"
  | "entitlements"
type WorkflowsQuery = "automations" | "recipes" | "actions" | "tools"

declare global {
  interface Window {
    __dittoSimulator?: {
      openThread: (threadId: string | null) => void
      /** Leave another page for the chat that is still open, where it was. */
      returnToOpenChat: () => void
      seedNavigationCache: () => void
      openMainThread: () => void
      openNewChat: () => void
      openFilesSurface: () => void
      openMemoriesSurface: () => void
      openFilesSurfacePreservingThread: () => void
      openFriendsSurface: () => void
      openFilesPreview: (artifactId?: string, agentId?: string) => void
      openSettingsTab: (tab: SettingsSurfaceTab) => void
      invalidateConversations: () => Promise<void>
      resetConversations: () => Promise<void>
      refetchConversations: () => Promise<void>
      hasStoredExchange: (prompt: string, reply: string) => boolean
      refetchAdminFeatureFlags: () => Promise<void>
      resetAdminFeatureFlags: () => Promise<void>
      /**
       * Refetch the Settings -> Developer "My apps" list (["adminApps"]) in the
       * background — used by the stability harness to assert the panel keeps
       * scroll, focus, and input drafts across a refetch of its own query.
       */
      refetchDeveloperApps: () => Promise<void>
      refreshConnectorProjection: () => void
      /** Refetch both query-backed Settings -> Account data sources. */
      refetchAccount: () => Promise<void>
      /**
       * Clear one Settings -> Account query and replay its cached response
       * after a bounded delay, producing a deterministic pending -> success.
       */
      resetAccountQuery: (
        query: AccountQuery,
        delayMs?: number
      ) => Promise<void>
      /** Refetch both Settings -> Friends list sources. */
      refetchFriends: () => Promise<void>
      /** Clear and replay one Friends list source after a bounded delay. */
      resetFriendsQuery: (
        query: FriendsQuery,
        delayMs?: number
      ) => Promise<void>
      /** Refetch one Friends source with one bounded HTTP failure. */
      failFriendsRefetch: (query: FriendsQuery) => Promise<void>
      /** Clear and replay one query observed by Settings -> Usage. */
      resetUsageQuery: (
        query: UsageQuery,
        companyId?: string,
        delayMs?: number
      ) => Promise<void>
      /** Refetch all currently mounted Usage queries without clearing data. */
      refetchUsage: () => Promise<void>
      /**
       * Clear one query that an expanded inference-endpoint card owns. This is
       * intentionally a fixed set rather than a general cache-mutation API so
       * stability scenarios can reproduce each real reset path independently.
       */
      resetExpandedEndpointQuery: (
        endpointId: string,
        query: ExpandedEndpointQuery,
        delayMs?: number
      ) => Promise<void>
      resetEndpointTraces: (
        sessionId: string,
        delayMs?: number
      ) => Promise<void>
      /** Clear both Settings -> Models catalog sources while it is mounted. */
      resetModels: () => Promise<void>
      /** Refetch the current Models catalog without clearing retained rows. */
      refetchModels: () => Promise<void>
      /** Clear and replay the Voice catalog after a bounded delay. */
      resetVoices: (delayMs?: number) => Promise<void>
      resetHippiusStorage: (delayMs?: number) => Promise<void>
      /** Refetch the Voice catalog without clearing its cached result. */
      refetchVoices: () => Promise<void>
      /** Clear and replay one mounted Settings -> Dittos source. */
      resetDittosQuery: (query: DittosQuery, delayMs?: number) => Promise<void>
      selectDittosGraph: (alias: string) => void
      resetAgentsQuery: (
        query: AgentsQuery,
        agentId?: string,
        delayMs?: number
      ) => Promise<void>
      /** Clear and replay the mounted Settings -> Archived sessions query. */
      resetArchivedQuery: (delayMs?: number) => Promise<void>
      resetCompaniesQuery: (
        query: CompaniesQuery,
        companyId?: string,
        delayMs?: number
      ) => Promise<void>
      /** Clear and replay one mounted Settings -> Workflows query. */
      resetWorkflowsQuery: (
        query: WorkflowsQuery,
        delayMs?: number
      ) => Promise<void>
      /** Clear and replay the active Settings -> Apps Composio catalog page. */
      resetAppsCatalog: (delayMs?: number) => Promise<void>
      /**
       * Refetch the two query-backed Settings -> MCP sections together. This
       * mirrors the cache invalidations triggered by MCP key/server writes and
       * OAuth popup completion.
       */
      refetchMCPSettings: () => Promise<void>
      /** Clear the MCP key query so Setup instructions exercise a cold load. */
      resetMCPKeys: () => Promise<void>
      /** Clear the MCP server query so the server controls exercise a cold load. */
      resetMCPServers: () => Promise<void>
      resetMCPQuery: (
        source: "keys" | "servers" | "tools",
        delayMs?: number
      ) => Promise<void>
      refetchAppReview: () => Promise<void>
      refetchFeatures: () => Promise<void>
      /**
       * Record conversational-onboarding steps on the simulated account's
       * setup record, as a step's own card will (DITTO-2676), and reload the
       * record, so later stages (and the chrome they reveal) can be walked
       * before the slice that writes each step has landed.
       */
      setOnboardingSteps: (
        steps: Record<string, "completed" | "skipped">
      ) => Promise<void>
      /**
       * Push a typing notice into a connector thread, as the realtime socket
       * would. The simulator is offline, so this is the only way to drive the
       * indicator — and the indicator is precisely the thing that is hard to
       * eyeball without a second Telegram account.
       */
      /**
       * Replace one connector thread with `count` deterministic synthetic
       * messages. The shipped fixture is small so it stays readable; a real
       * group is not, and transcript size is what the surface's per-keystroke
       * and per-update costs scale with. Returns the new row count.
       */
      seedConnectorThread: (sessionId: string, count: number) => Promise<number>
      /**
       * Clear one connector thread's message query and let it repopulate.
       *
       * This is the CACHE RESET path, distinct from a remount and from a page
       * reload: for a moment the transcript is empty, the scroller's content
       * height collapses, and the browser clamps scrollTop to 0. What the
       * reader's position does across that window is exactly what the
       * connected-chat scroll scenarios measure.
       */
      resetConnectorMessages: (sessionId: string) => Promise<void>
      /**
       * Marks one connector transcript stale and refetches it in the background
       * — the idle poll / realtime-invalidation path, NOT a reset: existing rows
       * stay on screen while the request is in flight.
       */
      refetchConnectorMessages: (sessionId: string) => Promise<void>
      /** GroupMe fixture's durable rows arriving before its HTTP reply. */
      publishGroupMeOlderPage: () => void
      /**
       * Forget every mirrored composer draft AND every remembered reading
       * position.
       *
       * Both are durable now, and the harnesses share one browser profile
       * across scenarios — so a scenario that types into a composer leaves
       * text behind, and one that scrolls up leaves an anchor that the next
       * scenario's surface restores mid-assertion. This is the reset hook for
       * that, not a product affordance.
       */
      clearComposerDrafts: () => void
      /** Outbound typing pings the composer has sent for one thread. */
      connectorTypingPings: (sessionId: string) => {
        typing: number
        cancel: number
      }
      /**
       * Reaction calls one thread has received, and the last emoji sent.
       *
       * The simulator answers a reaction before it becomes a network request,
       * so a harness cannot tell one reaction from two by watching traffic —
       * and "a double tap must not send two reactions" needs exactly that
       * distinction.
       */
      connectorReactionCalls: (sessionId: string) => {
        calls: number
        lastEmoji: string
        emojis: string[]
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
       * Record Composio apps as connected, as finished hosted sign-ins would,
       * and refetch the apps catalog. The hosted flow cannot run here, so a
       * multi-app run (Google Workspace) is completed this way in recordings.
       */
      connectComposioApps: (slugs: string[]) => Promise<void>
      /**
       * Turn Ditto's reply to a new connection (the first-session Gmail
       * pass) off or back on for this tab.
       */
      setAppConnectedReplies: (enabled: boolean) => void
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
        /** Clear (false) or force (true) the seeded re-auth state. */
        reauthorizationRequired?: boolean
        /** Ditto Code app installed; null = backend without the endpoint. */
        installed?: boolean | null
      }) => Promise<void>
      /** Open the agent-tasks panel (right pane) deterministically. */
      openAgentTasks: () => void
      /** Open Ditto Code mode (`/code`); a jobId opens that task in it. */
      openCode: (jobId?: string) => void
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
      /**
       * DITTO-2802: move a saved pair's content revision on, as a Router turn
       * growing in place does, so lazy reads at the old revision answer 409.
       * Returns the new revision.
       */
      bumpPairRevision: (pairId: string) => string
      sidebarRequests: typeof simulatorSidebarRequests
      activeChat: () => {
        threadId: string | null
        agentId: string | undefined
      }
      /** Exercise a real no-data reset of the currently mounted directory or agent lane. */
      resetChatSidebarLane: (
        lane: "directory" | "agent",
        agentId?: string,
        delayMs?: number
      ) => Promise<void>
      refetchChatSidebar: () => Promise<void>
      /**
       * Park (count > 0) or settle (0) tool calls for one agent, then refresh
       * the agent pane, to exercise its "needs you" row (DITTO-1900).
       */
      setAgentPendingApprovals: (
        agentId: string,
        count: number
      ) => Promise<void>
      /**
       * Inject a server frame into the stub chat socket (e.g. a
       * `compaction.status` with status pending/running/completed) so the
       * realtime handlers run without a backend. Returns false when no stub
       * client is connected yet.
       */
      emitChatFrame: (frame: Record<string, unknown>) => boolean
      /**
       * Script the composer's voice capture (see simulatorDictation.ts): the
       * live transcript reveals `text` word by word, and with `audioURL` the
       * microphone plays that recording. `null` restores the default.
       */
      setDictationScript: (script: DictationScript | null) => void
      /** The current dictation script, or null. */
      dictationScript: () => DictationScript | null
      /**
       * Create a chat whose history is exactly `items`, served as the
       * conversations endpoint's raw JSON (so the app's own schema parses
       * it, malformed rows included). Returns the new thread id; open it with
       * `openThread`. Used by the feed render-coverage fixtures.
       */
      seedFeedFixture: (title: string, items: unknown[]) => string
      /** Put raw `items` at the newest end of a seeded thread's history. */
      appendFeedFixture: (threadId: string, items: unknown[]) => void
      /**
       * Run a named action of the in-page scenario engine (`?simWs=1`), e.g.
       * `routerTurn` to stream a Ditto Router turn on a code task's thread.
       */
      runScenarioAction: (
        name: string,
        args?: Record<string, unknown>
      ) => Promise<unknown>
      /**
       * How the next tries of a workflow go, cycling: "repair" (falls short,
       * a fix comes back on offer), "passed", "failed", "nofix" (falls short,
       * no fix), "stuck" (never settles: Cancel, the timeout), "limit" (429
       * workflow_rehearsal_daily_limit), "busy" (429 workflow_rehearsal_busy);
       * and whether trying is switched off (the backend's 404
       * workflow_rehearsal_unavailable).
       */
      setRehearsalScript: (outcomes: RehearsalOutcome[]) => void
      setRehearsalUnavailable: (off: boolean) => void
      /** Which workflows still use an older Google connection (Settings > Apps > Google). */
      setOlderGoogleUses: (uses: OlderGoogleUse[]) => void
      setOlderGoogleAgents: (agents: OlderGoogleAgent[]) => void
      /** Suggested workflows switched off (404 workflow_recommendations_unavailable). */
      setRecommendationsUnavailable: (off: boolean) => void
      /**
       * Turn feature flags off or back on for this tab (GET /api/v5/features),
       * e.g. `{ workflow_from_chat: false }`: no "Save as workflow", and
       * trying answers 404. Resolves once the app has re-read its flags. The
       * choice survives a reload (sessionStorage), for cold-start checks.
       */
      setFlags: (flags: Record<string, boolean>) => Promise<void>
      /** Play these apps ("slack", "github") as not connected. */
      setDisconnectedApps: (apps: string[]) => Promise<void>
      /** Save a workflow as another tab would: this page isn't told. */
      changeWorkflowElsewhere: (
        id: string,
        change: { name?: string; description?: string; goals?: string[] }
      ) => void
      /** Delete a workflow as another tab would: this page isn't told. */
      deleteWorkflowElsewhere: (id: string) => void
      /** Save an agent's skills as another tab would: this page isn't told. */
      changeSkillsElsewhere: typeof changeSimulatorSkillsElsewhere
      /** Make the next `count` schedule saves fail (the workflow is created). */
      failNextScheduleSave: (count?: number) => void
      /** Make the next `count` Terms acceptances fail, for the consent error. */
      failNextTermsAccept: (count?: number) => void
      /** How many of those failures are still to come. */
      termsAcceptFailuresLeft: () => number
      /** The first-run check a chat workflow's first run gets (null: none). */
      setFirstRunCheck: (
        check: {
          verdict: "passed" | "partial" | "failed"
          summary: string
        } | null
      ) => void
      /**
       * Make the next workflow run started fail at its first AI step:
       * "output_format" with the backend's code and plain reason, "error"
       * with a technical error alone. null clears it.
       */
      failNextRun: (kind?: SimulatorRunFailure | null) => void
      /** apply_workflow (workflows as code), matched by slug; see workflowApply.ts. */
      applyWorkflow: (
        definition: SimulatorWorkflowDefinition
      ) => Promise<SimulatorWorkflowApplied>
      /** What the app sent, for assertions: tries, draft entries, seen chips. */
      workflowRequestLog: () => {
        tries: readonly Record<string, unknown>[]
        draftEntries: readonly string[]
        seenSuggestions: readonly string[]
      }
    }
  }
}

const conversationsQueryKey = () => ["conversations", SIMULATOR_USER_ID]

/** The bounded recent sidebar lane: ["sessions", kgID, uid, "recent", ""]. */
export const isRecentSidebarQueryKey = (key: readonly unknown[]): boolean =>
  key.length === 5 &&
  key[0] === "sessions" &&
  key[2] === SIMULATOR_USER_ID &&
  key[3] === "recent" &&
  key[4] === ""

/**
 * First page of the recent lane only. The pinned (`pinnedLimit=10`), search
 * (`q=`), counts and unread requests share the chat-sidebar base path and must
 * keep their own responses during a reset.
 */
export const RECENT_CHAT_SIDEBAR_FIRST_PAGE =
  /^\/api\/v3\/users\/[^/]+\/chat-sidebar\?status=active(?:&kg=[^&]*)?&limit=\d+&pinnedLimit=1$/

/** The Settings picker searches independently of the global recent lane. */
export const isPickerSearchQueryKey = (key: readonly unknown[]): boolean =>
  key.length === 5 &&
  key[0] === "sessions" &&
  key[2] === SIMULATOR_USER_ID &&
  key[3] === "search" &&
  typeof key[1] === "string" &&
  typeof key[4] === "string"

export function pickerSearchFirstPageMatcher(key: readonly unknown[]): RegExp {
  if (!isPickerSearchQueryKey(key)) throw new Error("Not a picker search key")
  const path = chatSidebarListUrl(SIMULATOR_USER_ID, {
    kgID: key[1] as string,
    q: key[4] as string,
    limit: 50,
    pinnedLimit: 10,
  })
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)
}

export function installSimulatorControls(
  threads: ThreadsContext,
  queryClient: QueryClient
) {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return

  const dittoControls: NonNullable<Window["__dittoSimulator"]> = {
    hasStoredExchange: hasSimulatorStoredExchange,
    openThread: navigationCommand((threadId: string | null) => {
      clearPendingAgentThread()
      requestMainAgent()
      threads.setActiveThreadId(threadId === "main" ? null : threadId)
    }),
    returnToOpenChat: navigationCommand(requestMainAgent),
    // A large restored account can force a Date-aware cache write during
    // an otherwise local navigation. Keep this fixture out of normal boot.
    seedNavigationCache: () => {
      queryClient.setQueryData(
        ["simulator-navigation-cache"],
        Array.from({ length: 24000 }, (_, id) => ({
          id,
          created: new Date(1700000000000 + id),
          text: "A representative cached record for navigation testing",
        }))
      )
    },
    openMainThread: navigationCommand(() => {
      clearPendingAgentThread()
      requestMainAgent()
      threads.setActiveThreadId(null)
    }),
    openNewChat: navigationCommand(() => {
      clearPendingAgentThread()
      requestNewChat()
      threads.setActiveThreadId(null, { invalidateConversations: false })
    }),
    openFilesSurface: () => {
      requestFiles()
      threads.setActiveThreadId(null, { invalidateConversations: false })
    },
    openMemoriesSurface: () => {
      requestMemories()
    },
    openFriendsSurface: () => {
      requestFriends()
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
        requestFilePreview(artifactId, agentId ?? null)
        return
      }
      requestArtifactWorkspaceMode("artifacts")
      requestFiles()
    },
    openSettingsTab: (tab) => {
      requestSettings(tab)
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
    sidebarRequests: simulatorSidebarRequests,
    activeChat: () => ({
      threadId: threads.activeThreadId(),
      agentId: threads
        .sessions()
        .find((session) => session.id === (threads.activeThreadId() ?? "main"))
        ?.agentId,
    }),
    refetchChatSidebar: async () => {
      await queryClient.refetchQueries({
        queryKey: ["sessions"],
        type: "active",
      })
    },
    setAgentPendingApprovals: async (agentId, count) => {
      setSimulatorAgentPendingApprovals(agentId, count)
      await refreshAgentDirectoryHeads(queryClient)
    },
    resetChatSidebarLane: async (lane, agentId = "", delayMs = 600) => {
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            candidate.queryKey[0] === "sessions" &&
            candidate.getObserversCount() > 0 &&
            (lane === "directory"
              ? candidate.queryKey.includes("agent-directory")
              : candidate.queryKey.includes(`agent:${agentId}`))
        )
      const cached = query?.state.data as { pages?: unknown[] } | undefined
      if (!query || cached?.pages?.[0] === undefined)
        throw new Error(`Cannot reset cold ${lane} chat sidebar lane`)
      const matcher =
        lane === "directory"
          ? /\/chat-sidebar\?[^#]*\bview=agents(?:&|$)/
          : new RegExp(
              `/chat-sidebar\\?[^#]*\\bagentId=${encodeURIComponent(agentId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:&|$)`
            )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body: structuredClone(cached.pages[0]),
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
      if (query.state.status !== "success")
        throw new Error(`${lane} chat sidebar did not finish its reset`)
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
    refreshConnectorProjection: () => publishConnectorProjectionUpdated(),
    refetchAccount: async () => {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["user", SIMULATOR_USER_ID] }),
        queryClient.refetchQueries({ queryKey: ["aiDataConsent"] }),
      ])
    },
    resetAccountQuery: async (source, delayMs = 0) => {
      const targetKey =
        source === "user"
          ? ["user", SIMULATOR_USER_ID]
          : source === "features"
            ? ["features", SIMULATOR_USER_ID]
            : ["aiDataConsent"]
      const path =
        source === "user"
          ? `/api/v2/users/${encodeURIComponent(SIMULATOR_USER_ID)}`
          : source === "features"
            ? "/api/v5/features"
            : "/api/v5/user-acknowledgements"
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find((candidate) => {
          const key = Array.isArray(candidate.queryKey)
            ? candidate.queryKey
            : [candidate.queryKey]
          return targetKey.every((part, index) => key[index] === part)
        })
      const body =
        query?.state.data === undefined
          ? undefined
          : structuredClone(query.state.data)
      if (!query || body === undefined) {
        throw new Error(`Cannot reset cold Account query: ${source}`)
      }
      const wireBody =
        source !== "aiConsent"
          ? body
          : {
              acknowledgements: (
                body as {
                  accepted: boolean
                  version: string | null
                  acceptedAt: string | null
                }
              ).accepted
                ? [
                    {
                      acknowledgementKey: `ai-data-sharing-consent:${(body as { version: string }).version}`,
                      metadata: {
                        version: (body as { version: string }).version,
                        acceptedAt: (body as { acceptedAt: string | null })
                          .acceptedAt,
                      },
                      updatedAt: (body as { acceptedAt: string | null })
                        .acceptedAt,
                    },
                  ]
                : [],
            }
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body: wireBody,
        delayMs,
      })
      try {
        await queryClient.resetQueries({ queryKey: query.queryKey })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    refetchFriends: async () => {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["friends"] }),
        queryClient.refetchQueries({ queryKey: ["friend-requests"] }),
      ])
    },
    resetFriendsQuery: async (source, delayMs = 0) => {
      const targetKey = source === "friends" ? ["friends"] : ["friend-requests"]
      const path =
        source === "friends"
          ? `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/friends`
          : `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/friends/requests?direction=all`
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find((candidate) => {
          const key = Array.isArray(candidate.queryKey)
            ? candidate.queryKey
            : [candidate.queryKey]
          return targetKey.every((part, index) => key[index] === part)
        })
      const body =
        query?.state.data === undefined
          ? undefined
          : structuredClone(query.state.data)
      if (!query || body === undefined) {
        throw new Error(`Cannot reset cold Friends query: ${source}`)
      }
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({ queryKey: query.queryKey })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    failFriendsRefetch: async (source) => {
      const targetKey = source === "friends" ? ["friends"] : ["friend-requests"]
      const path =
        source === "friends"
          ? `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/friends`
          : `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/friends/requests?direction=all`
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 503,
        body: { error: "simulated Friends background failure" },
      })
      try {
        await queryClient.refetchQueries({ queryKey: targetKey })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    resetUsageQuery: async (source, companyId = "", delayMs = 0) => {
      const [targetKey, path] =
        source === "providers"
          ? [["keyStorageProviders"], "/api/v5/key-storage/providers"]
          : source === "keys"
            ? [["keyStorage"], "/api/v5/key-storage"]
            : source === "companies"
              ? [["companies"], "/api/v5/companies"]
              : source === "credits"
                ? [
                    ["companyCredits", companyId],
                    `/api/v5/companies/${encodeURIComponent(companyId)}/credits`,
                  ]
                : source === "usage"
                  ? [
                      ["companyUsage", companyId, "leg"],
                      `/api/v5/companies/${encodeURIComponent(companyId)}/usage?groupBy=leg`,
                    ]
                  : source === "user"
                    ? [
                        ["user", SIMULATOR_USER_ID],
                        `/api/v2/users/${encodeURIComponent(SIMULATOR_USER_ID)}`,
                      ]
                    : [["subscriptionTiers"], "/api/v2/subscriptions"]
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find((candidate) =>
          targetKey.every((part, index) => candidate.queryKey[index] === part)
        )
      const body =
        query?.state.data === undefined
          ? undefined
          : structuredClone(query.state.data)
      if (!query || body === undefined) {
        throw new Error(`Cannot reset cold Usage query: ${source}`)
      }
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({ queryKey: query.queryKey })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    refetchUsage: async () => {
      const prefixes = new Set([
        "billingResources",
        "keyStorageProviders",
        "keyStorage",
        "companies",
        "companyCredits",
        "companyUsage",
        "user",
        "subscriptionTiers",
        "billingResources",
      ])
      await Promise.all(
        queryClient
          .getQueryCache()
          .getAll()
          .filter(
            (query) =>
              prefixes.has(String(query.queryKey[0])) &&
              (query.getObserversCount() > 0 ||
                query.queryKey[0] === "billingResources")
          )
          .map((query) =>
            queryClient.refetchQueries({
              queryKey: query.queryKey,
              exact: true,
              type: "all",
            })
          )
      )
    },
    resetExpandedEndpointQuery: async (endpointId, source, delayMs = 0) => {
      const [targetKey, path] =
        source === "endpoints"
          ? [["inferenceEndpoints"], "/api/v5/inference/endpoints"]
          : source === "companies"
            ? [["companies"], "/api/v5/companies"]
            : source === "savings"
              ? [
                  ["inferenceSavings", endpointId],
                  `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/savings`,
                ]
              : source === "modelsSeen"
                ? [
                    ["inferenceModelsSeen", endpointId],
                    `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/models-seen`,
                  ]
                : source === "tools"
                  ? [["inferenceTools"], "/api/v5/inference/tools"]
                  : source === "sessions"
                    ? [
                        ["inferenceSessions", endpointId],
                        `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/sessions`,
                      ]
                    : [
                        ["inferenceEndpointKeys", endpointId],
                        `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/keys`,
                      ]
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find((candidate) => {
          const key = Array.isArray(candidate.queryKey)
            ? candidate.queryKey
            : [candidate.queryKey]
          return targetKey.every((part, index) => key[index] === part)
        })
      // resetQueries clears/mutates query state synchronously. Preserve a
      // detached success payload for the delayed wire response.
      const body =
        query?.state.data === undefined
          ? undefined
          : structuredClone(query.state.data)
      if (!query || body === undefined) {
        throw new Error(`Cannot reset cold expanded endpoint query: ${source}`)
      }
      const wireBody =
        source === "endpoints"
          ? {
              ...(body as { endpoints: Array<Record<string, unknown>> }),
              endpoints: (
                body as { endpoints: Array<Record<string, unknown>> }
              ).endpoints.map((endpoint) => ({
                ...endpoint,
                aliases:
                  endpoint.aliases instanceof Map
                    ? Object.fromEntries(endpoint.aliases)
                    : endpoint.aliases,
                modelRoutes:
                  endpoint.modelRoutes instanceof Map
                    ? Object.fromEntries(endpoint.modelRoutes)
                    : endpoint.modelRoutes,
                kindRoutes:
                  endpoint.kindRoutes instanceof Map
                    ? Object.fromEntries(endpoint.kindRoutes)
                    : endpoint.kindRoutes,
              })),
            }
          : body
      // The endpoint-list prefix also contains each endpoint's child routes.
      // Match this exact wire path so replaying the list cannot corrupt a
      // concurrent keys/savings/models request with the wrong response shape.
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body: wireBody,
        delayMs,
      })
      try {
        await queryClient.resetQueries({ queryKey: query.queryKey })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    resetEndpointTraces: async (sessionId, delayMs = 0) => {
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            Array.isArray(candidate.queryKey) &&
            candidate.queryKey[0] === "inferenceTraces" &&
            candidate.queryKey[1] === sessionId
        )
      const body =
        query?.state.data === undefined
          ? undefined
          : structuredClone(query.state.data)
      if (!query || body === undefined)
        throw new Error("Cannot reset cold inference traces")
      const matcher = new RegExp(
        `^/api/v5/inference/sessions/${sessionId}/traces$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({ queryKey: query.queryKey })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    resetModels: async () => {
      await Promise.all([
        // Settings paints the fast prompt catalog as a fallback while the
        // OpenRouter catalog is cold, then replaces it with this active list.
        queryClient.resetQueries({ queryKey: ["modelsV5"] }),
        queryClient.resetQueries({ queryKey: ["openRouterModels"] }),
      ])
    },
    refetchModels: async () => {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["modelsV5"] }),
        queryClient.refetchQueries({ queryKey: ["openRouterModels"] }),
      ])
    },
    resetVoices: async (delayMs = 0) => {
      const query = queryClient
        .getQueryCache()
        .find({ queryKey: ["voices"], exact: true })
      const body = query?.state.data && structuredClone(query.state.data)
      if (!body) throw new Error("Cannot reset cold Voice query")
      setSimulatorOverride(/^\/api\/v3\/voices$/, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({ queryKey: ["voices"], exact: true })
      } finally {
        clearSimulatorOverride(/^\/api\/v3\/voices$/)
      }
    },
    resetHippiusStorage: async (delayMs = 0) => {
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find((candidate) => String(candidate.queryKey[0]) === "hippiusStorage")
      const body =
        query?.state.data === undefined
          ? undefined
          : structuredClone(query.state.data)
      if (!query || body === undefined)
        throw new Error("Cannot reset cold Hippius Storage query")
      const matcher = new RegExp(
        `^/api/v2/users/${SIMULATOR_USER_ID}/storage/hippius$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({ queryKey: query.queryKey })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    refetchVoices: async () => {
      await queryClient.refetchQueries({ queryKey: ["voices"], exact: true })
    },
    resetDittosQuery: async (source, delayMs = 0) => {
      const [prefix, path] =
        source === "accessible"
          ? ["accessibleKnowledgeGraphs", "/api/v5/knowledge-graphs"]
          : source === "companies"
            ? ["companies", "/api/v5/companies"]
            : source === "sharing"
              ? [
                  "knowledge-graph-sharing-settings",
                  `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/kg/sharing-settings`,
                ]
              : source === "friendShares"
                ? [
                    "knowledge-graph-friend-shares",
                    `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/kg/friend-shares`,
                  ]
                : source === "sharedWithMe"
                  ? [
                      "knowledge-graph-shares-to-me",
                      `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/kg/shared-with-me`,
                    ]
                  : source === "subscribers"
                    ? [
                        "knowledge-graph-subscribers",
                        `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/kg/subscribers`,
                      ]
                    : source === "dedicated"
                      ? ["dedicatedGraphs", "/api/v5/graphs"]
                      : [
                          "knowledge-graph-subscriptions",
                          `/api/v4/users/${encodeURIComponent(SIMULATOR_USER_ID)}/kg/subscriptions`,
                        ]
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            candidate.queryKey[0] === prefix &&
            candidate.getObserversCount() > 0
        )
      const body = query?.state.data && structuredClone(query.state.data)
      if (!query || body === undefined)
        throw new Error(`Cannot reset cold Dittos query: ${source}`)
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    selectDittosGraph: (alias) => setActiveGraphAlias(alias),
    resetAgentsQuery: async (
      source,
      agentId = "sim-account-1",
      delayMs = 0
    ) => {
      const [prefix, path] =
        source === "accounts"
          ? ["agentAccounts", "/api/v5/agents"]
          : source === "keys"
            ? ["mcpKeys", "/api/v2/mcp/keys"]
            : source === "grants"
              ? ["oauthGrants", "/api/v2/oauth/grants"]
              : source === "chatAgents"
                ? ["chatAgents", "/api/v5/chat-agents"]
                : source === "threads"
                  ? [
                      "agentThreads",
                      `/api/v5/agents/${encodeURIComponent(agentId)}/threads`,
                    ]
                  : ["sessions", ""]
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            candidate.queryKey[0] === prefix &&
            (source !== "sessions" ||
              (isPickerSearchQueryKey(candidate.queryKey) &&
                candidate.isActive())) &&
            (source !== "threads" || candidate.queryKey.includes(agentId)) &&
            candidate.getObserversCount() > 0
        )
      const cached = query?.state.data && structuredClone(query.state.data)
      const body =
        source === "sessions" && cached
          ? (cached as { pages?: unknown[] }).pages?.[0]
          : cached
      if (!query || body === undefined)
        throw new Error(`Cannot reset cold Agents query: ${source}`)
      const matcher =
        source === "sessions"
          ? pickerSearchFirstPageMatcher(query.queryKey)
          : new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)
      const settledAt = query.state.dataUpdatedAt
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
      // A harness check is only meaningful if the reset actually cleared and
      // refetched the mounted picker lane through the overridden route.
      if (
        source === "sessions" &&
        (query.state.status !== "success" ||
          query.state.dataUpdatedAt <= settledAt)
      )
        throw new Error("Sessions reset did not refetch the picker search lane")
    },
    resetArchivedQuery: async (delayMs = 0) => {
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            candidate.queryKey[0] === "sessions" &&
            candidate.queryKey[1] === "archived" &&
            candidate.getObserversCount() > 0
        )
      const body = query?.state.data && structuredClone(query.state.data)
      if (!query || body === undefined)
        throw new Error("Cannot reset cold Archived query")
      const matcher =
        /^\/api\/v3\/users\/[^/]+\/sessions\?status=archived(?:&.*)?$/
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    resetCompaniesQuery: async (
      source,
      companyId = "sim-company",
      delayMs = 0
    ) => {
      const [prefix, path] =
        source === "companies"
          ? ["companies", "/api/v5/companies"]
          : source === "invitations"
            ? ["companyInvitations", "/api/v5/company-invitations"]
            : source === "joinOptions"
              ? ["companyJoinOptions", "/api/v5/company-join-options"]
              : source === "members"
                ? ["companyMembers", `/api/v5/companies/${companyId}/members`]
                : source === "domains"
                  ? ["companyDomains", `/api/v5/companies/${companyId}/domains`]
                  : source === "invites"
                    ? [
                        "companyInvites",
                        `/api/v5/companies/${companyId}/invites`,
                      ]
                    : source === "mcpRequests"
                      ? [
                          "companyMCPConnectionRequests",
                          `/api/v5/companies/${companyId}/mcp-connection-requests`,
                        ]
                      : source === "graphs"
                        ? [
                            "companyGraphs",
                            `/api/v5/companies/${companyId}/graphs`,
                          ]
                        : source === "inviteLinks"
                          ? [
                              "companyInviteLinks",
                              `/api/v5/companies/${companyId}/invite-links`,
                            ]
                          : source === "metrics"
                            ? [
                                "companyMetrics",
                                `/api/v5/companies/${companyId}/metrics/subscribers`,
                              ]
                            : source === "lifecycle"
                              ? [
                                  "companyLifecycle",
                                  `/api/v5/companies/${companyId}/lifecycle`,
                                ]
                              : source === "user"
                                ? ["user", `/api/v2/users/${SIMULATOR_USER_ID}`]
                                : ["entitlements", "/api/v5/entitlements"]
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            candidate.queryKey[0] === prefix &&
            (source === "companies" ||
              source === "invitations" ||
              source === "joinOptions" ||
              source === "user" ||
              source === "entitlements" ||
              candidate.queryKey[1] === companyId) &&
            candidate.getObserversCount() > 0
        )
      const body = query?.state.data && structuredClone(query.state.data)
      if (!query || body === undefined)
        throw new Error(`Cannot reset cold Companies query: ${source}`)
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    resetWorkflowsQuery: async (source, delayMs = 0) => {
      const [prefix, path] =
        source === "automations"
          ? ["automations", `/api/v2/users/${SIMULATOR_USER_ID}/automations`]
          : source === "recipes"
            ? ["recipes", `/api/v2/users/${SIMULATOR_USER_ID}/recipes`]
            : source === "actions"
              ? [
                  "recipe-pending-actions",
                  `/api/v2/users/${SIMULATOR_USER_ID}/recipe-actions?kg=`,
                ]
              : [
                  "automation-tools",
                  `/api/v2/users/${SIMULATOR_USER_ID}/automation-tools`,
                ]
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            candidate.queryKey[0] === prefix &&
            candidate.getObserversCount() > 0
        )
      const body = query?.state.data && structuredClone(query.state.data)
      if (!query || body === undefined)
        throw new Error(`Cannot reset cold Workflows query: ${source}`)
      const matcher = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
      )
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    resetAppsCatalog: async (delayMs = 0) => {
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find(
          (candidate) =>
            candidate.queryKey[0] === "composio-apps" &&
            candidate.getObserversCount() > 0
        )
      const data = query?.state.data as
        | { pages?: unknown[]; pageParams?: unknown[] }
        | undefined
      const body = data?.pages?.[0] && structuredClone(data.pages[0])
      if (!query || body === undefined)
        throw new Error("Cannot reset cold Apps catalog query")
      const matcher = /^\/api\/v2\/users\/[^/]+\/composio\/apps(?:\?.*)?$/
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body,
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
    },
    refetchMCPSettings: async () => {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["mcpKeys"] }),
        queryClient.refetchQueries({ queryKey: ["mcpServers"] }),
      ])
    },
    resetMCPQuery: async (source, delayMs = 0) => {
      const prefix =
        source === "keys"
          ? "mcpKeys"
          : source === "servers"
            ? "mcpServers"
            : "mcpServerTools"
      const query = queryClient
        .getQueryCache()
        .getAll()
        .find((q) => q.queryKey[0] === prefix && q.getObserversCount() > 0)
      if (!query || query.state.data === undefined)
        throw new Error(`Cannot reset cold ${prefix}`)
      const path =
        source === "keys"
          ? "/api/v2/mcp/keys"
          : source === "servers"
            ? "/api/v2/mcp/servers"
            : `/api/v2/mcp/servers/${query.queryKey[1]}/tools`
      const matcher = new RegExp(`^${path}$`)
      setSimulatorOverride(matcher, {
        method: "GET",
        status: 200,
        body: structuredClone(query.state.data),
        delayMs,
      })
      try {
        await queryClient.resetQueries({
          queryKey: query.queryKey,
          exact: true,
        })
      } finally {
        clearSimulatorOverride(matcher)
      }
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
    setOnboardingSteps: async (steps) => {
      await patchOnboardingProfile({ steps })
      await queryClient.refetchQueries({ queryKey: ["onboarding-profile"] })
    },
    refetchFeatures: async () => {
      await queryClient.refetchQueries({ queryKey: ["features"] })
    },
    seedConnectorThread: async (sessionId: string, count: number) => {
      const seeded = seedSimulatorConnectorThread(sessionId, count)
      await queryClient.invalidateQueries({
        queryKey: ["connector-messages", SIMULATOR_USER_ID, sessionId],
      })
      return seeded
    },
    clearComposerDrafts: () => {
      cancelDraftWrites()
      clearAllLocalDrafts()
      forgetConnectorScrollAnchors()
      // The optimistic query-cache copy too, not just the local mirror: a
      // saved draft is written to both, and the cache is what a composer
      // mounting in the same page session actually reads first.
      queryClient.removeQueries({ queryKey: ["agentDraft"] })
    },
    resetConnectorMessages: async (sessionId: string) => {
      await queryClient.resetQueries({
        queryKey: ["connector-messages", SIMULATOR_USER_ID, sessionId],
      })
    },
    refetchConnectorMessages: async (sessionId: string) => {
      await queryClient.invalidateQueries({
        queryKey: ["connector-messages", SIMULATOR_USER_ID, sessionId],
      })
    },
    publishGroupMeOlderPage: () => {
      if (!new URLSearchParams(window.location.search).has("groupmeQA"))
        throw new Error("GroupMe QA fixture is not enabled")
      const sessionId = "external:groupme-qa-old"
      const key = ["connector-messages", SIMULATOR_USER_ID, sessionId]
      const cached =
        queryClient.getQueryData<InfiniteData<ConnectorMessagesPage>>(key)
      if (!cached) throw new Error("GroupMe fixture message cache is cold")
      const page = loadSimulatorGroupMePage(
        sessionId,
        simulatorGroupMePageState().nextBeforeId
      )
      queryClient.setQueryData(
        key,
        mergeConnectorMessagePages(
          cached,
          page.messages.map((message) => ConnectorMessageSchema.parse(message))
        )
      )
    },
    connectorTypingPings: (sessionId: string) =>
      simulatorTypingPingsFor(sessionId),
    connectorReactionCalls: (sessionId: string) =>
      simulatorConnectorReactionsFor(sessionId),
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
    connectComposioApps: async (slugs) => {
      for (const slug of slugs) recordSimulatorConnection("composio", slug)
      await queryClient.invalidateQueries({ queryKey: ["composio-apps"] })
    },
    setAppConnectedReplies: (enabled) =>
      setSimulatorAppConnectedReplies(enabled),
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
      await queryClient.resetQueries({
        queryKey: ["github-installation", SIMULATOR_USER_ID],
      })
    },
    openAgentTasks: () => {
      requestAgentTasks()
    },
    openCode: (jobId) => {
      if (jobId) {
        selectCodeTask({ uid: SIMULATOR_USER_ID, kgID: "", jobId })
      } else {
        clearCodeTask(SIMULATOR_USER_ID, "")
        requestCode()
      }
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
    seedFeedFixture: (title, items) => {
      const session = createSimulatorSession({ title })
      // Raw on purpose: the fixture may be malformed, and the endpoint hands
      // the app exactly what a backend would.
      simulatorConversationsBySession.set(
        session.id,
        structuredClone(items) as Memory[]
      )
      return session.id
    },
    appendFeedFixture: (threadId, items) => {
      simulatorConversationsBySession.set(threadId, [
        ...(structuredClone(items) as Memory[]),
        ...(simulatorConversationsBySession.get(threadId) ?? []),
      ])
    },
    setDictationScript: (script) => setSimulatorDictationScript(script),
    dictationScript: () => simulatorDictationScript(),
    emitChatFrame: (frame) => {
      const emitted = emitSimulatorChatFrame(frame)
      if (!emitted) return false
      // The stub socket queues listeners in a microtask. Store the matching
      // REST row first so their inbox refetch cannot erase the live frame.
      const installed = getDittoScenarioSim()
      const run = installed?.sim.getRun(installed.runId)
      if (run) persistSocketNotification(run.state, frame)
      return true
    },
    runScenarioAction: async (name, args) => {
      const installed = getDittoScenarioSim()
      if (!installed) throw new Error("the scenario engine is not installed")
      const run =
        installed.sim.getRun(installed.runId) ??
        installed.sim.createRun(installed.runId, installed.sim.defaultScenario)
      await run.ready
      return run.action(name, args)
    },
    setRehearsalScript: (outcomes) => setSimulatorRehearsalScript(outcomes),
    setRehearsalUnavailable: (off) => setSimulatorRehearsalUnavailable(off),
    setOlderGoogleUses: (uses) => setSimulatorOlderGoogleUses(uses),
    setOlderGoogleAgents: (agents) => setSimulatorOlderGoogleAgents(agents),
    setRecommendationsUnavailable: (off) => {
      setSimulatorRecommendationsUnavailable(off)
      void queryClient.resetQueries({ queryKey: ["workflow-recommendations"] })
    },
    setFlags: async (flags) => {
      setSimulatorFlags(flags)
      // A refetch, not a reset: the app's flags change as a rollout would
      // change them, with nothing torn down.
      await queryClient.refetchQueries({ queryKey: ["features"] })
      // The simulated backend answers other endpoints from the flags too
      // (discord off drops its seeded chat-app threads from the sidebar),
      // so refresh everything else as well; a recorder replays setFlags
      // after the app has already loaded.
      await queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== "features",
      })
    },
    setDisconnectedApps: async (apps) => {
      setSimulatorDisconnectedApps(apps)
      await queryClient.invalidateQueries({ queryKey: ["automation-tools"] })
    },
    changeWorkflowElsewhere: (id, change) => {
      changeSimulatorRecipeElsewhere(id, change)
    },
    deleteWorkflowElsewhere: deleteSimulatorRecipeElsewhere,
    changeSkillsElsewhere: changeSimulatorSkillsElsewhere,
    failNextScheduleSave: (count = 1) => failNextSimulatorScheduleSaves(count),
    failNextTermsAccept: (count = 1) => failNextSimulatorTermsAccepts(count),
    termsAcceptFailuresLeft: () => simulatorTermsAcceptFailuresLeft(),
    setFirstRunCheck: (check) => setSimulatorFirstRunCheck(check),
    failNextRun: (kind = "output_format") => failNextSimulatorRun(kind),
    applyWorkflow: async (definition) => {
      const applied = applySimulatorWorkflow(definition)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["recipes"] }),
        queryClient.invalidateQueries({ queryKey: ["automations"] }),
      ])
      return applied
    },
    workflowRequestLog: () => ({
      tries: simulatorRehearsalRequests(),
      draftEntries: simulatorDraftEntries(),
      seenSuggestions: simulatorSeenSuggestions(),
    }),
    bumpPairRevision: (pairId: string) => bumpSimulatorPairRevision(pairId),
    queryStates: () =>
      queryClient
        .getQueryCache()
        .getAll()
        .map((query) => ({
          queryKey: query.queryKey,
          status: query.state.status,
          fetchStatus: query.state.fetchStatus,
          hasData: query.state.data !== undefined,
          itemCount: (() => {
            const data = query.state.data as
              | { pages?: { items?: unknown[] }[] }
              | undefined
            if (
              !Array.isArray(data?.pages) ||
              data.pages.length === 0 ||
              data.pages.some((page) => !Array.isArray(page?.items))
            )
              return undefined
            return data.pages.reduce(
              (count, page) => count + page.items!.length,
              0
            )
          })(),
          observerCount: query.getObserversCount(),
          dataUpdatedAt: query.state.dataUpdatedAt,
        })),
  }

  // `window.__dittoSim` is the shared control API (version 1) every Ditto
  // simulator exposes; `window.__dittoSimulator` stays as an alias of the same
  // object, carrying this app's own controls alongside the standard ones.
  installSimControl({
    aliases: ["__dittoSimulator"],
    extensions: dittoControls,
    flags: simulatorFlagStore,
    setFlags: dittoControls.setFlags,
    overrides: simulatorOverrides,
    ready: () =>
      waitForSimulatorIdle(
        10_000,
        () => simulatorInFlightRequests().length + queryClient.isFetching()
      ),
  })

  // ?scenario=workflow-from-chat lands on its seeded thread. Boot resets the
  // active thread once the active graph resolves, so re-open it until it has
  // stayed open for a second (never over a thread the tester picked).
  if (isWorkflowFromChatScenario()) {
    let tries = 0
    let held = 0
    const open = () => {
      if (threads.activeThreadId() === null) {
        held = 0
        clearPendingAgentThread()
        requestMainAgent()
        threads.setActiveThreadId(WORKFLOW_FROM_CHAT_SESSION_ID)
      } else held += 1
      if (held < 4 && ++tries < 40) window.setTimeout(open, 250)
    }
    open()
  }
}
