import {
  Keyboard,
  Languages,
  Palette,
  RotateCcw,
  Square,
  Sun,
  Type,
} from "@/components/v2/V2AppIcons"
import { Component, For, JSX, Show } from "solid-js"
import { EnterKeyBehavior } from "@/api/getUser"
import { useAppearance } from "@/components/appearance-provider"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useAppLocale, useT } from "@/i18n"
import {
  CUSTOM_PALETTE_KEYS,
  Density,
  FontSize,
  Radius,
  TextSpacing,
  Theme,
} from "@/lib/appearance"
import { cn } from "@/lib/utils"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"

interface Choice<T extends string> {
  value: T
  label: string
  description?: string
  icon?: Component<{ class?: string }>
}

// A titled card grouping related settings (e.g. Typography, Layout).
function SettingsGroup(props: { title: string; children: JSX.Element }) {
  return (
    <section class="v2-interface-settings-group">
      <h2 class="v2-interface-settings-group-title mb-2 px-1 text-xs font-semibold text-muted-foreground">
        {props.title}
      </h2>
      <Card class="v2-interface-settings-group-body overflow-hidden rounded-lg border bg-transparent py-0 shadow-none">
        <CardContent class="px-0">{props.children}</CardContent>
      </Card>
    </section>
  )
}

// One setting row: icon + title + description, with the control stacked below so
// it stays readable in the narrower left column of the two-pane layout.
function SettingsSection(props: {
  title: string
  description: string
  icon: Component<{ class?: string }>
  children: JSX.Element
}) {
  const Icon = props.icon
  return (
    <div class="v2-interface-settings-row border-b px-4 py-4 last:border-b-0">
      <span class="v2-interface-setting-icon mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon class="h-4 w-4" />
      </span>
      <div class="v2-interface-setting-copy min-w-0">
        <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
        <p class="mt-0.5 text-sm text-muted-foreground">{props.description}</p>
      </div>
      <div class="v2-interface-setting-control">{props.children}</div>
    </div>
  )
}

function SegmentedChoices<T extends string>(props: {
  value: T
  choices: Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  ariaLabel: string
}) {
  const t = useT()
  return (
    <div
      class="v2-interface-segmented grid gap-1 rounded-lg border bg-background/60 p-1 sm:grid-cols-[repeat(var(--choice-count),minmax(0,1fr))]"
      style={{ "--choice-count": String(props.choices.length) }}
      role="radiogroup"
      aria-label={props.ariaLabel}
    >
      <For each={props.choices}>
        {(choice) => {
          const Icon = choice.icon
          const isSelected = () => props.value === choice.value
          return (
            <button
              type="button"
              role="radio"
              aria-checked={isSelected()}
              disabled={props.disabled}
              class={cn(
                "v2-interface-segment flex min-h-10 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                isSelected()
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
              onClick={() => props.onChange(choice.value)}
              title={choice.description && t(choice.description)}
            >
              {Icon && <Icon class="h-4 w-4" />}
              <span>{t(choice.label)}</span>
            </button>
          )
        }}
      </For>
    </div>
  )
}

// Theme swatches preview the shared neutral hierarchy.
interface ThemeChoice {
  value: Theme
  label: string
  surface: string
  ink: string
}

const themeChoices: ThemeChoice[] = [
  {
    value: "system",
    label: msg("System"),
    surface: "linear-gradient(135deg, #f7f7f8 50%, #161618 50%)",
    ink: "#68686b",
  },
  {
    value: "light",
    label: msg("Light"),
    surface: "#f7f7f8",
    ink: "#2a2a2c",
  },
  {
    value: "dark",
    label: msg("Dark"),
    surface: "#161618",
    ink: "#efeff0",
  },
  {
    value: "sepia",
    label: msg("Sepia"),
    surface: "#f0e6d2",
    ink: "#43372a",
  },
  {
    value: "high-contrast",
    label: msg("Contrast"),
    surface: "#ffffff",
    ink: "#000000",
  },
  {
    value: "midnight",
    label: msg("Midnight"),
    surface: "#101011",
    ink: "#efeff0",
  },
  {
    value: "custom",
    label: msg("Custom"),
    surface: "#dedee0",
    ink: "#2a2a2c",
  },
]

function ThemeGrid(props: { value: Theme; onChange: (value: Theme) => void }) {
  const t = useT()
  return (
    <div
      class="v2-interface-theme-grid grid grid-cols-3 gap-2 sm:grid-cols-4"
      role="radiogroup"
      aria-label={t(msg("Theme"))}
    >
      <For each={themeChoices}>
        {(choice) => {
          const isSelected = () => props.value === choice.value
          return (
            <button
              type="button"
              role="radio"
              aria-checked={isSelected()}
              class={cn(
                "v2-interface-theme-choice flex flex-col items-center gap-1.5 rounded-lg border p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected()
                  ? "border-primary ring-1 ring-primary"
                  : "border-border hover:border-border-strong"
              )}
              onClick={() => props.onChange(choice.value)}
            >
              <span
                class="v2-interface-theme-swatch flex h-9 w-full items-center justify-center rounded-md border border-black/10 text-sm font-semibold"
                style={{ background: choice.surface, color: choice.ink }}
                aria-hidden="true"
              >
                <span
                  class="h-2.5 w-2.5 rounded-full"
                  style={{ background: choice.ink }}
                />
              </span>
              <span class="text-xs font-medium text-foreground">
                {t(choice.label)}
              </span>
            </button>
          )
        }}
      </For>
    </div>
  )
}

// Hex defaults used to seed the custom-palette color inputs.
const customPaletteFields: {
  key: (typeof CUSTOM_PALETTE_KEYS)[number]
  label: string
  fallback: string
}[] = [
  { key: "--background", label: msg("Background"), fallback: "#f7f7f8" },
  { key: "--foreground", label: msg("Text"), fallback: "#2a2a2c" },
  { key: "--card", label: msg("Card"), fallback: "#efeff0" },
  { key: "--primary", label: msg("Primary"), fallback: "#2a2a2c" },
  {
    key: "--primary-foreground",
    label: msg("Primary text"),
    fallback: "#f7f7f8",
  },
  { key: "--secondary", label: msg("Secondary"), fallback: "#e5e5e7" },
  { key: "--muted", label: msg("Muted"), fallback: "#dedee0" },
  { key: "--accent", label: msg("Accent"), fallback: "#d3d3d6" },
  { key: "--border", label: msg("Border"), fallback: "#b8b8bc" },
]

function CustomPaletteEditor(props: {
  palette: Record<string, string> | null
  onChange: (key: string, value: string) => void
}) {
  const t = useT()
  return (
    <div class="flex flex-wrap gap-3">
      <For each={customPaletteFields}>
        {(field) => (
          <label class="flex flex-col items-center gap-1 text-xs text-muted-foreground">
            <input
              type="color"
              aria-label={t(field.label)}
              value={props.palette?.[field.key] ?? field.fallback}
              class="h-9 w-12 cursor-pointer rounded-md border border-border bg-transparent p-0.5"
              onInput={(e) => props.onChange(field.key, e.currentTarget.value)}
            />
            <span>{t(field.label)}</span>
          </label>
        )}
      </For>
    </div>
  )
}

// Renders sample chrome so users see neutral theme, scale, and spacing choices
// exactly as they will appear in a conversation.
function LivePreview() {
  return (
    <div class="v2-interface-live-preview rounded-lg border bg-background p-4">
      <div class="flex flex-col gap-3">
        <div class="chat-text-user self-end max-w-[80%] rounded-lg bg-secondary px-3 py-2 text-base text-secondary-foreground">
          <T>How does this look? This is your message.</T>
        </div>
        <div class="chat-text-agent self-start max-w-[80%] rounded-lg bg-card px-3 py-2 text-base text-card-foreground">
          <T>
            And this is the assistant. Adjust the controls and watch the size,
            spacing, and fonts update live. Visit a
          </T>{" "}
          <a
            href="#"
            class="text-link underline"
            onClick={(e) => e.preventDefault()}
          >
            <T>sample link</T>
          </a>
          .
        </div>
        <div class="flex gap-2">
          <Button size="sm">
            <T>Primary</T>
          </Button>
          <Button size="sm" variant="outline">
            <T>Secondary</T>
          </Button>
        </div>
      </div>
    </div>
  )
}

function PreviewPanel(props: { onReset: () => void }) {
  return (
    <div class="v2-interface-preview-shell min-w-0 max-w-full rounded-lg border bg-card p-4 shadow-sm">
      <div class="mb-3 flex items-center gap-2">
        <Sun class="h-4 w-4 text-muted-foreground" />
        <h2 class="text-sm font-semibold text-foreground">
          <T>Live preview</T>
        </h2>
      </div>
      <LivePreview />
      <Button
        variant="outline"
        size="sm"
        class="mt-3 w-full"
        onClick={props.onReset}
      >
        <RotateCcw class="mr-2 h-4 w-4" />
        <T>Reset to defaults</T>
      </Button>
    </div>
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

// App-wide display language. Locale codes come from the translation manifest
// (solid-translate.config.json); each option shows the language's own name.
function LanguagePicker() {
  const { t, locale, setLocale, availableLocales } = useAppLocale()

  const endonym = (code: string): string => {
    try {
      const name = new Intl.DisplayNames([code], { type: "language" }).of(code)
      if (!name) return code
      return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
    } catch {
      return code
    }
  }

  return (
    <select
      class="w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      value={locale()}
      onChange={(event) => setLocale(event.currentTarget.value)}
      aria-label={t(msg("App language"))}
    >
      <For each={availableLocales()}>
        {(code) => <option value={code}>{endonym(code)}</option>}
      </For>
    </select>
  )
}

const PreferencesTabContent: Component = () => {
  const t = useT()
  const appearance = useAppearance()
  const enterKey = useEnterKeyBehavior()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const current = () => appearance.appearance()

  return (
    <div class="v2-interface-settings mx-auto w-full max-w-5xl p-4 md:p-6">
      <div class="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-6">
        <Show
          when={isDesktop()}
          fallback={
            <details class="v2-interface-preview-details order-first">
              <summary>
                <span>
                  <T>Preview changes</T>
                </span>
                <small>
                  <T>Expand</T>
                </small>
              </summary>
              <PreviewPanel onReset={() => appearance.resetAppearance()} />
            </details>
          }
        >
          <aside class="v2-interface-preview-column relative z-0 order-last min-w-0 max-w-full lg:sticky lg:top-4 lg:z-20">
            <PreviewPanel onReset={() => appearance.resetAppearance()} />
          </aside>
        </Show>

        <div class="v2-interface-settings-list flex min-w-0 max-w-full flex-col gap-5">
          <SettingsGroup title={t(msg("Language"))}>
            <SettingsSection
              title={t(msg("App language"))}
              description={t(
                msg("Choose the language Ditto's interface is displayed in.")
              )}
              icon={Languages}
            >
              <LanguagePicker />
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title={t(msg("Color & theme"))}>
            <SettingsSection
              title={t(msg("Theme"))}
              description={t(
                msg(
                  "Pick a complete color scheme. System follows your device's light/dark setting."
                )
              )}
              icon={Palette}
            >
              <div class="flex flex-col gap-3">
                <ThemeGrid
                  value={current().theme}
                  onChange={(theme) => appearance.setAppearance({ theme })}
                />
                <Show when={current().theme === "custom"}>
                  <CustomPaletteEditor
                    palette={current().customPalette}
                    onChange={(key, value) =>
                      appearance.setAppearance({
                        customPalette: {
                          ...(current().customPalette ?? {}),
                          [key]: value,
                        },
                      })
                    }
                  />
                </Show>
              </div>
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title={t(msg("Typography"))}>
            <SettingsSection
              title={t(msg("Global font size"))}
              description={t(
                msg("Scales the entire interface, including conversations.")
              )}
              icon={Type}
            >
              <SegmentedChoices
                value={current().fontSize}
                choices={fontSizeChoices}
                onChange={(fontSize) => appearance.setAppearance({ fontSize })}
                ariaLabel={t(msg("Global font size"))}
              />
            </SettingsSection>

            <SettingsSection
              title={t(msg("Text spacing"))}
              description={t(
                msg("Line height and letter spacing for comfortable reading.")
              )}
              icon={Type}
            >
              <SegmentedChoices
                value={current().textSpacing}
                choices={textSpacingChoices}
                onChange={(textSpacing) =>
                  appearance.setAppearance({ textSpacing })
                }
                ariaLabel={t(msg("Text spacing"))}
              />
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title={t(msg("Layout"))}>
            <SettingsSection
              title={t(msg("Density"))}
              description={t(
                msg(
                  "Compact tightens spacing across the whole app to fit more on screen."
                )
              )}
              icon={Square}
            >
              <SegmentedChoices
                value={current().density}
                choices={densityChoices}
                onChange={(density) => appearance.setAppearance({ density })}
                ariaLabel={t(msg("Density"))}
              />
            </SettingsSection>

            <SettingsSection
              title={t(msg("Corner radius"))}
              description={t(
                msg("Set how rounded buttons, cards, and inputs appear.")
              )}
              icon={Square}
            >
              <SegmentedChoices
                value={current().radius}
                choices={radiusChoices}
                onChange={(radius) => appearance.setAppearance({ radius })}
                ariaLabel={t(msg("Corner radius"))}
              />
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title={t(msg("Behavior"))}>
            <SettingsSection
              title={t(msg("Enter key behavior"))}
              description={t(
                msg(
                  "Pick the composer behavior that matches your keyboard habits."
                )
              )}
              icon={Keyboard}
            >
              <SegmentedChoices
                value={enterKey.enterKeyBehavior()}
                choices={enterKeyChoices}
                onChange={enterKey.setEnterKeyBehavior}
                disabled={enterKey.isPending}
                ariaLabel={t(msg("Enter key behavior"))}
              />
            </SettingsSection>
          </SettingsGroup>
        </div>
      </div>
    </div>
  )
}

export default PreferencesTabContent
