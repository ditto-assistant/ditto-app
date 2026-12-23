import {
  type Accessor,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { onboardingBrowserKey } from "@/lib/onboardingLocalState"
import { useAuth } from "@/hooks/useAuth"
import { setSettingsHeld } from "@/lib/settingsHold"
import { hasConsentedAccountHint } from "@/lib/tosConsentSnapshot"
import {
  chromeRevealed,
  chromeShows,
  type OnboardingStage,
  type ShellChrome,
} from "@/lib/onboardingStage"

/**
 * Where an account is in conversational onboarding (DITTO-2676), as one
 * stage (src/lib/onboardingStage.ts): `consent` while Ditto's chat asks for
 * the Terms, then a stage per step group until setup is completed or
 * dismissed. An account that accepted an earlier Terms version and owes the
 * current one is `reconsent` instead: the consent card alone, with all of
 * its chrome, and nothing of setup.
 *
 * ConversationalOnboardingController is the one writer. OnboardingGate
 * latches membership once per mount and the controller derives the stage
 * from the Terms status and the setup record, so the chat, the composer and
 * the shell all read the same answer without each opening its own queries.
 * `null` is everyone else, and the flag being off: all chrome.
 *
 * The phase the chat and composer read:
 * - `consent`: Ditto's chat is asking for the Terms; the composer waits.
 * - `agreed`: the Terms are recorded and setup is still open.
 * - `reconsent`: the consent card alone; the composer waits.
 */
export type ConversationalOnboardingPhase = "consent" | "agreed" | "reconsent"

type SetupSteps = Readonly<Record<string, OnboardingStepResolution>>
const NO_STEPS: SetupSteps = Object.freeze({})
const [setupSteps, setSetupSteps] = createSignal<{
  uid: string
  steps: SetupSteps
} | null>(null)

// The controller that owns the record: the newest to claim it. An older one
// (an account switch) can neither publish over it nor clear it.
let setupStepsOwner = 0

/** ConversationalOnboardingController only, once per mount. */
export function claimSetupSteps(): number {
  setupStepsOwner += 1
  return setupStepsOwner
}

/**
 * ConversationalOnboardingController only: the setup record it reads (the
 * server's, with any step this browser recorded and could not save).
 */
export function publishSetupSteps(
  owner: number,
  next: { uid: string; steps: SetupSteps }
): void {
  if (owner === setupStepsOwner) setSetupSteps(next)
}

/** ConversationalOnboardingController only, when it goes. */
export function clearSetupSteps(owner: number): void {
  if (owner === setupStepsOwner) setSetupSteps(null)
}

/**
 * Reactive: the signed-in account's recorded setup steps, for the setup
 * chat's own steps (its inbox question, say). Empty outside setup.
 */
export function useSetupSteps(): Accessor<SetupSteps> {
  const { user } = useAuth()
  return () => {
    const current = setupSteps()
    return current && current.uid === user()?.uid ? current.steps : NO_STEPS
  }
}

/**
 * Reactive: true once ConversationalOnboardingController has published the
 * setup steps record for the currently signed-in account.
 */
export function useSetupStepsReady(): Accessor<boolean> {
  const { user } = useAuth()
  return () => {
    const current = setupSteps()
    return Boolean(current && current.uid === user()?.uid)
  }
}

/** The chat is waiting on the consent card: no composer, no starters. */
export const awaitingConsent = (
  phase: ConversationalOnboardingPhase | null
): boolean => phase === "consent" || phase === "reconsent"

type Stage = Exclude<OnboardingStage, "complete">
type State =
  | { uid: string; stage: Stage; reconsent?: undefined }
  | { uid: string; reconsent: true; stage?: undefined }

const [state, setState] = createSignal<State | null>(null)

/** The phase an account's onboarding state stands for. */
function phaseOf(current: State | null): ConversationalOnboardingPhase | null {
  if (!current) return null
  if (current.reconsent) return "reconsent"
  return current.stage === "consent" ? "consent" : "agreed"
}

// Whether each account has accepted the current Terms, as TermsSendHoldSync
// last read it. It holds sends even before OnboardingGate has decided (it
// waits on the flags and the setup record too), so a fresh account cannot
// send in the moments before the consent card appears.
/**
 * `unknown`: still loading, or not read for this account yet. `error`: the
 * read failed with nothing cached to go on; TermsSendHoldSync keeps retrying.
 */
export type TermsSendState = "accepted" | "owed" | "unknown" | "error"
type TermsHold = { uid: string; terms: TermsSendState }
const [termsHold, setTermsHold] = createSignal<TermsHold | null>(null)
const [termsHoldSyncs, setTermsHoldSyncs] = createSignal(0, {
  ownedWrite: true,
})

/** TermsSendHoldSync only: counts its lifetime. */
export function markTermsSendHoldSync(): void {
  setTermsHoldSyncs((count) => count + 1)
  onCleanup(() => setTermsHoldSyncs((count) => Math.max(0, count - 1)))
}

/** TermsSendHoldSync only. */
export function publishTermsSendHold(next: TermsHold | null): void {
  setTermsHold(next)
}

let termsRetry: (() => void) | null = null

/** TermsSendHoldSync only: what Retry does. Returns the unregister. */
export function answerTermsRetry(retry: () => void): () => void {
  termsRetry = retry
  return () => {
    if (termsRetry === retry) termsRetry = null
  }
}

/** Read the account's Terms status again now (the hint's Retry). */
export function retryTermsStatus(): void {
  termsRetry?.()
}

/**
 * The account's Terms as the send hold sees them. Outside the app shell,
 * where no TermsSendHoldSync is mounted, the hold does not apply: `accepted`.
 */
function termsSendState(
  uid: string | undefined,
  hold: TermsHold | null,
  syncs: number
): TermsSendState {
  if (syncs === 0) return "accepted"
  if (!uid || !hold || hold.uid !== uid) return "unknown"
  return hold.terms
}

/** Reactive: the signed-in account's Terms, for what Home shows. */
export function useTermsSendState(): Accessor<TermsSendState> {
  const { user } = useAuth()
  return () => termsSendState(user()?.uid, termsHold(), termsHoldSyncs())
}

/**
 * Reactive chatHeldForConsent for the signed-in account: for a composer that
 * clears its "why" line once nothing holds it any more.
 */
export function useChatHeldForConsent(): Accessor<boolean> {
  const { user } = useAuth()
  return () =>
    awaitingConsent(state()?.uid === user()?.uid ? phaseOf(state()) : null) ||
    termsSendState(user()?.uid, termsHold(), termsHoldSyncs()) !== "accepted"
}

/**
 * Whether a send must wait for consent, for every path that sends
 * (SendMessage's consentHold, Home's composer): nothing leaves before the
 * person agrees, whatever surface it was typed on (DITTO-2776).
 *
 * - The chat is waiting on the consent card (first time or re-acceptance).
 * - Or, with TermsSendHoldSync mounted (the signed-in app), the account's
 *   Terms are owed or not known yet (still loading, not read for this
 *   account, or the read failed): never open. The backend does not enforce
 *   consent on prompts yet (DITTO-2938), so a failed read holds too.
 */
export function chatHeldForConsent(uid?: string): boolean {
  if (awaitingConsent(phaseOf(untrack(state)))) return true
  return (
    termsSendState(uid, untrack(termsHold), untrack(termsHoldSyncs)) !==
    "accepted"
  )
}

// The chrome the last stage change revealed, for a moment: the shell animates
// only what appears during onboarding, never every later mount.
const [revealed, setRevealed] = createSignal<ReadonlySet<ShellChrome>>(
  new Set()
)
let revealTimer: ReturnType<typeof setTimeout> | undefined
const REVEAL_MS = 700

// Until OnboardingGate has decided for an account (it waits on the flags,
// the Terms and the setup record), the stage this browser last saw stands
// in, so a reload mid-setup does not show every piece of chrome and then
// take it away. A per-browser hint only: the gate's answer replaces it.
const hintKey = (uid: string) =>
  onboardingBrowserKey(`ditto:onboarding-stage:${uid}`)
function readHint(uid: string): Stage | null {
  try {
    const value = globalThis.localStorage?.getItem(hintKey(uid))
    return value === "consent" ||
      value === "chat" ||
      value === "connect" ||
      value === "agents"
      ? value
      : null
  } catch {
    return null
  }
}
function writeHint(uid: string, stage: Stage | null): void {
  try {
    if (stage) globalThis.localStorage?.setItem(hintKey(uid), stage)
    else globalThis.localStorage?.removeItem(hintKey(uid))
  } catch {
    // Storage unavailable: the gate's answer still arrives.
  }
}
const [settledUid, setSettledUid] = createSignal<string | null>(null)

/**
 * OnboardingGate only: it has decided for this account. One it did not meet
 * in the flow drops any hint this browser kept for it.
 */
export function noteOnboardingGateSettled(uid: string, inFlow: boolean): void {
  if (!inFlow) writeHint(uid, null)
  setSettledUid(uid)
}

/**
 * Whether HomeScreen may render the main app shell for the signed-in account,
 * or must hold it while first-run consent/onboarding is still unresolved.
 *
 * - `"open"`: render `<Shell>` (either a returning consented account, or a
 *   conversational onboarding account whose stage is already published).
 * - `"wait"`: consent/onboarding state is still resolving for an unconfirmed
 *   account — show a neutral loader, never the sidebar, chips, or paywall.
 * - `"modal"`: legacy `WelcomeGateModal` is collecting required Terms consent —
 *   keep a neutral backdrop behind the dialog instead of the main shell.
 * - `"redirecting"`: `OnboardingGate` is navigating to `/onboarding` — keep
 *   holding the shell until the route changes.
 */
export type ShellOnboardingGate = "open" | "wait" | "modal" | "redirecting"
export type ShellGateOutcome = Exclude<ShellOnboardingGate, "wait">

/**
 * Static marker attached to the real OnboardingGate component so HomeScreen
 * knows synchronously on frame 0 (before any sibling component or HMR wrapper
 * runs, and without mutating a reactive signal during render) that the gate is
 * present. Isolated unit tests that mock OnboardingGate to `() => null` lack
 * this marker and open the shell immediately.
 */
export const SHELL_ONBOARDING_GATE = Symbol.for("ditto.shellOnboardingGate")

export function isShellOnboardingGate(component: unknown): boolean {
  return (
    typeof component === "function" &&
    Boolean(
      (component as unknown as Record<PropertyKey, unknown>)[
        SHELL_ONBOARDING_GATE
      ]
    )
  )
}

// OnboardingGate mount ownership for the shell's initial consent hold.
let activeOnboardingGateMounts = 0
let onboardingGateOwner = 0
// Scoped to the active uid so switching away from an unconsented account and
// back never reuses an earlier "open" outcome before the controller re-mounts.
const [shellGateOutcome, setShellGateOutcome] = createSignal<{
  uid: string
  outcome: ShellGateOutcome
} | null>(null)

/** OnboardingGate only, once per mount. */
export function claimOnboardingGate(): number {
  onboardingGateOwner += 1
  const owner = onboardingGateOwner
  activeOnboardingGateMounts += 1
  onCleanup(() => {
    activeOnboardingGateMounts = Math.max(0, activeOnboardingGateMounts - 1)
    if (owner === onboardingGateOwner) {
      setShellGateOutcome(null)
    }
  })
  return owner
}

/** OnboardingGate only: record the settled shell outcome for `uid`. */
export function publishShellGateOutcome(
  owner: number,
  uid: string,
  outcome: ShellGateOutcome
): void {
  if (!uid || owner !== onboardingGateOwner) return
  setShellGateOutcome((prev) =>
    prev?.uid === uid && prev.outcome === outcome ? prev : { uid, outcome }
  )
}

/** Pure decision for HomeScreen's shell onboarding hold. */
export function resolveShellOnboardingGate(input: {
  /** Whether OnboardingGate is mounted (false in isolated unit tests). */
  gateMounted: boolean
  /** Signed-in account uid, or undefined while signed out / auth hydrating. */
  uid: string | undefined
  /** Outcome published by OnboardingGate for this uid, if settled. */
  gateOutcome: ShellGateOutcome | undefined
  /** Raw Terms state published by TermsSendHoldSync for this uid. */
  terms: TermsSendState
  /** Synchronous cache check that current Terms are accepted for this uid. */
  termsAcceptedSync?: boolean
  /** True when the Terms lookup failed with nothing cached. */
  termsError?: boolean
  /** Synchronous frame-0 hint that this browser has confirmed consent for uid. */
  consentedHint: boolean
  /** Whether the shell already opened for this same uid during this mount. */
  latchedOpen: boolean
  /** Local dev `?skipTos=1` escape hatch. */
  skipTos?: boolean
}): ShellOnboardingGate {
  if (!input.gateMounted || input.skipTos) return "open"
  if (!input.uid) return "wait"
  if (input.gateOutcome) return input.gateOutcome
  if (input.latchedOpen) return "open"
  if (
    input.terms === "accepted" ||
    input.termsAcceptedSync ||
    input.terms === "error" ||
    input.termsError ||
    (input.terms === "unknown" && input.consentedHint)
  ) {
    return "open"
  }
  return "wait"
}

const skipTOSForLocalTesting = () =>
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("skipTos") === "1"

/**
 * Reactive gate for HomeScreen: holds the full app shell until consent /
 * onboarding state is known for an unconfirmed account, while returning
 * consented accounts open straight into the shell on frame 0 and stay latched
 * across background refetches for the same uid.
 */
export function useShellOnboardingGate(options?: {
  gateActive?: boolean
  termsAccepted?: Accessor<boolean>
  termsError?: Accessor<boolean>
  tosVersion?: Accessor<string | undefined>
}): Accessor<ShellOnboardingGate> {
  const { user } = useAuth()
  const prev = { uid: undefined as string | undefined, open: false }
  return createMemo<ShellOnboardingGate>(() => {
    const uid = user()?.uid
    const gateMounted = options?.gateActive ?? activeOnboardingGateMounts > 0
    const hold = termsHold()
    const terms: TermsSendState =
      uid && hold && hold.uid === uid ? hold.terms : "unknown"
    const currentOutcome = shellGateOutcome()
    const gateOutcome =
      uid && currentOutcome?.uid === uid ? currentOutcome.outcome : undefined
    const latchedOpen = !!uid && prev.uid === uid && prev.open
    const next = resolveShellOnboardingGate({
      gateMounted,
      uid,
      gateOutcome,
      terms,
      termsAcceptedSync: options?.termsAccepted?.() ?? false,
      termsError: options?.termsError?.() ?? false,
      consentedHint: uid
        ? hasConsentedAccountHint(uid, options?.tosVersion?.())
        : false,
      latchedOpen,
      skipTos: skipTOSForLocalTesting(),
    })
    if (gateMounted) {
      prev.uid = uid
      prev.open = next === "open"
    } else {
      prev.uid = undefined
      prev.open = false
    }
    return next
  })
}

// Accounts that left setup from the shell's own Skip setup in this session
// (DITTO-2985). It holds whatever the setup record says, or fails to say: the
// record's write can fail, its read can fail or never settle, and none of that
// may hide the navigation again once the person asked for it.
const [leftSetup, setLeftSetup] = createSignal<ReadonlySet<string>>(new Set())

/**
 * The shell's Skip setup: the account's chrome shows at once, with its reveal,
 * whatever the setup record says. The caller records the dismissal (which
 * this browser's mirror keeps when the write fails).
 */
export function leaveSetupHere(uid: string): void {
  if (!uid) return
  setLeftSetup((prev) => new Set(prev).add(uid))
  const current = untrack(state)
  if (current?.uid === uid && current.stage) setConversationalOnboarding(null)
  // The hint must not hide it again before the gate has decided.
  writeHint(uid, null)
}

/**
 * ConversationalOnboardingController only. `teardown` is the controller
 * unmounting (sign-out, account switch) rather than setup ending: nothing is
 * revealed and the hint is kept for the account's next visit.
 */
export function setConversationalOnboarding(
  requested: State | null,
  options: { teardown?: boolean } = {}
): void {
  // An account that left setup from the shell is not in it any more, whatever
  // a later read of its record says.
  const next =
    requested?.stage && untrack(leftSetup).has(requested.uid) ? null : requested
  const current = untrack(state)
  if (
    current?.uid === next?.uid &&
    current?.stage === next?.stage &&
    current?.reconsent === next?.reconsent
  )
    return
  if (
    current?.stage &&
    !options.teardown &&
    (next === null || (next.uid === current.uid && next.stage))
  ) {
    const fresh = chromeRevealed(current.stage, next?.stage ?? "complete")
    if (fresh.length) {
      setRevealed(new Set(fresh))
      clearTimeout(revealTimer)
      revealTimer = setTimeout(() => setRevealed(new Set()), REVEAL_MS)
    }
  }
  if (next?.stage) writeHint(next.uid, next.stage)
  else if (current?.stage && !options.teardown) writeHint(current.uid, null)
  setState(next)
  // Setup keeps Settings shut (DITTO-2778). A re-acceptance is not setup: it
  // keeps all of its chrome, Settings included. Before consent is accepted,
  // even billing recovery stays held so Terms always come first.
  setSettingsHeld(next !== null && !next.reconsent, {
    awaitingConsent: next?.stage === "consent",
  })
}

/** The signed-in account's stage; `complete` when it is not in the flow. */
function useOnboardingStage(): Accessor<OnboardingStage> {
  const { user } = useAuth()
  return () => {
    const uid = user()?.uid
    const current = state()
    if (uid && leftSetup().has(uid)) return "complete"
    if (uid && current?.uid === uid)
      return current.reconsent ? "complete" : current.stage
    if (uid && settledUid() !== uid) return readHint(uid) ?? "complete"
    return "complete"
  }
}

/**
 * Whether the shell offers its own Skip setup (DITTO-2985): setup is holding
 * back some of the chrome, and it is past consent. Consent is the way in, not
 * a trap, and skipping setup must never skip it, so neither the consent card
 * nor a `consent` stage hint (a reload before the gate has decided) offers
 * it. Any later hint does: a setup record that never loads must not leave
 * anyone without a way out.
 */
export function useSetupEscape(): Accessor<boolean> {
  const stage = useOnboardingStage()
  const phase = useConversationalOnboarding()
  return () =>
    stage() !== "complete" && stage() !== "consent" && !awaitingConsent(phase())
}

/** The signed-in account's phase, or null when it is not in the flow. */
export function useConversationalOnboarding(): Accessor<ConversationalOnboardingPhase | null> {
  const { user } = useAuth()
  return () => {
    const current = state()
    if (!current || current.uid !== user()?.uid) return null
    if (current.reconsent) return "reconsent"
    return current.stage === "consent" ? "consent" : "agreed"
  }
}

/**
 * Which shell chrome shows for the signed-in account, and whether it has only
 * just appeared (to fade it in rather than pop it into place).
 */
export function useShellChrome() {
  const stage = useOnboardingStage()
  return {
    shows: (chrome: ShellChrome): boolean => chromeShows(stage(), chrome),
    revealing: (chrome: ShellChrome): boolean => revealed().has(chrome),
    /** Every piece just revealed, space-separated, for a CSS `~=` match. */
    revealingList: (): string => [...revealed()].join(" "),
  }
}

// How many welcome conversations are on screen. The shell holds back the
// app-update notice while any is, so it never covers the welcome or the
// consent (DITTO-2769). The notice waits in its queue and shows afterwards.
// Counted from the welcome's own setup and cleanup, which run in its owned
// scope: the count is bookkeeping about that lifetime, not derived state.
const [welcomeMounts, setWelcomeMounts] = createSignal(0, { ownedWrite: true })

/** Call from the component that renders the welcome; counts its lifetime. */
export function markWelcomeOnScreen(): void {
  setWelcomeMounts((count) => count + 1)
  onCleanup(() => setWelcomeMounts((count) => Math.max(0, count - 1)))
}

export const welcomeOnScreen = (): boolean => welcomeMounts() > 0

/**
 * Whether the setup chat can draw the provider keys card (DITTO-2778): the
 * person has agreed and the setup chat is on screen. Before consent, or with
 * the chat somewhere else, a request for the keys gets the "Settings opens
 * once setup is done" notice instead, so nothing offers them then.
 */
export function useProviderKeysInSetup(): Accessor<boolean> {
  const phase = useConversationalOnboarding()
  return () => phase() === "agreed" && welcomeOnScreen()
}
