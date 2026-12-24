/**
 * The account onboarding record (`/api/v5/onboarding/profile`), held in
 * memory for the simulator.
 *
 * - `default` (Maya): finished setup long ago, so the gate never fires.
 * - `new-user` / `empty`: no record at all, so the gate sends the account into
 *   `/onboarding`, and the new-account credit offer is live (1B granted, up to
 *   5B by connecting apps).
 *
 * Rewards mirror the backend's rules closely enough to QA the meter: GitHub and
 * the Google Workspace set earn 2B, every other app 1B, clamped to the cap, and
 * each group pays once.
 */
import {
  deliverSimulatorSetupCard,
  resetSimulatorFirstSessionSetup,
  scheduleSimulatorAppConnectedReply,
} from "../scenarios/firstSessionSetup"
import { isCardAskScenario, isNewUserScenario } from "../simulatorScenario"
import { failure, reply, route, type SimulatorRoute } from "./router"

const SIGNUP_GRANT = 1_000_000_000
const CAP = 5_000_000_000
const REWARD_CATALOG = [
  { group: "github", amount: 2_000_000_000 },
  { group: "google_workspace", amount: 2_000_000_000 },
  { group: "default", amount: 1_000_000_000 },
]
const GOOGLE_SLUGS = new Set([
  "googlesuper",
  "gmail",
  "googlecalendar",
  "googledrive",
  "googledocs",
  "googlesheets",
  "googleslides",
  "googlemeet",
  "googletasks",
  "googlecontacts",
  "googleforms",
  "google_chat",
])
const ROLES = new Set([
  "developer",
  "founder",
  "product",
  "design",
  "marketing",
  "sales",
  "support",
  "operations",
  "finance",
  "research",
  "student",
  "creator",
  "other",
])

type Profile = {
  exists: boolean
  role: string
  roleDetail: string
  acquisition: Record<string, string>
  lastTouch: Record<string, string>
  steps: Record<string, "completed" | "skipped">
  startedAt: string | null
  completedAt: string | null
  dismissedAt: string | null
  revision: number
}

const freshProfile = (): Profile => ({
  exists: false,
  role: "",
  roleDetail: "",
  acquisition: {},
  lastTouch: {},
  steps: {},
  startedAt: null,
  completedAt: null,
  dismissedAt: null,
  revision: 0,
})

const establishedProfile = (): Profile => ({
  exists: true,
  role: "founder",
  roleDetail: "",
  acquisition: {},
  lastTouch: {},
  steps: {
    terms: "completed",
    role: "completed",
    handle: "completed",
    apps: "completed",
    done: "completed",
  },
  startedAt: "2026-02-11T09:10:00.000Z",
  completedAt: "2026-02-11T09:14:00.000Z",
  dismissedAt: null,
  revision: 5,
})

/** Just through chat setup, before the card ask (`&cardAsk`). */
const setUpProfile = (): Profile => {
  const now = new Date().toISOString()
  return {
    ...freshProfile(),
    exists: true,
    steps: {
      terms: "completed",
      "chat-consent": "completed",
      inbox: "skipped",
    },
    startedAt: now,
    completedAt: now,
    revision: 3,
  }
}

const initialProfile = (): Profile => {
  if (isCardAskScenario()) return setUpProfile()
  return isNewUserScenario() ? freshProfile() : establishedProfile()
}

let profile: Profile = initialProfile()
const rewards: { group: string; amount: number; grantedAt: string }[] = []

/** Composio toolkits connected during this simulator session. */
const connectedComposio = new Set<string>()

export function isSimulatorComposioConnected(slug: string): boolean {
  return connectedComposio.has(slug)
}

/**
 * Record a connection the simulated account just made, and pay its reward the
 * way the backend would (once per group, clamped to the cap).
 */
export function recordSimulatorConnection(
  kind: "composio" | "other",
  ref: string
) {
  if (kind === "composio") connectedComposio.add(ref)
  if (!isNewUserScenario()) return
  if (kind === "composio") scheduleSimulatorAppConnectedReply(ref)
  const group =
    kind === "composio" && GOOGLE_SLUGS.has(ref) ? "google_workspace" : ref
  if (rewards.some((reward) => reward.group === group)) return
  const amount =
    REWARD_CATALOG.find((entry) => entry.group === group)?.amount ??
    1_000_000_000
  const earned = rewards.reduce((sum, reward) => sum + reward.amount, 0)
  const granted = Math.min(amount, CAP - SIGNUP_GRANT - earned)
  if (granted <= 0) return
  rewards.push({ group, amount: granted, grantedAt: new Date().toISOString() })
}

const view = () => ({
  ...profile,
  credits: {
    signupGrant: isNewUserScenario() ? SIGNUP_GRANT : 5_000_000_000,
    cap: CAP,
    earned: rewards.reduce((sum, reward) => sum + reward.amount, 0),
    eligible: isNewUserScenario(),
    eligibleUntil: isNewUserScenario()
      ? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString()
      : null,
    rewards,
    catalog: REWARD_CATALOG,
  },
})

const STEP_ID = /^[a-z0-9-]{1,40}$/

export const onboardingProfileRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/onboarding/profile", () => reply(view())),
  route("PATCH", "/api/v5/onboarding/profile", ({ body }) => {
    const now = new Date().toISOString()
    const next: Profile = { ...profile, steps: { ...profile.steps } }
    if (body.role !== undefined) {
      if (typeof body.role !== "string" || !ROLES.has(body.role)) {
        return failure(400, "Unknown role")
      }
      next.role = body.role
    }
    if (typeof body.roleDetail === "string") {
      next.roleDetail = body.roleDetail.slice(0, 80)
    }
    if (body.acquisition && typeof body.acquisition === "object") {
      const touch = Object.fromEntries(
        Object.entries(body.acquisition as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string"
        )
      )
      // First touch is kept; every visit with landing context is the last.
      if (Object.keys(next.acquisition).length === 0) next.acquisition = touch
      next.lastTouch = touch
    }
    if (body.steps && typeof body.steps === "object") {
      for (const [id, value] of Object.entries(
        body.steps as Record<string, unknown>
      )) {
        if (!STEP_ID.test(id) || (value !== "completed" && value !== "skipped"))
          return failure(400, "Invalid step")
        next.steps[id] = value
      }
    }
    if (body.completed === true) next.completedAt = next.completedAt ?? now
    if (body.completed === false) next.completedAt = null
    if (body.dismissed === true) next.dismissedAt = next.dismissedAt ?? now
    if (body.dismissed === false) next.dismissedAt = null
    next.exists = true
    next.startedAt = next.startedAt ?? now
    next.revision += 1
    profile = next
    return reply(view())
  }),
  route("POST", "/api/v5/onboarding/notifications", ({ body }) => {
    const kind = typeof body.kind === "string" ? body.kind : ""
    // A brand-new account gets a scripted card in Main, as the backend
    // writes it. `created` says whether this call wrote one, as the
    // backend's does (false for a repeat; the simulator writes no turns).
    const created = deliverSimulatorSetupCard(kind)
    return reply({
      kind,
      messageId: "sim-onboarding-notification",
      threadId: "main",
      created,
    })
  }),
]

/** The cross-tool intent the simulated account arrived with, if any. */
export function simulatorOnboardingIntent(): string {
  const intent = profile.lastTouch.intent ?? profile.acquisition.intent ?? ""
  return ["one-memory", "switch-ai", "tell-once"].includes(intent) ? intent : ""
}

/** Test-only: return to the scenario's starting record. */
export function resetSimulatorOnboardingProfile(): void {
  profile = initialProfile()
  rewards.length = 0
  connectedComposio.clear()
  resetSimulatorFirstSessionSetup()
}
