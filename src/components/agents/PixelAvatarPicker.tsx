import { For, Show } from "solid-js"
import PixelAvatar, {
  PIXEL_COLOR_LABELS,
  PIXEL_COLORS,
  PIXEL_PALETTES,
  PIXEL_SHAPE_LABELS,
  PIXEL_SHAPES,
  type PixelColor,
  type PixelShape,
} from "@/components/shell/PixelAvatar"
import { msg, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import "./PixelAvatarPicker.css"

export interface PixelAvatarPickerProps {
  color: PixelColor
  shape: PixelShape
  onColorChange: (color: PixelColor) => void
  onShapeChange: (shape: PixelShape) => void
  /** Render the centered large live preview above the grids (default: true). */
  showPreview?: boolean
  previewSize?: number
  disabled?: boolean
}

function handleRadioGroupKeyDown<T extends string>(
  event: KeyboardEvent,
  options: readonly T[],
  current: T,
  onSelect: (next: T) => void
): void {
  if (isComposingKey(event)) return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const index = options.indexOf(current)
  if (index === -1) return
  let nextIndex: number | undefined
  switch (event.key) {
    case "ArrowRight":
    case "ArrowDown":
      nextIndex = (index + 1) % options.length
      break
    case "ArrowLeft":
    case "ArrowUp":
      nextIndex = (index - 1 + options.length) % options.length
      break
    case "Home":
      nextIndex = 0
      break
    case "End":
      nextIndex = options.length - 1
      break
    default:
      return
  }
  event.preventDefault()
  const next = options[nextIndex]!
  onSelect(next)
  const group = (event.currentTarget as HTMLElement | null)?.closest(
    '[role="radiogroup"]'
  )
  const buttons = group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
  buttons?.[nextIndex]?.focus()
}

/**
 * Interactive Ditto Pixel shape & color picker modeled after a clean centered
 * avatar customizer: live Pixel preview, pickable head shapes rendered in the
 * active color, and circular palette swatches.
 */
export function PixelAvatarPicker(props: PixelAvatarPickerProps) {
  const t = useT()
  const showPreview = () => props.showPreview !== false
  const previewSize = () => props.previewSize ?? 84

  return (
    <div class="pixel-avatar-picker" data-testid="pixel-avatar-picker">
      <Show when={showPreview()}>
        <div
          class="pixel-avatar-picker__preview"
          data-testid="pixel-avatar-preview"
        >
          <PixelAvatar
            id="pixel-picker-preview"
            kind="main"
            size={previewSize()}
            pixelLook={{ color: props.color, shape: props.shape }}
            hideProp
            still
          />
        </div>
      </Show>

      <div
        class="pixel-avatar-picker__shapes"
        role="radiogroup"
        aria-label={t(msg("Avatar shape"))}
      >
        <For each={PIXEL_SHAPES}>
          {(shape) => {
            const selected = () => props.shape === shape
            const label = () => t(PIXEL_SHAPE_LABELS[shape])
            return (
              <button
                type="button"
                role="radio"
                tabindex={selected() ? 0 : -1}
                aria-checked={selected() ? "true" : "false"}
                aria-label={t(msg("{{shape}} shape"), { shape: label() })}
                title={label()}
                disabled={props.disabled}
                class={[
                  "pixel-avatar-picker__shape-btn",
                  { "is-selected": selected() },
                ]}
                style={{
                  "--picker-accent": PIXEL_PALETTES[props.color].accent,
                }}
                data-testid={`pixel-shape-${shape}`}
                data-selected={selected() ? "true" : undefined}
                onClick={() => props.onShapeChange(shape)}
                onKeyDown={(event) =>
                  handleRadioGroupKeyDown(
                    event,
                    PIXEL_SHAPES,
                    props.shape,
                    props.onShapeChange
                  )
                }
              >
                <PixelAvatar
                  id={`picker-shape-${shape}`}
                  kind="main"
                  size={34}
                  pixelLook={{ color: props.color, shape }}
                  hideProp
                  still
                />
              </button>
            )
          }}
        </For>
      </div>

      <div
        class="pixel-avatar-picker__colors"
        role="radiogroup"
        aria-label={t(msg("Avatar color"))}
      >
        <For each={PIXEL_COLORS}>
          {(color) => {
            const selected = () => props.color === color
            const palette = PIXEL_PALETTES[color]
            const label = () => t(PIXEL_COLOR_LABELS[color])
            return (
              <button
                type="button"
                role="radio"
                tabindex={selected() ? 0 : -1}
                aria-checked={selected() ? "true" : "false"}
                aria-label={t(msg("{{color}} color"), { color: label() })}
                title={label()}
                disabled={props.disabled}
                class={[
                  "pixel-avatar-picker__color-btn",
                  { "is-selected": selected() },
                ]}
                style={{
                  "--swatch-top": palette.compactTop,
                  "--swatch-bottom": palette.mid,
                  "--swatch-rim": palette.rim,
                  "--swatch-glow": palette.glow,
                }}
                data-testid={`pixel-color-${color}`}
                data-selected={selected() ? "true" : undefined}
                onClick={() => props.onColorChange(color)}
                onKeyDown={(event) =>
                  handleRadioGroupKeyDown(
                    event,
                    PIXEL_COLORS,
                    props.color,
                    props.onColorChange
                  )
                }
              >
                <span class="pixel-avatar-picker__swatch" aria-hidden="true" />
              </button>
            )
          }}
        </For>
      </div>
    </div>
  )
}
