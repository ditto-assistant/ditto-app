import {
  type Component,
  createEffect,
  createSignal,
  Show,
  untrack,
} from "solid-js"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { returnFromSettings } from "@/hooks/useHomeScreen"
import { T, Var } from "@/i18n"
import { harnessOption } from "@/lib/harness"
import { completeHarnessSetup, harnessSetupFor } from "@/lib/harnessSetupFlow"
import {
  finishProviderKeysReveal,
  providerKeysRevealPending,
} from "@/lib/providerKeys"
import { cn } from "@/lib/utils"

/**
 * "Your model provider keys" on Settings > Models (DITTO-2127; it used to be part
 * of Plans & usage). It is also where a coding-agent task that needs an
 * execution key sends the person, and it returns them to that task once the
 * key is saved.
 */
export const ProviderKeysSection: Component<{
  class?: string
  /** Told whenever the disclosure opens or closes. */
  onOpenChange?: (open: boolean) => void
}> = (props) => {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const [target, setTarget] = createSignal<string>()
  let disclosure: HTMLDetailsElement | undefined
  const setup = () => harnessSetupFor(user()?.uid, activeKgID())

  // Requests only ever open the disclosure; closing it stays the person's call.
  createEffect(
    () => !!setup(),
    (pending) => {
      if (pending && disclosure) disclosure.open = true
    }
  )

  // Read the request inside the frame, not when it is scheduled: a second
  // section (the Auto-only view swapping for the manual one) may already have
  // handled it.
  createEffect(providerKeysRevealPending, (pending) => {
    if (!pending) return
    requestAnimationFrame(() => {
      const element = disclosure
      if (!providerKeysRevealPending() || !element?.isConnected) return
      element.open = true
      element.scrollIntoView({ block: "start" })
      element.querySelector<HTMLElement>("summary")?.focus({
        preventScroll: true,
      })
      setTarget(finishProviderKeysReveal())
    })
  })

  return (
    <details
      ref={(element) => {
        disclosure = element
      }}
      id="provider-keys"
      class={cn("usage-provider-disclosure", props.class)}
      open={untrack(() => !!setup() || providerKeysRevealPending())}
      onToggle={(event) => props.onOpenChange?.(event.currentTarget.open)}
    >
      <summary class="billing-disclosure">
        <T>Your model provider keys</T>
      </summary>
      <Show when={!setup()}>
        <p class="mb-3 text-sm text-muted-foreground">
          <T>
            Anything that runs on your own key is free in Ditto: no credits and
            no markup. On Free, Flex and Plus, a model key also lets you pick
            that key's models instead of Auto. Operations Ditto runs for you,
            including fallbacks, use your balance at the listed price with the
            standard 15% service markup.
          </T>
        </p>
      </Show>
      <Show when={setup()}>
        {(request) => (
          <p class="mb-3 text-sm text-foreground" role="status">
            <T>
              Add the execution key for{" "}
              <Var>{harnessOption(request().harness).label}</Var> here. Agent
              integrations connect Ditto to your coding agent; this key lets it
              run the pending task. After saving, you will return to that task.
            </T>
          </p>
        )}
      </Show>
      <APIKeysTabContent
        embedded
        focusProvider={setup()?.provider ?? target()}
        onProviderFocused={() => setTarget(undefined)}
        onProviderReady={(provider) => {
          const uid = user()?.uid
          const kgID = activeKgID()
          if (
            uid &&
            kgID !== undefined &&
            completeHarnessSetup(uid, kgID, provider)
          )
            returnFromSettings()
        }}
      />
    </details>
  )
}
