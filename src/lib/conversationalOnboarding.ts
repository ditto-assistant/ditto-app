import type { OnboardingProfile } from "@/api/onboardingProfile"

/**
 * The steps of conversational onboarding (DITTO-2676), in the order Ditto
 * asks them. Each is a key of `account_onboarding.steps`, written with
 * `PATCH /api/v5/onboarding/profile` as "completed" or "skipped", and each
 * belongs to a stage of the shell's chrome (src/lib/onboardingStage.ts). A
 * slice that adds a step adds its id here. Setup also records the backend's
 * own `apps` step (SETUP_APPS_STEP below), which gates no chrome.
 */
export const CONVERSATIONAL_ONBOARDING_STEPS = [
  "terms",
  "inbox",
  "messaging",
  "encryption",
  "agents",
] as const

export type ConversationalOnboardingStep =
  (typeof CONVERSATIONAL_ONBOARDING_STEPS)[number]

/**
 * The step this flow writes, with `terms`, when the person agrees in Ditto's
 * chat. It is what tells this flow's setup record from a terms-only record
 * the retired `/onboarding` setup left behind: that screen also wrote
 * `terms` first, so an account that closed the tab right after it carries
 * the same step without this one.
 */
export const CONVERSATIONAL_ONBOARDING_MARKER = "chat-consent"

/**
 * The backend's own connect-apps step id (onboarding.StepConnectApps), which
 * its setup reminders read. Inbox-first setup (DITTO-2777) records it with
 * the answer that settles it: "completed" with Gmail connected, or with the
 * chat apps' card after a no ("completed" when one is connected, "skipped"
 * otherwise).
 */
export const SETUP_APPS_STEP = "apps"

/**
 * Optional name-capture step recorded by SetupNameStep when an account enters
 * conversational onboarding without a persisted first name. Gates no chrome.
 */
export const SETUP_NAME_STEP = "name"

/**
 * Optional email-capture step recorded by SetupEmailStep when a wallet-only
 * account enters conversational onboarding without an email address. Gates no
 * chrome.
 */
export const SETUP_EMAIL_STEP = "email"

/**
 * The answer to the card ask that follows setup (OnboardingBillingCard,
 * DITTO-2144): "completed" with auto top-up on, "skipped" for Not now. Gates
 * no chrome and is never part of setup itself.
 */
export const SETUP_BILLING_STEP = "billing"

/**
 * Whether an account belongs in conversational onboarding.
 *
 * - An account that has never accepted any Terms version is new, and is in.
 * - Otherwise only a setup record this flow wrote keeps it in: one that is
 *   neither completed nor dismissed and carries the flow's marker step.
 *   Records other code wrote (a visit's landing context, the retired
 *   multi-step setup, a paid-ad cross-tool setup) never carry it, so an
 *   established account is never dropped back into first-run.
 */
export function inConversationalOnboarding(input: {
  /** tos-status `ever_accepted`; undefined when the backend did not say. */
  everAcceptedTerms: boolean | undefined
  profile: Pick<OnboardingProfile, "exists" | "steps">
  /** Completed or dismissed, on the server or in this browser. */
  finished: boolean
  /**
   * Setup has run past SETUP_STALE_AFTER_MS (see setupStale): it no longer
   * holds anyone in the chat (DITTO-2985).
   */
  stale?: boolean
}): boolean {
  if (input.finished) return false
  // Not agreed yet: only the consent card, which is the way in.
  if (input.everAcceptedTerms === false) return true
  if (!input.profile.exists) return false
  if (input.stale) return false
  return input.profile.steps[CONVERSATIONAL_ONBOARDING_MARKER] === "completed"
}

/**
 * How long chat setup may hold an account before it lets go on its own
 * (DITTO-2985). Setup is a few minutes of chat; a day is far past any real
 * session, so a person who comes back the next day is never still waiting on
 * an answer the app failed to record (a step a newer backend writes, a write
 * that never landed). Nothing is recorded: the account simply stops being
 * held, and Ditto's guide and reminders keep reading the server's record.
 */
export const SETUP_STALE_AFTER_MS = 24 * 60 * 60 * 1000

/**
 * Whether an unfinished chat setup started longer ago than
 * SETUP_STALE_AFTER_MS. Setup starts at the later of the setup record's
 * `started_at` (the row's creation, which a visit's landing context can
 * write long before) and the current Terms acceptance (the consent card is
 * where this flow begins), so an old record never cuts a fresh setup short.
 * An unknown or unreadable start is not stale.
 */
export function setupStale(input: {
  startedAt: string | null | undefined
  termsAcceptedAt: string | null | undefined
  now: number
}): boolean {
  // Either one missing or unparseable: the other alone.
  const starts = [input.startedAt, input.termsAcceptedAt]
    .map((at) => Date.parse(at ?? ""))
    .filter((at) => Number.isFinite(at))
  if (starts.length === 0) return false
  return input.now - Math.max(...starts) > SETUP_STALE_AFTER_MS
}
