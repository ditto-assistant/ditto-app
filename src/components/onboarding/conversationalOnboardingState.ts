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

/**
 * Whether the signed-in account's chat is waiting on the consent card right
 * now, for the handlers that send (SendMessage, Home's composer): nothing
 * leaves before the person agrees, whatever surface it was typed on. Only
 * the controller of the signed-in account publishes, so no uid is needed.
 */
export function chatHeldForConsent(): boolean {
  return awaitingConsent(untrack(state)?.phase ?? null)
}

/**
 * Home's dashboard (ContinueHome) or Ditto's chat. While consent is owed it
 * is always the chat, where the consent card is: the dashboard has its own
 * composer and every way into the app (DITTO-2776).
 */
export function homeShowsDashboard(input: {
  pendingThread: boolean
  phase: ConversationalOnboardingPhase | null
}): boolean {
  return !input.pendingThread && !awaitingConsent(input.phase)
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
