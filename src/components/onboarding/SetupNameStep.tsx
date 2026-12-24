import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Show,
} from "solid-js"
import { normalizeUserHandle, type User } from "@/api/getUser"
import { updateUserName } from "@/api/updateUserName"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { isProfileNameSyncing } from "@/hooks/useProfileNameSync"
import { userQueryKey, useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { SETUP_NAME_STEP } from "@/lib/conversationalOnboarding"
import {
  firstNameFromDisplayName,
  lastNameFromDisplayName,
} from "@/lib/displayName"
import {
  useSetupSteps,
  useSetupStepsReady,
} from "./conversationalOnboardingState"

function useOptionalUserProfile() {
  try {
    const queryClient = useQueryClient()
    const userQuery = useUser()
    return { queryClient, userQuery }
  } catch {
    return null
  }
}

export function formatUserDisplayName(
  user: Pick<User, "firstName" | "lastName"> | null | undefined
): string {
  return [user?.firstName?.trim() ?? "", user?.lastName?.trim() ?? ""]
    .filter(Boolean)
    .join(" ")
}

export interface SetupNameStepState {
  /** Whether Ditto is waiting for the user to enter or skip their name. */
  awaiting: Accessor<boolean>
  /**
   * True while the name step is either actively prompting or waiting on the
   * user profile / background OAuth name sync to settle before showing
   * downstream setup steps. Fails open on profile query error.
   */
  holding: Accessor<boolean>
  /** Whether the folded name exchange should remain visible above later steps. */
  showCompleted: Accessor<boolean>
  /** Display text for the folded user reply bubble. */
  completedName: Accessor<string>
  input: Accessor<string>
  setInput: (value: string) => void
  saving: Accessor<boolean>
  error: Accessor<boolean>
  submit: (event?: Event) => Promise<void>
  skip: () => void
}

/**
 * Captures the user's preferred name during conversational onboarding whenever
 * the account enters setup without a persisted backend firstName (e.g.
 * passwordless email-link sign-in, cross-device email link, OAuth without a
 * profile name, or wallet sign-in).
 *
 * Accounts that already have a name from signup or OAuth backfill skip this
 * step silently with zero extra clicks.
 */
export function useSetupNameStep(): SetupNameStepState {
  const { user } = useAuth()
  const steps = useSetupSteps()
  const stepsReady = useSetupStepsReady()
  const patch = usePatchOnboardingProfile()
  const userCtx = useOptionalUserProfile()

  const [input, setInputRaw] = createSignal("")
  let seededForUID: string | null = null
  let userEditedInput = false
  let activeSubmitId = 0
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal(false)
  const [submittedName, setSubmittedName] = createSignal<string | null>(null)
  const [localSkipped, setLocalSkipped] = createSignal(false)

  const setInput = (value: string) => {
    userEditedInput = true
    setInputRaw(value)
  }

  // Solid 2.0 createEffect(compute, effect): reset local interaction state on
  // account switch, and prefill from the auth provider displayName when
  // available (including if displayName arrives after initial mount before the
  // user has typed).
  createEffect(
    () => ({ uid: user()?.uid ?? null, displayName: user()?.displayName }),
    ({ uid, displayName }) => {
      const first = firstNameFromDisplayName(displayName)
      const last = lastNameFromDisplayName(displayName)
      const suggested = [first, last].filter(Boolean).join(" ")
      if (uid !== seededForUID) {
        seededForUID = uid
        userEditedInput = false
        activeSubmitId += 1
        setSaving(false)
        setSubmittedName(null)
        setLocalSkipped(false)
        setError(false)
        setInputRaw(suggested)
        return
      }
      if (!userEditedInput && suggested) {
        setInputRaw(suggested)
      }
    }
  )

  const profile = createMemo(() => userCtx?.userQuery.data)
  const persistedName = createMemo(() => formatUserDisplayName(profile()))

  const eligibleForPrompt = createMemo(() => {
    if (!userCtx) return false
    const uid = user()?.uid
    if (!uid) return false
    if (localSkipped() || submittedName() !== null) return false
    const currentSteps = steps()
    if (currentSteps[SETUP_NAME_STEP] !== undefined) return false
    if (currentSteps.inbox !== undefined) return false
    return true
  })

  const pending = createMemo(() => {
    if (!eligibleForPrompt() || !userCtx) return false
    const uid = user()?.uid
    if (!stepsReady()) return true
    if (isProfileNameSyncing(uid)) return true
    if (userCtx.userQuery.isError) return false
    return !userCtx.userQuery.isSuccess || userCtx.userQuery.isPlaceholderData
  })

  const awaiting = createMemo(() => {
    if (!eligibleForPrompt() || pending() || !userCtx?.userQuery.isSuccess) {
      return false
    }
    return !profile()?.firstName?.trim()
  })

  const holding = createMemo(() => pending() || awaiting())

  const completedName = createMemo(() => submittedName() ?? persistedName())

  const showCompleted = createMemo(() => {
    if (submittedName() !== null) return true
    return (
      steps()[SETUP_NAME_STEP] === "completed" && completedName().length > 0
    )
  })

  const submit = async (event?: Event) => {
    event?.preventDefault()
    if (saving()) return
    const submitUID = user()?.uid
    if (!submitUID) return
    const trimmed = input().trim()
    const firstName = firstNameFromDisplayName(trimmed)
    const lastName = lastNameFromDisplayName(trimmed)
    if (!firstName) return

    const runId = ++activeSubmitId
    setSaving(true)
    setError(false)
    try {
      const result = await updateUserName(
        { firstName, lastName },
        { expectedUserID: submitUID }
      )
      if (user()?.uid !== submitUID || activeSubmitId !== runId) return
      if (result.err || !result.ok) {
        setError(true)
        return
      }
      if (userCtx) {
        userCtx.queryClient.setQueryData(
          userQueryKey(submitUID),
          normalizeUserHandle(result.ok)
        )
      }
      setSubmittedName(lastName ? `${firstName} ${lastName}` : firstName)
      void patch
        .mutate({ steps: { [SETUP_NAME_STEP]: "completed" } })
        .catch(() => undefined)
    } catch {
      if (user()?.uid === submitUID && activeSubmitId === runId) setError(true)
    } finally {
      if (activeSubmitId === runId) setSaving(false)
    }
  }

  const skip = () => {
    if (saving()) return
    setLocalSkipped(true)
    setError(false)
    void patch
      .mutate({ steps: { [SETUP_NAME_STEP]: "skipped" } })
      .catch(() => undefined)
  }

  return {
    awaiting,
    holding,
    showCompleted,
    completedName,
    input,
    setInput,
    saving,
    error,
    submit,
    skip,
  }
}

export default function SetupNameStep(props: { state: SetupNameStepState }) {
  const t = useT()
  const ids = {
    input: createUniqueId(),
    status: createUniqueId(),
  }

  return (
    <Show when={props.state.awaiting() || props.state.showCompleted()}>
      <div class="ditto-welcome__group" data-testid="setup-name">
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
            <T>Before we jump in, what should I call you?</T>
          </p>
          <Show when={props.state.awaiting()}>
            <form
              class="ditto-welcome__bubble ditto-welcome__card is-last"
              data-testid="setup-name-card"
              onSubmit={(event) => void props.state.submit(event)}
            >
              <Input
                id={ids.input}
                name="displayName"
                autocomplete="name"
                aria-label={t(msg("Your name"))}
                aria-describedby={ids.status}
                placeholder={t(msg("Your name"))}
                value={props.state.input()}
                disabled={props.state.saving()}
                data-testid="setup-name-input"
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
                    !firstNameFromDisplayName(props.state.input())
                  }
                  aria-busy={props.state.saving() ? "true" : "false"}
                  data-testid="setup-name-submit"
                >
                  <T>Continue</T>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={props.state.saving()}
                  data-testid="setup-name-skip"
                  onClick={() => props.state.skip()}
                >
                  <T>Skip</T>
                </Button>
              </div>
              <div id={ids.status} class="ditto-welcome__status">
                <Show when={props.state.saving()}>
                  <p role="status">
                    <T>Saving your name…</T>
                  </p>
                </Show>
                <Show when={props.state.error()}>
                  <p
                    role="alert"
                    class="is-error"
                    data-testid="setup-name-error"
                  >
                    <T>Couldn't save your name.</T>{" "}
                    <button
                      type="button"
                      onClick={() => void props.state.submit()}
                    >
                      <T>Try again</T>
                    </button>
                  </p>
                </Show>
              </div>
            </form>
          </Show>
        </div>
      </div>

      <Show when={props.state.showCompleted() && props.state.completedName()}>
        <div class="ditto-welcome__reply" data-testid="setup-name-answer">
          <p class="ditto-welcome__bubble is-user is-last">
            {props.state.completedName()}
          </p>
        </div>
      </Show>
    </Show>
  )
}
