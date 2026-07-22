import { type JSX, mergeProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"

export interface DittoSwitchProps extends Omit<
  JSX.ButtonHTMLAttributes<HTMLButtonElement>,
  "onChange"
> {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Destructive toggles (e.g. revoking access) use the status-danger tone. */
  danger?: boolean
  label: string
}

/**
 * Ported from the v2-onboarding prototype's `.privacy-switch` (pill track,
 * 240ms expo-eased thumb) with one brand twist: the thumb is a square
 * ditto-dot instead of a circle. Off state stays monochrome; the "on"
 * fill uses --foreground so it works in both themes without a new color.
 */
const DittoSwitch = (props: DittoSwitchProps) => {
  const merged = mergeProps({ danger: false }, props)
  const [local, rest] = splitProps(merged, [
    "checked",
    "onChange",
    "danger",
    "label",
    "class",
  ])

  return (
    <button
      type="button"
      role="switch"
      aria-checked={local.checked}
      aria-label={local.label}
      class={cn("ditto-switch-hit", local.class)}
      onClick={() => local.onChange(!local.checked)}
      {...rest}
    >
      <span
        class="ditto-switch-track"
        data-on={local.checked}
        data-danger={local.danger}
      >
        <span class="ditto-switch-thumb" />
      </span>
    </button>
  )
}

export default DittoSwitch
