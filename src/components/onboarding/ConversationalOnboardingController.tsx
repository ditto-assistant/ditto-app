import { type Accessor, createEffect, onCleanup, onSettled } from "solid-js"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { onPromptSent } from "@/lib/promptSent"
import {
  type ConversationalOnboardingPhase,
  setConversationalOnboarding,
} from "./conversationalOnboardingState"

/**
 * Runs conversational onboarding for the account OnboardingGate met in
 * Ditto's chat (DITTO-2676). Renders nothing.
 *
 * - Opens Ditto's own chat, where the welcome and the consent card live.
 * - Publishes the phase: `consent` until both the Terms and the AI-processing
 *   consent are on record, then `agreed` until setup is completed or
 *   dismissed (here or on another device). Both writes come from the card, so
 *   waiting for the second keeps the composer locked, and the shell's own
 *   AI-consent dialog away, while it is still saving.
 * - Until Ditto's setup conversation lands (DITTO-2777), the first message
 *   the person sends finishes onboarding.
 */
export default function ConversationalOnboardingController(props: {
  uid: string
  termsAccepted: Accessor<boolean>
  setupFinished: Accessor<boolean>
}) {
  const surfaces = useSurfaceCoordinator()
  const patch = usePatchOnboardingProfile()
  const aiConsent = useAIDataConsent()

  onSettled(() => {
    surfaces.openMainAgent()
  })

  createEffect(
    (): { uid: string; phase: ConversationalOnboardingPhase } | null => {
      if (props.setupFinished()) return null
      // Unknown AI status reads as given once the Terms are, so a returning
      // account never flashes the card while that status loads.
      const consented =
        props.termsAccepted() &&
        (aiConsent.isLoading() || aiConsent.hasAccepted())
      return { uid: props.uid, phase: consented ? "agreed" : "consent" }
    },
    (next) => {
      setConversationalOnboarding(next)
    }
  )
  onCleanup(() => setConversationalOnboarding(null))

  // Same rule as the phase. The notice only fires once the server has the
  // turn, which it accepts only from an account with both consents.
  createEffect(
    () =>
      !props.setupFinished() &&
      props.termsAccepted() &&
      (aiConsent.isLoading() || aiConsent.hasAccepted()),
    (agreed) => {
      if (!agreed) return
      const stop = onPromptSent(() => {
        stop()
        // Optimistic: the local mirror records it first, so setup ends in
        // this browser even when the write fails and is retried nowhere.
        void patch.mutate({ completed: true }).catch(() => undefined)
      })
      return stop
    }
  )

  return null
}
