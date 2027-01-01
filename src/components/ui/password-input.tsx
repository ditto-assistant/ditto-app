import { Eye, EyeOff } from "lucide-solid"
import { Show } from "solid-js"
import { Input } from "@/components/ui/input"
import { msg, useT } from "@/i18n"

export type PasswordInputProps = {
  id: string
  label: string
  value: string
  onInput: (e: InputEvent & { currentTarget: HTMLInputElement }) => void
  placeholder: string
  showPassword: boolean
  togglePasswordVisibility: () => void
  autoComplete?: string
  disabled?: boolean
  required?: boolean
  /**
   * Ids of the elements describing this field (e.g. an inline error). Screen
   * readers announce them when the field takes focus.
   */
  describedBy?: string
}

/**
 * Password field with a show/hide toggle.
 *
 * Extracted from Login.tsx so the Settings credential forms use the same
 * control as sign-in — including the toggle's aria wiring, which is easy to get
 * subtly wrong when reimplemented.
 */
export const PasswordInput = (props: PasswordInputProps) => {
  const t = useT()
  return (
    <div class="space-y-2">
      <label for={props.id} class="block text-sm font-medium text-foreground">
        {props.label}
      </label>
      <div class="relative w-full">
        <Input
          id={props.id}
          type={props.showPassword ? "text" : "password"}
          placeholder={props.placeholder}
          value={props.value}
          onInput={props.onInput}
          autocomplete={props.autoComplete}
          disabled={props.disabled}
          class="h-11 rounded-md bg-input px-3 pr-10 shadow-none"
          required={props.required}
          aria-describedby={props.describedBy}
        />
        <button
          type="button"
          onClick={props.togglePasswordVisibility}
          disabled={props.disabled}
          class="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          aria-label={
            props.showPassword
              ? t(msg("Hide password"))
              : t(msg("Show password"))
          }
          aria-controls={props.id}
          aria-pressed={props.showPassword ? "true" : "false"}
        >
          <Show when={props.showPassword} fallback={<Eye class="h-4 w-4" />}>
            <EyeOff class="h-4 w-4" />
          </Show>
        </button>
      </div>
    </div>
  )
}

export default PasswordInput
