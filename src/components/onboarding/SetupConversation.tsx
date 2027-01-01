import {
  createEffect,
  createSignal,
  createUniqueId,
  lazy,
  Loading,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { useComposioConnectionCompletion } from "@/hooks/useComposioConnectionCompletion"
import { msg, T, useT } from "@/i18n"
import {
  closeSetupAside,
  setupAside,
  takeSetupAsideFocus,
} from "@/lib/setupAside"
import InboxFirstSetup from "./InboxFirstSetup"
import SetupEmailStep, { useSetupEmailStep } from "./SetupEmailStep"
import SetupNameStep, { useSetupNameStep } from "./SetupNameStep"

// Only a provider-key request in setup loads the keys form.
const APIKeysTabContent = lazy(
  () => import("@/components/modals/Settings/APIKeysTabContent")
)

/**
 * The setup chat after the person agrees (DITTO-2778), behind
 * `inbox_first_setup` like everything after consent: everything setup asks
 * happens here, in Ditto's own chat, and nothing in it leaves the chat.
 *
 * - The inbox question (InboxFirstSetup, DITTO-2777): Ditto asks to help with
 *   the inbox, offers Gmail in the chat, and carries on in Main.
 * - Provider keys, when something asks for them (the model picker's "Add a
 *   provider key"): Settings › Models' keys as a card at the end of the chat.
 * - Skip setup, always last.
 */
export default function SetupConversation(props: {
  onSkip: () => void
  inboxRef?: (el: HTMLDivElement) => void
}) {
  // A Gmail connection started in the chat may ask for no reply, so its
  // verification is this chat's to finish: this keeps checking the attempt
  // (it polls only while one is pending), after the card folds away too.
  useComposioConnectionCompletion()
  const nameStep = useSetupNameStep()
  const emailStep = useSetupEmailStep()

  // Each question adds to the chat, and on a phone the name and email answers
  // already fill it: the next card was left under the composer (DITTO-5271).
  // Skip setup is always last, so showing it shows the whole question.
  let skipButton: HTMLButtonElement | undefined
  const question = () => {
    if (nameStep.holding()) return nameStep.awaiting() ? "name" : undefined
    if (emailStep.holding()) return emailStep.awaiting() ? "email" : undefined
    return "inbox"
  }
  createEffect(question, (asked) => {
    if (!asked) return
    const frame = requestAnimationFrame(() =>
      skipButton?.scrollIntoView?.({ block: "nearest" })
    )
    return () => cancelAnimationFrame(frame)
  })

  return (
    <>
      <SetupNameStep state={nameStep} />

      <Show when={!nameStep.holding()}>
        <SetupEmailStep state={emailStep} />
      </Show>

      <Show when={!nameStep.holding() && !emailStep.holding()}>
        <InboxFirstSetup exposureRef={props.inboxRef} />
      </Show>

      <Show when={setupAside()?.kind === "provider-keys" && setupAside()}>
        {(aside) => (
          <SetupProviderKeys
            request={aside().request}
            provider={aside().provider}
            onDone={closeSetupAside}
          />
        )}
      </Show>

      <button
        type="button"
        class="ditto-welcome__skip"
        data-testid="onboarding-skip"
        ref={(el) => {
          skipButton = el
        }}
        onClick={() => props.onSkip()}
      >
        <T>Skip setup</T>
      </button>
    </>
  )
}

/**
 * Settings › Models' provider keys, in the setup chat. Each request brings
 * the card into view and moves focus to it, since it was asked for from
 * somewhere else (the model picker, which has closed).
 */
function SetupProviderKeys(props: {
  request: number
  provider?: string
  onDone: () => void
}) {
  const [target, setTarget] = createSignal<string>()
  const t = useT()
  const regionId = createUniqueId()
  createEffect(
    () => ({ request: props.request, provider: props.provider }),
    ({ request, provider }) => {
      // Once per ask: the setup chat remounting with the card still open is
      // not one, and must not pull focus or scroll here.
      if (!takeSetupAsideFocus(request)) return
      setTarget(provider)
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
            <APIKeysTabContent
              embedded
              focusProvider={target()}
              onProviderFocused={() => setTarget(undefined)}
            />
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
