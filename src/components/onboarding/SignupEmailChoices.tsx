import { For } from "solid-js"
import type { SignupEmailChoices as Choices } from "@/hooks/useTermsOfService"
import { T } from "@/i18n"

export const SIGNUP_EMAIL_NOTICE_VERSION = "signup-email-2026-10-06-v1"
export const initialSignupEmailChoices = (): Choices => ({
  noticeVersion: SIGNUP_EMAIL_NOTICE_VERSION,
  onboarding: false,
  newsletter: false,
  productUpdates: false,
})

export default function SignupEmailChoices(props: {
  value: Choices
  onChange: (value: Choices) => void
  disabled?: boolean
}) {
  const choices = [
    {
      key: "onboarding" as const,
      label: <T>Email me the welcome and getting-started sequence.</T>,
    },
    {
      key: "newsletter" as const,
      label: <T>Email me the Ditto newsletter.</T>,
    },
    {
      key: "productUpdates" as const,
      label: <T>Email me product updates and announcements.</T>,
    },
  ]
  return (
    <fieldset
      disabled={props.disabled}
      class="mt-5 space-y-2 rounded-xl border border-border p-4"
    >
      <legend class="px-1 text-sm font-medium">
        <T>Optional emails</T>
      </legend>
      <p class="text-sm text-muted-foreground">
        <T>
          Choose what you'd like to receive. You can use Ditto without these
          emails and change your choices through any email's preferences link.
        </T>
      </p>
      <For each={choices}>
        {(choice) => (
          <label class="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm leading-6">
            <input
              type="checkbox"
              class="mt-1 h-4 w-4 shrink-0 accent-primary"
              checked={props.value[choice.key]}
              onChange={(event) =>
                props.onChange({
                  ...props.value,
                  [choice.key]: event.currentTarget.checked,
                })
              }
            />
            <span>{choice.label}</span>
          </label>
        )}
      </For>
    </fieldset>
  )
}
