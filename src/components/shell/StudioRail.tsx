import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Loading,
  onCleanup,
  Show,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import type { ChatAgent } from "@/api/chatAgents"
import { FLAG_FOLD_THREADS } from "@/api/features"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { clickMovesFocusToComposer } from "@/lib/clickMovesFocusToComposer"
import { useFeature } from "@/hooks/useFeatures"
import { notifyError } from "@/lib/errors"
import { activeGroupChatId } from "@/lib/groupChatState"
import {
  beginStudentThreadSelection,
  cachedStudentPrivateThreadId,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  getActiveStudentSpaceKgID,
  invalidateStudentPrivateThreadQueries,
  tryUseQueryClient,
} from "@/lib/studentPrivateThread"
import { ModalId, useModal } from "@/hooks/useModal"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { mainSurface } from "@/hooks/useHomeScreen"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { msg, useT } from "@/i18n"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import {
  announceSidebarBurrowIfSwitching,
  pixelStageKeyFor,
} from "@/lib/pixelStage"
import { destinationForSurface, shouldShowChatHistory } from "@/lib/shell"
import AgentAvatar from "./AgentAvatar"
import AppAvatar from "./AppAvatar"
import { BrandIcon } from "./Brand"
import {
  aiAppKey,
  chatAppOrder,
  hideChatApp,
  isChatAppHidden,
  messagingAppKey,
  sortChatApps,
} from "./chatAppsPrefs"
import {
  type SidebarContextMenuTrigger,
  useSidebarContextMenus,
} from "./contextMenus/useSidebarContextMenus"
import Launcher from "./Launcher"
import { useShellNavigation } from "./ShellNavigationContext"
import {
  agentAvatarMood,
  APP_LABELS,
  followAppHistory,
  isMainAgentActiveThread,
  isOtherAppsContainer,
  mainThreadIdOf,
  retryAgentDirectory,
  setSidebarDrill,
  sidebarAppDisplayName,
  sidebarAppLogoKey,
  useActiveAIAppId,
  useActiveAppProvider,
  useAgentPaneDirectory,
  workingAgentIds,
} from "./agentPane"
import { isComposingKey } from "@/lib/isComposingKey"
import "./StudioRail.css"

/** Agents built on the first frame; the rest follow as the rail scrolls. */
const RAIL_AGENT_SLICE = 24
/** Directory pages the rail may read by itself, like the pane's own bound. */
const RAIL_DIRECTORY_REQUESTS = 6

/**
 * The folded desktop sidebar: an icon rail instead of nothing (DITTO-2959).
 *
 * The pre-V2 sidebar folded to a rail that kept every destination one click
 * away: icon buttons with their names in tooltips to the right, unread
 * badges on their corners, the current one marked. This is that rail for the
 * agents pane. Search, New chat and the launcher lead; Ditto, the connected
 * chat apps and agents follow. The account menu comes last. Settings
 * shows its sections as icons. A chat app's chats need the pane's width, so picking one unfolds it.
 */
export default function StudioRail(props: {
  /** Student-role Space: hide builder tools and route agent clicks to private threads. */
  student?: boolean
  /** Active Space graph ID for scoping student private-thread lookups/creation. */
  studentKgID?: string
  /** The space switcher, folded to its glyph, rendered by the sidebar. */
  space?: JSX.Element
  /** The account menu trigger, rendered for the rail by the sidebar. */
  account: JSX.Element
  /** Settings' sections as icons, shown while Settings is open. */
  settingsNav: () => JSX.Element
}) {
  const t = useT()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const surfaces = useSurfaceCoordinator()
  const navigation = useShellNavigation()
  const isStudent = () => !!props.student
  const settingsActive = () => mainSurface() === "settings"
  const filesActive = () => destinationForSurface(mainSurface()) === "files"
  // The rail's scroller, handed to the agents so their read-ahead observer
  // has its root even when they are built before the rail is attached.
  const [scroller, setScroller] = createSignal<HTMLElement>()
  const searchLabel = () =>
    `${t(msg("Search Ditto"))} ${shortcutDisplayParts(keyboardShortcut("quick-search")).join("")}`
  return (
    <nav class="studio-rail" aria-label={t(msg("Collapsed sidebar"))}>
      <div class="studio-rail__tools">
        {/* The active space stays switchable on the rail across chat and Settings. */}
        <Show when={props.space}>
          <div class="studio-rail__space">{props.space}</div>
        </Show>
        <RailItem
          class="studio-rail__search"
          label={searchLabel()}
          ariaLabel={t(msg("Search"))}
          onClick={() => navigation.openQuickSearch()}
        >
          <BrandIcon name="search" />
        </RailItem>
        {/* One chat per agent under fold_threads (DITTO-2110). */}
        <Show when={!threadsFolded() && !isStudent()}>
          <RailItem
            label={t(msg("New chat"))}
            onClick={() => surfaces.openNewChat()}
          >
            <BrandIcon name="chat-plus" />
          </RailItem>
        </Show>
        <Launcher placement="right-start" onDrill={navigation.openSidebar} />
        {/* Code is in the Tools launcher above. */}
        <Show when={isStudent()}>
          <RailItem
            class="studio-rail__lessons"
            label={t(msg("Lessons"))}
            current={filesActive()}
            onClick={() => surfaces.openFiles({ workspaceId: null })}
          >
            <BrandIcon name="docs-folder" />
          </RailItem>
        </Show>
      </div>
      <div ref={setScroller} class="studio-rail__scroll">
        <Show
          when={settingsActive()}
          fallback={
            <Loading fallback={<RailSkeleton />}>
              <RailAgents
                scroller={scroller}
                student={isStudent()}
                studentKgID={props.studentKgID}
              />
            </Loading>
          }
        >
          {props.settingsNav()}
        </Show>
      </div>
      <div class="studio-rail__foot">{props.account}</div>
    </nav>
  )
}

/** Ditto, the chat apps and the person's agents, as faces on the rail. */
function RailAgents(props: {
  scroller: () => HTMLElement | undefined
  student?: boolean
  studentKgID?: string
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const navigation = useShellNavigation()
  const threads = useThreads()
  const compose = useOptionalComposeContext()
  const queryClient = tryUseQueryClient()
  const isStudent = () => !!props.student
  const modal = useModal()
  const contextMenus = useSidebarContextMenus()
  const { streamingThreadIds, threadAgentId } = useThreadStreaming()
  const pane = useAgentPaneDirectory()
  const kgID = useActiveGraphKgID()
  // The pane's rule, so the rail marks the same app as selected.
  const activeApp = useActiveAppProvider()
  const activeAIAppId = useActiveAIAppId()
  const { directory, agents, primary } = pane
  const isAIAppActive = (agent: ChatAgent): boolean => {
    const active = activeAIAppId()
    return (
      !!active &&
      (active === agent.id ||
        (!!agent.mainThreadId && active === agent.mainThreadId))
    )
  }
  const aiAppName = (agent: ChatAgent): string =>
    isOtherAppsContainer(agent)
      ? t(msg("Other apps"))
      : sidebarAppDisplayName(agent) || t(msg("Coding client"))
  const working = createMemo(() => {
    const main = primary()
    const list = agents()
    return workingAgentIds(
      streamingThreadIds(),
      threads.sessions(),
      main && !list.includes(main) ? [main, ...list] : list,
      threadAgentId
    )
  })

  // A private thread can finish loading after a newer selection or unmount.
  let openGeneration = 0
  let finishSelection: (() => void) | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
    finishSelection?.()
    openGeneration++
  })
  const studentScopeKg = (agent: ChatAgent): string | undefined =>
    props.studentKgID || getActiveStudentSpaceKgID() || agent.kgId || undefined
  const mainThreadOf = (agent: ChatAgent): string => mainThreadIdOf(agent)
  // The same rule as the pane's rows, so the rail marks the same agent.
  const isActive = (agent: ChatAgent): boolean => {
    if (activeGroupChatId()) return false
    if (
      agent.kind === "main" &&
      mainSurface() === "new-chat" &&
      pendingAgentThread()?.main
    )
      return true
    if (mainSurface() !== "chat") return false
    const active = threads.activeThreadId()
    if (isStudent() && active) {
      const kg = studentScopeKg(agent)
      const priv = findStudentPrivateSessionForAgent(
        agent.id,
        threads.sessions(),
        kg
      )
      if (
        priv?.id === active ||
        cachedStudentPrivateThreadId(kg, agent.id) === active
      ) {
        return true
      }
    }
    return agent.kind === "main"
      ? isMainAgentActiveThread(agent, active)
      : active === mainThreadOf(agent)
  }
  const openBot = (agent: ChatAgent, event: MouseEvent): void => {
    finishSelection?.()
    const generation = ++openGeneration
    announceSidebarBurrowIfSwitching(pixelStageKeyFor(agent))
    const focusComposer = clickMovesFocusToComposer(event)
    const focusAfterOpen = () => {
      if (focusComposer) compose?.focusMainInput()
    }
    if (isStudent()) {
      const kg = studentScopeKg(agent)
      const thread = threads.activeThreadId()
      const selection = kg ? beginStudentThreadSelection(kg, thread) : undefined
      finishSelection = selection?.finish
      const existing = findStudentPrivateSessionForAgent(
        agent.id,
        threads.sessions(),
        kg
      )
      if (existing) {
        threads.registerThreadMetadata(existing, [agent])
        surfaces.openThread(existing.id)
        selection?.finish()
        focusAfterOpen()
        return
      }
      if (kg && selection) {
        const surface = mainSurface()
        void ensureStudentPrivateThread(kg, agent.id)
          .then((res) => {
            if (disposed || !isStudent() || studentScopeKg(agent) !== kg) return
            if (!res.ok) {
              notifyError(res.err, t, {
                operation: t(msg("Couldn't open this chat")),
                where: "Sidebar",
              })
              return
            }
            if (
              generation !== openGeneration ||
              !selection.isCurrent() ||
              mainSurface() !== surface ||
              threads.activeThreadId() !== thread
            )
              return
            threads.registerThreadMetadata(res.ok, [agent])
            invalidateStudentPrivateThreadQueries(queryClient, agent.id)
            surfaces.openThread(res.ok.id)
            focusAfterOpen()
          })
          .finally(selection.finish)
        return
      }
    }
    if (agent.kind === "main") surfaces.openMainAgent()
    else {
      threads.registerThreadMetadata(synthesizeAgentMainThread(agent), [agent])
      surfaces.openThread(mainThreadOf(agent))
    }
    focusAfterOpen()
  }
  const baseName = (agent: ChatAgent): string =>
    agent.kind === "main"
      ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
      : agent.name

  // Match the expanded pane even when a namesake is outside the render budget.
  const labels = createMemo(() => {
    const main = primary()
    return agentDisplayLabels(
      main ? [main, ...pane.others()] : pane.others(),
      baseName
    )
  })
  const agentName = (agent: ChatAgent) =>
    labels().get(agent.id) ?? baseName(agent)
  const agentLabel = (agent: ChatAgent) =>
    working().has(agent.id)
      ? agentName(agent) + " · " + t(msg("Working"))
      : agentName(agent)

  // An agent waiting on a decision outranks its unread replies, as in the pane.
  const status = (agent: ChatAgent): RailBadge | undefined => {
    const needsYou = agent.pendingApprovals ?? 0
    if (needsYou > 0)
      return {
        kind: "needs-you",
        count: needsYou,
        label:
          needsYou === 1
            ? t(msg("{{name}} needs your approval"), { name: agentName(agent) })
            : t(msg("{{name}} needs {{count}} approvals"), {
                name: agentName(agent),
                count: needsYou,
              }),
      }
    return unreadBadge(agent.unreadMessages ?? 0)
  }
  const unreadBadge = (unread: number): RailBadge | undefined =>
    unread > 0
      ? {
          kind: "unread",
          count: unread,
          label:
            unread === 1
              ? t(msg("1 unread message"))
              : t(msg("{{count}} unread messages"), { count: unread }),
        }
      : undefined

  // A heavy account lists hundreds of agents. The rail builds a slice at a
  // time as it scrolls near the end, and reads further directory pages
  // itself once the loaded ones are all on it. Faces are kept by agent id,
  // not position, as in the pane: the directory reorders by activity, and a
  // positional slice would swap a built face out whenever an agent moved up
  // from past the budget. Another account or space reads its directory from
  // the first page, and its rail starts from the first slice in its first
  // frame.
  let budget = RAIL_AGENT_SLICE
  let seenLoaded = 0
  const [grown, setGrown] = createSignal(0)
  const mountedIds = new Set<string>()
  const shown = createMemo(() => {
    grown()
    const all = pane.others()
    const loaded = directory.agents().length
    const present = new Set(all.map((agent) => agent.id))
    const hadFaces = mountedIds.size > 0
    for (const id of mountedIds) if (!present.has(id)) mountedIds.delete(id)
    // A directory that restarted (fewer pages loaded) or was replaced (none
    // of the built faces are in it) is another account's or space's.
    if (loaded < seenLoaded || (hadFaces && mountedIds.size === 0)) {
      budget = RAIL_AGENT_SLICE
      mountedIds.clear()
    }
    seenLoaded = loaded
    let left = budget - mountedIds.size
    return all.filter((agent) => {
      if (mountedIds.has(agent.id)) return true
      if (isOptimisticAgentId(agent.id) || isActive(agent)) {
        mountedIds.add(agent.id)
        return true
      }
      if (left <= 0) return false
      left -= 1
      mountedIds.add(agent.id)
      return true
    })
  })
  // Whether the rail's scroller is within reach of the last face. The state,
  // not the crossing, drives the read-ahead below: a page that lands while
  // the marker is already in reach must still be built.
  const [end, setEnd] = createSignal<HTMLElement>()
  const [near, setNear] = createSignal(
    typeof IntersectionObserver === "undefined"
  )
  createEffect(
    () => ({ element: end(), root: props.scroller() }),
    ({ element, root }) => {
      if (!element || !root || typeof IntersectionObserver === "undefined")
        return
      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1]
          if (entry) setNear(entry.isIntersecting)
        },
        { root, rootMargin: "240px 0px" }
      )
      observer.observe(element)
      return () => {
        observer.disconnect()
        setNear(false)
      }
    }
  )
  let requests = 0
  let lastLoaded = 0
  let lastKgID: string | undefined
  createEffect(
    () => ({
      kgID: props.studentKgID,
      near: near(),
      shown: shown().length,
      total: pane.others().length,
      more: directory.hasNextPage(),
      busy: directory.isFetching(),
      failed: directory.isError(),
      loaded: directory.agents().length,
    }),
    (state) => {
      // A new directory gets its own page-read bound.
      if (state.kgID !== lastKgID || state.loaded < lastLoaded) requests = 0
      lastKgID = state.kgID
      lastLoaded = state.loaded
      if (!state.near) return
      if (state.shown < state.total) {
        budget += RAIL_AGENT_SLICE
        setGrown((count) => count + 1)
        return
      }
      if (
        state.more &&
        !state.busy &&
        !state.failed &&
        requests < RAIL_DIRECTORY_REQUESTS
      ) {
        requests += 1
        void directory.fetchNextPage()
      }
    }
  )

  const ensureChatsPrimarySurface = (): void => {
    if (
      !shouldShowChatHistory(mainSurface()) ||
      mainSurface() === "temporary"
    ) {
      surfaces.openPrimary("chats")
    }
  }

  const openApp = (provider: string): void => {
    ensureChatsPrimarySurface()
    setSidebarDrill({ kind: "app", provider })
    navigation.openSidebar()
  }

  const navigateToChats = (): void => {
    ensureChatsPrimarySurface()
    navigation.openSidebar()
  }

  const openAgentHistory = (agent: ChatAgent, appOrigin?: "tile"): void => {
    ensureChatsPrimarySurface()
    setSidebarDrill({ kind: "agent", agent, appOrigin })
    navigation.openSidebar()
  }

  const visibleRailApps = createMemo(() => {
    const entries = [
      ...pane
        .apps()
        .filter((app) => !isChatAppHidden(messagingAppKey(app.provider)))
        .map((app) => ({
          key: messagingAppKey(app.provider),
          kind: "messaging" as const,
          app,
        })),
      ...(pane.aiApps?.() ?? [])
        .filter((agent) => !isChatAppHidden(aiAppKey(agent.id)))
        .map((agent) => ({
          key: aiAppKey(agent.id),
          kind: "ai" as const,
          agent,
        })),
    ]
    return sortChatApps(entries, chatAppOrder())
  })

  return (
    <>
      <Show
        when={
          !isStudent() || pane.others().length === 0 ? primary() : undefined
        }
      >
        {(main) => (
          <RailItem
            class="studio-rail__agent studio-rail__ditto"
            label={agentLabel(main())}
            current={isActive(main())}
            badge={status(main())}
            onClick={(event) => openBot(main(), event)}
            suppressMenu={isStudent()}
            onContextMenu={(event) => {
              contextMenus.openAgentContextMenu(event, main(), {
                displayName: agentName(main()),
                onShowHistory: () => openAgentHistory(main()),
                onNavigate: navigateToChats,
              })
            }}
          >
            <AgentAvatar
              listed
              agent={main()}
              size={32}
              working={working().has(main().id)}
              active={isActive(main())}
              mood={agentAvatarMood(main(), kgID())}
            />
          </RailItem>
        )}
      </Show>
      <Show when={!isStudent() && visibleRailApps().length > 0}>
        <span class="studio-rail__divider" aria-hidden="true" />
        <For each={visibleRailApps()} keyed={(entry) => entry.key}>
          {(entry) => (
            <Show
              when={entry().kind === "messaging"}
              fallback={(() => {
                const agent = () =>
                  (
                    entry() as {
                      key: string
                      kind: "ai"
                      agent: ChatAgent
                    }
                  ).agent
                return (
                  <RailItem
                    class="studio-rail__app"
                    label={aiAppName(agent())}
                    current={isAIAppActive(agent())}
                    badge={unreadBadge(agent().unreadMessages ?? 0)}
                    onClick={(event) => {
                      followAppHistory(event, agent())
                      openAgentHistory(agent(), "tile")
                    }}
                    onContextMenu={(event) =>
                      contextMenus.openAgentContextMenu(event, agent(), {
                        onShowHistory: () => openAgentHistory(agent(), "tile"),
                        onHide: () => hideChatApp(aiAppKey(agent().id)),
                        onNavigate: navigateToChats,
                      })
                    }
                  >
                    <AppAvatar
                      provider={sidebarAppLogoKey(agent())}
                      mcpClient
                      size={32}
                      active={isAIAppActive(agent())}
                    />
                  </RailItem>
                )
              })()}
            >
              {(() => {
                const app = () =>
                  (
                    entry() as {
                      key: string
                      kind: "messaging"
                      app: {
                        provider: string
                        total: number
                        pinned?: number
                        unread?: number
                      }
                    }
                  ).app
                return (
                  <RailItem
                    class="studio-rail__app"
                    label={APP_LABELS[app().provider] ?? app().provider}
                    current={activeApp() === app().provider}
                    badge={unreadBadge(app().unread ?? 0)}
                    onClick={(event) => {
                      const provider = app().provider
                      followAppHistory(event, provider)
                      openApp(provider)
                    }}
                    onContextMenu={(event) =>
                      contextMenus.openAppContextMenu(event, app(), {
                        onOpen: () => openApp(app().provider),
                        onHide: () =>
                          hideChatApp(messagingAppKey(app().provider)),
                      })
                    }
                  >
                    <AppAvatar
                      provider={app().provider}
                      size={32}
                      active={activeApp() === app().provider}
                    />
                  </RailItem>
                )
              })()}
            </Show>
          )}
        </For>
      </Show>
      <span class="studio-rail__divider" aria-hidden="true" />
      <For each={shown()} keyed={(agent) => agent.id}>
        {(agent) => (
          <RailItem
            class="studio-rail__agent"
            label={agentLabel(agent())}
            current={isActive(agent())}
            badge={status(agent())}
            onClick={(event) => openBot(agent(), event)}
            suppressMenu={isStudent()}
            onContextMenu={
              isOptimisticAgentId(agent().id)
                ? undefined
                : (event) => {
                    contextMenus.openAgentContextMenu(event, agent(), {
                      displayName: agentName(agent()),
                      onShowHistory: () => openAgentHistory(agent()),
                      onNavigate: navigateToChats,
                    })
                  }
            }
          >
            <AgentAvatar
              listed
              agent={agent()}
              size={32}
              working={working().has(agent().id)}
              active={isActive(agent())}
              mood={agentAvatarMood(agent(), kgID())}
            />
          </RailItem>
        )}
      </For>
      <Show when={directory.isError()}>
        <RailItem
          directoryRetry
          label={`${t(msg("Couldn’t load your agents."))} ${t(msg("Try again"))}`}
          onClick={(event) =>
            void retryAgentDirectory(event, directory.retry, () =>
              JSON.stringify([
                props.studentKgID,
                mainSurface(),
                threads.activeThreadId(),
              ])
            )
          }
        >
          <BrandIcon name="reset" />
        </RailItem>
      </Show>
      <div ref={setEnd} class="studio-rail__end" aria-hidden="true" />
      <Show when={!isStudent()}>
        <RailItem
          class="studio-rail__new-agent"
          label={t(msg("New agent"))}
          onClick={() => {
            // The pane's New agent: the same sheet.
            threads.setEditingSession(null)
            modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
          }}
        >
          <BrandIcon name="plus" />
        </RailItem>
      </Show>
    </>
  )
}

type RailBadge = {
  kind: "unread" | "needs-you"
  count: number
  label: string
}

/**
 * One rail button. Its name is a tooltip to the right (the rail's own
 * neighbour), never above, where it covered the button it names; its state
 * (unread, waiting on you) is a badge on its corner and part of its name.
 */
function RailItem(props: {
  label: string
  directoryRetry?: boolean
  /** The accessible name, when it differs from the tooltip's text. */
  ariaLabel?: string
  current?: boolean
  badge?: RailBadge
  class?: string
  onClick: (event: MouseEvent) => void
  suppressMenu?: boolean
  onContextMenu?: (event: SidebarContextMenuTrigger) => void
  children: JSX.Element
}) {
  const name = () =>
    props.badge
      ? `${props.ariaLabel ?? props.label}, ${props.badge.label}`
      : (props.ariaLabel ?? props.label)
  return (
    <Tooltip placement="right" gutter={10}>
      <TooltipTrigger
        type="button"
        class={`studio-rail__item ${props.class ?? ""}`}
        data-agent-directory-retry={props.directoryRetry ? "" : undefined}
        aria-label={name()}
        aria-current={props.current ? "page" : undefined}
        onClick={props.onClick}
        aria-keyshortcuts={
          props.onContextMenu && !props.suppressMenu ? "Shift+F10" : undefined
        }
        onContextMenu={(event: MouseEvent) => {
          if (props.suppressMenu) event.preventDefault()
          else props.onContextMenu?.(event)
        }}
        onKeyDown={(event: KeyboardEvent) => {
          // Cancel can return focus here before Enter is released.
          if (event.key === "Enter" && event.repeat && !isComposingKey(event))
            event.preventDefault()
          if (
            !props.onContextMenu ||
            props.suppressMenu ||
            event.key !== "F10" ||
            !event.shiftKey ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            isComposingKey(event) ||
            event.defaultPrevented
          )
            return
          event.preventDefault()
          event.stopPropagation()
          if (event.repeat) return
          const anchor = event.currentTarget
          if (!(anchor instanceof HTMLElement)) return
          props.onContextMenu({ anchor, returnFocusTo: anchor })
        }}
      >
        {props.children}
        <Show when={props.badge}>
          {(badge) => (
            <span
              class="studio-rail__badge"
              data-kind={badge().kind}
              aria-hidden="true"
            >
              {badge().count > 99 ? "99+" : badge().count}
            </span>
          )}
        </Show>
      </TooltipTrigger>
      <TooltipContent class="studio-rail__tooltip">
        {props.label}
      </TooltipContent>
    </Tooltip>
  )
}

function RailSkeleton() {
  return (
    <div class="studio-rail__skeleton" aria-hidden="true">
      <For each={[0, 1, 2, 3]}>{() => <span />}</For>
    </div>
  )
}
