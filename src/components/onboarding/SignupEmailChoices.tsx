import type { SignupEmailChoices as Choices } from "@/api/termsOfServicePolicy"
import { T } from "@/i18n"

/**
 * The signup email notice a person is shown. v3 (DITTO-1761) replaced the
 * separate newsletter and product-updates boxes with one optional opt-in that
 * sets both topics; the backend refuses a v3 choice that splits them, and
 * still accepts v2 from native builds that bundle the older web app.
 */
export const SIGNUP_EMAIL_NOTICE_VERSION = "signup-email-2026-11-04-v3"
export const initialSignupEmailChoices = (): Choices => ({
  noticeVersion: SIGNUP_EMAIL_NOTICE_VERSION,
  onboarding: true,
  newsletter: false,
  productUpdates: false,
})

export default function SignupEmailChoices(props: {
  value: Choices
  onChange?: (value: Choices) => void
  disabled?: boolean
  /**
   * Posts the opt-in as `<name>=yes` from a native form, for the auth site's
   * server-rendered consent step, which is never hydrated (DITTO-2792).
   */
  name?: string
}) {
  return (
    <>
      <p class="mt-5 text-sm text-muted-foreground">
        <T>
          We'll email you a welcome and setup sequence to help you get started.
          You can stop these emails through their preferences link.
        </T>
      </p>
      <fieldset
        disabled={props.disabled}
        class="mt-3 rounded-xl border border-border px-4 py-2"
      >
        <legend class="px-1 text-sm font-medium">
          <T>Optional emails</T>
        </legend>
        <label class="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm leading-6">
          <input
            type="checkbox"
            name={props.name}
            value={props.name ? "yes" : undefined}
            class="mt-1 h-4 w-4 shrink-0 accent-primary"
            checked={props.value.newsletter && props.value.productUpdates}
            onChange={(event) => {
              const checked = event.currentTarget.checked
              props.onChange?.({
                ...props.value,
                newsletter: checked,
                productUpdates: checked,
              })
            }}
          />
          <span>
            <T>
              Email me product updates and tips for getting more out of Ditto.
              Unsubscribe anytime.
            </T>
          </span>
        </label>
      </fieldset>
    </>
  )
}
