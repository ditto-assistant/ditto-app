import { createSignal, lazy, Loading, Show } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { msg, T, useT } from "@/i18n"
import { CONVERSATIONAL_ONBOARDING_MARKER } from "@/lib/conversationalOnboarding"
import {
  useConversationalOnboarding,
  welcomeOnScreen,
} from "./conversationalOnboardingState"

const WelcomeModal = lazy(() => import("./WelcomeModal"))

/**
 * What stands in for the composer while sends wait for the Terms
 * (DITTO-2776).
 *
 * The consent card itself lives only in Ditto's own empty chat. Anywhere
 * else (an agent's chat that already has a greeting, an existing thread) the
 * composer is held with nothing to agree to, and a new account that landed
 * in such a chat first had no way forward. So, unless the card is on screen,
 * the line offers the same consent step the welcome modal records: the
 * Terms and AI processing together. A first-run account also gets its
 * `terms` setup step marked, exactly as the card does, so setup carries on.
 */
export default function TermsConsentComposerHold(props: { class?: string }) {
  const t = useT()
  const phase = useConversationalOnboarding()
  const patch = usePatchOnboardingProfile()
  const [open, setOpen] = createSignal(false)

  const agreed = () => {
    setOpen(false)
    // A re-acceptance (or an account outside conversational onboarding) is
    // only the Terms; setup is not this account's.
    if (phase() !== "consent") return
    void patch
      .mutate({
        steps: {
          terms: "completed",
          [CONVERSATIONAL_ONBOARDING_MARKER]: "completed",
        },
      })
      .catch(() => undefined)
  }

  return (
    <div class={props.class} data-testid="composer-awaiting-consent">
      <BrandIcon name="lock" size={16} />
      <span>
        <T>Agree to the Terms to start chatting.</T>
      </span>
      <Show when={!welcomeOnScreen()}>
        <button
          type="button"
          class="font-medium text-foreground underline underline-offset-2"
          data-testid="composer-review-terms"
          onClick={() => setOpen(true)}
        >
          {t(msg("Review Terms"))}
        </button>
      </Show>
      <Show when={open()}>
        <Loading fallback={null}>
          <WelcomeModal
            open
            needsTerms
            onDone={agreed}
            onDismiss={() => setOpen(false)}
          />
        </Loading>
      </Show>
    </div>
  )
}
