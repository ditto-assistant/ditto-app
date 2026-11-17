import {
  type Accessor,
  createEffect,
  flush,
  onCleanup,
  onSettled,
  untrack,
} from "solid-js"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { onboardingStage } from "@/lib/onboardingStage"
import { onPromptSent } from "@/lib/promptSent"
import { notifyError } from "@/lib/errors"
import { answerHeldSettingsRequests, settingsHeld } from "@/lib/settingsHold"
import { toast } from "@/lib/toast"
import { requestSettings, type SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import { setConversationalOnboarding } from "./conversationalOnboardingState"

/**
 * Runs conversational onboarding for the account OnboardingGate met in
 * Ditto's chat (DITTO-2676). Renders nothing.
 *
 * - Opens Ditto's own chat, where the welcome and the consent card live.
 * - Publishes the stage (src/lib/onboardingStage.ts): `consent` until both
 *   the Terms and the AI-processing consent are on record, then one stage
 *   per group of setup steps resolved, until setup is completed or dismissed
 *   (here or on another device). Both writes come from the card, so
 *   waiting for the second keeps the composer locked, and the shell's own
 *   AI-consent dialog away, while it is still saving.
 * - Until Ditto's setup conversation lands (DITTO-2777), the first message
 *   the person sends finishes onboarding.
 *
 * `reconsent` (an account owing a newer Terms version) is the consent card
 * alone, in a new chat so it is the first thing on screen whatever the
 * account's history; it ends once both consents are on record.
 */
export default function ConversationalOnboardingController(props: {
  uid: string
  mode: "onboarding" | "reconsent"
  termsAccepted: Accessor<boolean>
  setupFinished: Accessor<boolean>
  steps: Accessor<Readonly<Record<string, OnboardingStepResolution>>>
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const patch = usePatchOnboardingProfile()
  const aiConsent = useAIDataConsent()

  // Fixed for this mount: the gate decides once.
  const reconsent = untrack(() => props.mode) === "reconsent"

  // While consent is owed, a new Main chat: its empty state is where the
  // card is, whatever the account's Main holds. An existing Main can land on
  // Home's dashboard instead (desktop), which has no card.
  onSettled(() => {
    if (reconsent || !untrack(props.termsAccepted)) surfaces.openNewChat()
    else surfaces.openMainAgent()
  })

  // Settings stays shut during setup (DITTO-2778). An action that still asks
  // for it says so and offers the way out: skipping setup, then Settings.
  const skipSetupThenOpen = async (tab: string | undefined) => {
    try {
      await patch.mutate({ dismissed: true })
    } catch (error) {
      // The local mirror records the dismissal before the write, so setup
      // usually ends in this browser anyway. Only a dismissal that did not
      // take at all is reported, with a retry.
      flush()
      if (settingsHeld()) {
        notifyError(error, t, {
          operation: t(msg("Couldn't skip setup")),
          where: "Onboarding › Skip setup",
          onRetry: () => void skipSetupThenOpen(tab),
        })
        return
      }
    }
    // The hold lifts with the stage, which the dismissal has now moved.
    flush()
    if (!settingsHeld()) requestSettings(tab as SettingsSurfaceTab)
  }
  // One notice however often Settings is asked for, gone once it is answered.
  const heldNotice = "onboarding:settings-held"
  const stopAnswering = answerHeldSettingsRequests((tab) => {
    toast(t(msg("Settings opens once setup is done")), {
      id: heldNotice,
      action: {
        label: t(msg("Skip setup")),
        onClick: () => {
          toast.dismiss(heldNotice)
          void skipSetupThenOpen(tab)
        },
      },
    })
  })
  onCleanup(() => {
    stopAnswering()
    toast.dismiss(heldNotice)
  })

  createEffect(
    () => {
      // Unknown AI status reads as given once the Terms are, so a returning
      // account never flashes the card while that status loads.
      const consented =
        props.termsAccepted() &&
        (aiConsent.isLoading() || aiConsent.hasAccepted())
      if (reconsent)
        return consented ? null : { uid: props.uid, reconsent: true as const }
      const stage = onboardingStage({
        inOnboarding: true,
        consented,
        steps: props.steps(),
        finished: props.setupFinished(),
      })
      return stage === "complete" ? null : { uid: props.uid, stage }
    },
    (next) => {
      setConversationalOnboarding(next)
      if (next === null) toast.dismiss(heldNotice)
    }
  )
  // Unmounting (sign-out, account switch) is not setup ending.
  onCleanup(() => setConversationalOnboarding(null, { teardown: true }))

  // Same rule as the phase. The notice only fires once the server has the
  // turn, which it accepts only from an account with both consents.
  createEffect(
    () =>
      !reconsent &&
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
