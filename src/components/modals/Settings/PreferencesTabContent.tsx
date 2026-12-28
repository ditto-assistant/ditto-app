import { hasShortcutModifier } from "./settingsKeyboard"
import {
  ArrowRight,
  Check,
  ChevronDown,
  Keyboard,
  Languages,
  Models,
  Palette,
  RotateCcw,
  Settings2,
  Square,
  Type,
  VoiceSettings,
} from "@/components/shell/AppIcons"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { EnterKeyBehavior, RemoteControlDeliveryMode } from "@/api/getUser"
import { FLAG_PROMPT_AUTOCOMPLETE } from "@/api/features"
import { useAppearance } from "@/components/appearance-provider"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useFeature } from "@/hooks/useFeatures"
import {
  useInlineCompletion,
  usePromptAutocompletePreference,
} from "@/hooks/usePromptAutocompletePreference"
import { useRemoteControlDeliveryPreference } from "@/hooks/useRemoteControlDeliveryPreference"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useMediaQuery, useReducedMotion } from "@/hooks/useMediaQuery"
import { localeEndonym, msg, T, useAppLocale, useT } from "@/i18n"
import {
  type AppearancePatch,
  brandPaletteFor,
  clampTextScale,
  CUSTOM_PALETTE_KEYS,
  type Density,
  FONT_SIZE_SCALE_VALUE,
  type FontSize,
  fontSizePresetFor,
  PALETTE_DEFAULTS,
  paletteHexValue,
  type Radius,
  readablePalette,
  resolveBase,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
  TEXT_SCALE_STEP,
  type TextSpacing,
  type Theme,
} from "@/lib/appearance"
import {
  interfaceMotionEnabled,
  setInterfaceMotionEnabled,
} from "@/lib/interfaceMotion"
import { textScalePercent } from "@/lib/pinchTextScale"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import type { JSX } from "@solidjs/web"

interface Choice<T extends string> {
  value: T
  label: string
  description?: string
  icon?: Component<{ class?: string }>
}

function SettingsGroup(props: { title: string; children: JSX.Element }) {
  return (
    <section class="interface-settings-group">
      <h2 class="interface-settings-group-title">{props.title}</h2>
      <div class="interface-settings-group-body">{props.children}</div>
    </section>
  )
}

function SettingsSection(props: {
  title: string
  description: string
  icon: Component<{ class?: string }>
  children: JSX.Element
}) {
  const Icon = props.icon
  return (
    <div class="interface-settings-row">
      <span class="interface-setting-icon" aria-hidden="true">
        <Icon class="h-4 w-4" />
      </span>
      <div class="interface-setting-copy">
        <h3>{props.title}</h3>
        <p>{props.description}</p>
      </div>
      <div class="interface-setting-control">{props.children}</div>
    </div>
  )
}

function RovingRadioGroup<T extends string>(props: {
  value: T | null
  choices: Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  /** While saving, prevent new selections without blurring the focused button. */
  pending?: boolean
  ariaLabel: string
  class: string
  buttonClass: string
  children: (choice: Choice<T>, selected: boolean) => JSX.Element
}) {
  let group: HTMLDivElement | undefined

  const buttons = (): HTMLButtonElement[] =>
    group
      ? Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
      : []
  const hasSelection = (): boolean =>
    props.choices.some((choice) => choice.value === props.value)

  const moveSelection = (event: KeyboardEvent, index: number): void => {
    if (hasShortcutModifier(event)) return
    const options = buttons()
    if (options.length === 0) return

    let nextIndex = index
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
    if (props.pending || props.disabled) return
    props.onChange(props.choices[nextIndex].value)
    options[nextIndex]?.focus()
  }

  return (
    <div
      ref={(element) => {
        group = element
      }}
      class={props.class}
      role="radiogroup"
      aria-label={props.ariaLabel}
    >
      <For each={props.choices}>
        {(choice, index) => {
          const selected = () => props.value === choice.value
          return (
            <button
              type="button"
              role="radio"
              aria-checked={selected() ? "true" : "false"}
              data-value={choice.value}
              tabindex={
                selected() || (!hasSelection() && index() === 0) ? 0 : -1
              }
              disabled={props.disabled}
              aria-disabled={props.pending ? "true" : undefined}
              class={props.buttonClass}
              onClick={() => {
                if (!props.pending && !props.disabled)
                  props.onChange(choice.value)
              }}
              onKeyDown={(event) => moveSelection(event, index())}
              title={choice.description}
            >
              {props.children(choice, selected())}
            </button>
          )
        }}
      </For>
    </div>
  )
}

function SegmentedChoices<T extends string>(props: {
  /** null renders every stop unselected — the pinch gesture lands between them. */
  value: T | null
  choices: Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  pending?: boolean
  ariaLabel: string
}) {
  const t = useT()
  return (
    <RovingRadioGroup
      value={props.value}
      choices={props.choices}
      onChange={props.onChange}
      disabled={props.disabled}
      pending={props.pending}
      ariaLabel={props.ariaLabel}
      class="interface-segmented"
      buttonClass="interface-segment"
    >
      {(choice) => {
        const Icon = choice.icon
        return (
          <>
            {Icon && <Icon class="h-4 w-4" />}
            <span>{t(choice.label)}</span>
          </>
        )
      }}
    </RovingRadioGroup>
  )
}

const primaryThemeChoices: Choice<Theme>[] = [
  { value: "system", label: msg("System") },
  { value: "light", label: msg("Light") },
  { value: "dark", label: msg("Dark") },
]

const advancedThemeChoices: Choice<Theme>[] = [
  { value: "carbon-light", label: msg("Carbon light") },
  { value: "carbon-dark", label: msg("Carbon dark") },
  { value: "parchment-light", label: msg("Parchment light") },
  { value: "parchment-dark", label: msg("Parchment dark") },
  { value: "signal-light", label: msg("Signal light") },
  { value: "signal-dark", label: msg("Signal dark") },
  { value: "vermilion-light", label: msg("Vermilion light") },
  { value: "vermilion-dark", label: msg("Vermilion dark") },
  { value: "tide-light", label: msg("Tide light") },
  { value: "tide-dark", label: msg("Tide dark") },

  { value: "sepia", label: msg("Sepia") },
  { value: "high-contrast", label: msg("High contrast") },
  { value: "midnight", label: msg("Midnight") },
  { value: "custom", label: msg("Custom") },
]

function ThemeMiniUI(props: { theme: Theme }) {
  const panel = (tone: string) => (
    <span
      class="personalization-theme-mini"
      data-preview-tone={tone}
      data-ditto-theme="carbon"
      data-ditto-mode={tone}
    >
      <span class="personalization-theme-mini-rail">
        <span />
        <span />
        <span />
      </span>
      <span class="personalization-theme-mini-main">
        <span class="personalization-theme-mini-heading" />
        <span class="personalization-theme-mini-message is-ditto" />
        <span class="personalization-theme-mini-message is-user" />
        <span class="personalization-theme-mini-composer" />
      </span>
    </span>
  )

  return (
    <span class="personalization-theme-thumbnail" aria-hidden="true">
      <Show when={props.theme === "system"} fallback={panel(props.theme)}>
        <span class="personalization-theme-system">
          {panel("light")}
          {panel("dark")}
        </span>
      </Show>
    </span>
  )
}

function PrimaryThemePicker(props: {
  value: Theme
  onChange: (value: Theme) => void
}) {
  const t = useT()
  return (
    <RovingRadioGroup
      value={props.value}
      choices={primaryThemeChoices}
      onChange={props.onChange}
      ariaLabel={t(msg("Theme"))}
      class="personalization-primary-themes"
      buttonClass="personalization-theme-card"
    >
      {(choice, selected) => (
        <>
          <ThemeMiniUI theme={choice.value} />
          <span class="personalization-theme-card-label">
            <span>{t(choice.label)}</span>
            <span class="personalization-theme-selected">
              <Show when={selected}>
                <Check class="h-3.5 w-3.5" />
                <T>Selected</T>
              </Show>
            </span>
          </span>
        </>
      )}
    </RovingRadioGroup>
  )
}

function AdvancedThemePicker(props: {
  value: Theme
  onChange: (value: Theme) => void
}) {
  const t = useT()
  return (
    <RovingRadioGroup
      value={props.value}
      choices={advancedThemeChoices}
      onChange={props.onChange}
      ariaLabel={t(msg("Advanced themes"))}
      class="personalization-advanced-theme-grid"
      buttonClass="personalization-advanced-theme"
    >
      {(choice, selected) => (
        <>
          <span
            class="personalization-advanced-theme-swatch"
            data-preview-tone={choice.value}
            data-ditto-theme={
              choice.value === "custom" ||
              choice.value.endsWith("-light") ||
              choice.value.endsWith("-dark")
                ? brandPaletteFor(choice.value)
                : undefined
            }
            data-ditto-mode={
              choice.value === "custom" ||
              choice.value.endsWith("-light") ||
              choice.value.endsWith("-dark")
                ? resolveBase(choice.value, false)
                : undefined
            }
            aria-hidden="true"
          >
            <span />
          </span>
          <span>{t(choice.label)}</span>
          <Show when={selected}>
            <Check class="personalization-advanced-check h-4 w-4" />
          </Show>
        </>
      )}
    </RovingRadioGroup>
  )
}

const customPaletteFields: {
  key: (typeof CUSTOM_PALETTE_KEYS)[number]
  label: string
}[] = [
  { key: "--background", label: msg("Background") },
  { key: "--foreground", label: msg("Text") },
  { key: "--card", label: msg("Card") },
  { key: "--primary", label: msg("Primary") },
  { key: "--primary-foreground", label: msg("Primary text") },
  { key: "--secondary", label: msg("Secondary") },
  { key: "--muted", label: msg("Muted") },
  { key: "--accent", label: msg("Accent") },
  { key: "--border", label: msg("Border") },
]

function CustomPaletteEditor(props: {
  palette: Record<string, string> | null
  onChange: (key: string, value: string) => void
}) {
  const t = useT()
  const painted = createMemo(() => readablePalette(props.palette))
  const swappedLabels = () =>
    customPaletteFields
      .filter((field) => painted().swapped.includes(field.key))
      .map((field) => t(field.label))
      .join(", ")
  return (
    <fieldset class="personalization-palette">
      <legend>
        <T>Custom palette</T>
      </legend>
      <div class="personalization-palette-grid">
        <For each={customPaletteFields}>
          {(field) => (
            <label>
              <input
                type="color"
                aria-label={t(field.label)}
                value={
                  paletteHexValue(props.palette?.[field.key]) ??
                  PALETTE_DEFAULTS[painted().base][field.key]
                }
                onInput={(event) =>
                  props.onChange(field.key, event.currentTarget.value)
                }
              />
              <span>{t(field.label)}</span>
            </label>
          )}
        </For>
      </div>
      <p role="status" class="mt-3 text-xs text-muted-foreground empty:hidden">
        {swappedLabels()
          ? t(
              msg(
                "Text would be hard to read with these colors, so Ditto isn't using them as picked: {{colors}}"
              ),
              { colors: swappedLabels() }
            )
          : ""}
      </p>
    </fieldset>
  )
}

function AppearancePreview() {
  return (
    <section
      class="personalization-preview"
      aria-labelledby="v2-personalization-preview-title"
    >
      <div class="personalization-preview-copy">
        <div>
          <h2 id="v2-personalization-preview-title">
            <T>Appearance preview</T>
          </h2>
          <p>
            <T>See each change in a familiar Ditto conversation.</T>
          </p>
        </div>
        <span>
          <T>Live</T>
        </span>
      </div>

      <div class="personalization-preview-stage" aria-hidden="true">
        <div class="personalization-preview-rail">
          <span class="personalization-preview-mark">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span class="is-active" />
          <span />
          <span />
        </div>
        <div class="personalization-preview-chat">
          <div class="personalization-preview-header">
            <span />
            <strong>Ditto</strong>
            <i />
          </div>
          <div class="personalization-preview-messages">
            <span class="is-ditto">A calm space to think.</span>
            <span class="is-user">That feels right.</span>
          </div>
          <div class="personalization-preview-composer">
            <span>Message Ditto</span>
            <i>↑</i>
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * The keyboard- and screen-reader-operable path to the same `textScale` the
 * pinch gesture writes. Native browser zoom is off app-wide, so this control is
 * load-bearing for WCAG 1.4.4 — a gesture alone would leave anyone who cannot
 * perform it with no way to reach 200%.
 */
function TextScaleControls(props: {
  value: number
  onChange: (value: number) => void
  onPresetChange: (value: FontSize) => void
}) {
  const t = useT()
  const percent = () => textScalePercent(props.value)
  let input!: HTMLInputElement
  let presets!: HTMLDivElement
  let frame = 0
  let dragging = false
  let settleFrames = 0
  let settleDeadline = 0
  let anchor:
    | {
        element: HTMLElement
        centerY: number
        left: number
        scroll: HTMLElement
        freezeHorizontal: boolean
      }
    | undefined
  let originalScrollBehavior = ""
  let originalOverflowAnchor = ""
  let offsetX = 0

  const release = () => {
    if (!anchor) return
    anchor.scroll.style.scrollBehavior = originalScrollBehavior
    anchor.scroll.style.overflowAnchor = originalOverflowAnchor
    input.style.removeProperty("width")
    input.style.removeProperty("max-width")
    input.style.removeProperty("translate")
    anchor = undefined
    offsetX = 0
  }

  // Root rem scaling reflows every row above this control. Keep the range's
  // viewport center where the gesture began, after the provider applies it.
  // Preset selection anchors the preset row instead. Only range gestures freeze
  // horizontal geometry, so the thumb cannot move out from under a finger.
  const preserveAnchor = () => {
    frame = 0
    if (!anchor) return
    const rect = anchor.element.getBoundingClientRect()
    if (anchor.freezeHorizontal) {
      offsetX += anchor.left - rect.left
      input.style.translate = `${offsetX}px 0`
    }
    const driftY = rect.top + rect.height / 2 - anchor.centerY
    anchor.scroll.scrollTop += driftY
    // Segmented buttons above us can still be finishing a size transition.
    settleFrames = Math.abs(driftY) > 0.25 ? 3 : settleFrames - 1
    if (dragging || (settleFrames > 0 && performance.now() < settleDeadline)) {
      frame = requestAnimationFrame(preserveAnchor)
    } else {
      release()
    }
  }

  const captureAnchor = (element: HTMLElement = input) => {
    const freezeHorizontal = element === input && dragging
    if (
      anchor &&
      (anchor.element !== element ||
        anchor.freezeHorizontal !== freezeHorizontal)
    )
      release()
    settleFrames = 3
    settleDeadline = performance.now() + 500
    if (!anchor) {
      let scroll = element.parentElement
      while (
        scroll &&
        !/(auto|scroll)/.test(getComputedStyle(scroll).overflowY)
      ) {
        scroll = scroll.parentElement
      }
      if (!scroll) return
      const rect = element.getBoundingClientRect()
      anchor = {
        element,
        centerY: rect.top + rect.height / 2,
        left: rect.left,
        scroll,
        freezeHorizontal,
      }
      originalScrollBehavior = scroll.style.scrollBehavior
      originalOverflowAnchor = scroll.style.overflowAnchor
      scroll.style.scrollBehavior = "auto"
      scroll.style.overflowAnchor = "none"
      if (freezeHorizontal) {
        input.style.width = `${rect.width}px`
        input.style.maxWidth = "none"
      }
    }
    if (!frame) frame = requestAnimationFrame(preserveAnchor)
  }

  const finishDrag = () => {
    dragging = false
    window.removeEventListener("pointerup", finishDrag, true)
    window.removeEventListener("pointercancel", finishDrag, true)
    settleFrames = 3
    settleDeadline = performance.now() + 500
  }
  onCleanup(() => {
    finishDrag()
    cancelAnimationFrame(frame)
    release()
  })

  return (
    <>
      <div
        ref={(element) => {
          presets = element
        }}
      >
        <SegmentedChoices
          value={fontSizePresetFor(props.value)}
          choices={fontSizeChoices}
          onChange={(fontSize) => {
            captureAnchor(presets)
            props.onPresetChange(fontSize)
          }}
          ariaLabel={t(msg("Global font size"))}
        />
      </div>
      <div class="personalization-text-scale">
        <label
          for="appearance-text-scale"
          class="shrink-0 text-xs font-medium text-muted-foreground"
        >
          <T>Text size</T>
        </label>
        <input
          ref={(element) => {
            input = element
          }}
          id="appearance-text-scale"
          type="range"
          class="personalization-text-scale-range"
          style={{
            "--text-scale-progress": `${((props.value - TEXT_SCALE_MIN) / (TEXT_SCALE_MAX - TEXT_SCALE_MIN)) * 100}%`,
          }}
          min={TEXT_SCALE_MIN}
          max={TEXT_SCALE_MAX}
          step={TEXT_SCALE_STEP}
          value={props.value}
          aria-label={t(msg("Text size"))}
          aria-valuetext={t(msg("{{percent}} percent"), {
            percent: String(percent()),
          })}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return
            // WebKit owns the range thumb's capture; capturing the input itself
            // prevents native dragging. Observe release even outside the input.
            window.addEventListener("pointerup", finishDrag, true)
            window.addEventListener("pointercancel", finishDrag, true)
            dragging = true
            captureAnchor()
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onBlur={finishDrag}
          onInput={(event) => {
            captureAnchor()
            props.onChange(clampTextScale(event.currentTarget.valueAsNumber))
          }}
        />
        <span
          aria-hidden="true"
          class="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground"
        >
          {percent()}%
        </span>
      </div>
    </>
  )
}

const fontSizeChoices: Choice<FontSize>[] = [
  { value: "small", label: msg("Small") },
  { value: "medium", label: msg("Medium") },
  { value: "large", label: msg("Large") },
]

const textSpacingChoices: Choice<TextSpacing>[] = [
  { value: "tight", label: msg("Tight") },
  { value: "normal", label: msg("Normal") },
  { value: "relaxed", label: msg("Relaxed") },
]

const densityChoices: Choice<Density>[] = [
  { value: "comfortable", label: msg("Comfortable") },
  { value: "compact", label: msg("Compact") },
]

const radiusChoices: Choice<Radius>[] = [
  { value: "sharp", label: msg("Sharp") },
  { value: "default", label: msg("Default") },
  { value: "rounded", label: msg("Rounded") },
]

const enterKeyChoices: Choice<EnterKeyBehavior>[] = [
  {
    value: "send",
    label: msg("Enter sends"),
    description: msg("Use Shift+Enter for a new line."),
  },
  {
    value: "newline",
    label: msg("Enter starts a line"),
    description: msg("Use the send button or keyboard shortcut to submit."),
  },
]

function LanguagePicker(props: { onChange: () => void }) {
  const { t, locale, setLocale, availableLocales } = useAppLocale()

  return (
    <select
      class="personalization-language"
      value={locale()}
      onChange={(event) => {
        setLocale(event.currentTarget.value)
        props.onChange()
      }}
      aria-label={t(msg("App language"))}
    >
      <For each={availableLocales()}>
        {(code) => <option value={code}>{localeEndonym(code)}</option>}
      </For>
    </select>
  )
}

const remoteControlDeliveryChoices: Choice<RemoteControlDeliveryMode>[] = [
  {
    value: "queue",
    label: msg("Send normally"),
    description: msg("Waits for Claude, or queues while it works."),
  },
  {
    value: "steer",
    label: msg("Send now"),
    description: msg(
      "Delivers right away where the session supports it. Others send normally."
    ),
  },
]

const PreferencesTabContent: Component<{
  onTabChange: (tab: SettingsSurfaceTab) => void
}> = (props) => {
  const t = useT()
  const appearance = useAppearance()
  const enterKey = useEnterKeyBehavior()
  const promptAutocompleteAvailable = useFeature(FLAG_PROMPT_AUTOCOMPLETE)
  const promptAutocomplete = usePromptAutocompletePreference()
  const inlineCompletion = useInlineCompletion()
  const remoteControlDelivery = useRemoteControlDeliveryPreference()
  const reducedMotion = useReducedMotion()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const { showConfirmationDialog } = useConfirmationDialog()
  const [status, setStatus] = createSignal("")
  const savingPreference = createMemo(
    () => enterKey.isPending || remoteControlDelivery.isPending()
  )
  let advancedAppearance: HTMLDetailsElement | undefined

  const current = () => appearance.appearance()
  const currentThemeLabel = () =>
    t(
      [...primaryThemeChoices, ...advancedThemeChoices].find(
        (choice) => choice.value === current().theme
      )?.label ?? current().theme
    )
  const advancedThemeSelected = createMemo(() =>
    advancedThemeChoices.some((choice) => choice.value === current().theme)
  )

  const announce = (message: string): void => {
    setStatus("")
    queueMicrotask(() => setStatus(message))
  }

  const setAppearance = (patch: AppearancePatch): void => {
    appearance.setAppearance(patch)
    announce(t(msg("Personalization updated")))
  }

  const setTheme = (theme: Theme): void => setAppearance({ theme })

  const focusHighContrastTheme = (): void => {
    if (advancedAppearance) advancedAppearance.open = true
    queueMicrotask(() =>
      advancedAppearance
        ?.querySelector<HTMLButtonElement>(
          '.personalization-advanced-theme[data-value="high-contrast"]'
        )
        ?.focus()
    )
  }

  const confirmReset = (): void => {
    showConfirmationDialog({
      title: t(msg("Reset appearance and layout?")),
      content: () => (
        <p class="text-sm text-muted-foreground">
          <T>
            Theme, layout, type, and custom colors will return to their
            defaults. Language and Enter key behavior stay as they are.
          </T>
        </p>
      ),
      confirmLabel: t(msg("Reset appearance and layout")),
      cancelLabel: t(msg("Keep changes")),
      onConfirm: () => {
        appearance.resetAppearance()
        announce(t(msg("Appearance and layout reset to defaults")))
      },
    })
  }

  return (
    <div
      class="interface-settings personalization-settings"
      data-layout={isDesktop() ? "desktop" : "mobile"}
    >
      <header class="personalization-intro">
        <div>
          <p>
            <T>Appearance changes apply immediately.</T>
          </p>
        </div>
        <p
          class="personalization-save-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {savingPreference() ? <T>Saving…</T> : status()}
        </p>
      </header>

      <div class="interface-settings-list">
        <SettingsGroup title={t(msg("Theme"))}>
          <div class="personalization-current-theme">
            <span
              class="personalization-advanced-theme-swatch"
              data-preview-tone={current().theme}
              aria-hidden="true"
            >
              <span />
            </span>
            <div>
              <strong>{currentThemeLabel()}</strong>
              <p class="text-xs text-muted-foreground">
                <T>Current theme</T>
              </p>
            </div>
          </div>
          <SettingsSection
            title={t(msg("Choose a theme"))}
            description={t(
              msg("System follows your device. Light and Dark stay fixed.")
            )}
            icon={Palette}
          >
            <PrimaryThemePicker value={current().theme} onChange={setTheme} />
            <details
              ref={(element) => {
                advancedAppearance = element
              }}
              class="personalization-advanced"
              open={advancedThemeSelected()}
            >
              <summary>
                <span>
                  <strong>
                    <T>More themes</T>
                  </strong>
                </span>
                <ChevronDown class="h-4 w-4" />
              </summary>
              <div class="personalization-advanced-body">
                <AdvancedThemePicker
                  value={current().theme}
                  onChange={setTheme}
                />
                <Show when={current().theme === "custom"}>
                  <CustomPaletteEditor
                    palette={current().customPalette}
                    onChange={(key, value) => {
                      appearance.setCustomPaletteColor(key, value)
                      announce(t(msg("Personalization updated")))
                    }}
                  />
                </Show>
              </div>
            </details>
          </SettingsSection>
        </SettingsGroup>

        <details class="personalization-advanced">
          <summary>
            <span>
              <strong>
                <T>Preview appearance</T>
              </strong>
            </span>
            <ChevronDown class="h-4 w-4" />
          </summary>
          <AppearancePreview />
        </details>

        <SettingsGroup title={t(msg("Look and feel"))}>
          <SettingsSection
            title={t(msg("Density"))}
            description={t(
              msg("Choose more breathing room or fit more on screen.")
            )}
            icon={Settings2}
          >
            <SegmentedChoices
              value={current().density}
              choices={densityChoices}
              onChange={(density) => setAppearance({ density })}
              ariaLabel={t(msg("Density"))}
            />
          </SettingsSection>
          <SettingsSection
            title={t(msg("Corner shape"))}
            description={t(
              msg("Set the character of buttons, cards, and inputs.")
            )}
            icon={Square}
          >
            <SegmentedChoices
              value={current().radius}
              choices={radiusChoices}
              onChange={(radius) => setAppearance({ radius })}
              ariaLabel={t(msg("Corner radius"))}
            />
          </SettingsSection>
        </SettingsGroup>

        <SettingsGroup title={t(msg("Ditto behavior"))}>
          <Show when={promptAutocompleteAvailable()}>
            <SettingsSection
              title={t(msg("Suggest my next message"))}
              description={
                promptAutocomplete.teeOnly()
                  ? t(
                      msg(
                        "Off while TEE-only mode is on, because suggestions come from other models."
                      )
                    )
                  : t(
                      msg(
                        "Suggest a full follow-up when the message box is empty. Suggestions use credits. Saved to your account."
                      )
                    )
              }
              icon={Keyboard}
            >
              <Switch
                aria-label={t(msg("Suggest my next message"))}
                checked={
                  promptAutocomplete.enabled() && !promptAutocomplete.teeOnly()
                }
                disabled={
                  !promptAutocomplete.ready() ||
                  promptAutocomplete.isPending() ||
                  promptAutocomplete.teeOnly()
                }
                class="min-h-11 min-w-11 justify-center"
                onChange={(enabled) => {
                  void promptAutocomplete.setEnabled(enabled).catch(() => {
                    // The hook restores the saved choice and reports the error.
                  })
                }}
              />
            </SettingsSection>
            <Show
              when={
                promptAutocomplete.enabled() && !promptAutocomplete.teeOnly()
              }
            >
              <SettingsSection
                title={t(msg("Finish my sentence"))}
                description={t(
                  msg(
                    "Finish my sentence as I type. What you type is sent to AI providers while you type, before you press Send. Suggestions use credits. Saved on this device."
                  )
                )}
                icon={Keyboard}
              >
                <Switch
                  aria-label={t(msg("Finish my sentence"))}
                  checked={inlineCompletion.enabled()}
                  disabled={
                    !promptAutocomplete.ready() ||
                    promptAutocomplete.isPending()
                  }
                  class="min-h-11 min-w-11 justify-center"
                  onChange={inlineCompletion.setEnabled}
                />
              </SettingsSection>
            </Show>
          </Show>
          <SettingsSection
            title={t(msg("Enter key behavior"))}
            description={t(
              msg("Choose how the composer handles the Enter key.")
            )}
            icon={Keyboard}
          >
            <SegmentedChoices
              value={enterKey.enterKeyBehavior()}
              choices={enterKeyChoices}
              onChange={async (value) => {
                setStatus("")
                if (await enterKey.setEnterKeyBehavior(value))
                  announce(t(msg("Enter key behavior changed on this device")))
              }}
              pending={enterKey.isPending}
              ariaLabel={t(msg("Enter key behavior"))}
            />
          </SettingsSection>
          <SettingsSection
            title={t(msg("Remote Control default"))}
            description={t(
              msg(
                "Choose what Send and Enter do in a Remote Control session. The other choice stays one click or Ctrl+Enter away. Saved to your account."
              )
            )}
            icon={Keyboard}
          >
            <SegmentedChoices
              value={
                remoteControlDelivery.ready()
                  ? remoteControlDelivery.mode()
                  : null
              }
              choices={remoteControlDeliveryChoices}
              onChange={(value) => {
                void remoteControlDelivery
                  .setMode(value)
                  .then(() =>
                    announce(t(msg("Remote Control default updated")))
                  )
                  .catch(() => {
                    // The hook restores the saved choice and reports the error.
                  })
              }}
              disabled={!remoteControlDelivery.ready()}
              pending={remoteControlDelivery.isPending()}
              ariaLabel={t(msg("Remote Control default"))}
            />
          </SettingsSection>
        </SettingsGroup>

        <SettingsGroup title={t(msg("Communication"))}>
          <SettingsSection
            title={t(msg("App language"))}
            description={t(
              msg("Choose the language used by Ditto's interface.")
            )}
            icon={Languages}
          >
            <LanguagePicker
              onChange={() => announce(t(msg("App language updated")))}
            />
          </SettingsSection>
          <SettingsSection
            title={t(msg("Voice and models"))}
            description={t(
              msg(
                "Use the existing settings for read-aloud voice and AI models."
              )
            )}
            icon={VoiceSettings}
          >
            <div class="personalization-destination-actions">
              <button type="button" onClick={() => props.onTabChange("voice")}>
                <VoiceSettings class="h-4 w-4" />
                <span>
                  <T>Read-aloud voice</T>
                </span>
                <ArrowRight class="h-4 w-4" />
              </button>
              <button type="button" onClick={() => props.onTabChange("models")}>
                <Models class="h-4 w-4" />
                <span>
                  <T>AI models</T>
                </span>
                <ArrowRight class="h-4 w-4" />
              </button>
            </div>
          </SettingsSection>
        </SettingsGroup>

        <SettingsGroup title={t(msg("Motion"))}>
          <SettingsSection
            title={t(msg("Interface motion"))}
            description={
              reducedMotion()
                ? t(
                    msg(
                      "Your device requests reduced motion. Ditto will keep transitions still."
                    )
                  )
                : t(
                    msg(
                      "Allow small transitions when panels open. Saved on this device."
                    )
                  )
            }
            icon={Settings2}
          >
            <button
              type="button"
              role="switch"
              class="studio-motion-switch"
              aria-label={t(msg("Interface motion"))}
              aria-checked={
                interfaceMotionEnabled() && !reducedMotion() ? "true" : "false"
              }
              disabled={reducedMotion()}
              onClick={() =>
                setInterfaceMotionEnabled(!interfaceMotionEnabled())
              }
            >
              <span />
            </button>
          </SettingsSection>
        </SettingsGroup>

        <SettingsGroup title={t(msg("Accessibility"))}>
          <SettingsSection
            title={t(msg("Global font size"))}
            description={t(
              msg("Scale the interface and conversations together.")
            )}
            icon={Type}
          >
            <TextScaleControls
              value={current().textScale}
              onChange={(textScale) => appearance.setAppearance({ textScale })}
              onPresetChange={(fontSize) =>
                setAppearance({
                  fontSize,
                  textScale: FONT_SIZE_SCALE_VALUE[fontSize],
                })
              }
            />
          </SettingsSection>
          <SettingsSection
            title={t(msg("Text spacing"))}
            description={t(
              msg("Adjust line height and letter spacing for reading.")
            )}
            icon={Type}
          >
            <SegmentedChoices
              value={current().textSpacing}
              choices={textSpacingChoices}
              onChange={(textSpacing) => setAppearance({ textSpacing })}
              ariaLabel={t(msg("Text spacing"))}
            />
          </SettingsSection>
          <SettingsSection
            title={t(msg("High contrast"))}
            description={t(
              msg("Find the existing High contrast option in More themes.")
            )}
            icon={Palette}
          >
            <button
              type="button"
              class="personalization-jump-action"
              onClick={focusHighContrastTheme}
            >
              <span>
                <T>Review High contrast</T>
              </span>
              <ArrowRight class="h-4 w-4" />
            </button>
          </SettingsSection>
        </SettingsGroup>

        <SettingsGroup title={t(msg("Instructions"))}>
          <SettingsSection
            title={t(msg("How Ditto responds"))}
            description={t(
              msg(
                "Set response preferences for your account or an individual agent."
              )
            )}
            icon={Settings2}
          >
            <button
              type="button"
              class="personalization-jump-action"
              onClick={() => props.onTabChange("instructions")}
            >
              <span>
                <T>Edit instructions</T>
              </span>
              <ArrowRight class="h-4 w-4" />
            </button>
          </SettingsSection>
        </SettingsGroup>

        <section class="personalization-reset" aria-labelledby="reset-title">
          <div>
            <h2 id="reset-title">
              <T>Reset appearance and layout</T>
            </h2>
            <p>
              <T>Return appearance and layout choices to Ditto's defaults.</T>
            </p>
          </div>
          <Button variant="outline" onClick={confirmReset}>
            <RotateCcw class="h-4 w-4" />
            <T>Reset appearance and layout</T>
          </Button>
        </section>
      </div>
    </div>
  )
}

export default PreferencesTabContent
