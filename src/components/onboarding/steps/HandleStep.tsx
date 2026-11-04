import { AtSign, Check } from "lucide-solid"
import { createMemo, createSignal, Show } from "solid-js"
import {
  HANDLE_MAX_LENGTH,
  handleFromInput,
  validateDittoHandle,
} from "@/api/handle"
import StepFrame from "@/components/onboarding/StepFrame"
import { suggestHandle } from "@/components/onboarding/onboardingModel"
import { useAuth } from "@/hooks/useAuth"
import { useHandleAvailability, useSetDittoHandle } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { handleRefusalMessage, notifyError } from "@/lib/errors"
import type { JSX } from "@solidjs/web"

/**
 * Claim your @. This replaces the standalone "Claim your free Ditto handle"
 * modal: one place asks for the handle, and it asks inside setup.
 */
export default function HandleStep(props: {
  eyebrow: JSX.Element
  currentHandle: string
  onClaimed: () => void
  onSkip: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const availability = useHandleAvailability()
  const setHandle = useSetDittoHandle()
  const [draft, setDraft] = createSignal(
    props.currentHandle || suggestHandle(user()?.email)
  )
  const [error, setError] = createSignal("")

  const trimmed = () => draft().trim().replace(/^@/, "")
  const validation = createMemo(() =>
    trimmed() ? validateDittoHandle(trimmed(), t) : ""
  )
  const busy = () => availability.isPending || setHandle.isPending
  const unchanged = () =>
    !!props.currentHandle && trimmed() === props.currentHandle

  const claim = async (event?: Event) => {
    event?.preventDefault()
    if (unchanged()) {
      props.onClaimed()
      return
    }
    const handle = trimmed()
    const problem = validateDittoHandle(handle, t)
    if (problem) {
      setError(problem)
      return
    }
    setError("")
    try {
      const result = await availability.mutate(handle)
      if (!result.available) {
        setError(t(msg("@{{handle}} is already taken"), { handle }))
        return
      }
      await setHandle.mutate(handle)
      props.onClaimed()
    } catch (claimError) {
      // A refused handle is the person's to fix, so say why inline. Anything
      // else is a fault: toast it with a reference and the feedback path.
      const refusal = handleRefusalMessage(claimError, t)
      if (refusal) setError(refusal)
      else
        notifyError(claimError, t, {
          operation: t(msg("Couldn't claim your handle")),
          where: "Onboarding › Handle",
        })
    }
  }

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={<T>Claim your @handle</T>}
      lede={
        <T>
          It's how friends find you and how anything you share is signed. Pick
          something you'd be happy to see on a shared doc.
        </T>
      }
      primary={{
        label: unchanged() ? <T>Continue</T> : <T>Claim handle</T>,
        onClick: () => void claim(),
        disabled: !trimmed() || Boolean(validation()) || busy(),
        busy: busy(),
        testId: "onboarding-handle-claim",
      }}
      tertiary={
        props.currentHandle
          ? undefined
          : { label: <T>Skip for now</T>, onClick: props.onSkip }
      }
    >
      <form onSubmit={(event) => void claim(event)} class="max-w-lg">
        <label for="onboarding-handle" class="text-sm font-medium">
          <T>Ditto handle</T>
        </label>
        <div
          class={cn(
            "mt-2 flex h-14 items-center rounded-xl border bg-transparent px-4 focus-within:ring-2 focus-within:ring-ring",
            error() || validation() ? "border-destructive" : "border-border"
          )}
        >
          <AtSign class="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          <input
            id="onboarding-handle"
            value={draft()}
            onInput={(event) => {
              // Drop a typed "@" here so it never counts against the cap.
              const value = handleFromInput(event.currentTarget.value)
              if (value !== event.currentTarget.value)
                event.currentTarget.value = value
              setDraft(value)
              setError("")
            }}
            // A handle is not a login: keep password managers from treating
            // this as a username field and pinning an autofill icon inside it.
            autocomplete="off"
            data-1p-ignore
            data-lpignore="true"
            data-form-type="other"
            autocapitalize="none"
            spellcheck={false}
            inputmode="text"
            maxlength={HANDLE_MAX_LENGTH}
            placeholder={t(msg("yourname"))}
            aria-invalid={error() || validation() ? "true" : "false"}
            aria-describedby="onboarding-handle-hint"
            class="ml-2 h-full min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-lg shadow-none outline-none ring-0 focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0"
          />
          <Show when={unchanged()}>
            <Check
              class="h-5 w-5 text-status-positive"
              aria-label={t(msg("Claimed"))}
            />
          </Show>
        </div>
        <p
          id="onboarding-handle-hint"
          role={error() ? "alert" : "status"}
          class={cn(
            "mt-2 text-sm",
            error() || validation()
              ? "text-destructive"
              : "text-muted-foreground"
          )}
        >
          <Show
            when={error() || validation()}
            fallback={<T>3–20 letters, numbers or underscores.</T>}
          >
            {error() || validation()}
          </Show>
        </p>

        <div class="mt-8 rounded-xl border border-border p-4">
          <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <T>Preview</T>
          </p>
          <div class="mt-3 flex items-center gap-3">
            <span
              class="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-sm font-semibold uppercase"
              aria-hidden="true"
            >
              {(trimmed() || "y").slice(0, 1)}
            </span>
            <span>
              <span class="block font-semibold">
                @{trimmed() || t(msg("yourname"))}
              </span>
              <span class="block text-xs text-muted-foreground">
                <T>shared “Q3 plan.md” with you</T>
              </span>
            </span>
          </div>
        </div>
        <button type="submit" class="sr-only" tabindex={-1}>
          <T>Claim handle</T>
        </button>
      </form>
    </StepFrame>
  )
}
