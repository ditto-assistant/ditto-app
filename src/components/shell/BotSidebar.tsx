import { agentNameInSentence } from "@/lib/agentNameLimit"
import { countRepeatedNames } from "@/lib/attachmentRemoval"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { useAuth } from "@/hooks/useAuth"
import { createMobileAgentPins } from "./mobileAgentPins"
import { createMobilePinReorder } from "./mobilePinReorder"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { onAgentRestored } from "@/lib/agentGoneEvents"
import { deletedChatFromError } from "@/lib/deletedChats"
import { afterNextPaint } from "@/lib/deferredOpen"
import { setMobileHomeListed } from "@/lib/mobileHomeHistory"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { useSharedAgentsWithMe } from "@/hooks/useAgentShares"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { LocalChatRows, preloadLocalChats } from "@/desktop/lazy-local-chats"
import {
  channels,
  clearLocalSelection,
  initializeLocalChannels,
  localServiceName,
  refreshChannel,
} from "@/desktop/local-chat-state"
import { useCloudDiscordBot } from "@/desktop/useCloudDiscordBot"
import type { LocalService } from "@/desktop/local-chat-model"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { sharedChatAgent } from "@/components/threads/sharedChatAgent"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { agentDeleteFailure, notifyError } from "@/lib/errors"
import {
  holdFocusWhileDropped,
  isFocusDropped,
  restoreFocusIfDropped,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import {
  activeGraphIsStudent,
  beginStudentThreadSelection,
  cachedStudentPrivateThreadId,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  invalidateStudentPrivateThreadQueries,
  tryUseQueryClient,
} from "@/lib/studentPrivateThread"
import { clickMovesFocusToComposer } from "@/lib/clickMovesFocusToComposer"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { FLAG_FOLD_THREADS } from "@/api/features"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { isFoldedChat } from "@/lib/foldedThreads"
import { useUpdateChatAgent } from "@/hooks/useChatAgents"
import { useFeature } from "@/hooks/useFeatures"
import { useChatSections } from "@/hooks/useChatSections"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useInlineActionConfirm } from "@/hooks/useInlineActionConfirm"
import { mainSurface } from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import {
  announceSidebarBurrowIfSwitching,
  beginPixelStageSwitch,
  clearPendingPixelStage,
  pixelStageKeyFor,
} from "@/lib/pixelStage"
import { thinkingNameForAgent } from "@/components/shell/thinkingAgentName"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { msg, Plural, T, useAppLocale, useT } from "@/i18n"
import {
  compactChatTime,
  formatChatTimeDistance,
  timestampMs,
} from "@/lib/chatTimeDistance"
import { track } from "@/lib/analytics"
import { ignoreHeldKey } from "@/lib/ignoreHeldKey"
import { toast } from "@/lib/toast"
import {
  isDittoCodeSession,
  isRouterEndpointAgent,
  routerEndpointName,
} from "./dittoCodeFilter"
import {
  createMobileLongPress,
  type MobileLongPressOpen,
} from "@/lib/mobileLongPress"
import AgentAvatar from "./AgentAvatar"
import AppAvatar from "./AppAvatar"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import BackToAgents from "./BackToAgents"
import { BrandIcon } from "./Brand"
import AgentRowMenu from "./AgentRowMenu"
import ChatAppsSection from "./ChatAppsSection"
import GroupChatsSection from "@/components/group-chat/GroupChatsSection"
import { activeGroupChatId } from "@/lib/groupChatState"
import { useSidebarContextMenus } from "./contextMenus/useSidebarContextMenus"
import RemoteSessions from "./RemoteSessions"
import { AgentMutedThreadsSection } from "./AgentMutedThreadsSection"
import { AgentOwnedWorkflowsSection } from "@/components/workflows/AgentOwnedWorkflowsSection"
import ThreadRowMenu from "./ThreadRowMenu"
import { ThreadTitle } from "./ThreadTitle"
import {
  reportScopedProviderLane,
  setPendingMessagingRoute,
} from "@/lib/appPageRoutes"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
// Its lazy chunk would load these after the app stylesheet.
import "@/desktop/discord-channel-pins.css"
import "./DiscordDirectory.css"
import {
  agentAvatarMood,
  APP_LABELS,
  createAgentMembership,
  isMainAgentActiveThread,
  isOtherAppsContainer,
  mainThreadIdOf,
  recentThreadsByAgent,
  retryAgentDirectory,
  setSidebarDrill,
  sidebarAppDisplayName,
  sidebarAppMeta,
  sidebarDrill,
  type SidebarDrill,
  useAgentPaneDirectory,
  workingAgentIds,
} from "./agentPane"
import { isComposingKey } from "@/lib/isComposingKey"
import "./BotSidebar.css"

const CloudDiscordPane = lazy(() => import("./CloudDiscordDirectory"), {
  export: "CloudDiscordPane",
})

const agentDescription = (agent: ChatAgent): string => {
  const value = agent.metadata.description
  return typeof value === "string" ? value.trim() : ""
}

/**
 * Directory agents the pane loads by itself. The first page can hold nothing
 * listable (Ditto Code, connector agents and coding clients are filtered out,
 * and Ditto may sort later), so the pane reads on by itself rather than
 * showing a "Load older" button: while the loaded pages cannot fill a first
 * screen, and then whenever the reader scrolls near the last row built from
 * them (a heavy account's whole directory is not read on load). Bounded so a huge directory
 * cannot download forever; search still reaches the rest. Counted in agents,
 * so an older backend that clamps pages to 100 stops at the same size as the
 * current one (50, then 500), and in requests, so pages that add no listable
 * agents cannot keep the pane reading.
 */
const AUTO_DIRECTORY_AGENTS = 550
const AUTO_DIRECTORY_REQUESTS = 6

/** Agents whose recent threads the person folded, remembered per browser. */
const COLLAPSED_KEY = "ditto.v2.agentPane.collapsed"
function readCollapsed(): ReadonlySet<string> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(COLLAPSED_KEY) ?? "[]"
    )
    return new Set(
      Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string")
        : []
    )
  } catch {
    return new Set()
  }
}
function writeCollapsed(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...ids]))
  } catch {
    // Private windows and blocked storage just forget the fold.
  }
}

function WorkingLabel(props: { name: string; needsYou?: boolean }) {
  const t = useT()
  return (
    <span
      class={props.needsYou ? "sr-only" : "bot-row__working"}
      aria-label={t(msg("{{name}} is thinking…"), { name: props.name })}
    >
      <span class="bot-row__live" />
      <T>Working</T>
    </span>
  )
}

// Back and a failed retry can restore focus before Enter is released.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

// History, agent cards and custom sections can lose their focused row.
// Capture neighbors before the write, but find the restored row at Undo time.
function createChatRemovalFocus() {
  let releaseRemovalFocus: (() => void) | undefined
  onCleanup(() => releaseRemovalFocus?.())
  return (
    id: string,
    ids: readonly string[],
    root: HTMLElement,
    target: "section" | "row" | "menu",
    current: () => boolean,
    fallback: () => HTMLElement | null
  ) => {
    const control = (threadId: string) => {
      if (target === "section")
        return root.querySelector<HTMLElement>(
          `[data-section-thread-id="${CSS.escape(threadId)}"]`
        )
      const open = root.querySelector<HTMLElement>(
        `[data-chat-thread-id="${CSS.escape(threadId)}"]`
      )
      return target === "row"
        ? open
        : open?.parentElement?.querySelector<HTMLElement>(".thread-row-menu")
    }
    const index = ids.indexOf(id)
    const trigger = control(id)
    const neighbors = [ids[index + 1], ids[index - 1]]
    if (index < 0 || !trigger) return () => {}
    releaseRemovalFocus?.()
    let pending = true
    releaseRemovalFocus = holdFocusWhileDropped(() => {
      if (!pending || !current() || trigger.isConnected) return
      pending = false
      for (const neighbor of neighbors) {
        const target = neighbor && control(neighbor)
        if (target) return target
      }
      return fallback()
    })
    return () => {
      if (!current()) return
      releaseRemovalFocus?.()
      let restoring = true
      releaseRemovalFocus = holdFocusWhileDropped(() => {
        if (!restoring || !current() || !isFocusDropped()) return
        const restored = control(id)
        if (restored) restoring = false
        return restored
      })
    }
  }
}

/** Recent threads shown under Ditto and under every other agent. */
const MAIN_RECENT_LIMIT = 5
const AGENT_RECENT_LIMIT = 3
// Agent rows mounted in the first frame. A row (avatar, menu trigger, recent
// threads) costs ~8 ms of main thread at 4× CPU throttle, so building a few
// hundred in one task held the composer dead for seconds on a heavy
// account's first load (DITTO-2237). A first screenful paints at once and
// the rest follow a slice per frame; the finished list is the same.
const FIRST_AGENT_ROWS = 16
// Rows are built only as the pane scrolls near them: a heavy account lists
// hundreds of agents and nobody reads past the first screens on load, so the
// rest (and the directory pages behind them) wait until the reader scrolls
// within this distance of the last built row.
const AGENT_ROWS_AHEAD = "800px 0px"
// Each later slice is sized from how long the previous one took, mount and
// render together (including up to a frame of waiting for vsync), so a slice
// stays under the 50 ms long-task line on any device and input keeps flowing.
const AGENT_ROW_SLICE_MS = 40
const AGENT_ROW_SLICE_MIN = 2
const AGENT_ROW_SLICE_MAX = 48

/**
 * The left pane: Ditto agents and nothing else (DITTO-1753).
 *
 * Agents come from the agent directory, a bounded server-paged list ordered
 * by pinned and latest activity. Ditto, the main agent, leads. Under each
 * agent sit only its pinned threads and the ones active in the last day,
 * read from the threads page the shell already loaded; older threads stay in
 * the agent's history, its drill-in, which loads them only when opened.
 * Opening an agent opens its conversation where it left off; a new thread is
 * started on purpose from the agent's ··· menu, and its full history is in the
 * same menu. Messaging apps and coding clients share the Apps grid.
 */
export default function BotSidebar(props: {
  onNavigate?: () => void
  /**
   * The phone home screen (option A inbox): Ditto and every agent show their
   * newest message and when it arrived, like a messaging app's chat list.
   */
  mobile?: boolean
}) {
  const t = useT()
  const { locale } = useAppLocale()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const chrome = useShellChrome()
  const compose = useOptionalComposeContext()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const modal = useModal()
  const { showConfirmationDialog } = useConfirmationDialog()
  const contextMenus = useSidebarContextMenus()
  onSettled(() => {
    const activeBridge =
      typeof window !== "undefined" ? window.dittoDesktop?.channels : undefined
    if (typeof activeBridge?.channelStatus !== "function") {
      return
    }
    let disposed = false
    const warmConnectedGoogleMessages = () => {
      const gmState = channels().googlemessages
      if (
        disposed ||
        window.dittoDesktop?.channels !== activeBridge ||
        gmState?.bridge !== activeBridge ||
        !gmState?.status?.connected
      ) {
        return
      }
      initializeLocalChannels()
      void preloadLocalChats()
    }
    const gmState = channels().googlemessages
    if (!gmState?.status || gmState.bridge !== activeBridge) {
      void refreshChannel("googlemessages", { queueIfInFlight: false }).then(
        warmConnectedGoogleMessages
      )
    } else {
      warmConnectedGoogleMessages()
    }
    return () => {
      disposed = true
    }
  })
  const longPress = createMobileLongPress({ enabled: () => !!props.mobile })
  onCleanup(longPress.dispose)
  const { isThreadStreaming, streamingThreadIds, threadAgentId } =
    useThreadStreaming()
  const pane = useAgentPaneDirectory()
  const sharedWithMe = useSharedAgentsWithMe()
  const registeredShared = new Map<
    string,
    { mainThreadId: string; agentId: string }
  >()
  createEffect(
    () => ({
      loading: sharedWithMe.isLoading(),
      list: sharedWithMe.agents(),
    }),
    ({ loading, list }) => {
      if (loading || registeredShared.size === 0) return
      const activeKeys = new Set(
        list.map((item) => `${item.ownerUid}:${item.id}`)
      )
      for (const [key, entry] of registeredShared.entries()) {
        if (activeKeys.has(key)) continue
        registeredShared.delete(key)
        const threadStillShared = list.some(
          (item) => item.mainThreadId === entry.mainThreadId
        )
        const agentStillShared = list.some((item) => item.id === entry.agentId)
        if (!threadStillShared) {
          threads.unregisterThreadMetadata?.(
            entry.mainThreadId,
            agentStillShared ? undefined : entry.agentId
          )
        }
      }
    }
  )
  const { directory, agents, primary } = pane
  const agentsListed = () => !directory.isPending() || agents().length > 0
  // The shell builds the chat hidden behind the phone home after this.
  createEffect(
    () => !!props.mobile && agentsListed(),
    (listed) => {
      if (listed) setMobileHomeListed(true)
    }
  )
  // Every agent with a reply in flight animates, not just the open one. A
  // fallback Main (Personal or a fresh Space) is not in the directory yet, so
  // include it explicitly while its first reply streams (DITTO-2163).
  const working = createAgentMembership(() => {
    const ids = streamingThreadIds()
    if (!ids.length) return new Set<string>()
    const main = primary()
    const list = agents()
    return workingAgentIds(
      ids,
      threads.sessions(),
      main && !list.includes(main) ? [main, ...list] : list,
      threadAgentId
    )
  })
  const isWorking = (agent: ChatAgent): boolean => working().has(agent.id)
  const updateAgent = useUpdateChatAgent()
  const sections = useChatSections()
  const archivingAgentIds = new Set<string>()
  // Hidden at once on archive or delete, before the directory refetch lands.
  // Agent id to main chat id, which is what Archived agents restores.
  const [archived, setArchived] = createSignal<ReadonlyMap<string, string>>(
    new Map()
  )
  const others = createMemo(() =>
    pane.others().filter((agent) => !archived().has(agent.id))
  )
  const kgID = useActiveGraphKgID()
  const activeGraph = useActiveGraphState()
  const isStudent = () => activeGraphIsStudent(activeGraph())
  const { user } = useAuth()
  const mobilePins = () => !!props.mobile && !isStudent()
  const pinScope = () => JSON.stringify(["home-pins", user()?.uid, kgID()])
  const pins = createMobileAgentPins({
    scope: pinScope,
    enabled: mobilePins,
    others,
    press: longPress,
    save: (agent, pinned) =>
      updateAgent.mutate({
        agentId: agent.id,
        kg: agent.kgId || undefined,
        input: { pinned },
      }),
  })
  const [reorderStatus, setReorderStatus] = createSignal("")
  const reorder = createMobilePinReorder({
    pinned: pins.pinned,
    scope: pinScope,
    setOrder: pins.setOrder,
    onMoved: (agent, position, total) =>
      setReorderStatus(
        t(msg("Moved {{name}} to position {{position}} of {{total}}"), {
          name: agentName(agent),
          position,
          total,
        })
      ),
  })
  const sessionById = createMemo(
    () => new Map(threads.sessions().map((session) => [session.id, session]))
  )
  const groupedAgents = createMemo(() => {
    const all = mobilePins() ? others().filter((a) => !a.pinned) : others()
    if (!sections.available())
      return [{ id: "", name: "", agents: all, threadIds: [] as string[] }]
    const entries = sections.sections().map((section) => {
      const sectionAgentIds = sections.agentsAvailable()
        ? new Set(section.agentIds)
        : undefined
      return {
        id: section.id,
        name: section.name,
        // Folded chats are pills in their agent's chat, not section rows. A
        // section row whose thread has not loaded yet could be either, so it
        // waits; sessions (MCP, coding clients) stay.
        threadIds: section.threadIds.filter((id) => {
          const session = sessionById().get(id)
          if (!session)
            return !threadsFolded() && !threads.isLocallyArchived(id)
          return (
            session.status !== "archived" &&
            (!threadsFolded() || !isFoldedChat(session))
          )
        }),
        agents: sectionAgentIds
          ? all.filter((agent) => sectionAgentIds.has(agent.id))
          : [],
      }
    })
    if (!sections.agentsAvailable()) {
      entries.push({ id: "", name: "", agents: all, threadIds: [] })
      return entries
    }
    const assigned = new Set(
      sections.sections().flatMap((section) => section.agentIds)
    )
    const unassigned = all.filter((agent) => !assigned.has(agent.id))
    if (unassigned.length || !entries.length)
      entries.push({
        id: "",
        name: entries.length ? t(msg("Unassigned")) : "",
        agents: unassigned,
        threadIds: [],
      })
    return entries
  })
  // How many agent rows may be mounted so far (see FIRST_AGENT_ROWS). It only
  // grows, and a built row stays mounted while its agent is listed.
  const [agentRowBudget, setAgentRowBudget] = createSignal(FIRST_AGENT_ROWS)
  const agentRowCount = createMemo(() =>
    groupedAgents().reduce((count, group) => count + group.agents.length, 0)
  )
  let agentRowSlice = 4
  // When the last slice started mounting, to time it with the frame it caused.
  let agentRowSliceStarted = 0
  // The marker after the last built row, and whether the pane's scroller is
  // within AGENT_ROWS_AHEAD of it. A hidden pane (closed drawer) is not near,
  // so it builds its first screenful and nothing more. Without
  // IntersectionObserver every row is built, as before.
  const [rowsEnd, setRowsEnd] = createSignal<HTMLElement>()
  const [nearRowsEnd, setNearRowsEnd] = createSignal(
    typeof IntersectionObserver === "undefined"
  )
  createEffect(
    () => rowsEnd(),
    (element) => {
      if (!element || typeof IntersectionObserver === "undefined") return
      let observer: IntersectionObserver | undefined
      let attaching: MutationObserver | undefined
      // The marker can be created while its subtree is still detached (a
      // loading boundary builds it off-document); its scroller is only known
      // once it is attached, so wait for that before observing.
      const observe = (): void => {
        if (!element.isConnected) return
        attaching?.disconnect()
        attaching = undefined
        observer = new IntersectionObserver(
          (entries) => {
            const entry = entries[entries.length - 1]
            if (entry) setNearRowsEnd(entry.isIntersecting)
          },
          {
            // The scroller, not the viewport: rootMargin only reaches past
            // the root, and the scroller would clip the marker before it.
            root: element.closest(".studio-sidebar-scroll"),
            rootMargin: AGENT_ROWS_AHEAD,
          }
        )
        observer.observe(element)
      }
      observe()
      if (!observer) {
        attaching = new MutationObserver(observe)
        attaching.observe(document, { childList: true, subtree: true })
      }
      return () => {
        attaching?.disconnect()
        observer?.disconnect()
        setNearRowsEnd(false)
      }
    }
  )
  createEffect(
    () => ({
      budget: agentRowBudget(),
      total: agentRowCount(),
      near: nearRowsEnd(),
    }),
    ({ budget, total, near }) => {
      if (budget >= total || !near) {
        // Idle until the directory grows or the reader scrolls near the end;
        // do not time across the gap.
        agentRowSliceStarted = 0
        return
      }
      // Yield a frame (and the input queue behind it) before the next slice.
      let timer: ReturnType<typeof setTimeout> | undefined
      const frame = requestAnimationFrame(() => {
        // Runs after the frame that laid out and painted the last slice, so
        // the time since that slice started is its whole cost: mounting the
        // rows, then the style and layout they caused in a long list, which
        // timing the mount alone missed and which grows with the list.
        timer = setTimeout(() => {
          const now = performance.now()
          if (agentRowSliceStarted > 0) {
            const spent = Math.max(1, now - agentRowSliceStarted)
            // At most double or halve per step, so one quick slice cannot
            // overshoot into a long one.
            const ratio = Math.min(2, Math.max(0.5, AGENT_ROW_SLICE_MS / spent))
            agentRowSlice = Math.min(
              AGENT_ROW_SLICE_MAX,
              Math.max(AGENT_ROW_SLICE_MIN, Math.round(agentRowSlice * ratio))
            )
          }
          agentRowSliceStarted = now
          setAgentRowBudget(budget + agentRowSlice)
        })
      })
      return () => {
        cancelAnimationFrame(frame)
        if (timer !== undefined) clearTimeout(timer)
      }
    }
  )
  // Rows are kept by agent id, not position: the directory reorders by
  // activity, and a positional slice would swap a built row out for a new
  // one when an agent moves up while the list is still filling in. New rows
  // fill whatever budget is left, in directory order. A new agent that sorts
  // inside the stretch already built (one just created, or one that just
  // moved up) is always built: otherwise it would be missing from the list
  // the reader is looking at until they scrolled to the end of it. The
  // stretch only grows as rows are built, so a built row moving down does
  // not pull every row above its new place in at once. Stretch rows still
  // spend the slice budget; past it, one per pass may be built (and is added
  // to an allowance, so the next new agent is not crowded out by it), which
  // keeps a large reorder from mounting the whole stretch in one frame. The
  // allowance counts only such rows still in the directory, so creating and
  // deleting agents, or switching Space, cannot inflate it.
  const mountedAgentIds = new Set<string>()
  const stretchChargedIds = new Set<string>()
  let builtThrough = -1
  const mountedGroups = createMemo(() => {
    const groups = groupedAgents()
    let present = 0
    let stretchAllowance = 0
    for (const group of groups)
      for (const agent of group.agents)
        if (mountedAgentIds.has(agent.id)) {
          present += 1
          if (stretchChargedIds.has(agent.id)) stretchAllowance += 1
        }
    let left = agentRowBudget() + stretchAllowance - present
    const boundary = Math.min(builtThrough, present - 1)
    let reached = boundary
    let overBudget = false
    let position = 0
    const result = groups.map((group) => {
      const agents = group.agents.filter((agent) => {
        const at = position
        position += 1
        if (mountedAgentIds.has(agent.id)) return true
        if (left > 0) left -= 1
        else if (at <= boundary && !overBudget) {
          overBudget = true
          stretchChargedIds.add(agent.id)
        } else return false
        mountedAgentIds.add(agent.id)
        reached = Math.max(reached, at)
        return true
      })
      return agents.length === group.agents.length
        ? group
        : { ...group, agents }
    })
    builtThrough = reached
    return result
  })
  const [editingSection, setEditingSection] = createSignal("")
  const [sectionName, setSectionName] = createSignal("")
  const createSectionFor = async (agent: ChatAgent) => {
    const created = await sections.createForAgent(
      t(msg("New section")),
      agent.id
    )
    if (created) {
      setSectionName(created.name)
      setEditingSection(created.id)
    }
  }
  const saveSectionName = () => {
    const id = editingSection()
    if (!id) return
    setEditingSection("")
    if (
      sectionName() === groupedAgents().find((group) => group.id === id)?.name
    )
      return
    void sections.rename(id, sectionName())
  }
  const [collapsed, setCollapsed] =
    createSignal<ReadonlySet<string>>(readCollapsed())
  const isCollapsed = (agent: ChatAgent) => collapsed().has(agent.id)
  const toggleCollapsed = (agent: ChatAgent): void => {
    const next = new Set(collapsed())
    if (next.has(agent.id)) next.delete(agent.id)
    else next.add(agent.id)
    setCollapsed(next)
    writeCollapsed(next)
  }

  const queryClient = tryUseQueryClient()
  const sectionDeleteConfirm = useInlineActionConfirm(
    () => kgID() || "personal"
  )
  // Number the full directory in Move to order, even before every row mounts.
  const sectionLabels = createMemo(() => {
    const directory = sections.sections()
    // Preserve the built-in group's accessible name only when it is present.
    const builtin = groupedAgents().find((group) => !group.id)
    const reserved = builtin ? [builtin.name || t(msg("Agents"))] : []
    const names = countRepeatedNames([
      ...directory.map((section) => section.name),
      ...reserved,
    ])
    const labels = new Map<string, string>()
    const used = new Set(reserved)
    directory.forEach((section, index) => {
      const { name, n, total } = names[index]!
      let label =
        total > 1
          ? t(msg("{{name}} ({{n}} of {{total}})"), { name, n, total })
          : name
      // A literal section name can also match a numbered label.
      while (used.has(label)) label += ` · ${index + 1}`
      used.add(label)
      labels.set(section.id, label)
    })
    return labels
  })
  const sectionLabel = (section: { id: string; name: string }) =>
    sectionLabels().get(section.id) ?? section.name
  const armedSectionDeleteLabel = createMemo(() => {
    for (const section of sections.sections()) {
      if (sectionDeleteConfirm.isArmed(section.id)) {
        return t(
          msg(
            "Confirm delete section {{name}}. Press again to delete, or press Escape to cancel."
          ),
          { name: sectionLabel(section) }
        )
      }
    }
    return ""
  })
  // A direct rail switch should start a fresh search and query, while
  // refreshed metadata for the same history should preserve its filter.
  const historyKey = () => {
    const drill = sidebarDrill()
    if (drill?.kind === "agent") return `agent:${drill.agent.id}`
    if (drill?.kind === "app") return `app:${drill.provider}`
    return null
  }
  const leaveDrill = () => {
    setPendingMessagingRoute(null)
    setSidebarDrill(null)
  }
  let autoRequests = 0
  let lastLoaded = 0
  let lastKgID: string | undefined
  // A section lists the agents filed in it wherever they sit in the
  // directory, so with filed agents the pane reads ahead as it always did.
  const readsAhead = createMemo(
    () =>
      sections.agentsAvailable() &&
      sections.sections().some((section) => section.agentIds.length > 0)
  )
  createEffect(
    () => ({
      kgID: kgID(),
      more: directory.hasNextPage(),
      busy: directory.isFetching(),
      failed: directory.isError(),
      loaded: directory.agents().length,
      listable: agentRowCount(),
      // The next page is wanted once the reader nears the end of the rows
      // already built from the pages loaded, or while those pages cannot
      // fill a first screen (non-agent rows like coding clients, MCP
      // containers, or Router endpoints are filtered out of the pane).
      wanted:
        readsAhead() ||
        agentRowCount() < FIRST_AGENT_ROWS ||
        (nearRowsEnd() && agentRowBudget() >= agentRowCount()),
    }),
    (state) => {
      // A new Space or a reset/collapsed directory gets its own bounded
      // page-read allowance (still capped at AUTO_DIRECTORY_REQUESTS per reset).
      if (state.kgID !== lastKgID || state.loaded < lastLoaded) {
        autoRequests = 0
      }
      lastKgID = state.kgID
      lastLoaded = state.loaded
      if (!state.more || state.busy || state.failed || !state.wanted) return
      if (state.listable >= AUTO_DIRECTORY_AGENTS) return
      if (autoRequests >= AUTO_DIRECTORY_REQUESTS) return
      autoRequests += 1
      void directory.fetchNextPage()
    }
  )

  // Folded chats (DITTO-2110) live as pills in each agent's main chat, so
  // under the flag an agent's rows are only its sessions (MCP, coding
  // clients), which have no pill.
  const recent = createMemo(() =>
    recentThreadsByAgent(
      threads
        .sessions()
        .filter((session) => !(threadsFolded() && isFoldedChat(session)))
        .filter((session) => session.pinned || !sections.sectionOf(session.id)),
      agents(),
      Date.now(),
      (agent) =>
        agent.kind === "main" ? MAIN_RECENT_LIMIT : AGENT_RECENT_LIMIT
    )
  )
  const recentOf = (agent: ChatAgent): Session[] => recent().get(agent.id) ?? []

  const mainThreadOf = (agent: ChatAgent): string => mainThreadIdOf(agent)
  const onChat = () => mainSurface() === "chat"
  // Start the orb immediately. On desktop, coalesce the click in a microtask
  // so the transcript and its first read don't wait for a sidebar-only frame
  // (animation frames can stall in a background desktop window). On mobile
  // paint the selection first to keep slow surface mounts off the tap frame.
  // Navigation elsewhere still wins over a pending open.
  const scheduleOpen = (open: () => void): (() => void) => {
    if (props.mobile) return afterNextPaint(open)
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) open()
    })
    return () => {
      cancelled = true
    }
  }
  const [pendingAgentId, setPendingAgentId] = createSignal<string | null>(null)
  let pendingStageToken: number | undefined
  let pendingOpen: (() => void) | undefined
  let cancelPendingOpen: (() => void) | undefined
  const navigationState = (): string =>
    `${mainSurface()}|${threads.activeThreadId() ?? ""}`
  // Taken at the LATEST click: a navigation between two clicks belongs before
  // the second one, so it must not cancel it.
  let atClick = ""
  // A private thread can finish loading long after the scheduled open runs.
  let openGeneration = 0
  let selection: ReturnType<typeof beginStudentThreadSelection> | undefined
  let disposed = false
  const queueAgentOpen = (agent: ChatAgent, open: () => void): void => {
    selection?.finish()
    // The redirect can settle before the scheduled open, especially on mobile.
    const kg = isStudent() && kgID()
    selection = kg
      ? beginStudentThreadSelection(kg, threads.activeThreadId())
      : undefined
    openGeneration++
    pendingOpen = open
    atClick = navigationState()
    // Queue navigation before the preview signals schedule Solid's flush.
    // Desktop can commit the transcript and the orb in the same microtask
    // checkpoint. Mobile keeps its separate post-paint navigation.
    cancelPendingOpen ??= scheduleOpen(() => {
      const run = pendingOpen
      const token = pendingStageToken
      pendingOpen = undefined
      pendingStageToken = undefined
      cancelPendingOpen = undefined
      let committed = false
      try {
        if (
          navigationState() === atClick &&
          (!selection || selection.isCurrent())
        ) {
          run?.()
          committed = true
        }
      } finally {
        setPendingAgentId(null)
        if (committed) {
          // Keep the pending preview alive through the current flush so
          // PixelCompanion's claim effect runs before the sidebar orb bridge
          // clears.
          queueMicrotask(() => clearPendingPixelStage(token))
        } else {
          selection?.finish()
          clearPendingPixelStage(token)
          const active = agents().find(isActive)
          announceSidebarBurrowIfSwitching(
            active ? pixelStageKeyFor(active) : "main"
          )
        }
      }
    })
    setPendingAgentId(agent.id)
    pendingStageToken = beginPixelStageSwitch(agent)
  }
  // Any other open from this pane supersedes a pending agent open;
  // otherwise that callback would reopen the agent over it.
  const dropPendingOpen = (): void => {
    selection?.finish()
    openGeneration++
    cancelPendingOpen?.()
    cancelPendingOpen = undefined
    pendingOpen = undefined
    const token = pendingStageToken
    pendingStageToken = undefined
    setPendingAgentId(null)
    clearPendingPixelStage(token)
  }
  onCleanup(() => {
    disposed = true
    selection?.finish()
    openGeneration++
    cancelPendingOpen?.()
    if (pendingStageToken !== undefined) {
      clearPendingPixelStage(pendingStageToken)
      pendingStageToken = undefined
    }
  })

  /**
   * The row's selection: a click not yet opened wins over the open chat.
   * Phone home is a full-screen inbox (not a pane beside an open chat), so no
   * agent row is marked selected there.
   */
  const isShownActive = (agent: ChatAgent): boolean => {
    if (props.mobile) return false
    const pending = pendingAgentId()
    return pending !== null ? pending === agent.id : isActive(agent)
  }
  const isActive = (agent: ChatAgent): boolean => {
    if (activeGroupChatId()) return false
    // A Main draft (launch, or Ditto before Main exists) is Ditto's too.
    if (
      agent.kind === "main" &&
      mainSurface() === "new-chat" &&
      pendingAgentThread()?.main
    )
      return true
    if (!onChat()) return false
    const active = threads.activeThreadId()
    if (isStudent() && active) {
      const currentKg = kgID()
      const priv = findStudentPrivateSessionForAgent(
        agent.id,
        threads.sessions(),
        currentKg
      )
      if (
        priv?.id === active ||
        cachedStudentPrivateThreadId(currentKg, agent.id) === active
      ) {
        return true
      }
    }
    return agent.kind === "main"
      ? isMainAgentActiveThread(agent, active)
      : active === mainThreadOf(agent)
  }
  const baseName = (agent: ChatAgent): string =>
    agent.kind === "main"
      ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
      : agent.name

  // Include pins and collapsed sections so hiding a namesake keeps the label.
  const labels = createMemo(() => {
    const main = primary()
    const list = main ? [main, ...others()] : others()
    return agentDisplayLabels(list, baseName)
  })
  const agentName = (agent: ChatAgent) =>
    labels().get(agent.id) ?? baseName(agent)
  const agentSentenceLabel = (agent: ChatAgent): string => {
    const base = baseName(agent)
    return agentNameInSentence(base, agentName(agent).slice(base.length))
  }

  // Every agent, Ditto included, opens on its conversation's latest messages;
  // no thread is created. Threads are started only on purpose (New Thread in
  // the ··· menu) or opened from the list (DITTO-1753).
  const openBot = (agent: ChatAgent, event: MouseEvent): void => {
    const focusComposer = clickMovesFocusToComposer(event)
    queueAgentOpen(agent, () => {
      if (isStudent()) {
        const currentKg = kgID()
        const existing = findStudentPrivateSessionForAgent(
          agent.id,
          threads.sessions(),
          currentKg
        )
        if (existing) {
          threads.registerThreadMetadata(existing, [agent])
          surfaces.openThread(existing.id)
          selection?.finish()
          props.onNavigate?.()
          if (focusComposer) {
            compose?.focusMainInput()
          }
          return
        }
        if (currentKg) {
          const generation = openGeneration
          const requestSelection = selection
          void ensureStudentPrivateThread(currentKg, agent.id)
            .then((res) => {
              if (disposed || !isStudent() || kgID() !== currentKg) return
              if (!res.ok) {
                notifyError(res.err, t, {
                  operation: t(msg("Couldn't open this chat")),
                  where: "Sidebar",
                })
                return
              }
              if (
                generation !== openGeneration ||
                (requestSelection && !requestSelection.isCurrent()) ||
                navigationState() !== atClick
              )
                return
              threads.registerThreadMetadata(res.ok, [agent])
              invalidateStudentPrivateThreadQueries(queryClient, agent.id)
              surfaces.openThread(res.ok.id)
              props.onNavigate?.()
              if (focusComposer) {
                compose?.focusMainInput()
              }
            })
            .finally(requestSelection?.finish)
          return
        }
      }
      selection?.finish()
      if (agent.kind === "main") surfaces.openMainAgent()
      else {
        threads.registerThreadMetadata(synthesizeAgentMainThread(agent), [
          agent,
        ])
        surfaces.openThread(mainThreadOf(agent))
      }
      props.onNavigate?.()
      if (focusComposer) {
        compose?.focusMainInput()
      }
    })
  }
  const openRecent = (agent: ChatAgent, session: Session): void => {
    dropPendingOpen()
    announceSidebarBurrowIfSwitching(pixelStageKeyFor(agent))
    threads.registerThreadMetadata(session, [agent])
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }

  const hideAgent = (agent: ChatAgent): void => {
    const threadId = mainThreadOf(agent)
    setArchived((hidden) => new Map(hidden).set(agent.id, threadId))
  }
  const showAgents = (
    isBack: (agentId: string, threadId: string) => boolean
  ): void => {
    setArchived(
      (hidden) => new Map([...hidden].filter(([id, chat]) => !isBack(id, chat)))
    )
  }
  onCleanup(
    onAgentRestored((mainThreadId) =>
      showAgents((_, threadId) => threadId === mainThreadId)
    )
  )
  const restoreAgent = async (
    agentId: string,
    kg: string | undefined
  ): Promise<void> => {
    try {
      await updateAgent.mutate({
        agentId,
        kg,
        input: { status: "active" },
      })
      showAgents((id) => id === agentId)
    } catch {
      // useUpdateChatAgent reports the failure.
    }
  }
  let sidebarRoot: HTMLDivElement | undefined
  let releaseRowFocus: (() => void) | undefined
  onCleanup(() => releaseRowFocus?.())
  const rowSelector = ".bot-row, .bot-primary__line, .home-pin"
  const agentButtons = (): HTMLElement[] => [
    ...(sidebarRoot?.querySelectorAll<HTMLElement>("[data-agent-thread]") ??
      []),
  ]
  /**
   * For a change that removes the focused control: focuses the first of these
   * agents still listed, on its actions button when `onMenu`.
   */
  const holdFocusOnAgent = (
    threadIds: (string | undefined)[],
    onMenu: boolean
  ): void => {
    releaseRowFocus?.()
    releaseRowFocus = holdFocusWhileDropped(() => {
      const buttons = agentButtons()
      for (const threadId of threadIds) {
        const button = buttons.find((el) => el.dataset.agentThread === threadId)
        if (!button) continue
        const menu = onMenu
          ? button
              .closest(rowSelector)
              ?.querySelector<HTMLElement>(".agent-row-menu")
          : null
        return menu ?? button
      }
      return null
    })
  }
  /**
   * Archiving or deleting removes the row that holds focus. Call before the write: its
   * response can drop the row from the agent list before the caller resumes.
   * Then run the result: focus moves to the same control on the next agent,
   * else the previous one, unless the person has moved elsewhere meanwhile.
   */
  const planRemovalFocus = (
    agent: ChatAgent,
    asked: boolean
  ): (() => void) | undefined => {
    const active = document.activeElement
    const row = active?.closest(rowSelector)
    if (!active || !row || !sidebarRoot?.contains(row)) return
    const buttons = agentButtons()
    const index = buttons.findIndex((el) => row.contains(el))
    const threadIds = buttons.map((el) => el.dataset.agentThread)
    if (index < 0 || threadIds[index] !== mainThreadOf(agent)) return
    const onMenu = !!active.closest(".agent-row-menu")
    return () => {
      // A dialog that asked first still holds focus, and drops it on closing.
      if (!asked && !isFocusDropped() && !row.contains(document.activeElement))
        return
      holdFocusOnAgent(
        [...threadIds.slice(index + 1), ...threadIds.slice(0, index).reverse()],
        onMenu
      )
    }
  }
  /**
   * For a write that takes the agent out of the pane. Call before the write,
   * and the result after it succeeds: hides the row, leaves the agent's pages
   * and its open chat, and moves focus to a nearby agent. `asked` when a dialog
   * confirms the write in between.
   */
  const planAgentRemoval = (
    agent: ChatAgent,
    asked = false
  ): ((keepOpen?: boolean) => void) => {
    const moveFocus = planRemovalFocus(agent, asked)
    const wasActive = isActive(agent)
    const listed = agents()
    const at = listed.findIndex((row) => row.id === agent.id)
    const nearby = [
      ...listed.slice(at + 1),
      ...listed.slice(0, Math.max(at, 0)).reverse(),
    ].map(mainThreadOf)
    return (keepOpen = false) => {
      moveFocus?.()
      hideAgent(agent)
      const drill = sidebarDrill()
      if (drill?.kind === "agent" && drill.agent.id === agent.id) {
        // Removed from its All chats page, which goes away with the agent.
        leaveDrill()
        holdFocusOnAgent(nearby, true)
      }
      if (keepOpen) return
      // Deleting also clears the selection, so its chat may not read as open.
      if (isActive(agent) || (wasActive && !threads.activeThreadId()))
        surfaces.openMainAgent()
    }
  }
  // Archive, not delete: the agent leaves the pane and its chats stay in
  // Archive, so it can come back immediately via Undo or from Archived.
  const archiveAgent = async (agent: ChatAgent): Promise<void> => {
    // Undo can run after navigation. Bind both writes to the original row.
    const agentId = agent.id
    const kg = agent.kgId || undefined
    if (archivingAgentIds.has(agentId)) return
    // Removing the row can also remove its distinguishing suffix.
    const name = agentSentenceLabel(agent)
    archivingAgentIds.add(agentId)
    // A held Enter must not go on to press the control that gets focus next.
    ignoreHeldKey()
    const leaveAgent = planAgentRemoval(agent)
    try {
      await updateAgent.mutate({
        agentId,
        kg,
        input: { status: "archived" },
      })
    } catch (error) {
      // useUpdateChatAgent reports the failure. An agent deleted somewhere else
      // also leaves the list, and its chat unless that has unsent text.
      const deleted = deletedChatFromError(error)
      if (deleted)
        leaveAgent(
          threads.dropDeletedChat(mainThreadOf(agent), deleted, {
            kgID: agent.kgId || "",
          })
        )
      return
    } finally {
      archivingAgentIds.delete(agentId)
    }
    leaveAgent()
    toast.success(t(msg("{{name}} archived"), { name }), {
      duration: 8_000,
      action: {
        label: t(msg("Undo")),
        onClick: () => {
          // The toast goes away with its focused button: go to the agent that
          // comes back.
          ignoreHeldKey()
          holdFocusOnAgent([mainThreadOf(agent)], true)
          void restoreAgent(agentId, kg)
        },
      },
    })
  }

  // Permanent, unlike Archive, so it asks first and names the way to keep it.
  const deleteAgent = (agent: ChatAgent): void => {
    // The answer can come after a switch: bind the write to the agent's Space.
    const kgID = agent.kgId || ""
    const name = agentSentenceLabel(agent)
    // The menu has just given focus back to the row. The dialog takes it next.
    const leaveAgent = planAgentRemoval(agent, true)
    showConfirmationDialog({
      title: t(msg("Delete “{{name}}” forever?"), { name }),
      content:
        agent.threadCount > 1
          ? t(
              msg(
                "This agent, the messages in its main chat and what Ditto remembers from them will be permanently deleted. Its other chats are kept. This can't be undone. To keep everything, archive the agent instead."
              )
            )
          : t(
              msg(
                "This agent, its messages and what Ditto remembers from them will be permanently deleted. This can't be undone. To keep them, archive the agent instead."
              )
            ),
      confirmLabel: t(msg("Delete forever")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      // A failure keeps the dialog open, with this message and a retry.
      failureMessage: (error) => agentDeleteFailure(error, t),
      onConfirm: async () => {
        await threads.deleteThread(mainThreadOf(agent), { kgID })
        leaveAgent()
        track("threads", { action: "delete_forever", entry: "agent_menu" })
        toast.success(t(msg("Agent deleted")))
      },
    })
  }

  const newBot = (): void => {
    // A modal changes neither the surface nor the chat, so the navigation
    // guard cannot see it: drop the pending agent open explicitly. Keep Mobile
    // Home open behind the modal so cancelling returns to the agent list and
    // creating an agent closes Mobile Home via requestMainAgent() directly onto
    // the new agent.
    dropPendingOpen()
    threads.setEditingSession(null)
    modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
  }

  // The newest message when the directory sent one; otherwise what the
  // agent is for, or how many chats it has.
  const lastMessageLine = (agent: ChatAgent): string => {
    const last = agent.lastMessage
    if (!last?.text.trim()) return ""
    return last.fromSelf
      ? t(msg("You: {{text}}"), { text: last.text })
      : last.text
  }
  const subtitle = (agent: ChatAgent): string =>
    lastMessageLine(agent) ||
    agentDescription(agent) ||
    (agent.threadCount > 1
      ? t(msg("{{count}} chats"), { count: agent.threadCount })
      : "")
  const unreadOf = (agent: ChatAgent): number => agent.unreadMessages ?? 0
  // When the newest message arrived ("2m", "Tue"); home rows only. A
  // half-minute clock keeps "now" and "5m" moving while home stays open.
  const [clockNow, setClockNow] = createSignal(Date.now())
  if (props.mobile) {
    const timer = setInterval(() => setClockNow(Date.now()), 30_000)
    onCleanup(() => clearInterval(timer))
  }
  const lastMessageTime = (agent: ChatAgent): string => {
    if (!props.mobile) return ""
    // `at` may be a string when the agent list comes from the persisted cache.
    const at = timestampMs(agent.lastMessage?.at)
    if (at === null) return ""
    return compactChatTime(at, clockNow(), t, locale())
  }
  const needsYouOf = (agent: ChatAgent): number => agent.pendingApprovals ?? 0

  // An agent waiting on a decision outranks unread replies: it cannot go on
  // until you answer, so the row shows that instead of the message count.
  // Opening the agent shows the waiting card; deciding it clears this on every
  // device, because the count is the server's approvals queue.
  const NeedsYou = (row: { agent: ChatAgent }) => (
    <Show when={needsYouOf(row.agent) > 0}>
      <span
        class="bot-row__needs-you"
        role="img"
        aria-label={
          needsYouOf(row.agent) === 1
            ? t(msg("{{name}} needs your approval"), {
                name: agentName(row.agent),
              })
            : t(msg("{{name}} needs {{count}} approvals"), {
                name: agentName(row.agent),
                count: needsYouOf(row.agent),
              })
        }
      >
        <span aria-hidden="true">
          {needsYouOf(row.agent) > 1 ? (
            t(msg("Needs you · {{count}}"), {
              count: needsYouOf(row.agent) > 99 ? "99+" : needsYouOf(row.agent),
            })
          ) : (
            <T>Needs you</T>
          )}
        </span>
      </span>
    </Show>
  )

  const UnreadCount = (row: { agent: ChatAgent }) => (
    <Show when={unreadOf(row.agent) > 0 && needsYouOf(row.agent) === 0}>
      <span
        class="bot-row__count"
        role="img"
        aria-label={
          unreadOf(row.agent) === 1
            ? t(msg("1 unread message"))
            : t(msg("{{count}} unread messages"), {
                count: unreadOf(row.agent),
              })
        }
      >
        {unreadOf(row.agent) > 99 ? "99+" : unreadOf(row.agent)}
      </span>
    </Show>
  )

  // Folds an agent's recent threads. It sits on its own line above them,
  // so it costs no width beside the agent's name, and only exists when the
  // agent has threads to fold.
  const CollapseToggle = (row: { agent: ChatAgent }) => (
    <Show when={recentOf(row.agent).length}>
      <button
        type="button"
        class="bot-row__toggle"
        aria-expanded={isCollapsed(row.agent) ? "false" : "true"}
        aria-label={`${t(msg("Recent {{name}} chats"), {
          name: agentName(row.agent),
        })} · ${recentOf(row.agent).length}`}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.repeat) event.preventDefault()
        }}
        onClick={() => toggleCollapsed(row.agent)}
      >
        <BrandIcon
          name={isCollapsed(row.agent) ? "forward" : "down"}
          size={12}
        />
        <span aria-hidden="true">
          {t(msg("Recent"))} · {recentOf(row.agent).length}
        </span>
      </button>
    </Show>
  )

  const planSectionRemoval = createChatRemovalFocus()
  const beforeSectionArchive = (
    button: HTMLButtonElement,
    id: string,
    ids: string[]
  ) => {
    const section = button.closest("section")
    if (!section) return () => {}
    return planSectionRemoval(
      id,
      ids,
      section,
      "section",
      () => section.isConnected && !section.closest("[hidden], [inert]"),
      () => section.querySelector<HTMLElement>(".bot-heading__label button")
    )
  }
  const planRecentRemoval = createChatRemovalFocus()
  const beforeRecentRemoval = (agent: ChatAgent, id: string) => {
    const root = sidebarRoot
    if (!root) return () => {}
    const parent = agentButtons().find(
      (button) => button.dataset.agentThread === mainThreadOf(agent)
    )
    return planRecentRemoval(
      id,
      recentOf(agent).map((row) => row.id),
      root,
      props.mobile ? "row" : "menu",
      () => !!parent?.isConnected && !root.closest("[hidden], [inert]"),
      () => parent ?? null
    )
  }
  const RecentThreads = (row: { agent: ChatAgent }) => (
    <Show when={recentOf(row.agent).length && !isCollapsed(row.agent)}>
      <ul
        class="bot-recent"
        aria-label={t(msg("Recent {{name}} chats"), {
          name: agentName(row.agent),
        })}
      >
        <For each={recentOf(row.agent)} keyed={(session) => session.id}>
          {(session) => {
            const isMain = () =>
              session().id === mainThreadOf(row.agent) ||
              session().id === row.agent.id
            // Unpin can also push a chat out of the limited recent list.
            const beforeRemoval = () =>
              beforeRecentRemoval(row.agent, session().id)
            const press = longPress.rowHandlers(
              (trigger) =>
                contextMenus.openThreadContextMenu(trigger, session(), {
                  isMain: isMain(),
                  beforeArchive: beforeRemoval,
                  beforeUnpin: beforeRemoval,
                  onOpen: () => openRecent(row.agent, session()),
                  onNavigate: props.onNavigate,
                }),
              { desktopShiftF10: true }
            )
            return (
              <li class="bot-thread">
                <button
                  type="button"
                  class="bot-thread__open"
                  data-chat-thread-id={session().id}
                  aria-current={
                    !props.mobile &&
                    onChat() &&
                    threads.activeThreadId() === session().id
                      ? "page"
                      : undefined
                  }
                  aria-keyshortcuts="Shift+F10"
                  onPointerDown={press.onPointerDown}
                  onPointerMove={press.onPointerMove}
                  onPointerUp={press.onPointerUp}
                  onPointerCancel={press.onPointerCancel}
                  onContextMenu={press.onContextMenu}
                  onKeyDown={(event) => {
                    // Archive can focus the next chat while Enter is still held.
                    if (event.key === "Enter" && event.repeat) {
                      event.preventDefault()
                      return
                    }
                    press.onKeyDown(event)
                  }}
                  onClick={(event) => {
                    if (longPress.consumeSuppressedClick(event)) return
                    openRecent(row.agent, session())
                  }}
                >
                  <ThreadTitle
                    threadId={session().id}
                    title={session().title}
                    streaming={isThreadStreaming(session().id)}
                  />
                  <Show when={session().pinned}>
                    <BrandIcon name="pin" size={12} label={t(msg("Pinned"))} />
                  </Show>
                  <Show when={threads.isThreadUnread(session())}>
                    <span
                      class="bot-row__unread"
                      aria-label={t(msg("Unread"))}
                    />
                  </Show>
                </button>
                <Show when={!props.mobile}>
                  <ThreadRowMenu
                    session={session()}
                    isMain={isMain()}
                    beforeArchive={beforeRemoval}
                    beforeUnpin={beforeRemoval}
                    onNavigate={props.onNavigate}
                  />
                </Show>
              </li>
            )
          }}
        </For>
      </ul>
    </Show>
  )

  const canOpenAgentMenu = (agent: ChatAgent) =>
    !isStudent() && !isOptimisticAgentId(agent.id)

  const agentHandlers = (agent: () => ChatAgent, section: () => string) =>
    pins.handlers(
      (trigger) => {
        if (isOptimisticAgentId(agent().id)) return
        contextMenus.openAgentContextMenu(trigger, agent(), {
          displayName: agentName(agent()),
          onShowHistory: () =>
            setSidebarDrill({
              kind: "agent",
              agent: agent(),
            }),
          onArchive: () => archiveAgent(agent()),
          onDelete: () => deleteAgent(agent()),
          onNavigate: props.onNavigate,
          onMoved: () => {
            const drill = sidebarDrill()
            if (drill?.kind === "agent" && drill.agent.id === agent().id) {
              setSidebarDrill(null)
            }
            props.onNavigate?.()
          },
          sections: sections.sections(),
          sectionId: section() || undefined,
          onTogglePin: mobilePins()
            ? () => void pins.setPinned(agent(), !agent().pinned)
            : undefined,
          onReorderPins:
            mobilePins() && agent().pinned && pins.pinned().length > 1
              ? reorder.start
              : undefined,
          onNewSection: sections.agentsAvailable()
            ? () => void createSectionFor(agent())
            : undefined,
          onMoveSection: sections.agentsAvailable()
            ? (id) =>
                void (id
                  ? sections.fileAgent(id, agent().id)
                  : sections.unfileAgent(agent().id))
            : undefined,
        })
      },
      () => canOpenAgentMenu(agent())
    )

  const tiles = createMemo(() =>
    mobilePins()
      ? [primary(), ...pins.pinned()].filter((a): a is ChatAgent => !!a)
      : []
  )
  return (
    <div
      ref={(el) => {
        sidebarRoot = el
      }}
      class="bot-sidebar"
      data-directory-fetching={directory.isFetching() ? "" : undefined}
    >
      <Switch>
        <Match
          when={(() => {
            const current = sidebarDrill()
            if (!window.dittoDesktop?.channels) return false
            return (
              (current?.kind === "app" && current.provider === "discord") ||
              (current?.kind === "local" && current.service === "discord")
            )
          })()}
        >
          <UnifiedDiscordPane
            mobile={props.mobile}
            onBack={() => {
              setPendingMessagingRoute(null)
              setSidebarDrill(null)
            }}
            onBeforeOpen={dropPendingOpen}
            onNavigate={props.onNavigate}
          />
        </Match>
        <Match
          when={(() => {
            const current = sidebarDrill()
            if (!window.dittoDesktop?.channels) return false
            return (
              (current?.kind === "app" &&
                current.provider === "googlemessages") ||
              (current?.kind === "local" &&
                current.service === "googlemessages")
            )
          })()}
        >
          <UnifiedGoogleMessagesPane
            mobile={props.mobile}
            onBack={() => {
              setPendingMessagingRoute(null)
              setSidebarDrill(null)
            }}
            onBeforeOpen={dropPendingOpen}
            onNavigate={props.onNavigate}
          />
        </Match>
        <Match
          when={(() => {
            const current = sidebarDrill()
            return (
              !window.dittoDesktop?.channels &&
              current?.kind === "app" &&
              current.provider === "discord"
            )
          })()}
        >
          {/* Keep the Back control mounted while the directory loads or retries. */}
          <section
            class="bot-threads bot-threads--discord"
            aria-label={APP_LABELS.discord}
            data-testid="cloud-discord-pane"
          >
            <header class="bot-threads__head">
              <BackToAgents onBack={leaveDrill} />
            </header>
            <div class="bot-threads__identity">
              <ConnectorLogo provider="discord" size={28} />
              <h3>{APP_LABELS.discord}</h3>
            </div>
            <OptionalLazyBoundary
              name="CloudDiscordPane"
              fallback={(retry) => (
                <p class="bot-status" role="status">
                  <T>Couldn’t load Discord chats.</T>{" "}
                  <button type="button" onClick={() => retry()}>
                    <T>Try again</T>
                  </button>
                </p>
              )}
            >
              <Loading fallback={<BotSkeleton />}>
                <CloudDiscordPane
                  mobile={props.mobile}
                  onBeforeOpen={dropPendingOpen}
                  onNavigate={props.onNavigate}
                />
              </Loading>
            </OptionalLazyBoundary>
          </section>
        </Match>
        <Match
          when={(() => {
            const current = sidebarDrill()
            return current?.kind === "local" ? current.service : undefined
          })()}
        >
          {(service) => (
            <LocalChatPane
              service={service()}
              onBack={() => {
                setPendingMessagingRoute(null)
                setSidebarDrill(null)
              }}
              onNavigate={props.onNavigate}
            />
          )}
        </Match>
        <Match keyed when={historyKey()}>
          {(_key) => (
            <BotThreads
              agentName={agentName}
              baseName={baseName}
              drill={sidebarDrill()!}
              agents={agents()}
              mobile={props.mobile}
              onBack={() => {
                setPendingMessagingRoute(null)
                setSidebarDrill(null)
              }}
              onBeforeOpen={dropPendingOpen}
              onArchive={(agent) => void archiveAgent(agent)}
              onDelete={deleteAgent}
              canArchive={canOpenAgentMenu}
              onNavigate={props.onNavigate}
              isStreaming={isThreadStreaming}
              isWorking={isWorking}
            />
          )}
        </Match>
        <Match when={true}>
          <Show when={mobilePins()}>
            <div
              ref={reorder.bindGrid}
              class="home-pins"
              data-pin-reorder
              data-reordering={reorder.active() ? "" : undefined}
              role="group"
              aria-label={t(msg("Pinned agents"))}
            >
              <For each={tiles()} keyed={(a) => a.id}>
                {(agent, index) => {
                  const press =
                    agent().kind === "main"
                      ? longPress.rowHandlers((trigger) =>
                          contextMenus.openAgentContextMenu(trigger, agent(), {
                            displayName: agentName(agent()),
                            onShowHistory: () =>
                              setSidebarDrill({
                                kind: "agent",
                                agent: agent(),
                              }),
                            onNavigate: props.onNavigate,
                          })
                        )
                      : agentHandlers(
                          agent,
                          () =>
                            sections
                              .sections()
                              .find((s) => s.agentIds.includes(agent().id))
                              ?.id ?? ""
                        )
                  const moving = () =>
                    reorder.active() && agent().kind !== "main"
                  const suffix = () =>
                    agentName(agent()).slice(baseName(agent()).length)
                  return (
                    <button
                      type="button"
                      class="home-pin"
                      data-pin-index={index() + (primary() ? 0 : 1)}
                      data-agent-thread={mainThreadOf(agent())}
                      data-pin-id={
                        agent().kind === "main" ? undefined : agent().id
                      }
                      data-dragging={
                        reorder.isDragging(agent().id) ? "" : undefined
                      }
                      style={
                        agent().kind === "main"
                          ? undefined
                          : reorder.tileStyle(agent().id)
                      }
                      aria-label={
                        moving()
                          ? t(msg("Reorder {{name}}"), {
                              name: agentName(agent()),
                            })
                          : undefined
                      }
                      disabled={reorder.active() && !moving()}
                      aria-keyshortcuts={
                        !reorder.active() &&
                        (agent().kind === "main" || canOpenAgentMenu(agent()))
                          ? "Shift+F10"
                          : undefined
                      }
                      onPointerDown={(event) => {
                        if (reorder.active()) reorder.beginDrag(agent(), event)
                        else press.onPointerDown(event)
                      }}
                      onPointerMove={press.onPointerMove}
                      onPointerUp={press.onPointerUp}
                      onPointerCancel={press.onPointerCancel}
                      onContextMenu={(event) => {
                        if (reorder.active()) event.preventDefault()
                        else press.onContextMenu(event)
                      }}
                      onKeyDown={(event) => {
                        if (!reorder.active()) {
                          if (agent().kind === "main")
                            preventRepeatedEnter(event)
                          press.onKeyDown(event)
                          return
                        }
                        const tile = event.currentTarget
                        if (!reorder.nudge(agent(), event)) return
                        // Moving the tile in the list drops its focus.
                        flush()
                        tile.focus()
                      }}
                      onClick={(event) => {
                        if (longPress.consumeSuppressedClick(event)) return
                        if (!reorder.active()) openBot(agent(), event)
                      }}
                    >
                      <span class="home-pin__avatar">
                        <AgentAvatar
                          listed
                          agent={agent()}
                          size={88}
                          working={isWorking(agent())}
                          mood={agentAvatarMood(agent(), kgID())}
                        />
                      </span>
                      <span class="home-pin__caption">
                        <span class="home-pin__name">
                          <Show when={suffix()} fallback={baseName(agent())}>
                            <span class="home-pin__name-base">
                              {baseName(agent())}
                            </span>{" "}
                            <span class="home-pin__name-suffix">
                              {suffix().trimStart()}
                            </span>
                          </Show>
                        </span>
                        <Show when={isWorking(agent())}>
                          <span class="sr-only">
                            {" · " + t(msg("Working"))}
                          </span>
                        </Show>
                        <NeedsYou agent={agent()} />
                        <UnreadCount agent={agent()} />
                      </span>
                    </button>
                  )
                }}
              </For>
            </div>
            <span class="sr-only" aria-live="polite">
              {reorderStatus()}
            </span>
            <Show when={reorder.active()}>
              <div class="home-pins-reorder" data-pin-reorder>
                <span>
                  <T>Drag to reorder</T>
                </span>
                <button
                  type="button"
                  class="home-pins-reorder__done"
                  onClick={reorder.stop}
                >
                  <T>Done</T>
                </button>
              </div>
            </Show>
          </Show>
          <Show
            when={
              !mobilePins() && (!isStudent() || pane.others().length === 0)
                ? primary()
                : undefined
            }
          >
            {(main) => {
              const suffix = () =>
                agentName(main()).slice(baseName(main()).length)
              const mainPress = longPress.rowHandlers(
                (trigger) =>
                  contextMenus.openAgentContextMenu(trigger, main(), {
                    displayName: agentName(main()),
                    onShowHistory: () =>
                      setSidebarDrill({ kind: "agent", agent: main() }),
                    onNavigate: props.onNavigate,
                  }),
                { enabled: () => !isStudent(), desktopShiftF10: true }
              )
              return (
                <>
                  {/* Ditto stays at the top of the pane however far the agents
                      below it scroll: it is the person's own assistant, and on
                      a heavy account it was a few hundred rows away from any
                      agent they had scrolled to. The line is a direct child of
                      the full-height pane so the sticky box spans the list. */}
                  <div class="bot-primary__line bot-primary__sticky">
                    <button
                      type="button"
                      class="bot-primary__card"
                      data-agent-thread={mainThreadOf(main())}
                      aria-current={isShownActive(main()) ? "page" : undefined}
                      data-unread={unreadOf(main()) > 0 ? "" : undefined}
                      data-needs-you={needsYouOf(main()) > 0 ? "" : undefined}
                      aria-keyshortcuts={!isStudent() ? "Shift+F10" : undefined}
                      onPointerDown={mainPress.onPointerDown}
                      onPointerMove={mainPress.onPointerMove}
                      onPointerUp={mainPress.onPointerUp}
                      onPointerCancel={mainPress.onPointerCancel}
                      onContextMenu={mainPress.onContextMenu}
                      onKeyDown={(event) => {
                        preventRepeatedEnter(event)
                        mainPress.onKeyDown(event)
                      }}
                      onClick={(event) => {
                        if (longPress.consumeSuppressedClick(event)) return
                        openBot(main(), event)
                      }}
                    >
                      <AgentAvatar
                        listed
                        agent={main()}
                        size={props.mobile ? 44 : 40}
                        working={isWorking(main())}
                        active={isShownActive(main())}
                        mood={agentAvatarMood(main(), kgID())}
                      />
                      <span class="bot-primary__copy">
                        <span class="bot-primary__name">
                          <Show when={suffix()} fallback={baseName(main())}>
                            <span class="bot-row__name-base">
                              {baseName(main())}
                            </span>{" "}
                            <span class="bot-row__name-suffix">
                              {suffix().trimStart()}
                            </span>
                          </Show>
                        </span>{" "}
                        <Show
                          when={
                            props.mobile
                              ? lastMessageLine(main())
                              : subtitle(main())
                          }
                        >
                          {(line) => (
                            <span class="bot-row__subtitle">{line()}</span>
                          )}
                        </Show>
                      </span>
                      <span class="bot-row__meta">
                        <Show when={isWorking(main())}>
                          <WorkingLabel
                            name={thinkingNameForAgent(main())}
                            needsYou={needsYouOf(main()) > 0}
                          />
                        </Show>
                        <Show
                          when={!isWorking(main()) && lastMessageTime(main())}
                        >
                          <span class="bot-row__time">
                            {lastMessageTime(main())}
                          </span>
                        </Show>
                        <NeedsYou agent={main()} />
                        <UnreadCount agent={main()} />
                      </span>
                    </button>
                    <Show when={!props.mobile && !isStudent()}>
                      <AgentRowMenu
                        agent={main()}
                        agentId="main"
                        agentName={agentName(main())}
                        mainThreadId={main().mainThreadId || undefined}
                        onNavigate={props.onNavigate}
                        newThread={!threadsFolded()}
                        onShowHistory={() =>
                          setSidebarDrill({ kind: "agent", agent: main() })
                        }
                        contextMenus={contextMenus}
                      />
                    </Show>
                  </div>
                  <div class="bot-primary">
                    <CollapseToggle agent={main()} />
                    <RecentThreads agent={main()} />
                  </div>
                </>
              )
            }}
          </Show>
          <Show when={!isStudent()}>
            <Show when={!props.mobile}>
              <ChatAppsSection
                onConnect={
                  chrome.shows("settings")
                    ? () => {
                        surfaces.openSettings("apps")
                        props.onNavigate?.()
                      }
                    : undefined
                }
                apps={pane.apps}
                aiApps={pane.aiApps}
                mobile={props.mobile}
                onNavigate={props.onNavigate}
              />
            </Show>
            <GroupChatsSection
              mobile={props.mobile}
              onNavigate={props.onNavigate}
            />
          </Show>
          <Show
            when={agentsListed()}
            fallback={
              <>
                <p role="status" class="sr-only">
                  <T>Loading agents…</T>
                </p>
                <BotSkeleton />
              </>
            }
          >
            <Show when={directory.isError()}>
              <p class="bot-status" role="status">
                <T>Couldn’t load your agents.</T>{" "}
                <button
                  type="button"
                  data-agent-directory-retry=""
                  onKeyDown={preventRepeatedEnter}
                  onClick={(event) =>
                    void retryAgentDirectory(event, directory.retry, () =>
                      JSON.stringify([kgID(), navigationState()])
                    )
                  }
                >
                  <T>Try again</T>
                </button>
              </p>
            </Show>
            <div class="bot-heading">
              <h3 class="bot-heading__label">
                <Show when={isStudent()} fallback={<T>Your agents</T>}>
                  <T>Course</T>
                </Show>
              </h3>
              <Show when={!isStudent()}>
                <button
                  type="button"
                  class="bot-heading__action"
                  onKeyDown={(event) => {
                    // Deleting the last section can return focus here before keyup.
                    if (event.key === "Enter" && event.repeat)
                      event.preventDefault()
                  }}
                  onClick={newBot}
                >
                  <BrandIcon name="plus" size={14} />
                  <span>
                    <T>New agent</T>
                  </span>
                </button>
              </Show>
            </div>
            <For each={mountedGroups()} keyed={(group) => group.id}>
              {(group) => (
                <section aria-label={sectionLabel(group()) || t(msg("Agents"))}>
                  <Show when={group().name}>
                    <div class="bot-heading">
                      {/* Named directly: its rename button and field would
                          otherwise replace the section name. */}
                      <h4
                        class="bot-heading__label"
                        aria-label={sectionLabel(group())}
                      >
                        <Show
                          when={group().id && editingSection() === group().id}
                          fallback={
                            <Show
                              when={group().id}
                              fallback={<span>{group().name}</span>}
                            >
                              <button
                                type="button"
                                aria-label={t(msg("Rename {{name}}"), {
                                  name: sectionLabel(group()),
                                })}
                                onKeyDown={(event) => {
                                  // Holding Enter after saving must not reopen the editor.
                                  if (event.key === "Enter" && event.repeat)
                                    event.preventDefault()
                                }}
                                onClick={() => {
                                  setSectionName(group().name)
                                  setEditingSection(group().id)
                                }}
                              >
                                {group().name}
                              </button>
                            </Show>
                          }
                        >
                          <input
                            ref={(field) => {
                              // Browsers honor `autofocus` once per page, so
                              // later renames have to focus the field here.
                              queueMicrotask(() => field.focus())
                            }}
                            aria-label={t(msg("Section name"))}
                            value={sectionName()}
                            onInput={(event) =>
                              setSectionName(event.currentTarget.value)
                            }
                            onBlur={saveSectionName}
                            onKeyDown={(event) => {
                              if (isComposingKey(event)) {
                                if (event.key === "Escape")
                                  event.stopPropagation()
                                return
                              }
                              if (
                                event.key !== "Enter" &&
                                event.key !== "Escape"
                              )
                                return
                              const heading = event.currentTarget.parentElement
                              if (event.key === "Enter") {
                                event.preventDefault()
                                if (
                                  event.repeat ||
                                  event.shiftKey ||
                                  event.altKey ||
                                  event.ctrlKey ||
                                  event.metaKey
                                )
                                  return
                                event.currentTarget.blur()
                              } else {
                                // Cancel the rename without closing the app menu.
                                event.preventDefault()
                                event.stopPropagation()
                                setEditingSection("")
                              }
                              queueMicrotask(() =>
                                restoreFocusIfDropped(
                                  heading?.querySelector<HTMLButtonElement>(
                                    "button"
                                  )
                                )
                              )
                            }}
                          />
                        </Show>
                      </h4>
                      <Show when={group().id}>
                        <button
                          type="button"
                          class="bot-heading__action bot-section-remove"
                          data-confirming={
                            sectionDeleteConfirm.isArmed(group().id)
                              ? "true"
                              : undefined
                          }
                          aria-label={
                            sectionDeleteConfirm.isArmed(group().id)
                              ? t(msg("Confirm delete section {{name}}"), {
                                  name: sectionLabel(group()),
                                })
                              : t(msg("Delete section {{name}}"), {
                                  name: sectionLabel(group()),
                                })
                          }
                          title={
                            sectionDeleteConfirm.isArmed(group().id)
                              ? t(msg("Click again to delete"))
                              : undefined
                          }
                          {...sectionDeleteConfirm.props(group().id, () => {
                            const sidebar =
                              document.activeElement?.closest(".bot-sidebar")
                            const section =
                              document.activeElement?.closest(
                                ".bot-heading"
                              )?.parentElement
                            const nextSection = section?.nextElementSibling
                            const previousSection =
                              section?.previousElementSibling
                            void Promise.resolve(
                              sections.remove(group().id)
                            ).finally(() => {
                              queueMicrotask(() => {
                                if (
                                  !sidebar?.isConnected ||
                                  (document.activeElement &&
                                    document.activeElement !== document.body)
                                ) {
                                  return
                                }
                                const headingButton =
                                  ".bot-heading button:not(.bot-section-remove)"
                                const target =
                                  nextSection?.querySelector<HTMLButtonElement>(
                                    headingButton
                                  ) ??
                                  previousSection?.querySelector<HTMLButtonElement>(
                                    headingButton
                                  ) ??
                                  sidebar.querySelector<HTMLButtonElement>(
                                    `${headingButton}, .bot-row__main`
                                  )
                                target?.focus({ preventScroll: true })
                              })
                            })
                          })}
                        >
                          <Show
                            when={sectionDeleteConfirm.isArmed(group().id)}
                            fallback={<BrandIcon name="trash" size={14} />}
                          >
                            <BrandIcon name="check" size={14} />
                          </Show>
                        </button>
                      </Show>
                    </div>
                  </Show>
                  <ul
                    class="bot-list"
                    aria-label={sectionLabel(group()) || t(msg("Agents"))}
                  >
                    <For each={group().threadIds}>
                      {(threadId) => {
                        let button!: HTMLButtonElement
                        const session = () => sessionById().get(threadId)
                        const openMenu: MobileLongPressOpen = (trigger) => {
                          const loaded = session()
                          const open = () => {
                            dropPendingOpen()
                            surfaces.openThread(threadId)
                            props.onNavigate?.()
                          }
                          if (loaded) {
                            contextMenus.openThreadContextMenu(
                              trigger,
                              loaded,
                              {
                                beforeArchive: () =>
                                  beforeSectionArchive(
                                    button,
                                    threadId,
                                    group().threadIds
                                  ),
                                onOpen: open,
                                onNavigate: props.onNavigate,
                              }
                            )
                          } else {
                            contextMenus.openUnloadedThreadContextMenu(
                              trigger,
                              threadId,
                              {
                                onOpen: open,
                              }
                            )
                          }
                        }
                        const threadPress = longPress.rowHandlers(openMenu, {
                          desktopShiftF10: true,
                        })
                        return (
                          <li class="bot-row">
                            <div class="bot-row__line">
                              <button
                                type="button"
                                ref={button}
                                data-section-thread-id={threadId}
                                class="bot-row__open"
                                aria-current={
                                  !props.mobile &&
                                  onChat() &&
                                  threads.activeThreadId() === threadId
                                    ? "page"
                                    : undefined
                                }
                                aria-keyshortcuts="Shift+F10"
                                onPointerDown={threadPress.onPointerDown}
                                onPointerMove={threadPress.onPointerMove}
                                onPointerUp={threadPress.onPointerUp}
                                onPointerCancel={threadPress.onPointerCancel}
                                onContextMenu={threadPress.onContextMenu}
                                onKeyDown={(event) => {
                                  preventRepeatedEnter(event)
                                  threadPress.onKeyDown(event)
                                }}
                                onClick={(event) => {
                                  if (longPress.consumeSuppressedClick(event))
                                    return
                                  dropPendingOpen()
                                  surfaces.openThread(threadId)
                                  props.onNavigate?.()
                                }}
                              >
                                <ThreadTitle
                                  threadId={threadId}
                                  title={session()?.title || t(msg("Chat"))}
                                  streaming={isThreadStreaming(threadId)}
                                />
                                <Show when={session()?.pinned}>
                                  <BrandIcon
                                    name="pin"
                                    size={12}
                                    label={t(msg("Pinned"))}
                                  />
                                </Show>
                                <Show
                                  when={
                                    session() &&
                                    threads.isThreadUnread(session()!)
                                  }
                                >
                                  <span
                                    class="bot-row__unread"
                                    role="img"
                                    aria-label={t(msg("Unread"))}
                                  />
                                </Show>
                              </button>
                            </div>
                          </li>
                        )
                      }}
                    </For>
                    <For each={group().agents} keyed={(agent) => agent.id}>
                      {(agent) => {
                        const agentPress = agentHandlers(
                          agent,
                          () => group().id
                        )
                        const suffix = () =>
                          agentName(agent()).slice(baseName(agent()).length)
                        return (
                          <li class="bot-row">
                            <div class="bot-row__line">
                              <button
                                type="button"
                                class="bot-row__open"
                                aria-current={
                                  isShownActive(agent()) ? "page" : undefined
                                }
                                data-agent-thread={mainThreadOf(agent())}
                                data-unread={
                                  unreadOf(agent()) > 0 ? "" : undefined
                                }
                                data-needs-you={
                                  needsYouOf(agent()) > 0 ? "" : undefined
                                }
                                aria-keyshortcuts={
                                  canOpenAgentMenu(agent())
                                    ? "Shift+F10"
                                    : undefined
                                }
                                onPointerDown={agentPress.onPointerDown}
                                onPointerMove={agentPress.onPointerMove}
                                onPointerUp={agentPress.onPointerUp}
                                onPointerCancel={agentPress.onPointerCancel}
                                onContextMenu={agentPress.onContextMenu}
                                onKeyDown={agentPress.onKeyDown}
                                onClick={(event) => {
                                  if (longPress.consumeSuppressedClick(event))
                                    return
                                  openBot(agent(), event)
                                }}
                              >
                                <AgentAvatar
                                  listed
                                  agent={agent()}
                                  size={
                                    mobilePins() ? 52 : props.mobile ? 44 : 36
                                  }
                                  working={isWorking(agent())}
                                  active={isShownActive(agent())}
                                  mood={agentAvatarMood(agent(), kgID())}
                                />
                                <span class="bot-row__copy">
                                  <span class="bot-row__name">
                                    <Show
                                      when={suffix()}
                                      fallback={baseName(agent())}
                                    >
                                      <span class="bot-row__name-base">
                                        {baseName(agent())}
                                      </span>{" "}
                                      <span class="bot-row__name-suffix">
                                        {suffix().trimStart()}
                                      </span>
                                    </Show>
                                  </span>{" "}
                                  <Show when={subtitle(agent())}>
                                    <span class="bot-row__subtitle">
                                      {subtitle(agent())}
                                    </span>
                                  </Show>
                                </span>
                                <span class="bot-row__meta">
                                  <Show when={isWorking(agent())}>
                                    <WorkingLabel
                                      name={thinkingNameForAgent(agent())}
                                      needsYou={needsYouOf(agent()) > 0}
                                    />
                                  </Show>
                                  <Show
                                    when={
                                      !isWorking(agent()) &&
                                      lastMessageTime(agent())
                                    }
                                  >
                                    <span class="bot-row__time">
                                      {lastMessageTime(agent())}
                                    </span>
                                  </Show>
                                  <NeedsYou agent={agent()} />
                                  <UnreadCount agent={agent()} />
                                </span>
                              </button>
                              <Show
                                when={
                                  !props.mobile &&
                                  !isStudent() &&
                                  !isOptimisticAgentId(agent().id)
                                }
                              >
                                <span class="bot-row__threads bot-row__menu">
                                  <AgentRowMenu
                                    agent={agent()}
                                    agentId={agent().id}
                                    agentName={agentName(agent())}
                                    mainThreadId={
                                      agent().mainThreadId || undefined
                                    }
                                    onNavigate={props.onNavigate}
                                    newThread={!threadsFolded()}
                                    onShowHistory={() =>
                                      setSidebarDrill({
                                        kind: "agent",
                                        agent: agent(),
                                      })
                                    }
                                    onArchive={() => archiveAgent(agent())}
                                    onDelete={() => deleteAgent(agent())}
                                    sections={sections.sections()}
                                    sectionId={group().id || undefined}
                                    onNewSection={
                                      sections.agentsAvailable()
                                        ? () => void createSectionFor(agent())
                                        : undefined
                                    }
                                    onMoveSection={
                                      sections.agentsAvailable()
                                        ? (id) =>
                                            void (id
                                              ? sections.fileAgent(
                                                  id,
                                                  agent().id
                                                )
                                              : sections.unfileAgent(
                                                  agent().id
                                                ))
                                        : undefined
                                    }
                                    contextMenus={contextMenus}
                                  />
                                </span>
                              </Show>
                            </div>
                            <Show when={!isStudent()}>
                              <CollapseToggle agent={agent()} />
                              <RecentThreads agent={agent()} />
                            </Show>
                          </li>
                        )
                      }}
                    </For>
                  </ul>
                </section>
              )}
            </For>
            <Show when={!isStudent() && sharedWithMe.agents().length > 0}>
              <section
                class="bot-section"
                aria-label={t(msg("Shared with me"))}
                data-testid="shared-with-me-section"
              >
                <div class="bot-section__head">
                  <span class="bot-section__title">
                    <T>Shared with me</T>
                  </span>
                </div>
                <ul class="bot-list">
                  <For
                    each={sharedWithMe.agents()}
                    keyed={(shared) => `${shared.ownerUid}:${shared.id}`}
                  >
                    {(shared) => {
                      const sharedAvatarAgent = (): ChatAgent =>
                        sharedChatAgent(shared())
                      const ownerLabel = (): string => {
                        const handle = shared().ownerHandle.trim()
                        if (handle) {
                          return t(msg("Shared by @{{handle}}"), { handle })
                        }
                        const ownerName = shared().ownerName.trim()
                        if (ownerName) {
                          return t(msg("Shared by {{name}}"), {
                            name: ownerName,
                          })
                        }
                        return t(msg("Shared agent"))
                      }
                      const isSharedActive = (): boolean =>
                        !props.mobile &&
                        onChat() &&
                        threads.activeThreadId() === shared().mainThreadId
                      const openShared = (event: MouseEvent): void => {
                        const s = shared()
                        if (!s.mainThreadId.trim()) return
                        dropPendingOpen()
                        clearLocalSelection()
                        registeredShared.set(`${s.ownerUid}:${s.id}`, {
                          mainThreadId: s.mainThreadId,
                          agentId: s.id,
                        })
                        const nowIso = new Date().toISOString()
                        threads.registerThreadMetadata(
                          {
                            id: s.mainThreadId,
                            title: s.name,
                            status: "active",
                            type: "chat",
                            pinned: false,
                            agentId: s.id,
                            threadKind: "main",
                            kgID: "",
                            createdAt: s.createdAt || nowIso,
                            updatedAt: s.updatedAt || nowIso,
                            metadata: s.metadata ?? {},
                          },
                          [sharedAvatarAgent()]
                        )
                        surfaces.openThread(s.mainThreadId)
                        props.onNavigate?.()
                        if (clickMovesFocusToComposer(event))
                          compose?.focusMainInput()
                      }
                      return (
                        <li class="bot-row" data-testid="shared-agent-row">
                          <div class="bot-row__line">
                            <button
                              type="button"
                              class="bot-row__open"
                              aria-current={
                                isSharedActive() ? "page" : undefined
                              }
                              onKeyDown={preventRepeatedEnter}
                              onClick={openShared}
                            >
                              <AgentAvatar
                                listed
                                agent={sharedAvatarAgent()}
                                size={mobilePins() ? 52 : 36}
                                working={isThreadStreaming(
                                  shared().mainThreadId
                                )}
                                active={isSharedActive()}
                              />
                              <span class="bot-row__copy">
                                <span class="bot-row__name">
                                  {shared().name}
                                </span>{" "}
                                <span class="bot-row__subtitle">
                                  {ownerLabel()}
                                </span>
                              </span>
                              <Show
                                when={isThreadStreaming(shared().mainThreadId)}
                              >
                                <WorkingLabel name={shared().name} />
                              </Show>
                            </button>
                          </div>
                        </li>
                      )
                    }}
                  </For>
                </ul>
              </section>
            </Show>
            <div ref={setRowsEnd} class="bot-rows-end" aria-hidden="true" />
          </Show>
        </Match>
      </Switch>
      <span
        class="sr-only"
        aria-live="polite"
        aria-atomic="true"
        data-testid="bot-section-delete-status"
      >
        {armedSectionDeleteLabel()}
      </span>
    </div>
  )
}

function BotSkeleton() {
  return (
    <div class="bot-skeleton" aria-hidden="true">
      <For each={[0, 1, 2, 3]}>
        {() => (
          <div class="bot-skeleton__row">
            <span class="bot-skeleton__avatar" />
            <span class="bot-skeleton__line" />
          </div>
        )}
      </For>
    </div>
  )
}

/**
 * One agent's (or messaging app's) threads, loaded from the server only when
 * the person drills in. Adapted from Alan Gothard's AgentThreadsPanel
 * (ditto-app#3519).
 */
/**
 * A desktop service's chats on this computer, opened from the launcher. The
 * rows, sign-in and Manage controls are the lazily loaded native feature and
 * render nothing outside the Electron app.
 */
function UnifiedDiscordPane(props: {
  mobile?: boolean
  onBack: () => void
  onBeforeOpen?: () => void
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const [search, setSearch] = createSignal("")
  const lane = useAppScopedThreads({
    provider: () => "discord",
    agentId: () => "",
    search,
    enabled: () => true,
  })
  const botRows = createMemo(() =>
    lane
      .sessions()
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session) &&
          session.metadata?.source !== "desktop-local"
      )
  )
  createEffect(
    () => ({ sessions: botRows(), pending: lane.isPending() }),
    (snapshot) => {
      reportScopedProviderLane("discord", snapshot)
    }
  )
  onCleanup(() => reportScopedProviderLane("discord", null))
  const cloudBot = useCloudDiscordBot()
  const hasCloudBot = createMemo(
    () => cloudBot().connected || botRows().length > 0
  )
  onSettled(() => {
    const discordState = channels().discord
    if (!discordState?.status && !discordState?.loading) {
      void refreshChannel("discord")
    }
  })
  const openBotSession = (session: Session): void => {
    props.onBeforeOpen?.()
    setPendingMessagingRoute(null)
    clearLocalSelection()
    threads.registerThreadMetadata(session)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }
  return (
    <section
      class="bot-threads bot-threads--discord"
      aria-label={APP_LABELS.discord}
    >
      <header class="bot-threads__head">
        <BackToAgents onBack={props.onBack} />
      </header>
      <div class="bot-threads__identity">
        <ConnectorLogo provider="discord" size={28} />
        <h3>{APP_LABELS.discord}</h3>
      </div>
      <LocalChatRows
        provider="discord"
        showSetup
        search={search()}
        onSearchChange={setSearch}
        botSessions={botRows()}
        hasCloudBot={hasCloudBot()}
        botLoading={lane.isPending() && botRows().length === 0}
        botHasMore={lane.hasNextPage()}
        botLoadingMore={lane.isFetching()}
        onLoadMoreBotSessions={() => void lane.fetchNextPage()}
        activeBotThreadId={!props.mobile ? threads.activeThreadId() : null}
        onOpenBotSession={openBotSession}
        onNavigate={props.onNavigate}
      />
    </section>
  )
}

function UnifiedGoogleMessagesPane(props: {
  mobile?: boolean
  onBack: () => void
  onBeforeOpen?: () => void
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const [search, setSearch] = createSignal("")
  const lane = useAppScopedThreads({
    provider: () => "googlemessages",
    agentId: () => "",
    search,
    enabled: () => true,
  })
  const cloudRows = createMemo(() => {
    const gmState = channels().googlemessages
    const localConnected =
      gmState?.status?.connected === true ||
      (gmState?.status?.connected !== false && gmState?.loading === true)
    return lane
      .sessions()
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session) &&
          (!localConnected || session.metadata?.source !== "desktop-local")
      )
  })
  createEffect(
    () => ({ sessions: cloudRows(), pending: lane.isPending() }),
    (snapshot) => {
      reportScopedProviderLane("googlemessages", snapshot)
    }
  )
  onCleanup(() => reportScopedProviderLane("googlemessages", null))
  onSettled(() => {
    const gmState = channels().googlemessages
    if (!gmState?.status && !gmState?.loading) {
      void refreshChannel("googlemessages")
    }
  })
  const openCloudSession = (session: Session): void => {
    props.onBeforeOpen?.()
    setPendingMessagingRoute(null)
    clearLocalSelection()
    threads.registerThreadMetadata(session)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }
  return (
    <section
      class="bot-threads bot-threads--googlemessages"
      aria-label={APP_LABELS.googlemessages}
    >
      <header class="bot-threads__head">
        <BackToAgents onBack={props.onBack} />
      </header>
      <div class="bot-threads__identity">
        <ConnectorLogo provider="googlemessages" size={28} />
        <h3>{APP_LABELS.googlemessages}</h3>
      </div>
      <LocalChatRows
        provider="googlemessages"
        showSetup
        search={search()}
        onSearchChange={setSearch}
        botSessions={cloudRows()}
        botLoading={lane.isPending() && cloudRows().length === 0}
        botHasMore={lane.hasNextPage()}
        botLoadingMore={lane.isFetching()}
        onLoadMoreBotSessions={() => void lane.fetchNextPage()}
        activeBotThreadId={!props.mobile ? threads.activeThreadId() : null}
        onOpenBotSession={openCloudSession}
        onNavigate={props.onNavigate}
      />
    </section>
  )
}

function LocalChatPane(props: {
  service: LocalService
  onBack: () => void
  onNavigate?: () => void
}) {
  const t = useT()
  const title = () =>
    t(msg("{{service}} on this Mac"), {
      service: localServiceName(props.service),
    })
  return (
    <section class="bot-threads" aria-label={title()}>
      <header class="bot-threads__head">
        <BackToAgents onBack={props.onBack} />
      </header>
      <div class="bot-threads__identity">
        <ConnectorLogo provider={props.service} size={28} />
        <span>{title()}</span>
      </div>
      <LocalChatRows
        provider={props.service}
        showSetup
        onNavigate={props.onNavigate}
      />
    </section>
  )
}

function BotThreads(props: {
  agentName: (agent: ChatAgent) => string
  baseName: (agent: ChatAgent) => string
  drill: SidebarDrill
  agents: readonly ChatAgent[]
  mobile?: boolean
  onBack: () => void
  /** Drops an agent open still pending in the parent pane. */
  onBeforeOpen?: () => void
  /** Archives the agent whose chats these are; on success the page closes. */
  onArchive: (agent: ChatAgent) => void
  /** Asks, then deletes that agent; on success the page closes. */
  onDelete: (agent: ChatAgent) => void
  canArchive: (agent: ChatAgent) => boolean
  onNavigate?: () => void
  isStreaming: (threadId: string) => boolean
  isWorking: (agent: ChatAgent) => boolean
}) {
  const t = useT()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const contextMenus = useSidebarContextMenus()
  const longPress = createMobileLongPress({ enabled: () => !!props.mobile })
  onCleanup(longPress.dispose)
  const [search, setSearch] = createSignal("")
  // Customize refreshes the directory, not the open drill. Keep the drill
  // identity stable for search and focus, including agents outside loaded pages.
  const agent = createMemo(() => {
    const drill = props.drill
    if (drill.kind !== "agent") return undefined
    const snapshot = drill.agent
    return (
      props.agents.find(
        (item) => item.id === snapshot.id && item.kgId === snapshot.kgId
      ) ?? snapshot
    )
  })
  // The agents the sidebar's own rows can archive: not the main agent, and not
  // the apps and containers that only look like agents.
  const archivable = (current: ChatAgent) =>
    current.kind !== "main" &&
    !sidebarAppMeta(current) &&
    !isOtherAppsContainer(current) &&
    !isRouterEndpointAgent(current) &&
    props.canArchive(current)
  const provider = () =>
    props.drill.kind === "app" ? props.drill.provider : ""
  const { locale } = useAppLocale()
  const isMainThread = (session: Session): boolean => {
    const current = agent()
    return (
      !!current &&
      (session.id === mainThreadIdOf(current) || session.id === current.id)
    )
  }
  const agentId = () =>
    agent()?.kind === "main" ? "main" : (agent()?.id ?? "")
  const lane = useAppScopedThreads({
    provider,
    agentId,
    search,
    enabled: () => !!provider() || !!agent(),
  })
  // Server search knows the stored title, not our localized label. Reuse
  // this agent's unfiltered history only for queries matching that label.
  const matchesMainLabel = () => {
    const query = search().trim()
    return (
      !!agent() &&
      !!query &&
      t(msg("Main chat"))
        .toLocaleLowerCase(locale())
        .includes(query.toLocaleLowerCase(locale()))
    )
  }
  const historyLane = useAppScopedThreads({
    provider: () => "",
    agentId,
    search: () => "",
    enabled: matchesMainLabel,
  })
  const matchingSessions = () => {
    const results = lane.sessions()
    if (
      !matchesMainLabel() ||
      lane.isError() ||
      historyLane.isError() ||
      results.some(isMainThread)
    )
      return results
    const main = historyLane.sessions().find(isMainThread)
    return main ? [main, ...results] : results
  }
  const needsHistory = () =>
    matchesMainLabel() && !lane.isError() && !lane.sessions().some(isMainThread)
  const pending = () =>
    lane.isPending() ||
    (needsHistory() && !lane.hasNextPage() && historyLane.isPending())
  const historyFailed = () => needsHistory() && historyLane.isError()
  const failed = () => lane.isError() || historyFailed()
  let history: HTMLElement
  const loadChats = async (retryHistory = false) => {
    const sentinelFocused =
      document.activeElement?.closest("[data-infinite-sentinel]")
        ?.parentElement === history
    // The final page removes Load older. Resume at the first new chat,
    // but keep Retry's existing first-row fallback.
    const offset =
      sentinelFocused && !retryHistory && !lane.isError() ? rows().length : 0
    if (retryHistory) await historyLane.refetch()
    else await lane.fetchNextPage()
    if (!sentinelFocused) return
    scheduleRestoreFocusIfDropped(() => {
      if (!history.isConnected || history.closest("[hidden], [inert]")) return
      if (lane.isError() || (retryHistory && historyFailed()))
        return history.querySelector<HTMLButtonElement>(
          "[data-infinite-sentinel] button"
        )
      const chats =
        history.querySelectorAll<HTMLButtonElement>(".bot-thread__open")
      return (
        chats[offset] ??
        chats[0] ??
        history.querySelector<HTMLButtonElement>(".bot-threads__back")
      )
    })
  }
  // A coding client's bot lists its live remote sessions first: they exist
  // outside the paged thread lanes until their first turn is saved.
  const harness = () => {
    const value = agent()?.metadata.mcpHarness
    return value && typeof value === "object" && "id" in value
      ? String((value as { id: unknown }).id)
      : ""
  }
  const title = () => {
    const current = agent()
    if (current && isOtherAppsContainer(current)) return t(msg("Other apps"))
    if (current && isRouterEndpointAgent(current))
      return routerEndpointName(current) || t(msg("Router"))
    if (current && current.kind !== "main" && sidebarAppMeta(current))
      return sidebarAppDisplayName(current) || t(msg("Ditto"))
    if (current) return props.agentName(current) || t(msg("Ditto"))
    return APP_LABELS[provider()] ?? provider()
  }
  const headingParts = () => {
    const current = agent()
    if (!current || title() !== props.agentName(current)) return
    const base = props.baseName(current)
    const suffix = title().slice(base.length).trimStart()
    return suffix ? { base, suffix } : undefined
  }
  // Under fold_threads (DITTO-2110) an agent's plain chats are pills in its
  // main chat; its sessions (MCP, coding clients) and an app's chats stay.
  const rows = createMemo(() =>
    matchingSessions()
      .filter(
        (session) => !(threadsFolded() && agent() && isFoldedChat(session))
      )
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session)
      )
  )
  const showSkeleton = () =>
    lane.isSearchPending() || (pending() && !rows().length)
  const emptyHistory = () =>
    !lane.isSearchPending() &&
    !pending() &&
    !failed() &&
    !lane.hasNextPage() &&
    !rows().length
  const noMatches = () =>
    !!search().trim() && !lane.isFetching() && emptyHistory()
  // Count the visible rows, not archived or folded results from the server.
  const resultCount = () =>
    search().trim() &&
    !lane.isSearchPending() &&
    !lane.isPending() &&
    !lane.isFetching() &&
    !failed() &&
    !(needsHistory() && (historyLane.isPending() || historyLane.isFetching()))
      ? rows().length
      : 0
  // A rename can remove its own return target from a filtered history,
  // either during the save or when the refreshed results arrive afterward.
  let afterRename: (() => () => void) | undefined
  createEffect(
    () => threads.editingSession?.()?.id,
    (id) => {
      const restore = afterRename
      afterRename = undefined
      if (!id) return restore?.()
      const query = search()
      if (!query.trim() || !rows().some((row) => row.id === id)) return
      const drill = props.drill
      afterRename = () =>
        holdFocusWhileDropped(() => {
          if (
            !history.isConnected ||
            props.drill !== drill ||
            search() !== query ||
            history.closest("[hidden], [inert]") ||
            rows().some((row) => row.id === id)
          )
            return
          return history.querySelector<HTMLElement>(".bot-threads__search")
        })
    }
  )
  const planArchive = createChatRemovalFocus()
  const beforeArchive = (id: string) => {
    const drill = props.drill
    const query = search()
    return planArchive(
      id,
      rows().map((row) => row.id),
      history,
      props.mobile ? "row" : "menu",
      () =>
        history.isConnected &&
        props.drill === drill &&
        search() === query &&
        !history.closest("[hidden], [inert]"),
      () => history.querySelector<HTMLElement>(".bot-threads__search")
    )
  }
  let reportedProvider = ""
  createEffect(
    () => ({
      provider: provider(),
      sessions: rows(),
      pending: lane.isPending(),
    }),
    ({ provider: activeProvider, sessions, pending }) => {
      if (reportedProvider && reportedProvider !== activeProvider) {
        reportScopedProviderLane(reportedProvider, null)
      }
      reportedProvider = activeProvider
      if (!activeProvider) return
      reportScopedProviderLane(activeProvider, { sessions, pending })
    }
  )
  onCleanup(() => {
    if (reportedProvider) {
      reportScopedProviderLane(reportedProvider, null)
      reportedProvider = ""
    }
  })
  const open = (session: Session): void => {
    props.onBeforeOpen?.()
    setPendingMessagingRoute(null)
    const current = agent()
    if (current) announceSidebarBurrowIfSwitching(pixelStageKeyFor(current))
    threads.registerThreadMetadata(session, current ? [current] : undefined)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }
  const newChat = (): void => {
    const current = agent()
    if (!current) return
    props.onBeforeOpen?.()
    surfaces.openNewChat({ agentId: current.id, agentName: current.name })
    props.onNavigate?.()
  }
  const when = (session: Session): string => {
    const at = Date.parse(session.lastActivityAt || session.updatedAt)
    if (!Number.isFinite(at)) return ""
    return (
      formatChatTimeDistance(at, Date.now(), t, locale())?.label ??
      t(msg("Just now"))
    )
  }

  return (
    <section
      ref={(el) => {
        history = el
      }}
      class="bot-threads"
      aria-label={title()}
    >
      <header class="bot-threads__head">
        <BackToAgents
          onBack={props.onBack}
          returnToThread={agent() ? mainThreadIdOf(agent()!) : undefined}
        />
        <span class="bot-threads__spacer" />
        <Show when={agent()}>
          {(current) => (
            <>
              <Show when={!threadsFolded()}>
                <button
                  type="button"
                  class="bot-threads__new"
                  aria-label={t(msg("New chat with {{name}}"), {
                    name: title(),
                  })}
                  title={t(msg("New chat with {{name}}"), { name: title() })}
                  onKeyDown={preventRepeatedEnter}
                  onClick={newChat}
                >
                  <BrandIcon name="chat-plus" size={16} />
                </button>
              </Show>
              <AgentRowMenu
                agent={
                  !isOtherAppsContainer(current()) &&
                  !isRouterEndpointAgent(current())
                    ? current()
                    : undefined
                }
                agentId={current().kind === "main" ? "main" : current().id}
                agentName={title()}
                mainThreadId={current().mainThreadId || undefined}
                onNavigate={props.onNavigate}
                onMoved={props.onBack}
                onArchive={
                  archivable(current())
                    ? () => props.onArchive(current())
                    : undefined
                }
                onDelete={
                  archivable(current())
                    ? () => props.onDelete(current())
                    : undefined
                }
                newThread={!threadsFolded()}
                contextMenus={contextMenus}
              />
            </>
          )}
        </Show>
      </header>
      <div class="bot-threads__identity">
        <Show
          when={agent()}
          fallback={<AppAvatar provider={provider()} size={32} />}
        >
          {(current) => {
            const appMeta = () => sidebarAppMeta(current())
            return (
              <Show
                when={appMeta()}
                fallback={
                  <AgentAvatar
                    listed
                    agent={current()}
                    size={32}
                    working={props.isWorking(current())}
                  />
                }
              >
                {(meta) => (
                  <AppAvatar
                    provider={meta().logoKey || meta().slug}
                    mcpClient
                    size={32}
                  />
                )}
              </Show>
            )
          }}
        </Show>
        <h3>
          <Show when={headingParts()} fallback={title()}>
            {(parts) => (
              <>
                <span class="bot-row__name-base">{parts().base}</span>{" "}
                <span class="bot-row__name-suffix">{parts().suffix}</span>
              </>
            )}
          </Show>
        </h3>
      </div>
      <input
        class="bot-threads__search"
        type="search"
        value={search()}
        placeholder={t(msg("Search chats"))}
        aria-label={t(msg("Search {{name}} chats"), { name: title() })}
        onKeyDown={(event) => {
          // The mobile drawer takes Escape before the browser clears a search.
          if (!props.mobile || event.key !== "Escape" || isComposingKey(event))
            return
          if (!event.currentTarget.value && !event.repeat) return
          event.preventDefault()
          setSearch("")
        }}
        onInput={(event) => setSearch(event.currentTarget.value)}
      />
      <Show when={harness()}>
        <RemoteSessions
          harness={harness()}
          compact
          onNavigate={props.onNavigate}
        />
      </Show>
      <Show
        when={
          agent() &&
          !isOtherAppsContainer(agent()!) &&
          !isRouterEndpointAgent(agent()!)
        }
      >
        <AgentOwnedWorkflowsSection
          agentId={agent()!.id}
          isMain={agent()!.kind === "main"}
          onNavigate={props.onNavigate}
        />
        <AgentMutedThreadsSection isMain={agent()!.kind === "main"} />
      </Show>
      {/* Keep the status mounted while the query changes so its update is announced. */}
      <p role="status" class={noMatches() ? "bot-status" : "sr-only"}>
        <Show when={showSkeleton()}>
          {search().trim() ? t(msg("Searching…")) : t(msg("Loading chats…"))}
        </Show>
        <Show when={noMatches()}>
          <T>No chats match.</T>
        </Show>
        <Show when={resultCount() > 0}>
          <Show
            when={lane.hasNextPage()}
            fallback={
              <Plural n={resultCount()} one="1 result" other="{n} results" />
            }
          >
            {t(msg("{{count}}+ results"), { count: resultCount() })}
          </Show>
        </Show>
      </p>
      <Show when={!showSkeleton()} fallback={<BotSkeleton />}>
        <Show when={!search().trim() && emptyHistory()}>
          <p class="bot-status">
            <T>No other chats yet.</T>
          </p>
        </Show>
        <ul class="bot-list" aria-label={t(msg("Chats"))}>
          <For each={rows()} keyed={(session) => session.id}>
            {(session) => {
              const unread = () => threads.isThreadUnread(session())
              const mainLabel = () =>
                isMainThread(session()) ? t(msg("Main chat")) : undefined
              const press = longPress.rowHandlers(
                (trigger) =>
                  contextMenus.openThreadContextMenu(trigger, session(), {
                    isMain: isMainThread(session()),
                    displayTitle: mainLabel(),
                    beforeArchive: () => beforeArchive(session().id),
                    onOpen: () => open(session()),
                    onNavigate: props.onNavigate,
                  }),
                { desktopShiftF10: true }
              )
              return (
                <li class="bot-thread">
                  <button
                    type="button"
                    class="bot-thread__open"
                    data-chat-thread-id={session().id}
                    aria-current={
                      !props.mobile &&
                      mainSurface() === "chat" &&
                      threads.activeThreadId() === session().id
                        ? "page"
                        : undefined
                    }
                    aria-keyshortcuts="Shift+F10"
                    onPointerDown={press.onPointerDown}
                    onPointerMove={press.onPointerMove}
                    onPointerUp={press.onPointerUp}
                    onPointerCancel={press.onPointerCancel}
                    onContextMenu={press.onContextMenu}
                    onKeyDown={(event) => {
                      // Load older can focus this row while Enter is still held.
                      if (event.key === "Enter" && event.repeat) {
                        event.preventDefault()
                        return
                      }
                      press.onKeyDown(event)
                    }}
                    onClick={(event) => {
                      if (longPress.consumeSuppressedClick(event)) return
                      open(session())
                    }}
                  >
                    <ThreadTitle
                      threadId={session().id}
                      title={mainLabel() ?? session().title}
                      streaming={props.isStreaming(session().id)}
                    />
                    <Show
                      when={session().pinned || when(session()) || unread()}
                    >
                      <span class="bot-thread__meta">
                        <Show when={unread()}>
                          <span
                            class="bot-row__unread"
                            role="img"
                            aria-label={t(msg("Unread"))}
                          />
                        </Show>
                        <Show when={session().pinned}>
                          <BrandIcon
                            name="pin"
                            size={12}
                            label={t(msg("Pinned"))}
                          />
                        </Show>
                        <Show when={when(session())}>
                          <span class="bot-thread__when">
                            {when(session())}
                          </span>
                        </Show>
                      </span>
                    </Show>
                  </button>
                  <Show when={!props.mobile}>
                    <ThreadRowMenu
                      session={session()}
                      isMain={isMainThread(session())}
                      beforeArchive={() => beforeArchive(session().id)}
                      onNavigate={props.onNavigate}
                    />
                  </Show>
                </li>
              )
            }}
          </For>
        </ul>
        {/* Retry the missing Main chat independently so a failed lookup
            never replaces Load older for the server search results. */}
        <Show when={historyFailed()}>
          <InfiniteListSentinel
            hasMore={() => false}
            isFetching={historyLane.isFetching}
            isError={historyFailed}
            fetchNext={() => void loadChats(true)}
            label={t(msg("chats"))}
            quiet
          />
        </Show>
        <InfiniteListSentinel
          hasMore={lane.hasNextPage}
          isFetching={lane.isFetching}
          isError={lane.isError}
          fetchNext={() => void loadChats()}
          label={t(msg("chats"))}
          quiet
        />
      </Show>
    </section>
  )
}
