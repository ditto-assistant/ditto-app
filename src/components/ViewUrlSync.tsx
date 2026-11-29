import { useBeforeLeave, useLocation, useNavigate } from "@solidjs/router"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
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
  isDefaultHomeLaunch,
  parsePathToView,
} from "@/lib/viewRoutes"
import {
  applyApprovedSurfaceNavigation,
  deferSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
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
  onCleanup(() => clearTimeout(traversalTimer))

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
    () => [location.pathname + location.search, canHydrate()] as const,
    ([destination, ready]) => {
      if (!ready || destination === appliedPath()) return
      pendingTraversal = undefined
      ownTraversalUnconfirmed = false
      clearTimeout(traversalTimer)
      const pathname = location.pathname
      applyApprovedSurfaceNavigation(() => {
        // Reset the old graph exactly once before hydrating the new route.
        projectActiveGraphLocation(location.search)
        setAppliedPath(destination)
        const fromTraversal = traversedTo === destination
        traversedTo = undefined
        replaceNormalization = true

        if (consumeCanonicalGraphNavigation(destination) && hydrated()) return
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
          isDefaultHomeLaunch(location) &&
          (pendingAgentThread() || cardSurfaceView() === "cards")
        ) {
          setHydrated(true)
          return
        }
        if (initialLaunch && isDefaultHomeLaunch(location)) {
          // Open Main Ditto's conversation immediately without creating a draft
          // or showing any intermediate home screen.
          surfaces.openMainLaunch()
          setHydrated(true)
          return
        }

        if (simulatorDrivesSurfaces()) {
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
          !mobileNavDisabledForDesktop() &&
          isMobileSidebarHistoryState(window.history.state)
        ) {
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
