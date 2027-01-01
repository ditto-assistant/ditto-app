import {
  createSignal,
  createUniqueId,
  flush,
  Match,
  Show,
  Switch,
} from "solid-js"
import { AI_DATA_CONSENT_PRIVACY_POLICY_URL } from "@/api/aiDataConsent"
import {
  INBOX_FIRST_SETUP_ROLLOUT,
  INBOX_FIRST_SETUP_SURFACES,
} from "@/api/featureRollouts"
import { AIDataConsentDetails } from "@/components/AIDataConsentDetails"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { BrandIcon } from "@/components/shell/Brand"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { CONVERSATIONAL_ONBOARDING_MARKER } from "@/lib/conversationalOnboarding"
import {
  awaitingConsent,
  type ConversationalOnboardingPhase,
} from "./conversationalOnboardingState"
import { reportSetupWrite } from "./reportSetupWrite"
import SetupConversation from "./SetupConversation"
import SetupEmailStep, { useSetupEmailStep } from "./SetupEmailStep"
import SetupNameStep, { useSetupNameStep } from "./SetupNameStep"
import { ExposureMark, useSetupVariant } from "./setupVariant"
import {
  initialSignupEmailChoices,
  SIGNUP_EMAIL_CARD_NOTICE_VERSION,
} from "./SignupEmailChoices"
import { useAcceptTerms } from "./useAcceptTerms"
import "./conversationalWelcome.css"

/**
 * Ditto's first words to a brand-new account, in its own chat (DITTO-2776).
 *
 * Before consent it is a greeting and one consent card: what agreeing means
 * as short points (the Terms and Privacy Policy, AI processing, age, and the
 * setup emails), an optional (unticked) product-email box, and I agree /
 * Sign out and finish later. The wording is warm, plain and first person, and kept short
 * (DITTO-2776); the legal documents are unchanged and Romanee owns this
 * wording. Agreeing records the Terms and
 * AI processing exactly as the welcome modal does, then marks the `terms`
 * step without finishing setup. The card then folds into the person's own
 * "I agree" reply. Sign out and finish later keeps the old confirm-then-sign-out.
 *
 * After consent, with `inbox_first_setup` on, the same chat carries setup
 * (SetupConversation). With it off (and while flags load) it is exactly what
 * shipped before: Ditto's invitation to ask anything. There is always a quiet
 * way out of setup, so nobody is held in it. With the holdout's gate on, the
 * account's randomized arm chooses between the two instead, and neither is
 * drawn until it is known (useSetupVariant, DITTO-2989). Whichever is drawn
 * is reported once as that account's exposure (ExposureMark).
 *
 * `reconsent` is an established account owing a newer Terms version: the
 * card alone, with no greeting, no email choices and nothing of setup.
 */
export default function ConversationalWelcome(props: {
  phase: ConversationalOnboardingPhase
}) {
  const t = useT()
  const { user } = useAuth()
  // The setup chat ships behind its flag; off, nothing after consent changes.
  // A holdout arm, when the account holds one, decides instead.
  const setup = useSetupVariant(() => props.phase === "agreed")
  const setupChat = () => setup.variant() === "treatment"
  const [inboxExposureTarget, setInboxExposureTarget] =
    createSignal<HTMLDivElement>()
  const [controlExposureTarget, setControlExposureTarget] =
    createSignal<HTMLDivElement>()
  const reconsent = () => props.phase === "reconsent"
  // A re-acceptance (an account that accepted an earlier version, here or
  // mid-setup) must never send signup email choices: the backend refuses
  // them with a 400.
  const updateOnly = () =>
    reconsent() || terms.tos.status?.ever_accepted === true
  const hasEmail = () => Boolean(user()?.email?.trim())
  const showEmailChoices = () => !updateOnly() && hasEmail()
  const terms = useAcceptTerms({ updateOnly })
  const patch = usePatchOnboardingProfile()
  const surfaces = useSurfaceCoordinator()
  const fallbackNameStep = useSetupNameStep()
  const fallbackEmailStep = useSetupEmailStep()
  const [newsletter, setNewsletter] = createSignal(false)
  const [openPanel, setOpenPanel] = createSignal<"terms" | "ai" | null>(null)
  const [failedSaves, setFailedSaves] = createSignal(0)
  const toggle = (panel: "terms" | "ai") =>
    setOpenPanel((current) => (current === panel ? null : panel))
  const busy = () => terms.loading() || terms.saving()
  const ids = {
    title: createUniqueId(),
    terms: createUniqueId(),
    ai: createUniqueId(),
    status: createUniqueId(),
  }

  const agree = async () => {
    if (busy()) return
    const accepted = await terms.accept({
      // The card's own notice: its setup-email line and opt-in wording.
      ...initialSignupEmailChoices(SIGNUP_EMAIL_CARD_NOTICE_VERSION),
      // One box, both marketing topics (DITTO-1761); never part of consent.
      newsletter: newsletter(),
      productUpdates: newsletter(),
    })
    if (!accepted) {
      setFailedSaves((count) => count + 1)
      flush()
      return
    }
    // A re-acceptance is only the Terms; setup is not this account's.
    if (reconsent()) return
    // The Terms step is done; setup is not. Later steps finish it. The
    // marker is what keeps this account in the flow on its next visit (see
    // inConversationalOnboarding). A failed write is kept in this browser's
    // mirror (usePatchOnboardingProfile), so nothing here waits on it.
    void patch
      .mutate({
        steps: {
          terms: "completed",
          [CONVERSATIONAL_ONBOARDING_MARKER]: "completed",
        },
      })
      .catch(() => undefined)
  }

  const skipSetup = () => {
    dismissSetup()
    // A phone otherwise falls back to the agents list, with no chat in sight.
    surfaces.openMainAgent()
  }

  const dismissSetup = () => {
    // Same: this browser treats setup as skipped even if the write fails.
    if (!setupChat()) {
      void patch.mutate({ dismissed: true }).catch(() => undefined)
      return
    }
    // In the setup chat a refused write also says so, with a retry.
    const body = { dismissed: true }
    reportSetupWrite(
      patch.mutate(body),
      body,
      t,
      {
        operation: t(msg("Couldn't skip setup")),
        where: "Setup chat › Skip setup",
      },
      { uid: user()?.uid, current: () => user()?.uid }
    )
  }

  return (
    <div class="ditto-welcome" data-conversational-welcome={props.phase}>
      <div class="ditto-welcome__group">
        <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
        <div class="ditto-welcome__bubbles">
          <Show when={!reconsent()}>
            <p class="ditto-welcome__bubble">
              <T>
                Hey, I'm Ditto. I remember what matters to you and help in the
                apps you already use.
              </T>
            </p>
          </Show>
          <Show
            when={awaitingConsent(props.phase)}
            fallback={
              <p class="ditto-welcome__bubble is-last">
                <T>First, a quick yes:</T>
              </p>
            }
          >
            <section
              class="ditto-welcome__bubble ditto-welcome__card is-last"
              aria-labelledby={ids.title}
              data-testid="consent-card"
            >
              <h2 id={ids.title} class="ditto-welcome__card-title">
                <Show when={reconsent()} fallback={<T>First, a quick yes:</T>}>
                  <T>We've updated our Terms. A quick yes to keep going:</T>
                </Show>
              </h2>
              <ul class="ditto-welcome__points" role="list">
                <li class="ditto-welcome__point">
                  <span class="ditto-welcome__point-icon" aria-hidden="true">
                    <BrandIcon name="file-text" size={18} />
                  </span>
                  <span class="ditto-welcome__point-text">
                    <T>
                      You agree to the{" "}
                      <button
                        type="button"
                        class="ditto-welcome__inline-link"
                        aria-expanded={
                          openPanel() === "terms" ? "true" : "false"
                        }
                        aria-controls={ids.terms}
                        onClick={() => toggle("terms")}
                      >
                        {t(msg("Terms"))}
                      </button>{" "}
                      and{" "}
                      <a
                        class="ditto-welcome__inline-link"
                        href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t(msg("Privacy Policy"))}
                        <BrandIcon name="external" size={14} />
                      </a>
                    </T>
                  </span>
                </li>
                <li class="ditto-welcome__point">
                  <span class="ditto-welcome__point-icon" aria-hidden="true">
                    <BrandIcon name="models" size={18} />
                  </span>
                  <span class="ditto-welcome__point-text">
                    <T>
                      I use{" "}
                      <button
                        type="button"
                        class="ditto-welcome__inline-link"
                        aria-expanded={openPanel() === "ai" ? "true" : "false"}
                        aria-controls={ids.ai}
                        onClick={() => toggle("ai")}
                      >
                        {t(msg("AI providers"))}
                      </button>{" "}
                      to process what you share
                    </T>
                  </span>
                </li>
                <li class="ditto-welcome__point">
                  <span class="ditto-welcome__point-icon" aria-hidden="true">
                    <BrandIcon name="user" size={18} />
                  </span>
                  <span class="ditto-welcome__point-text">
                    <T>You're 18 or older</T>
                  </span>
                </li>
                {/* The setup-email notice the backend records as v4
                    (campaignmail.SignupNoticeVersion): changing this line
                    or the box below needs a new notice version there first. */}
                <Show when={showEmailChoices()}>
                  <li class="ditto-welcome__point">
                    <span class="ditto-welcome__point-icon" aria-hidden="true">
                      <BrandIcon name="mail" size={18} />
                    </span>
                    <span class="ditto-welcome__point-text">
                      <T>I'll send a few setup emails. Unsubscribe anytime.</T>
                    </span>
                  </li>
                </Show>
              </ul>
              <Show when={openPanel() === "ai"}>
                <div id={ids.ai} class="ditto-welcome__panel">
                  <AIDataConsentDetails error={null} />
                </div>
              </Show>

              <Show when={openPanel() === "terms"}>
                {/* The exact version being agreed to, not the public page. */}
                <div
                  id={ids.terms}
                  class="ditto-welcome__panel ditto-welcome__terms"
                  tabindex={0}
                >
                  <Show
                    when={!terms.loading() && !terms.tos.error}
                    fallback={
                      <p class="text-sm text-muted-foreground">
                        <Show
                          when={terms.tos.error}
                          fallback={<T>Loading the Terms of Service…</T>}
                        >
                          <T>
                            The Terms of Service couldn't load. Check your
                            connection and try again.
                          </T>
                        </Show>
                      </p>
                    }
                  >
                    <MarkdownRenderer class="prose prose-sm dark:prose-invert max-w-none">
                      {terms.tos.tos?.content ?? ""}
                    </MarkdownRenderer>
                  </Show>
                </div>
              </Show>

              <Show when={showEmailChoices()}>
                <label class="ditto-welcome__optin">
                  <input
                    type="checkbox"
                    checked={newsletter()}
                    disabled={busy()}
                    onChange={(event) =>
                      setNewsletter(event.currentTarget.checked)
                    }
                  />
                  <span>
                    <T>Also send product news and tips</T>
                  </span>
                </label>
              </Show>

              <div class="ditto-welcome__actions">
                <Button
                  type="button"
                  disabled={busy()}
                  aria-busy={terms.saving() ? "true" : "false"}
                  aria-describedby={ids.status}
                  data-testid="consent-agree"
                  onClick={() => void agree()}
                >
                  <T>I agree</T>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={terms.saving()}
                  data-testid="consent-decline"
                  onClick={terms.decline}
                >
                  <T>Sign out and finish later</T>
                </Button>
              </div>
              <ConsentLine
                id={ids.status}
                loading={terms.loading()}
                saving={terms.saving()}
                failed={!!terms.saveError()}
                repeated={failedSaves() > 1}
                onRetry={() => void agree()}
              />
            </section>
          </Show>
        </div>
      </div>

      {/* The person's answer shows at once, whichever setup follows it. */}
      <Show when={props.phase === "agreed"}>
        <div class="ditto-welcome__reply" data-testid="consent-agreed">
          <p class="ditto-welcome__bubble is-user is-last">
            <BrandIcon name="check" size={16} />
            <T>I agree</T>
          </p>
        </div>
      </Show>
      <Show when={props.phase === "agreed" && setup.variant() !== "pending"}>
        <Show
          when={setupChat()}
          fallback={
            <>
              <Show when={setup.settled()}>
                <ExposureMark
                  rollout={INBOX_FIRST_SETUP_ROLLOUT}
                  variant="control"
                  surface={INBOX_FIRST_SETUP_SURFACES.control}
                  element={controlExposureTarget}
                />
              </Show>
              <SetupNameStep state={fallbackNameStep} />
              <Show when={!fallbackNameStep.holding()}>
                <SetupEmailStep state={fallbackEmailStep} />
              </Show>
              <Show
                when={
                  !fallbackNameStep.holding() && !fallbackEmailStep.holding()
                }
              >
                <div
                  class="ditto-welcome__group"
                  ref={setControlExposureTarget}
                >
                  <span
                    class="ditto-welcome__avatar"
                    role="img"
                    aria-label="Ditto"
                  />
                  <div class="ditto-welcome__bubbles">
                    <p class="ditto-welcome__bubble is-last">
                      <T>Thanks! Ask me anything to get started.</T>
                    </p>
                  </div>
                </div>
              </Show>
              <button
                type="button"
                class="ditto-welcome__skip"
                data-testid="onboarding-skip"
                onClick={skipSetup}
              >
                <T>Skip setup</T>
              </button>
            </>
          }
        >
          <Show when={setup.settled()}>
            <ExposureMark
              rollout={INBOX_FIRST_SETUP_ROLLOUT}
              variant="treatment"
              surface={INBOX_FIRST_SETUP_SURFACES.treatment}
              element={inboxExposureTarget}
            />
          </Show>
          <SetupConversation
            onSkip={skipSetup}
            inboxRef={setInboxExposureTarget}
          />
        </Show>
      </Show>
    </div>
  )
}

/**
 * The one line under the buttons: the Terms loading, the save in progress,
 * or a failed save with a way to try again. Empty otherwise.
 */
function ConsentLine(props: {
  id: string
  loading: boolean
  saving: boolean
  failed: boolean
  repeated: boolean
  onRetry: () => void
}) {
  return (
    <div id={props.id} class="ditto-welcome__status">
      <Switch>
        <Match when={props.saving || props.loading}>
          <p role="status">
            <Show when={props.saving} fallback={<T>Loading the Terms…</T>}>
              <T>Saving your agreement…</T>
            </Show>
          </p>
        </Match>
        <Match when={props.failed}>
          <p role="alert" class="is-error" data-testid="consent-error">
            <Show
              when={props.repeated}
              fallback={<T>Couldn't save your agreement.</T>}
            >
              <T>
                Still couldn't save. Check your connection: a VPN or firewall
                can block Ditto.
              </T>
            </Show>{" "}
            <button type="button" onClick={() => props.onRetry()}>
              <T>Try again</T>
            </button>
          </p>
        </Match>
      </Switch>
    </div>
  )
}
