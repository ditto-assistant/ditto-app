import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, createMemo, createSignal, on } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  buildViewPath,
  isDefaultChatLaunch,
  parsePathToView,
} from "@/lib/viewRoutes"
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
 * is reflected with `replace` to avoid polluting history with every surface
 * and tab switch.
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
  const [appliedPath, setAppliedPath] = createSignal<string | null>(null)

  // path -> signals
  createEffect(
    on(
      () => [location.pathname, canHydrate()] as const,
      ([pathname, ready]) => {
        if (!ready || pathname === appliedPath()) return
        setAppliedPath(pathname)

        const firstHydration = !hydrated()
        const initialLaunch = !window.__dittoInitialViewHydrated
        window.__dittoInitialViewHydrated = true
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
            surfaces.applyView(parsePathToView(pathname))
          }
          setHydrated(true)
          return
        }

        setHydrated(true)

        // A URL we just wrote reflects state that is already authoritative.
        // Re-applying it would discard state not encoded in the URL, such as
        // the chosen agent for an unsent chat (all such drafts share "/").
        const isReflection = pathname === reflectedPath
        reflectedPath = undefined
        if (isReflection) return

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

        surfaces.applyView(parsePathToView(pathname))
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
      appliedPath() !== location.pathname
    )
      return
    const desiredPath = buildViewPath({
      surface: surfaces.surface(),
      threadId: surfaces.activeThreadId(),
      settingsTab: surfaces.settingsTab(),
      memoriesTab: surfaces.memoriesTab(),
    })
    const desired = desiredPath + location.search
    if (desired !== location.pathname + location.search) {
      reflectedPath = desiredPath
      navigate(desired, { replace: true })
    }
  })

  return null
}
