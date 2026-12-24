import { createSignal } from "solid-js"
import type {
  OnboardingProfile,
  OnboardingProfilePatch,
  OnboardingStepResolution,
} from "@/api/onboardingProfile"

/**
 * A per-account, per-browser mirror of the person's onboarding answers.
 *
 * The server record (`/api/v5/onboarding/profile`) is authoritative. This copy
 * exists for two failure modes that must never trap someone in setup:
 *
 * - the PATCH that says "I'm done" fails (offline, a deploy in flight), and the
 *   next load would send them straight back into onboarding;
 * - the app ships before the backend endpoint does, so the profile 404s.
 *
 * Every write the app makes lands here first, so this always holds the latest
 * answer this browser gave, including "resume setup" (completed: false).
 */

type LocalOnboardingState = {
  role: string
  roleDetail: string
  pendingEmail: string
  steps: Record<string, OnboardingStepResolution>
  completed: boolean
  dismissed: boolean
  touched: boolean
}

const EMPTY: LocalOnboardingState = {
  role: "",
  roleDetail: "",
  pendingEmail: "",
  steps: {},
  completed: false,
  dismissed: false,
  touched: false,
}

// A Firebase preview URL and Google UID can outlive the isolated database.
export function onboardingBrowserKey(key: string): string {
  const generation = import.meta.env.VITE_PREVIEW_GENERATION
  return generation ? `preview:${generation}:${key}` : key
}

const storageKey = (uid: string) =>
  onboardingBrowserKey(`ditto.onboarding.v3.${uid}`)

const [revision, setRevision] = createSignal(0)

/** Read in a tracked scope to re-run when this browser records an answer. */
export const onboardingLocalRevision = revision

export function readLocalOnboarding(uid: string): LocalOnboardingState {
  if (!uid || typeof window === "undefined") return EMPTY
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(storageKey(uid)) ?? "null"
    )
    if (!parsed || typeof parsed !== "object") return EMPTY
    const value = parsed as Partial<LocalOnboardingState>
    const steps: Record<string, OnboardingStepResolution> = {}
    if (value.steps && typeof value.steps === "object") {
      for (const [id, resolution] of Object.entries(value.steps)) {
        if (resolution === "completed" || resolution === "skipped") {
          steps[id] = resolution
        }
      }
    }
    return {
      role: typeof value.role === "string" ? value.role : "",
      roleDetail: typeof value.roleDetail === "string" ? value.roleDetail : "",
      pendingEmail:
        typeof value.pendingEmail === "string" ? value.pendingEmail : "",
      steps,
      completed: value.completed === true,
      dismissed: value.dismissed === true,
      touched: value.touched === true,
    }
  } catch {
    return EMPTY
  }
}

export function rememberOnboardingPatch(
  uid: string,
  patch: OnboardingProfilePatch
): void {
  if (!uid || typeof window === "undefined") return
  const current = readLocalOnboarding(uid)
  const next: LocalOnboardingState = {
    role: patch.role ?? current.role,
    roleDetail: patch.roleDetail ?? current.roleDetail,
    pendingEmail: current.pendingEmail,
    steps: { ...current.steps, ...(patch.steps ?? {}) },
    completed: patch.completed ?? current.completed,
    dismissed: patch.dismissed ?? current.dismissed,
    touched: true,
  }
  try {
    window.localStorage.setItem(storageKey(uid), JSON.stringify(next))
  } catch {
    // Storage can be unavailable (private mode); the server copy still wins.
  }
  setRevision((n) => n + 1)
}

export function rememberOnboardingEmail(uid: string, email: string): void {
  if (!uid || typeof window === "undefined") return
  const trimmed = email.trim().toLowerCase()
  const current = readLocalOnboarding(uid)
  const next: LocalOnboardingState = {
    ...current,
    pendingEmail: trimmed,
    touched: true,
  }
  try {
    window.localStorage.setItem(storageKey(uid), JSON.stringify(next))
  } catch {
    // Storage can be unavailable (private mode).
  }
  setRevision((n) => n + 1)
}

export function readOnboardingEmail(uid: string): string {
  onboardingLocalRevision()
  return readLocalOnboarding(uid).pendingEmail
}

/**
 * Carry HOW this browser finished setup (completed vs skipped) into the
 * timestamps consumers read, when the server copy does not show it yet.
 */
function localFinishMarkers(
  server: OnboardingProfile,
  local: LocalOnboardingState
): Pick<OnboardingProfile, "completedAt" | "dismissedAt"> {
  if (!local.touched) {
    return { completedAt: server.completedAt, dismissedAt: server.dismissedAt }
  }
  const marker = "local"
  return {
    completedAt: server.completedAt || (local.completed ? marker : null),
    dismissedAt: server.dismissedAt || (local.dismissed ? marker : null),
  }
}

/**
 * The profile the flow should act on: the server's, with this browser's latest
 * answers laid over it when the server is unreachable or behind.
 */
export function effectiveOnboardingProfile(
  uid: string,
  server: OnboardingProfile,
  serverUnavailable: boolean
): OnboardingProfile & { finished: boolean } {
  const local = readLocalOnboarding(uid)
  if (serverUnavailable || !server.exists) {
    const exists = server.exists || local.touched
    const role = server.role || local.role
    const steps = { ...server.steps, ...local.steps }
    return {
      ...server,
      ...localFinishMarkers(server, local),
      exists,
      role,
      roleDetail: server.roleDetail || local.roleDetail,
      steps,
      finished:
        Boolean(server.completedAt || server.dismissedAt) ||
        local.completed ||
        local.dismissed,
    }
  }
  const serverFinished = Boolean(server.completedAt || server.dismissedAt)
  // A local "finished" that the server never heard about (failed PATCH, or a
  // cache snapshot restored from before the write landed) still counts; a
  // local resume (both false) defers to the server.
  const localFinished = local.touched && (local.completed || local.dismissed)
  return {
    ...server,
    ...localFinishMarkers(server, local),
    steps: { ...local.steps, ...server.steps },
    finished: serverFinished || localFinished,
  }
}
