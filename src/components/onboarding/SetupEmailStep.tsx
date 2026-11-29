import { useQueryClient } from "@tanstack/solid-query"
import { verifyBeforeUpdateEmail } from "firebase/auth"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT, Var } from "@/i18n"
import { withActionCodeSettingsFallback } from "@/lib/authActionCodeSettings"
import { mapCredentialError } from "@/lib/authCredentials"
import { SETUP_EMAIL_STEP } from "@/lib/conversationalOnboarding"
import {
  readOnboardingEmail,
  rememberOnboardingEmail,
} from "@/lib/onboardingLocalState"
import {
  useSetupSteps,
  useSetupStepsReady,
} from "./conversationalOnboardingState"

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function useOptionalUserProfile() {
  try {
    const queryClient = useQueryClient()
    const userQuery = useUser()
    return { queryClient, userQuery }
  } catch {
    return null
  }
}

export interface SetupEmailStepState {
  /** Whether Ditto is waiting for the user to enter or skip adding an email. */
  awaiting: Accessor<boolean>
  /**
   * True while the email step is either actively prompting or waiting on the
   * user profile to settle before showing downstream setup steps. Fails open
   * on profile query error.
   */
  holding: Accessor<boolean>
  /** Whether the folded email exchange should remain visible above later steps. */
  showCompleted: Accessor<boolean>
  /** The email address the user just requested verification for. */
  completedEmail: Accessor<string>
  input: Accessor<string>
  setInput: (value: string) => void
  saving: Accessor<boolean>
  error: Accessor<string>
  submit: (event?: Event) => Promise<void>
  skip: () => void
}

/**
 * Optional email-capture step during conversational onboarding for wallet-only
 * accounts that enter setup with no email address. Sends a Firebase
 * verification link via `verifyBeforeUpdateEmail` and lets setup continue
 * immediately without waiting for the inbox click.
 *
 * Accounts that already have an email skip this step silently with zero clicks.
 */
export function useSetupEmailStep(): SetupEmailStepState {
  const t = useT()
  const { user } = useAuth()
  const steps = useSetupSteps()
  const stepsReady = useSetupStepsReady()
  const patch = usePatchOnboardingProfile()
  const userCtx = useOptionalUserProfile()

  const [input, setInputRaw] = createSignal("")
  let seededForUID: string | null = null
  let activeSubmitId = 0
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal("")
  const [submittedEmail, setSubmittedEmail] = createSignal<string | null>(null)
  const [localSkipped, setLocalSkipped] = createSignal(false)

  const setInput = (value: string) => {
    setError("")
    setInputRaw(value)
  }

  // Solid 2.0 createEffect(compute, effect): reset local interaction state on
  // account switch so state from a previous user never carries over.
  createEffect(
    () => user()?.uid ?? null,
    (uid) => {
      if (uid !== seededForUID) {
        seededForUID = uid
        activeSubmitId += 1
        setSaving(false)
        setSubmittedEmail(null)
        setLocalSkipped(false)
        setError("")
        setInputRaw("")
      }
    }
  )

  const profile = createMemo(() => userCtx?.userQuery.data)
  const persistedEmail = createMemo(
    () => user()?.email?.trim() || profile()?.email?.trim() || ""
  )

  const eligibleForPrompt = createMemo(() => {
    if (!userCtx) return false
    const currentUser = user()
    if (!currentUser?.uid) return false
    if (currentUser.email?.trim()) return false
    if (localSkipped() || submittedEmail() !== null) return false
    const currentSteps = steps()
    if (currentSteps[SETUP_EMAIL_STEP] !== undefined) return false
    if (currentSteps.inbox !== undefined) return false
    return true
  })

  const pending = createMemo(() => {
    if (!eligibleForPrompt() || !userCtx) return false
    if (!stepsReady()) return true
    if (userCtx.userQuery.isError) return false
    return !userCtx.userQuery.isSuccess || userCtx.userQuery.isPlaceholderData
  })

  const awaiting = createMemo(() => {
    if (!eligibleForPrompt() || pending() || !userCtx?.userQuery.isSuccess) {
      return false
    }
    return !persistedEmail()
  })

  const holding = createMemo(() => pending() || awaiting())

  const completedEmail = createMemo(
    () =>
      submittedEmail() ??
      (persistedEmail() || readOnboardingEmail(user()?.uid ?? ""))
  )

  const showCompleted = createMemo(() => {
    if (submittedEmail() !== null) return true
    return (
      steps()[SETUP_EMAIL_STEP] === "completed" && completedEmail().length > 0
    )
  })

  const submit = async (event?: Event) => {
    event?.preventDefault()
    if (saving()) return
    const currentUser = user()
    if (!currentUser?.uid) return
    const submitUID = currentUser.uid
    const trimmed = input().trim().toLowerCase()
    if (!SIMPLE_EMAIL_RE.test(trimmed)) {
      setError(t(msg("Enter a valid email address.")))
      return
    }

    const runId = ++activeSubmitId
    setSaving(true)
    setError("")
    try {
      await withActionCodeSettingsFallback((settings) =>
        verifyBeforeUpdateEmail(currentUser, trimmed, settings)
      )
      if (user()?.uid !== submitUID || activeSubmitId !== runId) return
      setSubmittedEmail(trimmed)
      rememberOnboardingEmail(submitUID, trimmed)
      void patch
        .mutate({ steps: { [SETUP_EMAIL_STEP]: "completed" } })
        .catch(() => undefined)
    } catch (err) {
      if (user()?.uid === submitUID && activeSubmitId === runId) {
        setError(t(mapCredentialError(err)))
      }
    } finally {
      if (activeSubmitId === runId) setSaving(false)
    }
  }

  const skip = () => {
    if (saving()) return
    setLocalSkipped(true)
    setError("")
    void patch
      .mutate({ steps: { [SETUP_EMAIL_STEP]: "skipped" } })
      .catch(() => undefined)
  }

  return {
    awaiting,
    holding,
    showCompleted,
    completedEmail,
    input,
    setInput,
    saving,
    error,
    submit,
    skip,
  }
}

export default function SetupEmailStep(props: { state: SetupEmailStepState }) {
  const t = useT()
  const ids = {
    input: createUniqueId(),
    status: createUniqueId(),
  }

  return (
    <Show when={props.state.awaiting() || props.state.showCompleted()}>
      <div class="ditto-welcome__group" data-testid="setup-email">
        <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
        <div
          class={[
            "ditto-welcome__bubbles",
            { "is-wide": props.state.awaiting() },
          ]}
        >
          <p
            class={[
              "ditto-welcome__bubble",
              { "is-last": !props.state.awaiting() },
            ]}
          >
            <T>
              Want to add an email for backup or notifications? Totally
              optional.
            </T>
          </p>
          <Show when={props.state.awaiting()}>
            <form
              class="ditto-welcome__bubble ditto-welcome__card is-last"
              data-testid="setup-email-card"
              onSubmit={(event) => void props.state.submit(event)}
            >
              <Input
                id={ids.input}
                type="email"
                name="email"
                autocomplete="email"
                aria-label={t(msg("Your email"))}
                aria-describedby={ids.status}
                placeholder={t(msg("you@example.com"))}
                value={props.state.input()}
                disabled={props.state.saving()}
                data-testid="setup-email-input"
                class="ditto-welcome__input"
                onInput={(event) =>
                  props.state.setInput(event.currentTarget.value)
                }
              />
              <div class="ditto-welcome__actions">
                <Button
                  type="submit"
                  disabled={
                    props.state.saving() ||
                    !SIMPLE_EMAIL_RE.test(props.state.input().trim())
                  }
                  aria-busy={props.state.saving() ? "true" : "false"}
                  data-testid="setup-email-submit"
                >
                  <T>Continue</T>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={props.state.saving()}
                  data-testid="setup-email-skip"
                  onClick={() => props.state.skip()}
                >
                  <T>Skip</T>
                </Button>
              </div>
              <div id={ids.status} class="ditto-welcome__status">
                <Show when={props.state.saving()}>
                  <p role="status">
                    <T>Sending verification link…</T>
                  </p>
                </Show>
                <Show when={props.state.error()}>
                  {(message) => (
                    <p
                      role="alert"
                      class="is-error"
                      data-testid="setup-email-error"
                    >
                      {message()}
                    </p>
                  )}
                </Show>
              </div>
            </form>
          </Show>
        </div>
      </div>

      <Show when={props.state.showCompleted() && props.state.completedEmail()}>
        <div class="ditto-welcome__reply" data-testid="setup-email-answer">
          <p class="ditto-welcome__bubble is-user is-last">
            {props.state.completedEmail()}
          </p>
        </div>
        <div class="ditto-welcome__group" data-testid="setup-email-sent">
          <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
          <div class="ditto-welcome__bubbles">
            <p class="ditto-welcome__bubble is-last">
              <T>
                I sent a verification link to{" "}
                <Var>{props.state.completedEmail()}</Var>. Open it whenever
                you're ready.
              </T>
            </p>
          </div>
        </div>
      </Show>
    </Show>
  )
}
