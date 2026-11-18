import { createEffect, createUniqueId, lazy, Loading, Show } from "solid-js"
import {
  FLAG_CONVERSATIONAL_ONBOARDING,
  FLAG_INBOX_FIRST_SETUP,
} from "@/api/features"
import {
  ChatAppConnectionsCard,
  type ChatAppDiscoveryApp,
} from "@/components/chat-message/ChatAppConnectionsCard"
import { BrandIcon } from "@/components/shell/Brand"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useComposioConnectionCompletion } from "@/hooks/useComposioConnectionCompletion"
import { useFeature } from "@/hooks/useFeatures"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { msg, T, useT } from "@/i18n"
import {
  closeSetupAside,
  setupAside,
  takeSetupAsideFocus,
} from "@/lib/setupAside"
import type { JSX } from "@solidjs/web"
import { useSetupSteps } from "./conversationalOnboardingState"
import InboxFirstSetup from "./InboxFirstSetup"
import { reportSetupWrite } from "./reportSetupWrite"
import { connectStepAnswer, connectStepRecord } from "./setupConnectStep"

// Only a provider-key request in setup loads the keys form.
const APIKeysTabContent = lazy(
  () => import("@/components/modals/Settings/APIKeysTabContent")
)

/**
 * The setup chat after the person agrees (DITTO-2778): everything setup asks
 * happens here, in Ditto's own chat, and nothing in it leaves the chat.
 *
 * - The connect step: Ditto offers the apps the account can connect, as a
 *   card. Each app connects inside the card (an inline form, or a sign-in
 *   pop-out that reports back) and its tile turns Connected. Done (once
 *   something is connected) or Not now answers the step; the card then folds
 *   into the person's reply, like the consent card, and Ditto's next line
 *   takes over. The answer is the setup record's `apps`, `inbox` and
 *   `messaging` steps, so a reload lands on the same place.
 *   With `inbox_first_setup` (DITTO-2777) it is InboxFirstSetup instead:
 *   Ditto asks about the inbox first, and carries on in Main.
 * - Provider keys, when something asks for them (the model picker's "Add a
 *   provider key"): Settings › Models' keys as a card at the end of the chat.
 * - Skip setup, always last.
 *
 * `apps` is undefined while the list of apps loads, and empty when the
 * account has none to offer: then there is no connect step.
 */
export default function SetupConversation(props: {
  apps: ChatAppDiscoveryApp[] | undefined
  onSkip: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const steps = useSetupSteps()
  const patch = usePatchOnboardingProfile()
  const answer = () => connectStepAnswer(steps())
  const offersApps = () => props.apps === undefined || props.apps.length > 0
  const inboxFirst = useFeature(FLAG_INBOX_FIRST_SETUP)

  // A Gmail or Calendar connection started in the card asks for no reply, so
  // its verification is this chat's to finish: the card folds away once the
  // step is answered, and this keeps checking the attempt (it polls only
  // while one is pending).
  useComposioConnectionCompletion()

  const answerConnectStep = (connected: readonly ChatAppDiscoveryApp[]) => {
    // The answer is fixed when the person gives it, so a retry sends the
    // same one. Optimistic, like the Terms step: the chat moves on, and a
    // refused write says so with a retry.
    const body = {
      steps: connectStepRecord(connected.map((app) => app.slug)),
    }
    reportSetupWrite(
      patch.mutate(body),
      body,
      t,
      {
        operation: t(msg("Couldn't save your answer")),
        where: "Setup chat › Connect apps",
      },
      { uid: user()?.uid, current: () => user()?.uid }
    )
  }

  return (
    <>
      <div class="ditto-welcome__reply" data-testid="consent-agreed">
        <p class="ditto-welcome__bubble is-user is-last">
          <BrandIcon name="check" size={16} />
          <T>I agree</T>
        </p>
      </div>

      {/* Inbox-first setup (DITTO-2777) asks about the inbox first and lets
          Ditto carry on in Main; it has no "ask me anything" line. */}
      <Show when={!inboxFirst()} fallback={<InboxFirstSetup />}>
        <Show
          when={offersApps()}
          fallback={
            <DittoSays testid="setup-ready">
              <T>Thanks! Ask me anything to get started.</T>
            </DittoSays>
          }
        >
          <div class="ditto-welcome__group" data-testid="setup-connect">
            <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
            <div
              class={[
                "ditto-welcome__bubbles",
                { "is-wide": answer() === null },
              ]}
            >
              <p
                class={[
                  "ditto-welcome__bubble",
                  { "is-last": answer() !== null },
                ]}
              >
                <T>
                  Thanks! Connect the apps you use, and I can help with what's
                  in them.
                </T>
              </p>
              <Show when={answer() === null && props.apps}>
                {(apps) => (
                  <div class="ditto-welcome__attachment">
                    <ChatAppConnectionsCard
                      apps={apps()}
                      flag={FLAG_CONVERSATIONAL_ONBOARDING}
                      title={t(msg("Your apps"))}
                      footer={(connected) => (
                        <div
                          class="ditto-welcome__actions mt-4"
                          data-testid="setup-connect-actions"
                        >
                          <Show
                            when={connected().length > 0}
                            fallback={
                              <Button
                                type="button"
                                variant="secondary"
                                data-testid="setup-connect-skip"
                                onClick={() => answerConnectStep([])}
                              >
                                <T>Not now</T>
                              </Button>
                            }
                          >
                            <Button
                              type="button"
                              data-testid="setup-connect-done"
                              onClick={() => answerConnectStep(connected())}
                            >
                              <T>Done</T>
                            </Button>
                          </Show>
                        </div>
                      )}
                    />
                  </div>
                )}
              </Show>
            </div>
          </div>

          <Show when={answer()}>
            {(answered) => (
              <>
                <div
                  class="ditto-welcome__reply"
                  data-testid="setup-connect-answer"
                >
                  <p class="ditto-welcome__bubble is-user is-last">
                    <Show
                      when={answered() === "connected"}
                      fallback={<T>Not now</T>}
                    >
                      <BrandIcon name="check" size={16} />
                      <T>Done</T>
                    </Show>
                  </p>
                </div>
                <DittoSays testid="setup-ready">
                  <Show
                    when={answered() === "connected"}
                    fallback={
                      <T>No problem. Ask me anything to get started.</T>
                    }
                  >
                    <T>Great. Ask me anything to get started.</T>
                  </Show>
                </DittoSays>
              </>
            )}
          </Show>
        </Show>
      </Show>

      <Show when={setupAside()?.kind === "provider-keys" && setupAside()}>
        {(aside) => (
          <SetupProviderKeys
            request={aside().request}
            onDone={closeSetupAside}
          />
        )}
      </Show>

      <button
        type="button"
        class="ditto-welcome__skip"
        data-testid="onboarding-skip"
        onClick={() => props.onSkip()}
      >
        <T>Skip setup</T>
      </button>
    </>
  )
}

/** One line from Ditto, as its own group. */
function DittoSays(props: { testid: string; children: JSX.Element }) {
  return (
    <div class="ditto-welcome__group" data-testid={props.testid}>
      <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
      <div class="ditto-welcome__bubbles">
        <p class="ditto-welcome__bubble is-last">{props.children}</p>
      </div>
    </div>
  )
}

/**
 * Settings › Models' provider keys, in the setup chat. Each request brings
 * the card into view and moves focus to it, since it was asked for from
 * somewhere else (the model picker, which has closed).
 */
function SetupProviderKeys(props: { request: number; onDone: () => void }) {
  const t = useT()
  const regionId = createUniqueId()
  createEffect(
    () => props.request,
    (request) => {
      // Once per ask: the setup chat remounting with the card still open is
      // not one, and must not pull focus or scroll here.
      if (!takeSetupAsideFocus(request)) return
      // After the card is drawn and whatever asked for it has closed.
      const frame = requestAnimationFrame(() => {
        const region = document.getElementById(regionId)
        if (!region) return
        region.scrollIntoView({ block: "nearest" })
        region.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(frame)
    }
  )
  return (
    <div class="ditto-welcome__group" data-testid="setup-provider-keys">
      <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
      <div class="ditto-welcome__bubbles is-full">
        <p class="ditto-welcome__bubble">
          <T>
            Add your own model provider key here. Anything that runs on it is
            free in Ditto: no credits and no markup.
          </T>
        </p>
        <section
          id={regionId}
          class="ditto-welcome__attachment"
          aria-label={t(msg("Your model provider keys"))}
          tabindex={-1}
        >
          <Loading
            fallback={
              <p class="ditto-welcome__loading" role="status">
                <T>Loading your keys…</T>
              </p>
            }
          >
            <APIKeysTabContent embedded />
          </Loading>
          <div class="ditto-welcome__actions mt-3">
            <Button
              type="button"
              variant="secondary"
              data-testid="setup-provider-keys-done"
              onClick={() => props.onDone()}
            >
              <T>Done</T>
            </Button>
          </div>
        </section>
      </div>
    </div>
  )
}
