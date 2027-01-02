import { useQueryClient } from "@tanstack/solid-query"
import {
  AppWindow,
  Archive,
  ArrowRightLeft,
  BellOff,
  BellRing,
  EyeOff,
  GitMerge,
  Move,
  Send,
  Trash2,
  Volume2,
} from "lucide-solid"
import {
  createEffect,
  flush,
  getOwner,
  latest,
  onCleanup,
  runWithOwner,
  untrack,
} from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import {
  setConnectorThreadMemorySaving,
  setConnectorThreadNotificationChannel,
} from "@/api/connectors"
import { FLAG_FOLD_THREADS, FLAG_THREAD_MUTE } from "@/api/features"
import {
  listMutedThreads,
  type MutedThread,
  muteThread,
  unmuteThread,
} from "@/api/threadMutes"
import { mutedThreadsQueryKey } from "@/hooks/useThreadMutes"
import { type Session, SessionSchema } from "@/api/sessions"
import {
  openMergeAgentModal,
  openTransferAgentModal,
} from "@/components/agents/agentActionModalState"
import {
  canMoveChatAgent,
  canWriteAgentSourceSpace,
  normalizeKg,
} from "@/components/agents/agentMoveMerge"
import { openCustomizeAgentModal } from "@/components/agents/customizeAgentModalState"
import { openMoveAgentModal } from "@/components/agents/moveAgentModalState"
import { BrandIcon } from "@/components/shell/Brand"
import { APP_LABELS, sidebarDrill } from "@/components/shell/agentPane"
import { createPinWriteGuard } from "@/components/shell/pinWriteGuard"
import { isMainThread } from "@/components/threads/agentFolders"
import {
  type ContextMenuEntry,
  type ContextMenuOpenOptions,
  type ContextMenuSubmenuChildEntry,
  useContextMenu,
} from "@/components/ui/context-menu"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { isConnectedChatSession } from "@/hooks/useChatMemorySaving"
import { useFeature } from "@/hooks/useFeatures"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  type EditingLoad,
  isSupersededPinError,
  useThreads,
} from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { countRepeatedNames } from "@/lib/attachmentRemoval"
import {
  isFocusDropped,
  restoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { copyTextToClipboard } from "@/lib/clipboard"
import { deletedChatMessage } from "@/lib/deletedChats"
import { notifyError } from "@/lib/errors"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  isCanonicalSpaceMainSession,
  mainAgentVisibleName,
} from "@/lib/mainAgentIdentity"
import { shareableAppOrigin } from "@/lib/spaceLink"
import { toast } from "@/lib/toast"
import { setLocalSelection } from "@/desktop/local-chat-state"
import { canPopOutThread, openThreadWindow } from "@/desktop/threadWindow"

export type SidebarContextMenuTrigger =
  | MouseEvent
  | {
      readonly x: number
      readonly y: number
      readonly returnFocusTo?: HTMLElement | null
    }
  | {
      readonly anchor: HTMLElement
      readonly returnFocusTo?: HTMLElement | null
    }

function buildChatDeepLink(threadId: string | null): string {
  const origin = shareableAppOrigin()
  const path =
    threadId && threadId !== "main"
      ? `/chat/${encodeURIComponent(threadId)}`
      : "/chat"
  return `${origin}${path}`
}

const archivingThreadIds = new Set<string>()

/**
 * Shared right-click context menu builders for sidebar surfaces:
 * - Launcher / Apps hub ("Mark all apps read", "Mark everything read", quick links)
 * - Messaging apps / connectors (Discord, Slack, Telegram, WhatsApp, etc.)
 * - Agents (Main Ditto & custom agents)
 * - Conversation / channel / thread rows
 *
 * Dependencies are resolved lazily under the component's owner on the first
 * right-click (matching AgentRowMenu), so large sidebars pay zero render-time
 * overhead and isolated component tests without every provider keep working.
 */
export function useSidebarContextMenus() {
  const t = useT()
  const contextMenu = useContextMenu()
  const owner = getOwner()

  type ResolvedDeps = {
    threads: ReturnType<typeof useThreads>
    surfaces: ReturnType<typeof useSurfaceCoordinator>
    modal: ReturnType<typeof useModal>
    threadsFolded: ReturnType<typeof useFeature>
    threadMuteEnabled: ReturnType<typeof useFeature>
    auth: ReturnType<typeof useAuth>
    activeKgID: ReturnType<typeof useActiveGraphKgID>
    canWriteSpace: () => boolean
    queryClient: ReturnType<typeof useQueryClient>
  }

  let editRequest: AbortController | undefined
  let closeEditLoad: (() => void) | undefined
  let stopAgentMoveFocus: (() => void) | undefined
  let disposed = false

  const cancelEditAgent = () => {
    editRequest?.abort()
    editRequest = undefined
    closeEditLoad?.()
    closeEditLoad = undefined
  }
  onCleanup(() => {
    disposed = true
    stopAgentMoveFocus?.()
    cancelEditAgent()
  })

  let cachedDeps: ResolvedDeps | undefined
  const getDeps = (): ResolvedDeps => {
    if (cachedDeps) return cachedDeps
    cachedDeps = runWithOwner(owner, () => {
      const auth = useAuth()
      const activeKgID = useActiveGraphKgID()
      const graphState =
        typeof useActiveGraphState === "function"
          ? useActiveGraphState()
          : undefined
      createEffect(
        () => [auth.user()?.uid, activeKgID()],
        (_, previous) => {
          if (previous !== undefined) cancelEditAgent()
        }
      )
      return {
        threads: useThreads(),
        surfaces: useSurfaceCoordinator(),
        modal: useModal(),
        threadsFolded: useFeature(FLAG_FOLD_THREADS),
        threadMuteEnabled: useFeature(FLAG_THREAD_MUTE),
        auth,
        activeKgID,
        canWriteSpace: () => (graphState ? graphState().canWrite : true),
        queryClient: useQueryClient(),
      }
    })
    return cachedDeps
  }

  const copyLink = async (threadId: string | null) => {
    const url = new URL(buildChatDeepLink(threadId))
    const graph = new URLSearchParams(
      typeof window !== "undefined" ? window.location.search : ""
    ).get("graph")
    if (graph && graph !== "main") {
      url.searchParams.set("graph", graph)
    }
    if (await copyTextToClipboard(url.toString())) {
      toast.success(t(msg("Link copied")))
    } else {
      toast.error(t(msg("Failed to copy link")))
    }
  }

  const runMarkAllRead = async (
    request: Parameters<ResolvedDeps["threads"]["markAllSidebarRead"]>[0],
    successLabel: string
  ) => {
    try {
      const result = await getDeps().threads.markAllSidebarRead(request)
      if (!result) return
      toast.success(successLabel)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Could not mark chats as read")),
      })
    }
  }

  const editAgent = async (agent: ChatAgent, displayName: string) => {
    if (disposed) return
    const deps = getDeps()
    const principal = deps.auth.user()
    const graph = deps.activeKgID()
    const agentId = agent.kind === "main" ? "main" : agent.id
    const threadId = agent.mainThreadId || agentId
    if (!principal || graph === undefined || !threadId) return
    cancelEditAgent()
    // Open at once: on a slow connection the read below takes seconds
    // (DITTO-5379). Nothing can be edited or saved until it answers.
    let shown: EditingLoad | undefined
    // `latest`: a held refetch must not make this window look taken over.
    const isShown = () =>
      untrack(() => latest(deps.threads.editingLoad)) === shown
    const show = (failed: boolean) => {
      shown = { failed, retry: () => void load(), cancel: cancelEditAgent }
      deps.threads.setEditingLoad(shown)
      flush()
    }
    closeEditLoad = () => {
      // Another form may have taken the window over.
      if (!isShown()) return
      deps.modal.createCloseHandler(ModalId.newThread)()
      deps.threads.setEditingLoad(null)
    }
    const load = async () => {
      editRequest?.abort()
      const controller = new AbortController()
      editRequest = controller
      show(false)
      try {
        const params = new URLSearchParams()
        if (graph) params.set("kg", graph)
        const qs = params.toString()
        const session = await fetchDittoAPIOrThrow(
          `/api/v3/users/${encodeURIComponent(principal.uid)}/sessions/${encodeURIComponent(threadId)}${qs ? `?${qs}` : ""}`,
          SessionSchema,
          { signal: controller.signal, user: principal }
        )
        if (
          disposed ||
          controller.signal.aborted ||
          editRequest !== controller ||
          deps.auth.user()?.uid !== principal.uid ||
          deps.activeKgID() !== graph ||
          !isShown()
        ) {
          return
        }
        const resolvedMainAlias =
          threadId === "main" &&
          agentId === "main" &&
          isCanonicalSpaceMainSession(session, graph)
        if (
          (session.id !== threadId && !resolvedMainAlias) ||
          (graph &&
            threadId === `main:${graph}` &&
            !isCanonicalSpaceMainSession(session, graph)) ||
          !isMainThread(session) ||
          (session.agentId && session.agentId !== agentId && !resolvedMainAlias)
        ) {
          throw new Error("The Ditto configuration could not be loaded")
        }
        deps.threads.registerThreadMetadata(session)
        const trimmed = displayName.trim()
        deps.threads.setEditingSession(
          trimmed ? { ...session, title: trimmed } : session
        )
        closeEditLoad = undefined
      } catch {
        if (
          !disposed &&
          !controller.signal.aborted &&
          editRequest === controller &&
          isShown()
        ) {
          show(true)
        }
      } finally {
        if (editRequest === controller) {
          editRequest = undefined
        }
      }
    }
    deps.threads.setEditingSession(null)
    const loading = load()
    deps.modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
    await loading
  }

  const memorySavingSeq = new Map<string, number>()

  const toggleMemorySaving = async (session: Session) => {
    const deps = getDeps()
    const principal = deps.auth.user()
    const scope = deps.threads.captureThreadWriteScope()
    if (!principal || !scope || !isConnectedChatSession(session)) return
    const nextEnabled = !(session.memorySaving ?? true)
    const previous = session.memorySaving
    const seq = (memorySavingSeq.get(session.id) ?? 0) + 1
    memorySavingSeq.set(session.id, seq)
    scope.patch(session.id, { memorySaving: nextEnabled })
    try {
      const result = await setConnectorThreadMemorySaving(
        session.id,
        nextEnabled,
        principal
      )
      if (result.err) throw result.err
      if (memorySavingSeq.get(session.id) !== seq) return
      scope.patch(session.id, { memorySaving: result.ok.memorySaving })
      toast.success(
        result.ok.memorySaving
          ? t(msg("Memory saving is back on."))
          : t(
              msg(
                "This chat is no longer saving to Ditto memories. Nothing was deleted."
              )
            )
      )
      void deps.queryClient.invalidateQueries({
        queryKey: ["sessions", scope.kgID, scope.uid],
      })
    } catch (error) {
      if (memorySavingSeq.get(session.id) === seq) {
        scope.patch(session.id, { memorySaving: previous })
      }
      notifyError(error, t, {
        operation: t(msg("Could not change memory saving for this chat")),
      })
    }
  }

  const notificationChannelSeq = new Map<string, number>()

  const toggleNotificationChannel = async (session: Session) => {
    const deps = getDeps()
    const principal = deps.auth.user()
    const scope = deps.threads.captureThreadWriteScope()
    if (!principal || !scope || !isConnectedChatSession(session)) return
    const previous = session.notificationChannel ?? false
    const seq = (notificationChannelSeq.get(session.id) ?? 0) + 1
    notificationChannelSeq.set(session.id, seq)
    scope.patch(session.id, { notificationChannel: !previous })
    try {
      const result = await setConnectorThreadNotificationChannel(
        session.id,
        !previous,
        principal
      )
      if (result.err) throw result.err
      if (notificationChannelSeq.get(session.id) !== seq) return
      const marked = result.ok.notificationChannel
      scope.patch(session.id, { notificationChannel: marked })
      toast.success(
        marked
          ? t(
              msg(
                "Marked as a notification channel. Your summaries list it as updates."
              )
            )
          : t(msg("No longer a notification channel."))
      )
      void deps.queryClient.invalidateQueries({
        queryKey: ["sessions", scope.kgID, scope.uid],
      })
    } catch (error) {
      if (notificationChannelSeq.get(session.id) === seq) {
        scope.patch(session.id, { notificationChannel: previous })
      }
      notifyError(error, t, {
        operation: t(msg("Could not change this notification channel")),
      })
    }
  }

  const invalidateMuteQueries = (
    queryClient: ResolvedDeps["queryClient"],
    uid: string,
    scope?: { kgID: string; uid: string } | null
  ) => {
    void queryClient.invalidateQueries({ queryKey: mutedThreadsQueryKey(uid) })
    void queryClient.invalidateQueries({
      queryKey: ["muted-threads-audit", uid],
    })
    if (scope) {
      void queryClient.invalidateQueries({
        queryKey: ["sessions", scope.kgID, scope.uid],
      })
    }
  }

  const getSessionMuteState = (
    deps: ResolvedDeps,
    sessionId: string
  ): "unknown" | "muted" | "unmuted" => {
    const principal = deps.auth.user()
    if (!principal) return "unknown"
    const key = mutedThreadsQueryKey(principal.uid)
    const cached = deps.queryClient.getQueryData<MutedThread[]>(key)
    if (cached === undefined) {
      // Warm the muted-threads cache in the background when cold so subsequent
      // menu opens reflect server mute state accurately instead of assuming unmuted.
      void deps.queryClient.prefetchQuery({
        queryKey: key,
        staleTime: 30_000,
        queryFn: async () => {
          const res = await listMutedThreads({}, principal)
          if (res.err) throw res.err
          return res.ok
        },
      })
      return "unknown"
    }
    const muted = cached.some((entry) => {
      if (entry.sessionId !== sessionId || !entry.active) return false
      if (!entry.mutedUntil) return true
      const ms = Date.parse(entry.mutedUntil)
      return !Number.isNaN(ms) && ms > Date.now()
    })
    return muted ? "muted" : "unmuted"
  }

  const openEntries = (
    trigger: SidebarContextMenuTrigger,
    entries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ): void => {
    if ("preventDefault" in trigger) {
      contextMenu.openFromEvent(trigger, entries, options)
      return
    }
    if ("anchor" in trigger) {
      contextMenu.openFromAnchor(trigger.anchor, entries, {
        ...options,
        returnFocusTo:
          options?.returnFocusTo !== undefined
            ? options.returnFocusTo
            : trigger.returnFocusTo,
      })
      return
    }
    contextMenu.openAt({ x: trigger.x, y: trigger.y }, entries, {
      ...options,
      returnFocusTo:
        options?.returnFocusTo !== undefined
          ? options.returnFocusTo
          : trigger.returnFocusTo,
    })
  }

  const openLauncherContextMenu = (
    event: SidebarContextMenuTrigger,
    options: {
      unreadApps: number
      onNavigate?: () => void
    }
  ) => {
    const deps = getDeps()
    const totalUnread = deps.threads.unreadCount()
    const entries: ContextMenuEntry[] = [
      {
        kind: "header",
        label: t(msg("Apps & tools")),
        subtitle:
          options.unreadApps > 0
            ? options.unreadApps === 1
              ? t(msg("1 unread app chat"))
              : t(msg("{{count}} unread app chats"), {
                  count: options.unreadApps,
                })
            : undefined,
      },
      {
        kind: "item",
        id: "mark-apps-read",
        label: t(msg("Mark all apps read")),
        icon: () => <BrandIcon name="check" />,
        disabled: options.unreadApps <= 0,
        onSelect: () =>
          runMarkAllRead(
            { scope: "apps" },
            t(msg("Marked all app chats as read"))
          ),
      },
      {
        kind: "item",
        id: "mark-everything-read",
        label: t(msg("Mark everything read")),
        icon: () => <BrandIcon name="card-stack-check" />,
        disabled: totalUnread <= 0 && options.unreadApps <= 0,
        onSelect: () =>
          runMarkAllRead({ scope: "all" }, t(msg("Marked all chats as read"))),
      },
      { kind: "separator" },
      {
        kind: "item",
        id: "connect-apps",
        label: t(msg("Connect apps")),
        icon: () => <BrandIcon name="plug" />,
        onSelect: () => {
          deps.surfaces.openSettings("apps")
          options.onNavigate?.()
        },
      },
      {
        kind: "item",
        id: "open-memory",
        label: t(msg("Memories")),
        icon: () => <BrandIcon name="memory-settings" />,
        onSelect: () => {
          deps.surfaces.openMemories()
          options.onNavigate?.()
        },
      },
      {
        kind: "item",
        id: "open-archive",
        label: t(msg("Archive")),
        icon: () => <BrandIcon name="folder" />,
        onSelect: () => {
          deps.surfaces.openArchive()
          options.onNavigate?.()
        },
      },
    ]

    openEntries(event, entries, {
      ariaLabel: t(msg("Apps & tools actions")),
    })
  }

  const openAppContextMenu = (
    event: SidebarContextMenuTrigger,
    app: { provider: string; unread?: number },
    options?: {
      onOpen?: () => void
      onHide?: () => void
      onNavigate?: () => void
    }
  ) => {
    const deps = getDeps()
    const label = APP_LABELS[app.provider] ?? app.provider
    const unread = app.unread ?? 0
    const entries: ContextMenuEntry[] = [
      {
        kind: "header",
        label,
        subtitle:
          unread > 0
            ? unread === 1
              ? t(msg("1 unread chat"))
              : t(msg("{{count}} unread chats"), { count: unread })
            : undefined,
      },
      {
        kind: "item",
        id: "mark-all-read",
        label: t(msg("Mark all read")),
        icon: () => <BrandIcon name="check" />,
        disabled: unread <= 0,
        onSelect: () =>
          runMarkAllRead(
            { scope: "provider", provider: app.provider },
            t(msg("Marked {{app}} as read"), { app: label })
          ),
      },
      ...(options?.onOpen
        ? [
            {
              kind: "item" as const,
              id: "open-app",
              label: t(msg("Open chats")),
              icon: () => <BrandIcon name="chats" />,
              onSelect: () => options.onOpen?.(),
            },
          ]
        : []),
      ...(options?.onHide
        ? [
            {
              kind: "item" as const,
              id: "hide-app",
              label: t(msg("Hide from sidebar")),
              icon: () => <EyeOff size={15} aria-hidden="true" />,
              onSelect: () => options.onHide?.(),
            },
          ]
        : []),
      { kind: "separator" },
      {
        kind: "item",
        id: "manage-connection",
        label: t(msg("Manage connection")),
        icon: () => <BrandIcon name="connections-settings" />,
        onSelect: () => {
          if (
            app.provider === "googlemessages" &&
            typeof window !== "undefined" &&
            window.dittoDesktop?.channels
          ) {
            const uid = deps.auth.user()?.uid ?? ""
            const attention = deps.queryClient.getQueryData<{
              connections?: {
                provider?: string
                status?: string
                desktopOnly?: boolean
              }[]
            }>(["connector-attention", uid])
            const hasActiveLegacyCloud =
              attention == null ||
              (attention.connections ?? []).some(
                (conn) =>
                  conn.provider?.toLowerCase() === "googlemessages" &&
                  conn.status !== "disconnected" &&
                  !conn.desktopOnly
              )
            if (!hasActiveLegacyCloud) {
              deps.surfaces.openChatDirectory()
              setLocalSelection({ service: "googlemessages" })
              options?.onNavigate?.()
              return
            }
          }
          deps.surfaces.openSettings("apps")
          options?.onNavigate?.()
        },
      },
    ]

    openEntries(event, entries, {
      ariaLabel: t(msg("{{name}} actions"), { name: label }),
    })
  }

  const openAgentContextMenu = (
    event: SidebarContextMenuTrigger,
    agent: ChatAgent,
    options?: {
      displayName?: string
      onTogglePin?: () => void
      onReorderPins?: () => void
      onShowHistory?: () => void
      onHide?: () => void
      onArchive?: () => void
      /** Must ask before it deletes: the item itself runs at once. */
      onDelete?: () => void
      onNavigate?: () => void
      onMoved?: () => void
      newThread?: boolean
      canCustomize?: boolean
      sections?: { id: string; name: string }[]
      sectionId?: string
      onNewSection?: () => void
      onMoveSection?: (id: string | null) => void
    }
  ) => {
    const deps = getDeps()
    const trigger =
      "currentTarget" in event ? event.currentTarget : event.returnFocusTo
    const origin = trigger instanceof Element ? trigger : null
    const pane = origin?.closest(".bot-sidebar")
    const uid = deps.auth.user()?.uid
    const graph = deps.activeKgID()
    const watchAgentMoveFocus = (selector: string) => {
      stopAgentMoveFocus?.()
      const onMenu = origin?.matches(".agent-row-menu")
      const button = onMenu
        ? origin?.closest(".bot-row")?.querySelector("[data-agent-thread]")
        : origin
      const thread = button?.getAttribute("data-agent-thread")
      if (
        !origin ||
        !thread ||
        !pane ||
        disposed ||
        (document.activeElement !== origin && !isFocusDropped())
      )
        return
      // Directory updates can replace the button several frames after dispatch.
      // Follow only this move, until the next interaction or a failed/slow save.
      const deadline = performance.now() + 5000
      const controller = new AbortController()
      const config = { capture: true, signal: controller.signal }
      let frame = 0
      const stop = () => {
        controller.abort()
        cancelAnimationFrame(frame)
        stopAgentMoveFocus = undefined
      }
      const watch = () => {
        if (
          performance.now() > deadline ||
          !pane.isConnected ||
          pane.closest("[hidden], [inert]") ||
          deps.auth.user()?.uid !== uid ||
          deps.activeKgID() !== graph ||
          (document.activeElement !== origin && !isFocusDropped())
        )
          return stop()
        if (!origin.isConnected) {
          const row = Array.from(
            pane.querySelectorAll<HTMLButtonElement>(selector)
          ).find((item) => item.dataset.agentThread === thread)
          const target = onMenu
            ? row
                ?.closest(".bot-row")
                ?.querySelector<HTMLButtonElement>(".agent-row-menu")
            : row
          if (target) {
            stop()
            if (!target.closest("[hidden], [inert]"))
              restoreFocusIfDropped(target)
            return
          }
        }
        frame = requestAnimationFrame(watch)
      }
      stopAgentMoveFocus = stop
      document.addEventListener("keydown", stop, config)
      document.addEventListener("pointerdown", stop, config)
      document.addEventListener("focusin", stop, config)
      frame = requestAnimationFrame(watch)
    }
    const watchSectionFocus = () => watchAgentMoveFocus(".bot-row__open")
    // Expanding the panel removes the rail. Keep its own persistent host
    // so keyboard selection can find the newly visible history there.
    const railHost = origin
      ?.closest(".studio-rail")
      ?.closest(".studio-sidebar.is-paned")
    const canCustomize = options?.canCustomize ?? true
    const canWriteAgentSpace = () =>
      canWriteAgentSourceSpace(
        agent.kgId,
        deps.activeKgID(),
        deps.canWriteSpace(),
        deps.queryClient,
        deps.auth.user()?.uid
      )
    const isMain = agent.kind === "main"
    const name = isMain
      ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
      : agent.name || t(msg("Agent"))
    const displayName = options?.displayName || name
    const isPixelAgent = !(
      typeof agent.metadata.logoKey === "string" &&
      agent.metadata.logoKey.length > 0
    )
    const unread = agent.unreadMessages ?? 0
    const unreadChats = agent.unreadChats ?? 0
    // Approval cards waiting on the person count as unread here too: "Mark all
    // read" acknowledges them so they stop counting, without deciding them.
    const pendingApprovals = agent.pendingApprovals ?? 0
    const hasUnread = unread > 0 || unreadChats > 0 || pendingApprovals > 0
    const mainThreadId = isMain
      ? agent.mainThreadId || "main"
      : agent.mainThreadId || agent.id
    const agentId = isMain ? "main" : agent.id

    const subtitle =
      unread > 0
        ? unread === 1
          ? t(msg("1 unread message"))
          : t(msg("{{count}} unread messages"), { count: unread })
        : unreadChats > 0
          ? unreadChats === 1
            ? t(msg("1 unread chat"))
            : t(msg("{{count}} unread chats"), { count: unreadChats })
          : pendingApprovals > 0
            ? pendingApprovals === 1
              ? t(msg("1 approval waiting"))
              : t(msg("{{count}} approvals waiting"), {
                  count: pendingApprovals,
                })
            : undefined

    const canMoveSpace =
      canCustomize && canMoveChatAgent(agent) && canWriteAgentSpace()
    // Write access can be revoked while the menu is open, so Move, Merge and
    // Transfer check it again on click.
    const confirmStillWritable = () => {
      if (canWriteAgentSpace()) return true
      toast.error(t(msg("You no longer have permission to move this agent.")))
      return false
    }
    const openMoveSpace = () => {
      if (!confirmStillWritable()) return
      openMoveAgentModal(agent, agent.kgId ?? deps.activeKgID() ?? "", {
        displayName: options?.displayName,
        onMoved: options?.onMoved ?? options?.onNavigate,
      })
    }

    // Merge and Transfer follow Move's rules: never the Main Agent, a template
    // or a read-only Space. Merge targets and the dialog's search come from
    // the active Space, so Merge is offered only for agents that live in it.
    const agentKgID = agent.kgId ?? deps.activeKgID() ?? ""
    const inActiveSpace =
      normalizeKg(agentKgID) === normalizeKg(deps.activeKgID())
    const lifecycleEntries: ContextMenuEntry[] = canMoveSpace
      ? [
          ...(inActiveSpace
            ? [
                {
                  kind: "item" as const,
                  id: "merge-agent",
                  label: t(msg("Merge into another agent…")),
                  icon: () => <GitMerge class="h-4 w-4" />,
                  onSelect: () => {
                    if (!confirmStillWritable()) return
                    openMergeAgentModal(agent, agentKgID, {
                      onMerged: options?.onMoved ?? options?.onNavigate,
                    })
                  },
                },
              ]
            : []),
          {
            kind: "item" as const,
            id: "transfer-agent",
            label: t(msg("Transfer to another account…")),
            icon: () => <Send class="h-4 w-4" />,
            onSelect: () => {
              if (!confirmStillWritable()) return
              openTransferAgentModal(agent, agentKgID, options?.displayName)
            },
          },
        ]
      : []

    // A section can have the same name as an action in this submenu.
    const destinations = options?.onMoveSection ? (options.sections ?? []) : []
    const actions = new Set<string>()
    if (options?.onNewSection) actions.add(t(msg("New section")))
    if (options?.sectionId) actions.add(t(msg("Unassigned")))
    if (canMoveSpace) actions.add(t(msg("Another Space…")))
    const labels = countRepeatedNames(
      destinations.map(({ name }) =>
        actions.has(name) ? t(msg("Move to {{name}}"), { name }) : name
      )
    )
    const usedLabels = new Set(actions)
    const sectionItems: ContextMenuSubmenuChildEntry[] = [
      ...destinations.flatMap((section, index) => {
        const { name, n, total } = labels[index]!
        let label =
          total > 1
            ? t(msg("{{name}} ({{n}} of {{total}})"), { name, n, total })
            : name
        // A literal section name may itself match a numbered label.
        while (usedLabels.has(label))
          label = t(msg("Move to {{name}}"), { name: label })
        usedLabels.add(label)
        // Reserve the current section's label so numbering matches the sidebar.
        if (section.id === options?.sectionId) return []
        return {
          kind: "item" as const,
          id: `move-section-${section.id}`,
          label,
          icon: () => <BrandIcon name="folder" />,
          beforeKeyboardSelect: watchSectionFocus,
          onSelect: () => options?.onMoveSection?.(section.id),
        }
      }),
      ...(options?.sectionId && options?.onMoveSection
        ? [
            {
              kind: "item" as const,
              id: "move-section-unassigned",
              label: t(msg("Unassigned")),
              icon: () => <BrandIcon name="folder" />,
              beforeKeyboardSelect: watchSectionFocus,
              onSelect: () => options.onMoveSection?.(null),
            },
          ]
        : []),
      ...(options?.onNewSection
        ? [
            {
              kind: "item" as const,
              id: "move-new-section",
              label: t(msg("New section")),
              icon: () => <BrandIcon name="plus" />,
              onSelect: () => options.onNewSection?.(),
            },
          ]
        : []),
    ]

    const moveEntries: ContextMenuEntry[] =
      sectionItems.length > 0
        ? [
            {
              kind: "submenu",
              id: "move-agent",
              label: t(msg("Move to…")),
              icon: () => <BrandIcon name="folder" />,
              items: [
                ...sectionItems,
                ...(canMoveSpace
                  ? [
                      { kind: "separator" as const },
                      {
                        kind: "item" as const,
                        id: "move-agent-space",
                        label: t(msg("Another Space…")),
                        icon: () => <ArrowRightLeft class="h-4 w-4" />,
                        onSelect: openMoveSpace,
                      },
                    ]
                  : []),
              ],
            },
          ]
        : canMoveSpace
          ? [
              {
                kind: "item",
                id: "move-agent-space",
                label: t(msg("Move to another Space…")),
                icon: () => <ArrowRightLeft class="h-4 w-4" />,
                onSelect: openMoveSpace,
              },
            ]
          : []

    const entries: ContextMenuEntry[] = [
      {
        kind: "header",
        label: displayName,
        subtitle,
      },
      ...(hasUnread
        ? [
            {
              kind: "item" as const,
              id: "mark-all-read",
              label: t(msg("Mark all read")),
              icon: () => <BrandIcon name="check" />,
              onSelect: () =>
                runMarkAllRead(
                  { scope: "agent", agentId },
                  t(msg("Marked {{name}} as read"), { name: displayName })
                ),
            },
          ]
        : []),
      ...(options?.newThread !== false && !deps.threadsFolded()
        ? [
            {
              kind: "item" as const,
              id: "new-thread",
              label: t(msg("New chat")),
              icon: () => <BrandIcon name="chat-plus" />,
              onSelect: () => {
                deps.surfaces.openNewChat({ agentId, agentName: name })
                options?.onNavigate?.()
              },
            },
          ]
        : []),
      ...(options?.onTogglePin
        ? [
            {
              kind: "item" as const,
              id: "toggle-agent-pin",
              label: agent.pinned ? t(msg("Unpin")) : t(msg("Pin")),
              icon: () => <BrandIcon name="pin" />,
              onSelect: options.onTogglePin,
              beforeKeyboardSelect: () =>
                watchAgentMoveFocus(
                  agent.pinned ? ".bot-row__open" : ".home-pin"
                ),
            },
          ]
        : []),
      ...(options?.onReorderPins
        ? [
            {
              kind: "item" as const,
              id: "reorder-pins",
              label: t(msg("Reorder pins")),
              icon: () => <Move size={14} />,
              onSelect: options.onReorderPins,
            },
          ]
        : []),
      ...(options?.onShowHistory
        ? [
            {
              kind: "item" as const,
              id: "all-chats",
              label: t(msg("All chats")),
              icon: () => <BrandIcon name="clock" />,
              onSelect: () => options.onShowHistory?.(),
              keyboardFocusTarget: () => {
                const sidebar = pane ?? railHost?.querySelector(".bot-sidebar")
                const current = sidebarDrill()
                if (
                  !sidebar?.isConnected ||
                  sidebar.closest("[hidden], [inert]") ||
                  current?.kind !== "agent" ||
                  current.agent.id !== agent.id
                )
                  return
                return sidebar.querySelector<HTMLButtonElement>(
                  ".bot-threads__back"
                )
              },
            },
          ]
        : []),
      ...(options?.onHide
        ? [
            {
              kind: "item" as const,
              id: "hide-app",
              label: t(msg("Hide from sidebar")),
              icon: () => <EyeOff size={15} aria-hidden="true" />,
              onSelect: () => options.onHide?.(),
            },
          ]
        : []),
      { kind: "separator" },
      ...(canCustomize && isPixelAgent
        ? [
            {
              kind: "item" as const,
              id: "customize-agent",
              label: t(msg("Customize")),
              icon: () => <BrandIcon name="customize" />,
              onSelect: () =>
                openCustomizeAgentModal(agent, {
                  focusField: "avatar",
                  displayName: displayName !== name ? displayName : undefined,
                }),
            },
          ]
        : canCustomize && (agent.kind === "main" || agent.kind === "chat")
          ? [
              {
                kind: "item" as const,
                id: "rename-agent",
                label: t(msg("Rename")),
                icon: () => <BrandIcon name="edit" />,
                onSelect: () =>
                  openCustomizeAgentModal(agent, {
                    focusField: "name",
                    displayName: displayName !== name ? displayName : undefined,
                  }),
              },
            ]
          : []),
      {
        kind: "item",
        id: "edit-agent",
        label: isMain ? t(msg("Edit Ditto")) : t(msg("Edit agent")),
        icon: () => <BrandIcon name="sliders" />,
        onSelect: () => editAgent(agent, name),
      },
      ...moveEntries,
      ...lifecycleEntries,
      ...(!isMain && deps.threadMuteEnabled()
        ? [
            {
              kind: "item" as const,
              id: "mute-agent",
              label: t(msg("Mute agent")),
              icon: () => <BellOff size={15} />,
              onSelect: async () => {
                const principal = deps.auth.user()
                if (!principal) return
                try {
                  const res = await muteThread(
                    {
                      source: "ditto",
                      sourceThreadId: agentId,
                      label: name,
                      scope: "until_revoked",
                    },
                    principal
                  )
                  if (res.err) throw res.err
                  toast.success(
                    t(
                      msg(
                        "Agent muted. Excluded from memory, summaries, and notifications until unmuted."
                      )
                    )
                  )
                  invalidateMuteQueries(deps.queryClient, principal.uid)
                } catch (error) {
                  notifyError(error, t, {
                    operation: t(msg("Could not mute this agent")),
                  })
                }
              },
            },
          ]
        : []),
      { kind: "separator" },
      {
        kind: "item",
        id: "copy-link",
        label: t(msg("Copy link")),
        icon: () => <BrandIcon name="link" />,
        onSelect: () => copyLink(mainThreadId),
      },
      ...(options?.onArchive && !isMain
        ? [
            { kind: "separator" as const },
            {
              kind: "item" as const,
              id: "archive-agent",
              label: t(msg("Archive agent")),
              icon: () => <Archive size={15} />,
              onSelect: () => options.onArchive?.(),
            },
            ...(options.onDelete && canWriteAgentSpace()
              ? [
                  {
                    kind: "item" as const,
                    id: "delete-agent",
                    label: t(msg("Delete agent")),
                    icon: () => <Trash2 size={15} />,
                    danger: true,
                    onSelect: () => options.onDelete?.(),
                  },
                ]
              : []),
          ]
        : []),
    ]

    openEntries(event, entries, {
      ariaLabel: isMain
        ? t(msg("Actions for {{name}}"), { name: displayName })
        : t(msg("Agent actions for {{name}}"), { name: displayName }),
    })
  }

  const openThreadContextMenu = (
    event: SidebarContextMenuTrigger,
    session: Session,
    options?: {
      beforeArchive?: () => () => void
      beforeUnpin?: () => void
      isMain?: boolean
      displayTitle?: string
      onOpen?: () => void
      onNavigate?: () => void
    }
  ) => {
    const deps = getDeps()
    const title =
      options?.displayTitle || session.title?.trim() || t(msg("Chat"))
    const isMain = options?.isMain ?? isMainThread(session)
    const unread = deps.threads.isThreadUnread(session)
    const connected = isConnectedChatSession(session)

    const togglePinned = async () => {
      const pinned = !session.pinned
      const guard = createPinWriteGuard({
        sessionId: session.id,
        captureThreadWriteScope: deps.threads.captureThreadWriteScope,
        pinWriteSequence: deps.threads.pinWriteSequence,
        isSupersededPinError,
      })
      const errorToastId = `thread-pin-error-${session.id}`
      toast.dismiss?.(errorToastId)
      try {
        if (!pinned) options?.beforeUnpin?.()
        const req = deps.threads.updateThread(session.id, { pinned })
        guard.trackRequest()
        await req
        if (!guard.isCurrent()) return
        track("threads", {
          action: pinned ? "pin" : "unpin",
          entry: "v2_context_menu",
        })
        toast.success(pinned ? t(msg("Chat pinned")) : t(msg("Chat unpinned")))
      } catch (error) {
        if (guard.shouldIgnoreError(error)) return
        const deleted = deletedChatMessage(error)
        toast.error(
          deleted
            ? t(deleted)
            : pinned
              ? t(msg("Pin did not stick. Try again."))
              : t(msg("Unpin did not stick. Try again.")),
          { id: errorToastId }
        )
      }
    }

    const archiveThread = async () => {
      if (archivingThreadIds.has(session.id)) return
      archivingThreadIds.add(session.id)
      const onUndo = options?.beforeArchive?.()
      const wasPinned = Boolean(session.pinned)
      try {
        await deps.threads.updateThread(session.id, {
          status: "archived",
          pinned: false,
        })
        if (deps.threads.activeThreadId() === session.id) {
          deps.threads.setActiveThreadId(null)
        }
        toast.success(t(msg("Chat archived")), {
          duration: 8_000,
          action: {
            label: t(msg("Undo")),
            onClick: () => {
              onUndo?.()
              void deps.threads
                .updateThread(session.id, {
                  status: "active",
                  pinned: wasPinned,
                })
                .then(() => toast.success(t(msg("Chat restored"))))
                .catch((error: unknown) =>
                  toast.error(
                    t(
                      deletedChatMessage(error) ?? msg("Failed to restore chat")
                    )
                  )
                )
            },
          },
        })
      } catch (error) {
        toast.error(
          t(deletedChatMessage(error) ?? msg("Failed to archive chat"))
        )
      } finally {
        archivingThreadIds.delete(session.id)
      }
    }

    const muteEntries: ContextMenuSubmenuChildEntry[] =
      (connected ||
        (session.type === "chat" &&
          session.id !== "main" &&
          !session.id.startsWith("main:"))) &&
      deps.threadMuteEnabled()
        ? (() => {
            const muteState = getSessionMuteState(deps, session.id)
            if (muteState === "unknown") return []
            const activelyMuted = muteState === "muted"
            return [
              {
                kind: "item" as const,
                id: "toggle-thread-mute",
                label: activelyMuted
                  ? t(msg("Unmute chat"))
                  : t(msg("Mute chat")),
                icon: () =>
                  activelyMuted ? <Volume2 size={15} /> : <BellOff size={15} />,
                onSelect: async () => {
                  const principal = deps.auth.user()
                  const scope = deps.threads.captureThreadWriteScope()
                  if (!principal || !scope) return
                  try {
                    if (activelyMuted) {
                      const res = await unmuteThread(
                        session.id,
                        undefined,
                        principal
                      )
                      if (res.err) throw res.err
                      if (res.ok.unmuted) {
                        scope.patch(session.id, { mutedUntil: null })
                        deps.queryClient.setQueryData<MutedThread[]>(
                          mutedThreadsQueryKey(principal.uid),
                          (prev) =>
                            (prev ?? []).filter(
                              (row) => row.sessionId !== session.id
                            )
                        )
                        toast.success(
                          t(
                            msg(
                              "Thread unmuted. Future messages and notifications will resume immediately."
                            )
                          )
                        )
                      }
                    } else {
                      const provider =
                        typeof session.metadata?.provider === "string"
                          ? session.metadata.provider
                          : "ditto"
                      const res = await muteThread(
                        {
                          sessionId: session.id,
                          source: provider,
                          label: session.title?.trim() || undefined,
                          scope: "until_revoked",
                        },
                        principal
                      )
                      if (res.err) throw res.err
                      scope.patch(session.id, {
                        mutedUntil: res.ok.mutedThread.mutedUntil ?? null,
                      })
                      deps.queryClient.setQueryData<MutedThread[]>(
                        mutedThreadsQueryKey(principal.uid),
                        (prev) => [
                          res.ok.mutedThread,
                          ...(prev ?? []).filter(
                            (row) =>
                              row.sessionId !== res.ok.mutedThread.sessionId
                          ),
                        ]
                      )
                      toast.success(
                        t(
                          msg(
                            "Thread muted. Excluded from memory, summaries, and notifications until unmuted."
                          )
                        )
                      )
                    }
                    invalidateMuteQueries(
                      deps.queryClient,
                      principal.uid,
                      scope
                    )
                  } catch (error) {
                    notifyError(error, t, {
                      operation: activelyMuted
                        ? t(msg("Could not unmute this thread"))
                        : t(msg("Could not mute this thread")),
                    })
                  }
                },
              },
            ]
          })()
        : []

    const entries: ContextMenuEntry[] = [
      {
        kind: "header",
        label: title,
      },
      ...(unread
        ? [
            {
              kind: "item" as const,
              id: "mark-read",
              label: t(msg("Mark as read")),
              icon: () => <BrandIcon name="check" />,
              onSelect: async () => {
                try {
                  const ok = await deps.threads.markSidebarThreadRead(session)
                  if (ok) toast.success(t(msg("Marked as read")))
                } catch (error) {
                  notifyError(error, t, {
                    operation: t(msg("Could not mark chat as read")),
                  })
                }
              },
            },
          ]
        : []),
      ...(options?.onOpen
        ? [
            {
              kind: "item" as const,
              id: "open-thread",
              label: t(msg("Open chat")),
              icon: () => <BrandIcon name="chat" />,
              onSelect: () => options.onOpen?.(),
            },
          ]
        : []),
      ...(canPopOutThread(session.id)
        ? [
            {
              kind: "item" as const,
              id: "open-thread-window",
              label: t(msg("Open in new window")),
              icon: () => <AppWindow size={15} />,
              onSelect: () => popOutThread(session.id),
            },
          ]
        : []),
      {
        kind: "item",
        id: "toggle-pin",
        label: session.pinned ? t(msg("Unpin")) : t(msg("Pin")),
        icon: () => <BrandIcon name="pin" />,
        onSelect: togglePinned,
      },
      ...(!isMain && !connected
        ? [
            {
              kind: "item" as const,
              id: "rename-thread",
              label: t(msg("Rename")),
              icon: () => <BrandIcon name="edit" />,
              onSelect: () => {
                deps.threads.setEditingSession(session)
                deps.modal.createOpenHandler(ModalId.newThread)()
              },
            },
          ]
        : []),
      // One entry for a connected chat, so the menu stays short.
      ...(connected
        ? [
            {
              kind: "submenu" as const,
              id: "memory-and-notifications",
              label: t(msg("Memory and notifications")),
              icon: () => <BrandIcon name="memory-settings" />,
              items: [
                {
                  kind: "item" as const,
                  id: "toggle-memory-saving",
                  label: t(msg("Save to Ditto memories")),
                  icon: () => <BrandIcon name="memory-settings" />,
                  checked: session.memorySaving ?? true,
                  onSelect: () => toggleMemorySaving(session),
                },
                {
                  kind: "item" as const,
                  id: "toggle-notification-channel",
                  label: t(msg("Notification channel")),
                  icon: () => <BellRing size={15} />,
                  checked: session.notificationChannel ?? false,
                  onSelect: () => toggleNotificationChannel(session),
                },
                ...muteEntries,
              ],
            },
          ]
        : muteEntries),
      {
        kind: "item",
        id: "copy-link",
        label: t(msg("Copy link")),
        icon: () => <BrandIcon name="link" />,
        onSelect: () => copyLink(session.id),
      },
      ...(!isMain
        ? [
            { kind: "separator" as const },
            {
              kind: "item" as const,
              id: "archive-thread",
              label: t(msg("Archive")),
              icon: () => <Archive size={15} />,
              disabled: archivingThreadIds.has(session.id),
              onSelect: archiveThread,
            },
          ]
        : []),
    ]

    openEntries(event, entries, {
      ariaLabel: t(msg("Chat actions for {{title}}"), { title }),
    })
  }

  const popOutThread = (threadId: string) => {
    void openThreadWindow(threadId).then((opened) => {
      if (!opened)
        toast.error(t(msg("Could not open the chat in a new window")))
    })
  }

  const openUnloadedThreadContextMenu = (
    event: SidebarContextMenuTrigger,
    threadId: string,
    options?: {
      onOpen?: () => void
    }
  ) => {
    const entries: ContextMenuEntry[] = [
      {
        kind: "header",
        label: t(msg("Chat")),
      },
      ...(options?.onOpen
        ? [
            {
              kind: "item" as const,
              id: "open-thread",
              label: t(msg("Open chat")),
              icon: () => <BrandIcon name="chat" />,
              onSelect: () => options.onOpen?.(),
            },
          ]
        : []),
      {
        kind: "item",
        id: "copy-link",
        label: t(msg("Copy link")),
        icon: () => <BrandIcon name="link" />,
        onSelect: () => copyLink(threadId),
      },
    ]

    openEntries(event, entries, {
      ariaLabel: t(msg("Chat actions")),
    })
  }

  return {
    openLauncherContextMenu,
    openAppContextMenu,
    openAgentContextMenu,
    openThreadContextMenu,
    openUnloadedThreadContextMenu,
  }
}

export type SidebarContextMenus = ReturnType<typeof useSidebarContextMenus>
