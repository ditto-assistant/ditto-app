import { createSignal, Show } from "solid-js"
import { FLAG_BITTENSOR_INFERENCE } from "@/api/features"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"

type ChipPointerEvent = PointerEvent & { currentTarget: HTMLButtonElement }

/**
 * "Bittensor" beside the composer's model chip while the per-user
 * `bittensor_inference` flag is on (DITTO-3078): this account's replies are
 * served by Bittensor inference providers. Hover shows why; a tap or Enter
 * opens the same sentence. Nothing renders while the flag is off or
 * unresolved.
 *
 * The composer's chips sit in a shelf that follows textarea focus, so the
 * composer passes its own pointer helpers: `onPress` keeps the textarea
 * focused on pointer-down, and `isTap` tells a tap from a drag.
 */
export function BittensorInferenceIndicator(props: {
  tabindex?: number
  disabled?: boolean
  onPress?: (event: ChipPointerEvent) => void
  isTap?: (event: PointerEvent) => boolean
  onCancelTap?: (event: PointerEvent) => void
}) {
  const t = useT()
  const enabled = useFeature(FLAG_BITTENSOR_INFERENCE)
  const [open, setOpen] = createSignal(false)
  const explanation = () =>
    t(
      msg(
        "Bittensor inference providers serve your replies: Chutes, GM, Engy and Instant."
      )
    )

  // Capture listeners, as the composer's other chips use: the shelf's own
  // pointer handling must not see these events.
  const listen =
    <E extends Event>(type: string, handler: (event: E) => void) =>
    (element: HTMLButtonElement) =>
      element.addEventListener(type, (event) => handler(event as E), true)

  return (
    <Show when={enabled()}>
      <Popover open={open()} onOpenChange={setOpen} placement="top">
        <PopoverTrigger
          class="composer-context-chip composer-bittensor-chip"
          aria-label={t(msg("Bittensor inference"))}
          title={explanation()}
          tabindex={props.tabindex}
          disabled={props.disabled}
          data-testid="composer-bittensor-indicator"
          ref={[
            listen<ChipPointerEvent>("pointerdown", (event) => {
              event.stopPropagation()
              // A disabled chip does nothing (no haptic, no tap tracking),
              // but it must not take focus from the textarea either: that
              // would fold the shelf in the middle of an upload.
              if (props.disabled) {
                event.preventDefault()
                return
              }
              props.onPress?.(event)
            }),
            listen<PointerEvent>("pointerup", (event) => {
              event.stopPropagation()
              // Browsers still deliver pointer events to a disabled button.
              if (props.disabled) return
              if (props.isTap ? props.isTap(event) : true) setOpen(!open())
            }),
            listen<PointerEvent>("pointercancel", (event) => {
              event.stopPropagation()
              props.onCancelTap?.(event)
            }),
            // A pointer tap already toggled on pointer-up; a keyboard press
            // (detail 0) is left to the popover.
            listen<MouseEvent>("click", (event) => {
              if (event.detail === 0) return
              event.preventDefault()
              event.stopPropagation()
            }),
          ]}
        >
          <span class="composer-bittensor-mark" aria-hidden="true">
            τ
          </span>
          <span class="composer-bittensor-label">Bittensor</span>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            class="w-64 p-3 text-xs leading-5 text-muted-foreground"
            data-testid="composer-bittensor-explanation"
          >
            {explanation()}
          </PopoverContent>
        </PopoverPortal>
      </Popover>
    </Show>
  )
}
