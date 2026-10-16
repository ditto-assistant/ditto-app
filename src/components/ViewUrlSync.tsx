import { useBeforeLeave, useLocation, useNavigate } from "@solidjs/router"
import { batch, createEffect, createMemo, createSignal, on } from "solid-js"
import {
  consumeCanonicalGraphNavigation,
  projectActiveGraphLocation,
} from "@/hooks/activeGraphParam"
import {
  agentTasksView,
  filesMemoryView,
  filesRouteState,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  buildViewPath,
  isDefaultChatLaunch,
  parsePathToView,
} from "@/lib/viewRoutes"
import {
  applyApprovedSurfaceNavigation,
  deferSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { takeWebPushLaunchSurface } from "@/lib/webPush"
import { v2CardSurfaceView } from "@/components/v2/v2CardSurfaceState"

declare global {
  interface Window {
    __dittoInitialViewHydrated?: boolean
  }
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
 * uses history entries for deliberate surface and tab changes. Only incoming
 * URL normalization replaces the current entry.
 *
 * The simulator shares initial URL hydration, then drives surfaces directly.
 * Snapshot routes keep their dedicated controller and never reflect the URL.
 */
export default function ViewUrlSync() {
  const location = useLocation()
  const navigate = useNavigate()
  const surfaces = useSurfaceCoordinator()
  const auth = useAuth()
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
  let reflectedPath: string | undefined
  let reflecting = false
  let replaceNormalization = false
  const [appliedPath, setAppliedPath] = createSignal<string | null>(null)

  // Router owns restoring a blocked browser Back/Forward entry. Blocking here
  // keeps URL, graph and thread selection together; reflecting the old path
  // after popstate would otherwise replace history and overwrite the intent.
  useBeforeLeave((event) => {
    if (!canHydrate() || reflecting || event.defaultPrevented) return
    if (deferSurfaceLeave(() => event.retry(true))) event.preventDefault()
  })

  // path -> signals
  createEffect(
    on(
      () => [location.pathname + location.search, canHydrate()] as const,
      ([destination, ready]) => {
        if (!ready || destination === appliedPath()) return
        const pathname = location.pathname
        applyApprovedSurfaceNavigation(() =>
          batch(() => {
            // Reset the old graph exactly once before hydrating the new route.
            projectActiveGraphLocation(location.search)
            setAppliedPath(destination)
            replaceNormalization = true

            if (consumeCanonicalGraphNavigation(destination) && hydrated())
              return
            const firstHydration = !hydrated()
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
            if (
              firstHydration &&
              isDefaultChatLaunch(location) &&
              (pendingAgentThread() || v2CardSurfaceView() === "cards")
            ) {
              setHydrated(true)
              return
            }
            if (initialLaunch && isDefaultChatLaunch(location)) {
              // This is the same local-only pending flow as the New chat action.
              // The missing ?graph= means Main Memory; no graph switch, query, or
              // server thread creation is needed, and the saved draft stays intact.
              surfaces.openNewChat()
              setHydrated(true)
              return
            }

            if (import.meta.env.VITE_SIMULATOR) {
              if (
                firstHydration &&
                !new URLSearchParams(location.search).has("snapshot")
              ) {
                surfaces.applyView(parsePathToView(pathname, location.search))
              }
              setHydrated(true)
              return
            }

            setHydrated(true)

            // A URL we just wrote reflects state that is already authoritative.
            // Re-applying it would discard state not encoded in the URL, such as
            // the chosen agent for an unsent chat (all such drafts share "/").
            const isReflection = destination === reflectedPath
            reflectedPath = undefined
            if (isReflection) {
              replaceNormalization = false
              return
            }

            // Legacy `?openModal=…`/`?openTab=…` deep links are handled by
            // HomeScreen on mount; don't clobber them with the home surface
            // before that runs. The reflect effect normalizes the URL afterward
            // once HomeScreen has switched to the requested surface.
            if (
              pathname === "/" &&
              /[?&](openModal|openTab)=/.test(location.search)
            ) {
              return
            }

            surfaces.applyView(parsePathToView(pathname, location.search))
          })
        )
      }
    )
  )

  // signals -> path. We carry the existing search string (?graph=, etc.) through
  // every surface switch — buildViewPath returns a bare path, so navigating to it
  // alone would clobber the query. The active graph lives in ?graph= (the single
  // source of truth), so preserving the search is what keeps it sticky across
  // in-app navigation. Comparing path+search keeps the effect at a fixed point.
  createEffect(() => {
    // Hydrate an incoming router location before reflecting the previous
    // surface over it. Also keep simulator navigation state-owned after launch.
    if (
      import.meta.env.VITE_SIMULATOR ||
      !hydrated() ||
      appliedPath() !== location.pathname + location.search
    )
      return
    const desiredPath = buildViewPath({
      surface: surfaces.surface(),
      threadId: surfaces.activeThreadId(),
      settingsTab: surfaces.settingsTab(),
      memoriesTab: surfaces.memoriesTab(),
      filesCategory: filesRouteState().category,
      filesMemoryView: filesMemoryView(),
      agentTasksView: agentTasksView(),
    })
    const query = new URLSearchParams(location.search)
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
    const search = query.toString()
    const desired = desiredPath + (search ? `?${search}` : "")
    if (desired !== location.pathname + location.search) {
      reflectedPath = desired
      reflecting = true
      try {
        navigate(desired + location.hash, { replace: replaceNormalization })
      } finally {
        reflecting = false
      }
    }
    replaceNormalization = false
  })

  return null
}
