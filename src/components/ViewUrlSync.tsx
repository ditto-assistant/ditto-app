import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, createSignal, on } from "solid-js"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { buildViewPath, parsePathToView } from "@/lib/viewRoutes"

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
 * Disabled under the simulator, which drives surfaces directly and owns the
 * URL for snapshot routing.
 */
export default function ViewUrlSync() {
  if (import.meta.env.VITE_SIMULATOR) return null

  const location = useLocation()
  const navigate = useNavigate()
  const surfaces = useSurfaceCoordinator()

  // Gates the reflect effect so it can never overwrite the incoming URL before
  // the path has been hydrated into signals (guards against effect-order races
  // and a deep link being clobbered by the default surface on first paint).
  const [hydrated, setHydrated] = createSignal(false)
  let reflectedPath: string | undefined

  // path -> signals
  createEffect(
    on(
      () => location.pathname,
      (pathname) => {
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
    if (!hydrated()) return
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
