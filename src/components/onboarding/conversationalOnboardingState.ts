import { type Accessor, createSignal, onCleanup, untrack } from "solid-js"
import { useAuth } from "@/hooks/useAuth"

/**
 * Where an account is in conversational onboarding (DITTO-2676):
 *
 * - `consent`: Ditto's chat is asking for the Terms; the composer waits.
 * - `agreed`: the Terms are recorded and setup is still open.
 * - `reconsent`: an account that accepted an earlier Terms version is asked
 *   for the current one with the consent card alone; the composer waits.
 *   Nothing of setup follows, and the phase ends once it agrees.
 *
 * OnboardingGate is the one writer. It latches membership once per mount and
 * derives the phase from the Terms status and the setup record, so the chat,
 * the composer and the shell all read the same answer without each opening
 * its own queries. `null` is everyone else, and the flag being off.
 */
export type ConversationalOnboardingPhase = "consent" | "agreed" | "reconsent"

/** The chat is waiting on the consent card: no composer, no starters. */
export const awaitingConsent = (
  phase: ConversationalOnboardingPhase | null
): boolean => phase === "consent" || phase === "reconsent"

type State = { uid: string; phase: ConversationalOnboardingPhase }

const [state, setState] = createSignal<State | null>(null)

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
    awaitingConsent(
      state()?.uid === user()?.uid ? (state()?.phase ?? null) : null
    ) ||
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
  if (awaitingConsent(untrack(state)?.phase ?? null)) return true
  return (
    termsSendState(uid, untrack(termsHold), untrack(termsHoldSyncs)) !==
    "accepted"
  )
}

/**
 * What Home shows. While consent is owed it is always Ditto's chat, where
 * the consent card is: the dashboard has its own composer and every way
 * into the app (DITTO-2776). While the Terms are not known yet, Home's own
 * loading state, so an account whose Terms are current never sees the chat
 * flash in place of its dashboard. When the read failed, the dashboard: Home
 * stays usable (its sends stay held, with a Retry) instead of loading forever.
 */
export function homeSurfaceView(input: {
  pendingThread: boolean
  phase: ConversationalOnboardingPhase | null
  terms: TermsSendState
}): "dashboard" | "chat" | "loading" {
  if (input.pendingThread || awaitingConsent(input.phase)) return "chat"
  if (input.terms === "owed") return "chat"
  if (input.terms === "unknown") return "loading"
  // "accepted", or "error": never stuck on the skeleton.
  return "dashboard"
}

/** OnboardingGate only. */
export function setConversationalOnboarding(next: State | null): void {
  setState((current) =>
    current?.uid === next?.uid && current?.phase === next?.phase
      ? current
      : next
  )
}

/** The signed-in account's phase, or null when it is not in the flow. */
export function useConversationalOnboarding(): Accessor<ConversationalOnboardingPhase | null> {
  const { user } = useAuth()
  return () => {
    const current = state()
    return current && current.uid === user()?.uid ? current.phase : null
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
