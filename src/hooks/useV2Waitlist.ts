import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal, untrack } from "solid-js"
import { FLAG_V2 } from "@/api/features"
import {
  checkV2Access,
  joinV2Waitlist,
  V2WaitlistStatusSchema,
} from "@/api/v2Waitlist"
import { useAuth } from "@/hooks/useAuth"
import { useFeatures } from "@/hooks/useFeatures"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Remembers that this browser cleared the pre-auth door, so a visitor who was
 * let through is not thrown back to the waitlist on the next load (or on the
 * redirect the sign-in flow itself performs).
 *
 * This is CONVENIENCE STATE, not an entitlement. Clearing it costs someone one
 * retype of their address; forging it gets them a login form, which is public.
 * Everything that matters is still decided after sign-in against the verified
 * account.
 */
const V2_DOOR_STORAGE_KEY = "ditto.v2.doorEmail"

function readDoorEmail(): string {
  if (typeof window === "undefined") return ""
  try {
    return window.localStorage.getItem(V2_DOOR_STORAGE_KEY) ?? ""
  } catch {
    return ""
  }
}

const [doorEmail, setDoorEmailSignal] = createSignal(readDoorEmail())

/** The address that cleared the door in this browser, or "" if none has. */
export function v2DoorEmail(): string {
  return doorEmail()
}

export function openV2Door(email: string): void {
  try {
    window.localStorage.setItem(V2_DOOR_STORAGE_KEY, email)
  } catch {
    // A blocked localStorage just means they retype it next visit.
  }
  setDoorEmailSignal(email)
}

/**
 * Called on sign-out so the next visitor to this browser meets the waitlist
 * again — "logged out" must mean logged out, not "still holding the door open".
 */
export function closeV2Door(): void {
  try {
    window.localStorage.removeItem(V2_DOOR_STORAGE_KEY)
  } catch {
    // Nothing to clear.
  }
  setDoorEmailSignal("")
}

/** Resolution of the caller's V2 access, kept as three states on purpose. */
export type V2AccessState = "resolving" | "granted" | "waitlisted"

/**
 * Local Vite sessions are development fixtures, not rollout audiences.
 * Preview deployments and production continue to require backend access.
 */
export function shouldBypassV2Access(
  isDev = import.meta.env.DEV,
  hostname = typeof window === "undefined" ? "" : window.location.hostname,
  isSimulator = !!import.meta.env.VITE_SIMULATOR
): boolean {
  return (
    isDev &&
    !isSimulator &&
    (hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]")
  )
}

/**
 * useV2Access resolves whether the caller may use the V2 shell.
 *
 * Deliberately NOT built on `useFeature(FLAG_V2)`. That helper fails closed —
 * it collapses "still loading" into `false` — which is right for hiding a
 * settings tab, but wrong here: it would render the waitlist screen for a beat
 * to every staff member and every granted user on each cold load, before
 * snapping to the app. Instead we keep "resolving" as its own state so the gate
 * can hold the normal app skeleton until the answer is actually known.
 *
 * Reads are guarded with `isSuccess` per AGENTS.md, so this is safe to call
 * from an always-mounted shell position without suspending the app-wide
 * boundary.
 *
 * The `.data` read itself is UNTRACKED (reactivity comes from `isSuccess` +
 * `dataUpdatedAt`, which are plain store props). An `isSuccess` guard is not
 * enough here: after a boot with a persisted cache, `data` is hydrated before
 * the solid-query resource behind the `.data` proxy resolves its first
 * promise, so a *tracked* first-render read goes through `resource.latest` →
 * `read()` and permanently registers this scope with the nearest `<Suspense>`
 * — V2AccessGate's own boundary, which wraps the entire shell. Every later
 * observer emission (the 30s staleTime timer, an invalidate) then re-runs the
 * resource fetcher, whose promise is unresolved for one microtask — long
 * enough to flip that boundary to its fallback and back, detaching and
 * re-attaching `#main-content` and losing scroll + focus everywhere. The
 * simulator-stability harness scenario
 * `v2-persisted-reload-features-refetch-keeps-main-content` reproduces this
 * deterministically; do not re-track this read without running it.
 */
export function useV2Access(options?: {
  localDevBypass?: boolean
}): Accessor<V2AccessState> {
  const features = useFeatures()
  const { user } = useAuth()
  const localDevBypass = options?.localDevBypass ?? shouldBypassV2Access()
  // "resolving" must mean NEVER known, not "temporarily unknown". V2AccessGate
  // switches on this value with a plain <Switch>, and its "resolving" arm is
  // <AppSkeleton/> — so any features reset or invalidate-to-pending mid-session
  // unmounts the entire shell, `#main-content` included, and takes scroll,
  // focus and any open panel with it. That is a straight <Switch> swap, not a
  // Suspense flip, so no amount of guarding or untracking a `.data` read
  // prevents it; the answer has to be latched.
  //
  // Latched per uid so logging in as a different account still resolves from
  // scratch, and left null on a cold boot so the skeleton still shows once.
  let latched: { uid: string | undefined; state: V2AccessState } | null = null
  return () => {
    if (localDevBypass) return "granted"
    const uid = user()?.uid
    if (!features.isSuccess) {
      return latched && latched.uid === uid ? latched.state : "resolving"
    }
    void features.dataUpdatedAt
    const granted = untrack(() => features.data?.features?.[FLAG_V2] === true)
    latched = { uid, state: granted ? "granted" : "waitlisted" }
    return latched.state
  }
}

/**
 * useV2WaitlistStatus reads the caller's seat on the list. Only mounted by the
 * waitlist screen itself, so it never runs for users who have V2.
 */
export function useV2WaitlistStatus() {
  return useDittoQuery({
    queryKey: "v2-waitlist",
    url: "/api/v5/v2-waitlist",
    schema: V2WaitlistStatusSchema,
    staleTime: 30 * 1000,
  })
}

/**
 * useJoinV2Waitlist claims a seat. The backend is idempotent, so a double-tap
 * is harmless; we still write the response straight into the query cache so the
 * screen flips to its joined state without a refetch round-trip.
 */
export function useJoinV2Waitlist() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: async () => {
      const result = await joinV2Waitlist()
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (status) => {
      queryClient.invalidateQueries({ queryKey: ["v2-waitlist"] })
      return status
    },
  }))
}

/**
 * useCheckV2Access drives the pre-auth door. On success it remembers an allowed
 * address locally so the sign-in screen stays reachable across the redirect.
 */
export function useCheckV2Access() {
  return createMutation(() => ({
    mutationFn: async (email: string) => {
      const result = await checkV2Access(email)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (access) => {
      if (access.allowed) openV2Door(access.email)
    },
  }))
}
