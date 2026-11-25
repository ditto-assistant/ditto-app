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
            const label = () => PIXEL_SHAPE_LABELS[shape]
            return (
              <button
                type="button"
                role="radio"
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
                  "--picker-rim": PIXEL_PALETTES[props.color].rim,
                }}
                data-testid={`pixel-shape-${shape}`}
                data-selected={selected() ? "true" : undefined}
                onClick={() => props.onShapeChange(shape)}
              >
                <PixelAvatar
                  id={`picker-shape-${shape}`}
                  kind="main"
                  size={34}
                  pixelLook={{ color: props.color, shape }}
                  hideProp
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
            const label = () => PIXEL_COLOR_LABELS[color]
            return (
              <button
                type="button"
                role="radio"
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
