import { useBeforeLeave, useLocation, useNavigate } from "@solidjs/router"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"
import {
  consumeCanonicalGraphNavigation,
  consumeGraphSwitchNavigation,
  projectActiveGraphLocation,
} from "@/hooks/activeGraphParam"
import {
  agentTasksView,
  filesMemoryView,
  filesRouteState,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { isKnownPersonalPRThread } from "@/lib/codeThreads"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  buildViewPath,
  buildViewUrl,
  isAppOrMessagingUrl,
  isDefaultHomeLaunch,
  isKnownViewPath,
  type ParsedView,
  parsePathToView,
} from "@/lib/viewRoutes"
import {
  appDetailRouteState,
  applySidebarUrlState,
  desktopSidebarCollapsedState,
  isLocalMessagingProvider,
  type MessagingRouteState,
  normalizeMessagingRouteProvider,
  pendingMessagingRoute,
  scopedProviderLanes,
  setAppDetailRouteState,
  setPendingMessagingRoute,
  useAppPageUrlsEnabled,
  useAppPageUrlsPending,
} from "@/lib/appPageRoutes"
import {
  MESSAGING_APPS,
  setSidebarDrill,
  sidebarDrill,
  type SidebarDrill,
} from "@/components/shell/agentPane"
import {
  channels,
  clearLocalSelection,
  DISCORD_BOT_ACCOUNT_FILTER,
  discordAccountFilter,
  initializeLocalChannels,
  localSelection,
  openLocalConversation,
  refreshChannel,
  resolveConversationAccountId,
  setDiscordAccountFilter,
} from "@/desktop/local-chat-state"
import {
  connectedLocalAccounts,
  type LocalService,
} from "@/desktop/local-chat-model"
import {
  applyApprovedSurfaceNavigation,
  deferSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { MEMORY_TOPIC_PARAM } from "@/lib/memoryTopicRoute"
import { TODO_ROUTE_PARAMS } from "@/lib/todoRoute"
import { takeWebPushLaunchSurface } from "@/lib/webPush"
import {
  isMobileSidebarHistoryState,
  mobileHomeOpen,
  mobileNavDisabledForDesktop,
  planMobileAwareHistoryStep,
} from "@/lib/mobileHomeHistory"
import { cardSurfaceView } from "@/components/files/cardSurfaceState"

declare global {
  interface Window {
    __dittoInitialViewHydrated?: boolean
  }
}

/**
 * The simulator drives surfaces directly after its first hydration. A harness
 * that needs the production route path (a space switch applying `/chat`
 * through `applyView`, DITTO-2802) opts back in with `?simRouting=url` on the
 * launch URL, read once at load. Production builds fold both to `false`.
 */
const simulatorUrlRouting =
  !!import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("simRouting") === "url"
const simulatorDrivesSurfaces = () =>
  !!import.meta.env.VITE_SIMULATOR && !simulatorUrlRouting

/**
 * Pages that can be shown before sign-in has been restored: they need nothing
 * but the path to pick the surface, and their own content waits for the
 * account. Chats are left out (the default surface already is the chat, and
 * a thread or messaging link needs the account), as are app-detail and
 * messaging URLs, whose meaning depends on feature flags.
 */
const PRE_AUTH_PAGE_SURFACES: ReadonlySet<ParsedView["surface"]> = new Set([
  "files",
  "memories",
  "settings",
  "friends",
  "archived",
  "temporary",
  "agent-tasks",
  "todos",
])

export function preAuthPageView(
  pathname: string,
  search: string
): ParsedView | null {
  if (!isKnownViewPath(pathname)) return null
  if (isAppOrMessagingUrl(pathname, search)) return null
  if (new URLSearchParams(search).has("snapshot")) return null
  const view = parsePathToView(pathname, search, { appPageUrls: false })
  return PRE_AUTH_PAGE_SURFACES.has(view.surface) ? view : null
}

/**
 * Keeps the browser path and the in-app view state in sync so a refresh
 * restores the current surface/thread and links are shareable.
 *
 * Two one-directional effects that converge on a single fixed point:
 *   path  -> signals : applied on every path change (initial load, shared
 *                      links, back/forward, and programmatic navigation)
 *   signals -> path  : reflected whenever the surface/thread/tab changes
 *
 * Each writer only acts on an actual diff, so the loop terminates. The path
 * uses history entries for deliberate surface and tab changes. Incoming URL
 * normalization replaces the current entry, and a visit to Settings is one
 * entry that leaving pops (see settingsHistory.ts, DITTO-2472).
 *
 * The simulator shares initial URL hydration, then drives surfaces directly.
 * Snapshot routes keep their dedicated controller and never reflect the URL.
 */
/**
 * Writes the address bar now, keeping the router's history bookkeeping: its
 * `_depth` on each entry (used to block Back/Forward behind a leave guard)
 * the way the router's own write would leave it. The router later replaces
 * the same entry with the same URL.
 */
function writeAddressBar(
  url: string,
  replace: boolean,
  state?: unknown
): boolean {
  const base =
    state && typeof state === "object" ? { ...(state as object) } : {}
  try {
    if (replace) {
      const depth = (window.history.state as { _depth?: number } | null)?._depth
      window.history.replaceState({ ...base, _depth: depth }, "", url)
      return true
    }
    window.history.pushState(base, "", url)
  } catch {
    // History is unavailable (a sandboxed frame) or rate limited: the caller
    // lets the router's own write land it, with the step's push or replace.
    return false
  }
  try {
    window.history.replaceState(
      { ...base, _depth: window.history.length - 1 },
      ""
    )
  } catch {
    // The entry is pushed; only its depth bookkeeping is missing.
  }
  return true
}

function drillForMessagingProvider(provider: string): SidebarDrill | null {
  if (MESSAGING_APPS.has(provider)) {
    return { kind: "app", provider }
  }
  if (isLocalMessagingProvider(provider)) {
    return { kind: "local", service: provider }
  }
  return null
}

export default function ViewUrlSync() {
  const location = useLocation()
  const navigate = useNavigate()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const auth = useAuth()
  const appPageUrlsEnabled = useAppPageUrlsEnabled()
  const appPageUrlsPending = useAppPageUrlsPending()
  // Firebase token refreshes replace the user object without changing access.
  // Keep those updates out of path hydration: replaying "/" would drop an
  // unsent agent target that cannot be encoded in the URL.
  const canHydrate = createMemo(
    () => !auth.isLoading() && canAccessAuthenticatedRoutes(auth.user())
  )

  // Gates the reflect effect so it can never overwrite the incoming URL before
  // the path has been hydrated into signals (guards against effect-order races
  // and a deep link being clobbered by the default surface on first paint).
  const [hydrated, setHydrated] = createSignal(false)

  // The shell paints while the saved sign-in is still being restored, and the
  // surface signals start on chat. Hydration has to wait for that sign-in, so
  // a cold load of a page link drew Main Ditto for most of a second before
  // the page arrived (DITTO-3825). Show the linked page from the first frame
  // instead; hydration still applies the full route once sign-in settles.
  // Decided once, at mount: a later sign-in restore (account switch, token
  // refresh) must not replay the link over where the person has gone since.
  const preAuthView =
    untrack(auth.isLoading) &&
    !simulatorDrivesSurfaces() &&
    !window.__dittoInitialViewHydrated
      ? preAuthPageView(window.location.pathname, window.location.search)
      : null
  if (preAuthView) {
    createEffect(
      () => untrack(hydrated),
      (alreadyHydrated) => {
        if (!alreadyHydrated) surfaces.applyView(preAuthView)
      }
    )
  }

  // Every path this component wrote that the router has not landed yet, oldest
  // first. The router commits a navigation after navigate() returns, so a
  // second chat opened before the first lands has TWO writes in flight. Only
  // remembering the last one made the first look like a link the person
  // followed when it landed: it reopened the chat they had just left and left
  // the address bar a click behind (DITTO-2997).
  const reflectionsInFlight: string[] = []
  // A location the browser itself moved to (Back/Forward) is the person's
  // navigation even when it matches one of our writes: those entries are
  // real history now that the address bar is written up front.
  // Only a move to another path counts: a hash-only Back/Forward never
  // reaches the path effect, so a flag it set would linger and misread the
  // next URL we write as the person's navigation.
  let traversedTo: string | undefined
  let poppedToMobileHome = false
  const onPopState = () => {
    const to = window.location.pathname + window.location.search
    const at = reflectionsInFlight.at(-1) ?? location.pathname + location.search
    traversedTo = to === at ? undefined : to
    poppedToMobileHome =
      !mobileNavDisabledForDesktop() &&
      isMobileSidebarHistoryState(window.history.state)
  }
  window.addEventListener("popstate", onPopState)
  onCleanup(() => window.removeEventListener("popstate", onPopState))
  createEffect(mobileHomeOpen, () => {
    poppedToMobileHome = false
  })
  let reflecting = false
  let replaceNormalization = false
  // Leaving Settings pops its entry; until the router lands there, the
  // reflected path is already on its way and must not be written again.
  let pendingTraversal: string | undefined
  // Only the first traversal after our own navigate(-1) is ours. A second
  // Back the user presses while it is pending must still meet the guard.
  let ownTraversalUnconfirmed = false
  let traversalTimer: ReturnType<typeof setTimeout> | undefined
  const [appliedPath, setAppliedPath] = createSignal<string | null>(null)
  let appliedAppUrlsFlag: boolean | null = null
  onCleanup(() => clearTimeout(traversalTimer))

  // Derive the active messaging-app URL state when FLAG_APP_PAGE_URLS is on.
  const activeMessagingRoute = createMemo<MessagingRouteState | null>(() => {
    if (!appPageUrlsEnabled()) return null
    const surface = surfaces.surface()
    if (surface !== "chat" && surface !== "new-chat") return null
    const pending = pendingMessagingRoute()
    if (pending) return pending
    const local = localSelection()
    if (local) {
      const conv = local.conversation
      const accountId = conv
        ? conv.accountId || resolveConversationAccountId(local.service, conv)
        : local.service === "discord" && discordAccountFilter() !== "all"
          ? discordAccountFilter()
          : resolveConversationAccountId(local.service)
      return {
        provider: local.service,
        conversationId: conv?.id ?? null,
        connectionId: accountId || null,
        source: "local",
      }
    }
    const drill = sidebarDrill()
    if (drill?.kind === "app" || drill?.kind === "local") {
      const provider = normalizeMessagingRouteProvider(
        drill.kind === "app" ? drill.provider : drill.service
      )
      if (!provider) return null
      const activeId = surfaces.activeThreadId()
      if (activeId) {
        const scopedSessions = scopedProviderLanes()[provider]?.sessions ?? []
        const session =
          threads.sessions().find((row) => row.id === activeId) ??
          scopedSessions.find((row) => row.id === activeId)
        if (
          session &&
          normalizeMessagingRouteProvider(session.metadata?.provider) ===
            provider
        ) {
          const connectionId =
            (typeof session.metadata?.connectionId === "string" &&
              session.metadata.connectionId.trim()) ||
            (typeof session.metadata?.accountId === "string" &&
              session.metadata.accountId.trim()) ||
            null
          return {
            provider,
            conversationId: session.id,
            connectionId,
            source: "cloud",
          }
        }
        // Active thread does not belong to this messaging provider: preserve
        // `/chat/:threadId` instead of letting a stale sidebar drill override it.
        return null
      }
      const connectionId =
        provider === "discord" && discordAccountFilter() !== "all"
          ? discordAccountFilter()
          : isLocalMessagingProvider(provider)
            ? resolveConversationAccountId(provider) || null
            : null
      return {
        provider,
        conversationId: null,
        connectionId,
        source: null,
      }
    }
    return null
  })

  // Router owns restoring a blocked browser Back/Forward entry. Blocking here
  // keeps URL, graph and thread selection together; reflecting the old path
  // after popstate would otherwise replace history and overwrite the intent.
  useBeforeLeave((event) => {
    if (!canHydrate() || reflecting) return
    if (event.defaultPrevented) {
      // Another guard already stopped this traversal. If it was our own pop,
      // the one-shot bypass is spent, or a later Back would use it unguarded.
      if (ownTraversalUnconfirmed && event.to === -1)
        ownTraversalUnconfirmed = false
      return
    }
    // Our own pop out of Settings: leaving was approved before it started.
    // The router reports a history traversal as its delta, so only that one
    // step back, once, skips the guard; another Back, a link or a
    // programmatic navigate in the meantime is still asked about unsaved
    // changes.
    if (ownTraversalUnconfirmed && event.to === -1) {
      ownTraversalUnconfirmed = false
      return
    }
    if (deferSurfaceLeave(() => event.retry(true))) event.preventDefault()
  })

  // path -> signals
  createEffect(
    () =>
      [
        location.pathname + location.search,
        location.pathname,
        location.search,
        canHydrate(),
        appPageUrlsEnabled(),
        appPageUrlsPending(),
      ] as const,
    ([destination, pathname, search, ready, appUrlsOn, appUrlsPending]) => {
      if (!ready) return
      // Cold reload of an app-detail or messaging-app URL: wait for feature
      // flags to settle before deciding whether to hydrate or fall back, so we
      // never overwrite a flagged user's incoming URL during boot.
      if (
        !appUrlsOn &&
        appUrlsPending &&
        isAppOrMessagingUrl(pathname, search)
      ) {
        return
      }
      if (
        destination === untrack(appliedPath) &&
        appliedAppUrlsFlag === appUrlsOn
      ) {
        return
      }
      pendingTraversal = undefined
      ownTraversalUnconfirmed = false
      clearTimeout(traversalTimer)
      applyApprovedSurfaceNavigation(() => {
        // Reset the old graph exactly once before hydrating the new route.
        projectActiveGraphLocation(search)
        setAppliedPath(destination)
        appliedAppUrlsFlag = appUrlsOn
        const fromTraversal = traversedTo === destination
        traversedTo = undefined
        replaceNormalization = true

        // Consume both markers on every applied navigation.
        const canonicalWrite = consumeCanonicalGraphNavigation(destination)
        const switchWrite = consumeGraphSwitchNavigation(destination)
        if ((canonicalWrite || switchWrite) && untrack(hydrated)) return
        const firstHydration = !untrack(hydrated)
        const initialLaunch = !window.__dittoInitialViewHydrated
        window.__dittoInitialViewHydrated = true
        // A tapped alert opened this window and WebPushLaunchTap routes it;
        // the launch path must not open its own surface over that.
        if (initialLaunch && takeWebPushLaunchSurface()) {
          setHydrated(true)
          return
        }
        // Do not replay startup after a shell remount, or turn Back to chats
        // into another draft. An existing pending target also survives reloads
        // of this component; its identity is deliberately absent from the URL.
        const currentLocation = untrack(() => ({
          pathname: location.pathname,
          search: location.search,
          hash: location.hash,
        }))
        if (
          firstHydration &&
          isDefaultHomeLaunch(currentLocation) &&
          (untrack(pendingAgentThread) || untrack(cardSurfaceView) === "cards")
        ) {
          setHydrated(true)
          return
        }
        if (initialLaunch && isDefaultHomeLaunch(currentLocation)) {
          // Open Main Ditto's conversation immediately without creating a draft
          // or showing any intermediate home screen.
          surfaces.openMainLaunch()
          setHydrated(true)
          return
        }

        if (simulatorDrivesSurfaces()) {
          if (firstHydration && !new URLSearchParams(search).has("snapshot")) {
            surfaces.applyView(
              parsePathToView(pathname, search, { appPageUrls: appUrlsOn })
            )
          }
          setHydrated(true)
          return
        }

        setHydrated(true)

        // A URL we just wrote reflects state that is already authoritative.
        // Re-applying it would discard state not encoded in the URL, such as
        // the chosen agent for an unsent chat (all such drafts share "/").
        // A URL we wrote: the latest one is the current state; an earlier one
        // was overtaken by a newer write still on its way, so it is stale.
        // Either way the signals already hold what it says, or newer.
        const written = fromTraversal
          ? -1
          : reflectionsInFlight.indexOf(destination)
        if (written !== -1) {
          reflectionsInFlight.splice(0, written + 1)
          replaceNormalization = false
          return
        }
        // Somewhere else (a link, Back/Forward): it supersedes every write.
        reflectionsInFlight.length = 0

        // On phones, popping back to the mobile home or drilled sidebar entry
        // re-opens the overlay in Shell without switching or flashing the
        // hidden background chat behind it.
        if (
          fromTraversal &&
          !untrack(mobileNavDisabledForDesktop) &&
          isMobileSidebarHistoryState(window.history.state)
        ) {
          replaceNormalization = false
          return
        }

        // Legacy `?openModal=…`/`?openTab=…` deep links are handled by
        // HomeScreen on mount; don't clobber them with the home surface
        // before that runs. The reflect effect normalizes the URL afterward
        // once HomeScreen has switched to the requested surface.
        if (pathname === "/" && /[?&](openModal|openTab)=/.test(search)) {
          return
        }

        const parsed = parsePathToView(pathname, search, {
          appPageUrls: appUrlsOn,
        })
        // Optimistic agent IDs are transient placeholders that must never be
        // restored from browser history (e.g. via Back or a stale bookmark).
        if (parsed.threadId && isOptimisticAgentId(parsed.threadId)) {
          parsed.threadId = null
        }

        if (!appUrlsOn) {
          setPendingMessagingRoute(null)
          setAppDetailRouteState(null)
          surfaces.applyView(parsed)
          return
        }

        if (parsed.sidebarState) {
          applySidebarUrlState(parsed.sidebarState)
        }

        if (parsed.messagingAppInvalid) {
          setPendingMessagingRoute(null)
          setAppDetailRouteState(null)
          clearLocalSelection()
          setSidebarDrill(null)
          surfaces.applyView({
            surface: "chat",
            threadId: null,
            settingsTab: null,
            memoriesTab: null,
          })
          return
        }

        if (parsed.messagingApp) {
          const route = parsed.messagingApp
          setAppDetailRouteState(null)
          setSidebarDrill(drillForMessagingProvider(route.provider))
          if (route.provider === "discord" && route.connectionId) {
            const status = untrack(channels).discord?.status
            const hasDesktopBridge =
              typeof window !== "undefined" &&
              Boolean(window.dittoDesktop?.channels)
            setDiscordAccountFilter(route.connectionId)
            if (
              route.connectionId !== DISCORD_BOT_ACCOUNT_FILTER &&
              ((!status && !hasDesktopBridge) ||
                (status &&
                  !connectedLocalAccounts(status).some(
                    (acct) => acct.accountId === route.connectionId
                  )))
            ) {
              setDiscordAccountFilter("all")
            }
          }
          if (route.conversationId) {
            setPendingMessagingRoute(route)
            if (
              route.source !== "cloud" &&
              isLocalMessagingProvider(route.provider) &&
              typeof window !== "undefined" &&
              window.dittoDesktop?.channels
            ) {
              initializeLocalChannels()
              const state = untrack(channels)[route.provider]
              if (!state?.status && !state?.loading) {
                void refreshChannel(route.provider)
              }
            }
            const currentSurface = untrack(surfaces.surface)
            if (currentSurface !== "chat" && currentSurface !== "new-chat") {
              surfaces.applyView({
                surface: "new-chat",
                threadId: null,
                settingsTab: null,
                memoriesTab: null,
              })
            }
            return
          }
          setPendingMessagingRoute(null)
          clearLocalSelection()
          const currentSurface = untrack(surfaces.surface)
          const currentThread = untrack(surfaces.activeThreadId)
          if (
            (currentSurface !== "chat" && currentSurface !== "new-chat") ||
            currentThread !== null
          ) {
            surfaces.applyView({
              surface: "new-chat",
              threadId: null,
              settingsTab: null,
              memoriesTab: null,
            })
          }
          return
        }

        setPendingMessagingRoute(null)
        clearLocalSelection()
        const currentDrill = untrack(sidebarDrill)
        if (currentDrill?.kind === "app" || currentDrill?.kind === "local") {
          setSidebarDrill(null)
        }
        if (parsed.surface === "settings" && parsed.settingsTab === "apps") {
          setAppDetailRouteState(parsed.appDetail ?? null)
          surfaces.applyView(parsed)
          return
        }

        setAppDetailRouteState(null)
        surfaces.applyView(parsed)
      })
    }
  )

  // Resolve a hydrated `/messages/:provider/:conversationId` once its backing
  // local channel rows or cloud sessions arrive; fall back cleanly to the
  // messaging app list view if the id is missing or stale.
  createEffect(
    () => {
      if (!appPageUrlsEnabled()) return null
      const pending = pendingMessagingRoute()
      if (!pending) return null
      const provider = pending.provider
      const hasLocalBridge =
        isLocalMessagingProvider(provider) &&
        typeof window !== "undefined" &&
        Boolean(window.dittoDesktop?.channels)
      const localState = hasLocalBridge
        ? channels()[provider as LocalService]
        : undefined
      const scopedLane = scopedProviderLanes()[provider]
      return {
        pending,
        hasLocalBridge,
        localState,
        sessions: threads.sessions(),
        threadsPending:
          typeof threads.isPending === "function"
            ? Boolean(threads.isPending())
            : Boolean(threads.isPending),
        scopedLane,
      }
    },
    (state) => {
      if (!state) return
      const {
        pending,
        hasLocalBridge,
        localState,
        sessions,
        threadsPending,
        scopedLane,
      } = state
      const conversationId = pending.conversationId
      if (!conversationId) {
        setPendingMessagingRoute(null)
        return
      }
      const provider = pending.provider

      if (pending.source !== "cloud" && hasLocalBridge) {
        const match = (localState?.rows ?? []).find((row) => {
          if (row.id !== conversationId) return false
          if (!pending.connectionId) return true
          const resolvedAccountId =
            row.accountId ||
            resolveConversationAccountId(provider as LocalService, row)
          return resolvedAccountId === pending.connectionId
        })
        if (match) {
          surfaces.applyView({
            surface: "new-chat",
            threadId: null,
            settingsTab: null,
            memoriesTab: null,
          })
          openLocalConversation(provider as LocalService, match)
          setPendingMessagingRoute(null)
          return
        }
      }

      if (pending.source !== "local") {
        const candidates = [...sessions, ...(scopedLane?.sessions ?? [])]
        const match = candidates.find((session) => {
          const sessionProvider = normalizeMessagingRouteProvider(
            session.metadata?.provider
          )
          const idMatches =
            session.id === conversationId ||
            (session.metadata?.threadId === conversationId &&
              sessionProvider === provider)
          if (!idMatches) return false
          if (sessionProvider && sessionProvider !== provider) return false
          if (!pending.connectionId) return true
          const conn =
            (typeof session.metadata?.connectionId === "string" &&
              session.metadata.connectionId.trim()) ||
            (typeof session.metadata?.accountId === "string" &&
              session.metadata.accountId.trim()) ||
            ""
          return !conn || conn === pending.connectionId
        })
        if (match) {
          threads.registerThreadMetadata?.(match)
          clearLocalSelection()
          surfaces.openThread(match.id)
          setPendingMessagingRoute(null)
          return
        }
      }

      const localSettled =
        !hasLocalBridge ||
        pending.source === "cloud" ||
        (localState?.status !== undefined && !localState.loading) ||
        Boolean(localState?.statusError)
      const cloudSettled =
        pending.source === "local" ||
        (!threadsPending && (!scopedLane || !scopedLane.pending))

      if (localSettled && cloudSettled) {
        // Missing or stale conversation/connection id: fall back to the
        // messaging app's list view with no crash.
        replaceNormalization = true
        setPendingMessagingRoute(null)
        clearLocalSelection()
        if (provider === "discord" && pending.connectionId) {
          const connected = connectedLocalAccounts(localState?.status)
          const validFilter =
            pending.connectionId === DISCORD_BOT_ACCOUNT_FILTER ||
            connected.some((acct) => acct.accountId === pending.connectionId)
          if (!validFilter) setDiscordAccountFilter("all")
        }
        setSidebarDrill(drillForMessagingProvider(provider))
        if (untrack(surfaces.activeThreadId) !== null) {
          surfaces.applyView({
            surface: "new-chat",
            threadId: null,
            settingsTab: null,
            memoriesTab: null,
          })
        }
      }
    }
  )

  // signals -> path. We carry the existing search string (?graph=, etc.) through
  // every surface switch — buildViewPath returns a bare path, so navigating to it
  // alone would clobber the query. The active graph lives in ?graph= (the single
  // source of truth), so preserving the search is what keeps it sticky across
  // in-app navigation. Comparing path+search keeps the effect at a fixed point.
  createEffect(
    () => {
      // Hydrate an incoming router location before reflecting the previous
      // surface over it. Also keep simulator navigation state-owned after launch.
      // While mobile home is open, keep the home history entry intact instead of
      // overwriting it with the hidden background surface, but clear any pending
      // normalization flag so later navigations push normally.
      if (
        simulatorDrivesSurfaces() ||
        !hydrated() ||
        appliedPath() !== location.pathname + location.search
      )
        return
      // Do not push transient optimistic agent placeholder IDs into the
      // browser URL/history while creation is in flight; wait until the real
      // server-assigned agent ID replaces it.
      if (isOptimisticAgentId(surfaces.activeThreadId())) {
        return
      }
      if (
        !mobileNavDisabledForDesktop() &&
        (mobileHomeOpen() ||
          (poppedToMobileHome &&
            isMobileSidebarHistoryState(window.history.state)))
      )
        return {
          suppressedByMobileHome: true as const,
          consumePoppedHome: !mobileHomeOpen(),
        }
      const appUrlsOn = appPageUrlsEnabled()
      const messagingApp = appUrlsOn ? activeMessagingRoute() : null
      const appDetail =
        appUrlsOn &&
        surfaces.surface() === "settings" &&
        surfaces.settingsTab() === "apps"
          ? appDetailRouteState()
          : null
      const sidebarState =
        appUrlsOn &&
        (messagingApp !== null ||
          (surfaces.surface() === "settings" &&
            surfaces.settingsTab() === "apps"))
          ? desktopSidebarCollapsedState()
            ? ("closed" as const)
            : ("open" as const)
          : null

      const desiredBase = appUrlsOn
        ? buildViewUrl({
            surface: surfaces.surface(),
            threadId: surfaces.activeThreadId(),
            settingsTab: surfaces.settingsTab(),
            memoriesTab: surfaces.memoriesTab(),
            filesCategory: filesRouteState().category,
            filesMemoryView: filesMemoryView(),
            agentTasksView: agentTasksView(),
            appDetail,
            messagingApp,
            sidebarState,
            existingSearch: location.search,
          })
        : buildViewPath({
            surface: surfaces.surface(),
            threadId: surfaces.activeThreadId(),
            settingsTab: surfaces.settingsTab(),
            memoriesTab: surfaces.memoriesTab(),
            filesCategory: filesRouteState().category,
            filesMemoryView: filesMemoryView(),
            agentTasksView: agentTasksView(),
          })
      const [desiredPath, baseSearch = ""] = appUrlsOn
        ? desiredBase.split("?")
        : [desiredBase, location.search.replace(/^\?/, "")]
      const query = new URLSearchParams(baseSearch)
      if (
        surfaces.surface() === "files" &&
        filesMemoryView() === "closed" &&
        filesRouteState().artifactId
      ) {
        query.set("artifact", filesRouteState().artifactId!)
        if (filesRouteState().ownerAgentId)
          query.set("owner", filesRouteState().ownerAgentId!)
        else query.delete("owner")
      } else {
        query.delete("artifact")
        query.delete("owner")
      }
      if (surfaces.surface() !== "todos")
        for (const param of TODO_ROUTE_PARAMS) query.delete(param)
      const showsMemoryGraph =
        (surfaces.surface() === "files" && filesMemoryView() === "graph") ||
        (surfaces.surface() === "memories" && surfaces.memoriesTab() === "map")
      if (!showsMemoryGraph) query.delete(MEMORY_TOPIC_PARAM)
      const search = query.toString()
      const desired = desiredPath + (search ? `?${search}` : "")
      return {
        desired,
        current: location.pathname + location.search,
        hash: location.hash,
      }
    },
    (plan) => {
      if (!plan) return
      if ("suppressedByMobileHome" in plan) {
        if (plan.consumePoppedHome) poppedToMobileHome = false
        replaceNormalization = false
        return
      }
      const { desired, hash } = plan
      // Where the address bar already is: our latest write still on its way
      // to the router, else the router's location. Comparing against the
      // router alone missed a switch back (A, B, A) while B was in flight.
      const current = reflectionsInFlight.at(-1) ?? plan.current
      if (desired !== current && desired !== pendingTraversal) {
        const step = planMobileAwareHistoryStep({
          current,
          desired,
          normalize: replaceNormalization,
          entryState: window.history.state,
          mobileViewport: !mobileNavDisabledForDesktop(),
          personalPR: isKnownPersonalPRThread(
            auth.user()?.uid,
            surfaces.activeThreadId()
          ),
        })
        reflectionsInFlight.push(desired)
        reflecting = true
        try {
          if (step.kind === "back") {
            pendingTraversal = desired
            ownTraversalUnconfirmed = true
            navigate(-1)
            // A traversal that never lands (blocked, or no entry after all)
            // must not strand the URL. Replace the Settings entry rather than
            // push above it, so Back from here cannot reopen Settings.
            clearTimeout(traversalTimer)
            traversalTimer = setTimeout(() => {
              if (pendingTraversal !== desired) return
              pendingTraversal = undefined
              ownTraversalUnconfirmed = false
              if (location.pathname + location.search === desired) return
              // Writing the URL here is a navigation of its own: if a leave
              // guard is holding unsaved state meanwhile, wait for it.
              const writeFallback = () => {
                if (location.pathname + location.search === desired) return
                reflecting = true
                try {
                  navigate(desired + hash, { replace: true })
                } finally {
                  reflecting = false
                }
              }
              if (deferSurfaceLeave(writeFallback)) return
              writeFallback()
            }, 1500)
          } else {
            // The router commits a navigation to history only when the
            // transition carrying it settles: when everything reading the new
            // location has loaded and rendered. The chat already shows the
            // selected agent, so the address bar must say so now, not after
            // that (a throttled or slow tab held it a click behind, and two
            // agents showed one URL: DITTO-2997). Write it here, from the
            // selection, and let the router follow with a replace of the same
            // entry so it adds no second one.
            // If the write failed, the router's write is the only one, so it
            // keeps the step's own push or replace (Back must still work).
            const replace =
              writeAddressBar(desired + hash, step.replace, step.state) ||
              step.replace
            navigate(
              desired + hash,
              step.state ? { replace, state: step.state } : { replace }
            )
          }
        } finally {
          reflecting = false
        }
      }
      replaceNormalization = false
    }
  )

  return null
}
