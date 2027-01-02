import { navigationCommand } from "@/lib/surfaceNavigation"
import type { FileCategory } from "@/components/files/filesState"
import { createSignal } from "solid-js"
import {
  type BrowserSession,
  isDesktopBrowserSession,
} from "@/api/browserSessions"
import { setSecretFormRequest } from "@/lib/secretFormRequest"
import {
  noteHeldSettingsRequest,
  settingsHeld,
  settingsHeldForConsent,
} from "@/lib/settingsHold"
import { rememberChatSurfaceDeparture } from "@/lib/chat/scrollController"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { studioPreviewEnabled } from "@/lib/studioPreview"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { clearActiveGroupChat } from "@/lib/groupChatState"
import { DEFAULT_SETTINGS_TAB, isSettingsTab } from "@/lib/navigationSpaces"
import { softKeyboardOpen } from "@/lib/chat/jumpLatestPress"

export type MainSurface =
  | "new-chat"
  | "chat"
  | "friends"
  | "browser"
  | "files"
  | "studio"
  | "temporary"
  | "settings"
  | "archived"
  | "agent-tasks"
  | "memories"
  | "todos"
type SettingsReturnSurface = Exclude<MainSurface, "settings">
type FilesReturnSurface = Exclude<MainSurface, "files">
type AgentTasksReturnSurface = Exclude<MainSurface, "agent-tasks">

export interface FilesRouteState {
  category: FileCategory
  artifactId: string | null
  ownerAgentId: string | null
  /** One of the person's own folders, open on the Folders tab. */
  folder?: string | null
}
export const [filesRouteState, setFilesRouteState] =
  createSignal<FilesRouteState>({
    category: "recents",
    artifactId: null,
    ownerAgentId: null,
  })

export interface RequestFilesOptions {
  workspaceId?: string | null
  /** Explicit directory destination; omit when opening an individual file. */
  view?: "list" | "projects" | "recents"
  /** Primary/category navigation is not a nested task-output visit. */
  navigation?: "browse"
}

export interface FileSuggestionReviewRequest {
  /** Authoritative backend graph id; empty string is Main Memory. */
  kgID: string
  workspaceName: string
  canWrite: boolean
  accessState: "pending" | "available" | "unavailable" | "unknown"
}

export type FilesMemoryView = "closed" | "list" | "graph"

const [mainSurface, setMainSurfaceSignal] = createSignal<MainSurface>("chat")
const [browserOpen, setBrowserOpen] = createSignal(false)
const [browserMinimized, setBrowserMinimizedSignal] = createSignal(false)
let browserAutoMinimized = false
let browserAutoExpanded = false
const setBrowserMinimized = (next: boolean) => {
  browserAutoMinimized = false
  browserAutoExpanded = false
  setBrowserMinimizedSignal(next)
}
/**
 * Whether the person is driving the live computer, or watching Ditto drive it.
 * Watching keeps stray clicks out of Ditto's work.
 */
const [browserUserControl, setBrowserUserControl] = createSignal(false)
const [requestedBrowserSession, setRequestedBrowserSession] = createSignal<
  BrowserSession | undefined
>(undefined)

export interface LocalComputerFocusTarget {
  x?: number
  y?: number
  frameWidth?: number
  frameHeight?: number
  label?: string
  approvalId?: string
}

export interface RequestedLocalComputer {
  computerId: string
  computerName?: string
  focusTarget?: LocalComputerFocusTarget
}

const [requestedLocalComputer, setRequestedLocalComputer] = createSignal<
  RequestedLocalComputer | undefined
>(undefined)

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "date",
  "datetime-local",
  "file",
  "hidden",
  "image",
  "month",
  "radio",
  "range",
  "reset",
  "submit",
  "time",
  "week",
])

/**
 * True while the user is actively composing text (an editable field outside the
 * browser overlay is focused, or the mobile soft keyboard is open). Agent-driven
 * auto-opens open minimized so they never pop over the keyboard or composer.
 */
const isUserActivelyTyping = (): boolean => {
  if (typeof document === "undefined") return false
  const active = document.activeElement
  if (
    active instanceof HTMLElement &&
    active.closest('[data-main-surface="browser"]')
  ) {
    return false
  }
  if (softKeyboardOpen()) return true
  if (!(active instanceof HTMLElement)) return false
  // Focus alone is not typing: the composer keeps focus after a send, so
  // treating focus as typing minimized every agent-opened computer on the
  // turn the user was waiting for it (DITTO-3079). Only a draft in progress
  // counts.
  if (active.matches("textarea")) {
    return (active as HTMLTextAreaElement).value.trim().length > 0
  }
  const editableHost = active.closest("[contenteditable]")
  if (
    active.isContentEditable ||
    (editableHost !== null &&
      editableHost.getAttribute("contenteditable") !== "false")
  ) {
    const host = (editableHost as HTMLElement | null) ?? active
    return (host.textContent ?? "").trim().length > 0
  }
  if (active.tagName === "INPUT") {
    const input = active as HTMLInputElement
    const type = (input.type || "text").toLowerCase()
    return !NON_TEXT_INPUT_TYPES.has(type) && input.value.trim().length > 0
  }
  return false
}
let requestedBrowserSessionFreshFlag = false
const consumeRequestedBrowserSessionFresh = (): boolean => {
  if (!requestedBrowserSessionFreshFlag) return false
  requestedBrowserSessionFreshFlag = false
  return true
}

/**
 * Every surface change funnels through here, which makes it the one place that
 * still has a live transcript to measure when the chat surface is left. V2
 * unmounts the transcript on the way out (there is no right-hand pane), so a
 * mid-history reader's position has to be captured *before* this signal write
 * — a detached scroll container reads scrollTop 0. See chat-scroll.ts.
 */
const setMainSurface = (next: MainSurface): MainSurface => {
  if (next !== mainSurface() && deferSurfaceLeave(() => setMainSurface(next)))
    return mainSurface()
  if (next !== "chat" && mainSurface() === "chat") {
    rememberChatSurfaceDeparture()
  }
  if (next !== "chat") clearActiveGroupChat()
  if (mainSurface() === "new-chat" && next !== "new-chat")
    clearPendingAgentThread()
  if (mainSurface() === "settings" && next !== "settings")
    setSecretFormRequest(undefined)
  return setMainSurfaceSignal(next)
}
// Ditto pops the live browser open by itself when a browser tool runs. A user
// who closes it mid-run means it, so a close suppresses further auto-opens
// until they ask for something new; their next turn re-arms it.
const [browserAutoOpenSuppressed, setBrowserAutoOpenSuppressed] =
  createSignal(false)
// The floating computer window takes the screen (and covers what is under it)
// only while someone is here to watch it: they touched this tab recently, or
// sent the turn from it. An idle tab that receives a turn it did not send (a
// queued or scheduled turn, another device, a stream replayed after the socket
// reconnects) only gets the minimized pill, so it can never enter take-control
// by itself and sit over the composer.
const USER_PRESENT_AFTER_INTERACTION_MS = 2 * 60_000
const USER_PRESENT_AFTER_LOCAL_SEND_MS = 10 * 60_000
let lastUserInteractionAt = 0
let lastLocalSendAt = 0
if (typeof window !== "undefined") {
  const noteInteraction = () => {
    lastUserInteractionAt = Date.now()
  }
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) {
    window.addEventListener(type, noteInteraction, {
      capture: true,
      passive: true,
    })
  }
}
const isUserPresent = (): boolean => {
  if (typeof document !== "undefined" && document.visibilityState === "hidden")
    return false
  const now = Date.now()
  return (
    now - lastUserInteractionAt < USER_PRESENT_AFTER_INTERACTION_MS ||
    now - lastLocalSendAt < USER_PRESENT_AFTER_LOCAL_SEND_MS
  )
}
// Where Settings returns to. Settings is never its own return target: there is
// one configuration surface (DITTO-2472), so a hop between its pages cannot
// leave Back pointing at another configuration page.
const [settingsReturnSurface, setSettingsReturnSurface] =
  createSignal<SettingsReturnSurface>("chat")
const [filesReturnSurface, setFilesReturnSurface] =
  createSignal<FilesReturnSurface>("chat")
const [agentTasksReturnSurface, setAgentTasksReturnSurface] =
  createSignal<AgentTasksReturnSurface>("chat")
/**
 * Which page the `agent-tasks` surface shows. `"code"` is Ditto Code mode
 * (`/code`): repositories, the start-a-task composer and tasks grouped by
 * repo. `"tasks"` is the older Tasks folder inside Folders (`/files/tasks`),
 * which every pre-existing entry point still opens until Code mode takes over
 * the rail. See docs/design/v2-code-mode.md.
 */
export type AgentTasksView = "tasks" | "code"
const [agentTasksView, setAgentTasksView] =
  createSignal<AgentTasksView>("tasks")
const [requestedFilesWorkspaceId, setRequestedFilesWorkspaceId] = createSignal<
  string | null | undefined
>(undefined)
const [fileSuggestionReviewRequest, setFileSuggestionReviewRequest] =
  createSignal<FileSuggestionReviewRequest | null>(null)
const [requestedFilesNavigation, setRequestedFilesNavigation] =
  createSignal<RequestFilesOptions | null>(null)
const clearRequestedFilesNavigation = () => setRequestedFilesNavigation(null)
const [filesMemoryView, setFilesMemoryView] =
  createSignal<FilesMemoryView>("closed")
const isHomeVisible = () => mainSurface() === "new-chat"

// setMainSurface clears the active group chat once the leave is allowed. A
// clear here would run first and lose the group chat when a guarded leave is
// cancelled.
const requestNewChatRaw = () => setMainSurface("new-chat")
const requestMainAgentRaw = () => {
  clearActiveGroupChat()
  setMainSurface("chat")
}
const requestFriendsRaw = () => setMainSurface("friends")
const requestStudioRaw = () =>
  studioPreviewEnabled ? setMainSurface("studio") : mainSurface()
const requestTemporaryChatsRaw = () => setMainSurface("temporary")
const applyRequestedBrowserSession = (
  session?: BrowserSession,
  freshTicket = false
) => {
  if (session && typeof session === "object" && "id" in session) {
    const alreadyOpenSameDesktop =
      browserOpen() &&
      requestedBrowserSession()?.id === session.id &&
      isDesktopBrowserSession(requestedBrowserSession()) &&
      isDesktopBrowserSession(session)
    if (alreadyOpenSameDesktop) return
    requestedBrowserSessionFreshFlag = freshTicket
    setRequestedLocalComputer(undefined)
    setRequestedBrowserSession((prev) =>
      prev &&
      prev.id === session.id &&
      prev.viewUrl === session.viewUrl &&
      isDesktopBrowserSession(prev) === isDesktopBrowserSession(session)
        ? prev
        : session
    )
  } else {
    requestedBrowserSessionFreshFlag = false
    setRequestedBrowserSession(undefined)
  }
}
const clearRequestedBrowserSession = () => {
  requestedBrowserSessionFreshFlag = false
  setRequestedBrowserSession(undefined)
}
const clearRequestedLocalComputer = () => {
  setRequestedLocalComputer(undefined)
}
const requestLocalComputerLiveView = (target: RequestedLocalComputer) => {
  if (!target.computerId?.trim()) return
  requestedBrowserSessionFreshFlag = false
  setRequestedBrowserSession(undefined)
  setRequestedLocalComputer({
    computerId: target.computerId.trim(),
    computerName: target.computerName?.trim() || undefined,
    focusTarget: target.focusTarget,
  })
  setBrowserAutoOpenSuppressed(false)
  browserAutoMinimized = false
  browserAutoExpanded = false
  setBrowserMinimizedSignal(false)
  setBrowserOpen(true)
}
const requestBrowser = (
  session?: BrowserSession,
  options: { control?: boolean } = {}
) => {
  setBrowserUserControl(options.control === true)
  setRequestedLocalComputer(undefined)
  applyRequestedBrowserSession(session, false)
  setBrowserAutoOpenSuppressed(false)
  browserAutoMinimized = false
  browserAutoExpanded = false
  setBrowserMinimizedSignal(false)
  setBrowserOpen(true)
}
const closeBrowser = () => {
  setBrowserOpen(false)
  browserAutoMinimized = false
  browserAutoExpanded = false
  setBrowserMinimizedSignal(false)
  requestedBrowserSessionFreshFlag = false
  setRequestedBrowserSession(undefined)
  setRequestedLocalComputer(undefined)
  setBrowserUserControl(false)
  setBrowserAutoOpenSuppressed(true)
}
/** Open the live browser/computer desktop for an agent-driven tool call. */
const autoOpenBrowser = (session?: BrowserSession) => {
  if (browserAutoOpenSuppressed()) return
  const alreadyOpen = browserOpen()
  const typing = isUserActivelyTyping()
  // Control belongs to the session it was taken on, not to the next one.
  if (session?.id !== requestedBrowserSession()?.id) {
    setBrowserUserControl(false)
  }
  applyRequestedBrowserSession(session, true)
  if (!isUserPresent()) {
    // Nobody is watching: show that the agent is on the computer without
    // taking the screen, and keep an already-open window as it is.
    if (!alreadyOpen) {
      browserAutoMinimized = true
      browserAutoExpanded = false
      setBrowserMinimizedSignal(true)
    }
  } else if (!alreadyOpen) {
    browserAutoMinimized = typing
    browserAutoExpanded = !typing
    setBrowserMinimizedSignal(typing)
  } else if (browserAutoMinimized && !typing) {
    // Only expand if minimization was automatic (respect manual minimize).
    browserAutoMinimized = false
    browserAutoExpanded = true
    setBrowserMinimizedSignal(false)
  } else if (browserAutoExpanded && typing) {
    // Only re-minimize if expansion was automatic (respect explicit user expand/request).
    browserAutoExpanded = false
    browserAutoMinimized = true
    setBrowserMinimizedSignal(true)
  }
  setBrowserOpen(true)
}
/**
 * A turn the user sent from this tab earns a fresh auto-open. Turns this tab
 * did not send never re-arm it, so a close or hand-back holds through them.
 */
const rearmBrowserAutoOpen = () => {
  lastLocalSendAt = Date.now()
  setBrowserAutoOpenSuppressed(false)
}
const requestFilesRaw = (options: RequestFilesOptions = {}) => {
  if (deferSurfaceLeave(() => requestFilesRaw(options))) return
  const currentSurface = mainSurface()
  if (options.navigation === "browse") {
    setFilesReturnSurface("chat")
  } else if (currentSurface !== "files") {
    setFilesReturnSurface(currentSurface)
  }
  if (
    currentSurface !== "files" ||
    options.view === "projects" ||
    options.view === "recents"
  ) {
    setFilesMemoryView("closed")
  }
  setRequestedFilesNavigation(options.view ? { ...options } : null)
  setRequestedFilesWorkspaceId(
    "workspaceId" in options ? options.workspaceId : undefined
  )
  setMainSurface("files")
}
const requestFileSuggestionReview = (request: FileSuggestionReviewRequest) => {
  setFileSuggestionReviewRequest(request)
}
const clearFileSuggestionReviewRequest = () =>
  setFileSuggestionReviewRequest(null)
const requestArchiveRaw = () => setMainSurface("archived")
/** Shows /todos as its URL describes it (a shared or notification link). */
const requestTodosRaw = () => setMainSurface("todos")
// Counts asks for the active Space's own board, so a To-dos page already
// showing one issue or another Space goes back to it.
const [todoBoardRequests, setTodoBoardRequests] = createSignal(0)
const requestTodoBoardRaw = () => {
  setTodoBoardRequests((count) => count + 1)
  return setMainSurface("todos")
}
export interface RequestSettingsOptions {
  /**
   * Allow opening Settings during post-consent conversational onboarding
   * (e.g. out-of-usage recovery to buy credits, subscribe, or add an API key)
   * without dismissing setup. Still held before Terms consent is accepted.
   */
  allowDuringSetup?: boolean
}

// The default reads the last tab WRITTEN, not the signal: in Solid 2 a write
// is not visible until the next flush, so `setSettingsSurfaceTab("apps");
// requestSettings()` would otherwise open the previous tab.
const requestSettingsRaw = (
  tab?: SettingsSurfaceTab,
  options?: RequestSettingsOptions
) => {
  const explicitTab = tab !== undefined
  const requestedTab = tab ?? latestSettingsTab
  // Friends and Archive are their own surfaces, not Settings tabs.
  if (requestedTab === "friends") return requestFriends()
  if (requestedTab === "archived") return requestArchive()
  const next = isSettingsTab(requestedTab) ? requestedTab : DEFAULT_SETTINGS_TAB
  // Conversational onboarding stays in the chat (src/lib/settingsHold.ts),
  // except while Settings is already open (in-Settings navigation) or after
  // consent when explicitly opening Billing (`usage`) or opting in via
  // `allowDuringSetup` (out-of-usage recovery). A bare `requestSettings()`
  // (such as Cmd+,) has `explicitTab === false`, so even if `latestSettingsTab`
  // is `usage`, the shortcut still respects the hold.
  const bypassHold =
    mainSurface() === "settings" ||
    (!settingsHeldForConsent() &&
      options?.allowDuringSetup !== false &&
      ((explicitTab && next === "usage") || Boolean(options?.allowDuringSetup)))
  if (settingsHeld() && !bypassHold)
    return noteHeldSettingsRequest(explicitTab ? requestedTab : undefined)
  if (
    (mainSurface() !== "settings" || next !== settingsSurfaceTab()) &&
    deferSurfaceLeave(() => requestSettingsRaw(next, options))
  )
    return
  const currentSurface = mainSurface()
  if (currentSurface !== "settings") setSettingsReturnSurface(currentSurface)
  setSettingsSurfaceTab(next)
  setMainSurface("settings")
}
const returnFromSettings = () => {
  if (deferSurfaceLeave(returnFromSettings)) return
  setMainSurface(settingsReturnSurface())
}
const returnFromFiles = () => setMainSurface(filesReturnSurface())
const openAgentTasksView = (view: AgentTasksView) => {
  const currentSurface = mainSurface()
  if (currentSurface !== "agent-tasks") {
    setAgentTasksReturnSurface(currentSurface)
  }
  setAgentTasksView(view)
  setMainSurface("agent-tasks")
}
const requestAgentTasksRaw = () => {
  if (
    mainSurface() !== "agent-tasks" &&
    deferSurfaceLeave(requestAgentTasksRaw)
  )
    return
  openAgentTasksView("tasks")
}
/** Open Ditto Code mode (`/code`). */
const requestCodeRaw = () => {
  if (
    (mainSurface() !== "agent-tasks" || agentTasksView() !== "code") &&
    deferSurfaceLeave(requestCodeRaw)
  )
    return
  openAgentTasksView("code")
}
const returnFromAgentTasks = () => {
  if (agentTasksReturnSurface() === "files") {
    requestFiles({ view: "list", navigation: "browse", workspaceId: null })
  } else {
    setMainSurface(agentTasksReturnSurface())
  }
}
// Workflows (formerly Automations + Recipes) is a Settings page.
const requestAutomationsRaw = () => {
  requestSettings("workflows")
}
// Entering Memories from another primary surface starts at its requested tab.
// In-surface tab changes and Settings return preserve the subject being read.
const requestMemoriesRaw = () => {
  if (deferSurfaceLeave(requestMemoriesRaw)) return
  if (mainSurface() !== "memories") setActiveSubjectData(null)
  setMainSurface("memories")
}
const requestThreadView = (): void => {
  clearActiveGroupChat()
  requestMainAgent()
}

/**
 * A conversation a notification wants opened, as {graphId, sessionId}.
 *
 * Thread selection lives in ThreadProvider's context, so a module-level caller
 * (the notification panel's row handler) cannot set it directly. This mirrors
 * the requestFiles / requestArtifactViewer pattern: park the request in a
 * signal, and let ChatFeed — which HAS the context and the graph switcher —
 * consume it.
 *
 * It is deliberately not a URL navigation: v2 selects threads by state, so
 * window.location.assign() would reload the app and still not open the thread.
 */
export interface RequestedThread {
  /** The card to show: a workflow's question or an approval. */
  question?: { uid: string; pairId: string } & (
    | { runId: string; stepRunId: string; approvalId?: undefined }
    | { approvalId: string; runId?: undefined; stepRunId?: undefined }
  )
  /** The message to show, when it isn't a question. */
  message?: {
    uid: string
    pairId: string
    /** A question card in that message, to open once it is found. */
    cardUI?: string
  }
  graphId: string
  sessionId: string
}
const [requestedThread, setRequestedThread] =
  createSignal<RequestedThread | null>(null)
// Taking a command must be synchronous even though its reactive notification
// commits later, otherwise two consumers can open the same request.
let pendingThreadRequest: RequestedThread | null = null
const requestThreadRaw = (target: RequestedThread) => {
  if (deferSurfaceLeave(() => requestThreadRaw(target))) return
  pendingThreadRequest = target
  setRequestedThread(target)
  setMainSurface("chat")
}
/**
 * Take the pending request only when it belongs to the graph on screen,
 * mirroring selectedAgentTaskForScope: a graph-scoped request applies in its
 * own scope and waits otherwise. Switching graphs is deliberately NOT done
 * here — that goes through the URL alias, and a session id from another graph
 * would otherwise be applied to the wrong one.
 */
const consumeRequestedThreadForScope = (
  kgID: string | undefined
): RequestedThread | null => {
  const pending = pendingThreadRequest
  if (!pending || kgID === undefined || pending.graphId !== kgID) return null
  pendingThreadRequest = null
  setRequestedThread(null)
  return pending
}

export interface ActiveSubjectData {
  id: string
  name: string
  description?: string | null
  pairCount?: number
  /** The viewer's hidden/locked mark, when the list knew it. */
  privacy?: "hidden" | "locked"
}

const [activeSubjectData, setActiveSubjectData] =
  createSignal<ActiveSubjectData | null>(null)

// Open a subject in the Memories surface's "Subjects" tab. Subjects always
// live inside the Memories surface now; there is no separate full-page subject
// view. Used by external entry points (quick search, chat subject links).
const requestSubjectViewRaw = (subject: ActiveSubjectData) => {
  if (deferSurfaceLeave(() => requestSubjectViewRaw(subject))) return
  setActiveSubjectData(subject)
  setMemoriesTab("subjects")
  setMainSurface("memories")
}

// Explicit navigation requests are commands that announce once, so the phone home
// (DITTO-3169) steps aside for a notification, live action or quick search.
// requestBrowser is left out: Ditto opens the browser by itself during runs.
const requestNewChat = navigationCommand(requestNewChatRaw)
const requestMainAgent = navigationCommand(requestMainAgentRaw)
const requestFriends = navigationCommand(requestFriendsRaw)
const requestStudio = navigationCommand(requestStudioRaw)
const requestTemporaryChats = navigationCommand(requestTemporaryChatsRaw)
const requestFiles = navigationCommand(requestFilesRaw)
const requestArchive = navigationCommand(requestArchiveRaw)
const requestTodos = navigationCommand(requestTodosRaw)
const requestTodoBoard = navigationCommand(requestTodoBoardRaw)
const requestSettings = navigationCommand(requestSettingsRaw)
const requestAgentTasks = navigationCommand(requestAgentTasksRaw)
const requestCode = navigationCommand(requestCodeRaw)
const requestAutomations = navigationCommand(requestAutomationsRaw)
const requestMemories = navigationCommand(requestMemoriesRaw)
const requestThread = navigationCommand(requestThreadRaw)
const requestSubjectView = navigationCommand(requestSubjectViewRaw)

// Select a subject without leaving the current surface (used by the Memories
// "Subjects" subtab, where the browser is embedded rather than full-screen).
const setActiveSubject = (subject: ActiveSubjectData | null) =>
  setActiveSubjectData(subject)

export { activeSubjectData }

export type SettingsSurfaceTab =
  | "general"
  | "preferences"
  | "instructions"
  | "skills"
  | "keyboard"
  | "notifications"
  | "friends"
  | "groups"
  | "usage"
  | "receipts"
  | "referrals"
  | "feedback"
  | "apps"
  | "agents"
  | "workflows"
  | "email-sequences"
  | "archived"
  | "ditto-code"
  | "local-computer"
  | "launcher"
  | "models"
  | "voice"
  | "storage"
  | "mcp"
  | "ditto-mcp"
  | "security"
  | "approvals"
  | "security-keys"
  | "secrets"
  | "consoles"
  | "import"
  | "passport"
  | "teleport"
  | "dev"
  | "about"
  | "danger"

export const normalizeSettingsSurfaceTab = (
  value: string | null | undefined
): SettingsSurfaceTab | null => {
  switch (value) {
    case "general":
    case "preferences":
    case "instructions":
    case "skills":
    case "keyboard":
    case "notifications":
    case "friends":
    case "groups":
    case "usage":
    case "receipts":
    case "referrals":
    case "feedback":
    case "apps":
    case "agents":
    case "workflows":
    case "email-sequences":
    case "archived":
    case "ditto-code":
    case "local-computer":
    case "launcher":
    case "models":
    case "voice":
    case "storage":
    case "mcp":
    case "ditto-mcp":
    case "security":
    case "approvals":
    case "security-keys":
    case "secrets":
    case "consoles":
    case "import":
    case "passport":
    case "teleport":
    case "dev":
    case "about":
    case "danger":
      return value
    // Automations and Recipes were consolidated into a single "Workflows" tab
    // (a workflow is a one-time or scheduled unit of work). Redirect any lingering
    // deep-link/stored value (incl. the in-chat Apply cards' /settings/... links).
    case "automations":
    case "recipes":
      return "workflows"
    // Chat connections folded into Apps, which now lists every integration.
    // Old deep links and the stored last-tab value still resolve. The backend
    // sends "chats" as the reconnect link for personal chat connectors, and
    // "app-store" was the tab Apps replaced.
    case "connections":
    case "chats":
    case "app-store":
      return "apps"
    // Companies, App development and Model routing (the "router"/"endpoints"
    // tab) moved to admin.heyditto.ai and developer.heyditto.ai. Old deep
    // links, CLI links and stored tab values land on the page linking there.
    // App development was called Partner, then Admin, before Developer.
    case "partner":
    case "admin":
    case "companies":
    case "developer":
    case "endpoints":
    case "router":
      return "consoles"
    // The Graphs settings tab was renamed to Groups. Keep old deep links and
    // stored tab values working while canonicalizing them to the new URL.
    case "dittos":
    case "graphs":
      return "groups"
    // The Code Mode tab (and its older standalone "code-mode-docs" surface)
    // was removed; Code Mode is about connected tools, so send lingering deep
    // links and stored tab values to Apps.
    case "code-mode":
    case "code-mode-docs":
      return "apps"
    case "account":
      return "general"
    // Personality moved out of Settings into the Memories → Insights tab, and the
    // Memory tab (the short-term memory slider) was removed once the short-term
    // window became elastic and auto-adjusting. Send lingering deep links and
    // stored tab values to the default Settings tab.
    case "personality":
    case "memory":
      return "general"
    // Provider keys moved from Plans & usage to Models (DITTO-2127).
    case "api-keys":
      return "models"
    case "billing":
      return "usage"
    case "hippius":
    case "private-storage":
      return "storage"
    case "this-computer":
    case "on-this-computer":
    case "desktop":
      return "local-computer"
    // "MCP servers & tools" split in two (DITTO-2524): /settings/mcp keeps the
    // third-party servers Ditto uses; connecting Ditto into Claude, Codex,
    // Cursor and the rest, with the personal MCP keys, is its own page.
    case "mcp-keys":
    case "mcp-setup":
    case "use-ditto":
      return "ditto-mcp"
    case "mcp-servers":
      return "mcp"
    // Encryption has its own tab on Privacy & security (DITTO-2597).
    case "encryption":
    case "privacy":
    case "privacy-security":
      return "security"
    case "passkeys":
    case "security-key":
    case "hardware-keys":
      return "security-keys"
    default:
      return null
  }
}

// The last Settings page, so Settings reopens where it was left. Customize
// kept its own `ai:lastTab`/`connections:lastTab`; those pages are Settings
// pages now and are remembered here like the rest (DITTO-2472).
const SETTINGS_LAST_TAB_KEY = "settings:lastTab"
const getLastSettingsTab = (): SettingsSurfaceTab => {
  if (typeof window === "undefined") return DEFAULT_SETTINGS_TAB
  try {
    const stored = normalizeSettingsSurfaceTab(
      localStorage.getItem(SETTINGS_LAST_TAB_KEY)
    )
    if (stored && isSettingsTab(stored)) {
      return stored
    }
  } catch {
    // localStorage not available
  }
  return DEFAULT_SETTINGS_TAB
}

const [settingsSurfaceTab, setSettingsSurfaceTabSignal] =
  createSignal<SettingsSurfaceTab>(getLastSettingsTab())
/** The tab most recently written, visible before the next flush. */
let latestSettingsTab: SettingsSurfaceTab = settingsSurfaceTab()

const setSettingsSurfaceTab = (tab: SettingsSurfaceTab) => {
  if (
    tab !== settingsSurfaceTab() &&
    deferSurfaceLeave(() => setSettingsSurfaceTab(tab))
  )
    return
  // Some content panels select Friends or Archive, which are pages of their
  // own rather than Settings tabs. Chosen from Settings, open that page and
  // keep the Settings page as the one Settings reopens on, so a later
  // requestSettings() does not land on Friends (review on #3934). Outside
  // Settings, the legacy "set the tab, then requestSettings()" call still
  // opens them.
  if (
    mainSurface() === "settings" &&
    (tab === "friends" || tab === "archived")
  ) {
    if (tab === "friends") requestFriends()
    else requestArchive()
    return
  }
  if (tab !== "secrets") setSecretFormRequest(undefined)
  latestSettingsTab = tab
  setSettingsSurfaceTabSignal(tab)
  if (typeof window === "undefined") return
  try {
    if (isSettingsTab(tab)) localStorage.setItem(SETTINGS_LAST_TAB_KEY, tab)
  } catch {
    // localStorage not available
  }
}

// --- Memories surface subtabs ("Map" graph + "Subjects" browser + "Insights") ---
export type MemoriesTab =
  | "map"
  | "subjects"
  | "insights"
  | "facts"
  | "decisions"

const normalizeMemoriesTab = (
  value: string | null | undefined
): MemoriesTab | null =>
  value === "map" ||
  value === "subjects" ||
  value === "insights" ||
  value === "facts" ||
  value === "decisions"
    ? value
    : null

const readMemoriesTab = (): MemoriesTab => {
  if (typeof window === "undefined") return "map"
  try {
    const stored = normalizeMemoriesTab(
      localStorage.getItem("memories:lastTab")
    )
    if (stored) return stored
  } catch {
    // localStorage not available
  }
  return "map"
}

const [memoriesTab, setMemoriesTabSignal] =
  createSignal<MemoriesTab>(readMemoriesTab())

const setMemoriesTab = (tab: MemoriesTab) => {
  setMemoriesTabSignal(tab)
  if (typeof window === "undefined") return
  try {
    localStorage.setItem("memories:lastTab", tab)
  } catch {
    // localStorage not available
  }
}

// The active knowledge graph now lives in the URL as ?graph= (single source of
// truth) — see hooks/activeGraphParam.ts (activeGraphAlias/setActiveGraphAlias).
// It used to be a module signal here; that mirrored-signal approach raced the
// router and dropped the param on navigation.

// Subjects-tab view filter. "ingesting" narrows the list to subjects still
// awaiting graph ingestion (their edges aren't built yet).
export type SubjectsFilter = "all" | "ingesting"

const [subjectsFilter, setSubjectsFilter] = createSignal<SubjectsFilter>("all")

// Jump to the Subjects tab pre-filtered to the currently-ingesting subjects.
// Used by the Atlas pipeline indicator so a user can drill from "N ingesting"
// straight into the list of those subjects.
const showIngestingSubjects = () => {
  setSubjectsFilter("ingesting")
  setMemoriesTab("subjects")
}

export {
  agentTasksReturnSurface,
  agentTasksView,
  filesReturnSurface,
  filesMemoryView,
  fileSuggestionReviewRequest,
  isHomeVisible,
  mainSurface,
  memoriesTab,
  normalizeMemoriesTab,
  requestedFilesWorkspaceId,
  requestedFilesNavigation,
  clearRequestedFilesNavigation,
  requestAgentTasks,
  requestCode,
  requestArchive,
  getLastSettingsTab,
  requestAutomations,
  requestBrowser,
  autoOpenBrowser,
  browserOpen,
  browserMinimized,
  setBrowserMinimized,
  browserUserControl,
  setBrowserUserControl,
  requestedBrowserSession,
  consumeRequestedBrowserSessionFresh,
  clearRequestedBrowserSession,
  requestedLocalComputer,
  requestLocalComputerLiveView,
  clearRequestedLocalComputer,
  closeBrowser,
  rearmBrowserAutoOpen,
  requestFiles,
  requestFileSuggestionReview,
  clearFileSuggestionReviewRequest,
  requestFriends,
  requestStudio,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestTemporaryChats,
  requestTodoBoard,
  requestTodos,
  todoBoardRequests,
  requestSettings,
  requestSubjectView,
  requestThread,
  requestThreadView,
  consumeRequestedThreadForScope,
  requestedThread,
  returnFromFiles,
  returnFromAgentTasks,
  returnFromSettings,
  settingsReturnSurface,
  setActiveSubject,
  setFilesMemoryView,
  setMemoriesTab,
  settingsSurfaceTab,
  setSettingsSurfaceTab,
  setMainSurface,
  subjectsFilter,
  setSubjectsFilter,
  showIngestingSubjects,
}
