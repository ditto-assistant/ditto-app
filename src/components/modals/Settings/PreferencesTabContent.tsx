import {
  Contrast,
  Keyboard,
  Languages,
  Palette,
  RotateCcw,
  Square,
  Sun,
  Type,
} from "lucide-solid"
import { Component, createEffect, createSignal, For, JSX, Show } from "solid-js"
import { EnterKeyBehavior } from "@/api/getUser"
import { useAppearance } from "@/components/appearance-provider"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useAppLocale } from "@/i18n"
import {
  ChatFont,
  CUSTOM_PALETTE_KEYS,
  Density,
  FontFamily,
  FontSize,
  FontStyle,
  Radius,
  TextSpacing,
  Theme,
} from "@/lib/appearance"
import { cn } from "@/lib/utils"

interface Choice<T extends string> {
  value: T
  label: string
  description?: string
  icon?: Component<{ class?: string }>
}

// A titled card grouping related settings (e.g. Typography, Layout).
function SettingsGroup(props: { title: string; children: JSX.Element }) {
  return (
    <section>
      <h2 class="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {props.title}
      </h2>
      <Card class="overflow-hidden rounded-lg border bg-card/80 py-0 shadow-sm">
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
    <div class="border-b px-4 py-4 last:border-b-0">
      <div class="flex items-start gap-3">
        <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon class="h-4 w-4" />
        </span>
        <div class="min-w-0 flex-1">
          <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
          <p class="mt-0.5 text-sm text-muted-foreground">
            {props.description}
          </p>
          <div class="mt-3">{props.children}</div>
        </div>
      </div>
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
  return (
    <div
      class="grid gap-1 rounded-lg border bg-background/60 p-1 sm:grid-cols-[repeat(var(--choice-count),minmax(0,1fr))]"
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
                "flex min-h-10 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                isSelected()
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
              onClick={() => props.onChange(choice.value)}
              title={choice.description}
            >
              {Icon && <Icon class="h-4 w-4" />}
              <span>{choice.label}</span>
            </button>
          )
        }}
      </For>
    </div>
  )
}

// A theme swatch shows a mini preview of the scheme's surface + accent.
interface ThemeChoice {
  value: Theme
  label: string
  surface: string
  ink: string
  accent: string
}

const themeChoices: ThemeChoice[] = [
  {
    value: "system",
    label: "System",
    surface: "linear-gradient(135deg, #f7f2e6 50%, #1d2233 50%)",
    ink: "#925e18",
    accent: "#925e18",
  },
  {
    value: "light",
    label: "Light",
    surface: "#f7f2e6",
    ink: "#2a2118",
    accent: "#925e18",
  },
  {
    value: "dark",
    label: "Dark",
    surface: "#1d2233",
    ink: "#f2ecde",
    accent: "#d19e37",
  },
  {
    value: "sepia",
    label: "Sepia",
    surface: "#f1e7d0",
    ink: "#3a2e1e",
    accent: "#9a6a1c",
  },
  {
    value: "high-contrast",
    label: "Contrast",
    surface: "#ffffff",
    ink: "#000000",
    accent: "#000000",
  },
  {
    value: "midnight",
    label: "Midnight",
    surface: "#0b0f1a",
    ink: "#dbe2f0",
    accent: "#d19e37",
  },
  {
    value: "custom",
    label: "Custom",
    surface: "#e8dcc0",
    ink: "#2a2118",
    accent: "#925e18",
  },
]

function ThemeGrid(props: {
  value: Theme
  accentHue: number | null
  onChange: (value: Theme) => void
}) {
  // The dot previews the active accent (matching the accent picker's swatches),
  // so it tracks the chosen hue; falls back to each theme's native brass when
  // the accent is left on "Default".
  const dotColor = (choice: ThemeChoice) =>
    props.accentHue == null
      ? choice.accent
      : `oklch(62% 0.15 ${props.accentHue})`
  return (
    <div
      class="grid grid-cols-3 gap-2 sm:grid-cols-4"
      role="radiogroup"
      aria-label="Theme"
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
                "flex flex-col items-center gap-1.5 rounded-lg border p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected()
                  ? "border-primary ring-1 ring-primary"
                  : "border-border hover:border-border-strong"
              )}
              onClick={() => props.onChange(choice.value)}
            >
              <span
                class="flex h-9 w-full items-center justify-center rounded-md border border-black/10 text-sm font-semibold"
                style={{ background: choice.surface, color: choice.ink }}
                aria-hidden="true"
              >
                <span
                  class="h-2.5 w-2.5 rounded-full"
                  style={{ background: dotColor(choice) }}
                />
              </span>
              <span class="text-xs font-medium text-foreground">
                {choice.label}
              </span>
            </button>
          )
        }}
      </For>
    </div>
  )
}

const DEFAULT_ACCENT_HUE = 75

// Curated accent hues (oklch hue angles). `null` = the theme's default brass.
const accentPresets: { label: string; hue: number | null }[] = [
  { label: "Default", hue: null },
  { label: "Amber", hue: 60 },
  { label: "Crimson", hue: 25 },
  { label: "Rose", hue: 350 },
  { label: "Violet", hue: 300 },
  { label: "Indigo", hue: 270 },
  { label: "Blue", hue: 240 },
  { label: "Teal", hue: 195 },
  { label: "Green", hue: 150 },
]

function accentSwatchBackground(hue: number | null): string {
  return `oklch(62% 0.15 ${hue ?? DEFAULT_ACCENT_HUE})`
}

function isPresetAccentHue(hue: number | null): boolean {
  return accentPresets.some((preset) => preset.hue === hue)
}

type AccentPresetSelection = number | null | undefined

function accentPresetSelectionForHue(
  hue: number | null
): AccentPresetSelection {
  return isPresetAccentHue(hue) ? hue : undefined
}

function AccentPicker(props: {
  hue: number | null
  onChange: (hue: number | null) => void
}) {
  const [selectedPresetHue, setSelectedPresetHue] =
    createSignal<AccentPresetSelection>(accentPresetSelectionForHue(props.hue))
  const [hasUserChangedAccent, setHasUserChangedAccent] = createSignal(false)

  createEffect(() => {
    if (hasUserChangedAccent()) return
    setSelectedPresetHue(accentPresetSelectionForHue(props.hue))
  })

  return (
    <div class="flex flex-col gap-3">
      <div
        class="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label="Accent color"
      >
        <For each={accentPresets}>
          {(preset) => {
            const isSelected = () => selectedPresetHue() === preset.hue
            return (
              <button
                type="button"
                role="radio"
                aria-checked={isSelected()}
                aria-label={preset.label}
                title={preset.label}
                class={cn(
                  "h-8 w-8 rounded-full border transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected()
                    ? "border-foreground ring-2 ring-foreground/40 scale-110"
                    : "border-black/10 hover:scale-105"
                )}
                style={{
                  background: accentSwatchBackground(preset.hue),
                }}
                onClick={() => {
                  setHasUserChangedAccent(true)
                  setSelectedPresetHue(preset.hue)
                  props.onChange(preset.hue)
                }}
              />
            )
          }}
        </For>
      </div>
      <label class="flex items-center gap-3 text-xs text-muted-foreground">
        <span class="shrink-0">Fine-tune</span>
        <input
          type="range"
          min="0"
          max="360"
          step="1"
          value={props.hue ?? DEFAULT_ACCENT_HUE}
          aria-label="Accent hue"
          class="h-2 w-full cursor-pointer appearance-none rounded-full"
          style={{
            background:
              "linear-gradient(to right, oklch(62% 0.15 0), oklch(62% 0.15 60), oklch(62% 0.15 120), oklch(62% 0.15 180), oklch(62% 0.15 240), oklch(62% 0.15 300), oklch(62% 0.15 360))",
          }}
          onInput={(e) => {
            setHasUserChangedAccent(true)
            setSelectedPresetHue(undefined)
            props.onChange(Number(e.currentTarget.value))
          }}
        />
      </label>
    </div>
  )
}

// Hex defaults used to seed the custom-palette color inputs.
const customPaletteFields: {
  key: (typeof CUSTOM_PALETTE_KEYS)[number]
  label: string
  fallback: string
}[] = [
  { key: "--background", label: "Background", fallback: "#f7f2e6" },
  { key: "--foreground", label: "Text", fallback: "#2a2118" },
  { key: "--card", label: "Card", fallback: "#fbf7ec" },
  { key: "--primary", label: "Primary", fallback: "#925e18" },
  { key: "--primary-foreground", label: "Primary text", fallback: "#f7f2e6" },
  { key: "--secondary", label: "Secondary", fallback: "#ece3cf" },
  { key: "--muted", label: "Muted", fallback: "#eae0c9" },
  { key: "--accent", label: "Accent", fallback: "#e8dcc0" },
  { key: "--border", label: "Border", fallback: "#cbb892" },
]

function CustomPaletteEditor(props: {
  palette: Record<string, string> | null
  onChange: (key: string, value: string) => void
}) {
  return (
    <div class="flex flex-wrap gap-3">
      <For each={customPaletteFields}>
        {(field) => (
          <label class="flex flex-col items-center gap-1 text-xs text-muted-foreground">
            <input
              type="color"
              aria-label={field.label}
              value={props.palette?.[field.key] ?? field.fallback}
              class="h-9 w-12 cursor-pointer rounded-md border border-border bg-transparent p-0.5"
              onInput={(e) => props.onChange(field.key, e.currentTarget.value)}
            />
            <span>{field.label}</span>
          </label>
        )}
      </For>
    </div>
  )
}

// Renders sample chrome so users see their choices applied immediately. The
// chat bubbles use the same role classes (chat-text-user / chat-text-agent) and
// font-size var as real messages, so font size, spacing, and per-role fonts all
// show up here exactly as they will in a conversation.
function LivePreview() {
  return (
    <div class="rounded-lg border bg-background p-4">
      <div class="flex flex-col gap-3">
        <div class="chat-text-user self-end max-w-[80%] rounded-lg bg-secondary px-3 py-2 text-base text-secondary-foreground">
          How does this look? This is your message.
        </div>
        <div class="chat-text-agent self-start max-w-[80%] rounded-lg bg-card px-3 py-2 text-base text-card-foreground">
          And this is the assistant. Adjust the controls and watch the size,
          spacing, and fonts update live. Visit a{" "}
          <a
            href="#"
            class="text-link underline"
            onClick={(e) => e.preventDefault()}
          >
            sample link
          </a>
          .
        </div>
        <div class="flex gap-2">
          <Button size="sm">Primary</Button>
          <Button size="sm" variant="outline">
            Secondary
          </Button>
        </div>
      </div>
    </div>
  )
}

const fontFamilyChoices: Choice<FontFamily>[] = [
  { value: "system", label: "System" },
  { value: "serif", label: "Serif" },
  { value: "mono", label: "Mono" },
]

const fontSizeChoices: Choice<FontSize>[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
]

const textSpacingChoices: Choice<TextSpacing>[] = [
  { value: "tight", label: "Tight" },
  { value: "normal", label: "Normal" },
  { value: "relaxed", label: "Relaxed" },
]

const fontStyleChoices: Choice<FontStyle>[] = [
  { value: "normal", label: "Normal" },
  { value: "italic", label: "Italic" },
]

// Two stacked segmented controls (family + style) for one chat role.
function ChatFontControls(props: {
  value: ChatFont
  onChange: (next: ChatFont) => void
  label: string
}) {
  return (
    <div class="flex flex-col gap-2">
      <span class="text-xs font-medium text-muted-foreground">
        {props.label}
      </span>
      <SegmentedChoices
        value={props.value.family}
        choices={fontFamilyChoices}
        onChange={(family) => props.onChange({ ...props.value, family })}
        ariaLabel={`${props.label} font family`}
      />
      <SegmentedChoices
        value={props.value.style}
        choices={fontStyleChoices}
        onChange={(style) => props.onChange({ ...props.value, style })}
        ariaLabel={`${props.label} font style`}
      />
    </div>
  )
}

const densityChoices: Choice<Density>[] = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
]

const radiusChoices: Choice<Radius>[] = [
  { value: "sharp", label: "Sharp" },
  { value: "default", label: "Default" },
  { value: "rounded", label: "Rounded" },
]

const enterKeyChoices: Choice<EnterKeyBehavior>[] = [
  {
    value: "send",
    label: "Enter sends",
    description: "Use Shift+Enter for a new line.",
  },
  {
    value: "newline",
    label: "Enter starts a line",
    description: "Use the send button or keyboard shortcut to submit.",
  },
]

// App-wide display language. Locale codes come from the translation manifest
// (solid-translate.config.json); each option shows the language's own name.
function LanguagePicker() {
  const { locale, setLocale, availableLocales } = useAppLocale()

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
      aria-label="App language"
    >
      <For each={availableLocales()}>
        {(code) => <option value={code}>{endonym(code)}</option>}
      </For>
    </select>
  )
}

const PreferencesTabContent: Component = () => {
  const appearance = useAppearance()
  const enterKey = useEnterKeyBehavior()
  const current = () => appearance.appearance()

  return (
    <div class="mx-auto w-full max-w-5xl p-4 md:p-6">
      <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-6">
        {/* Live preview — pinned so it stays visible while any control changes.
            On mobile it sticks to the top; on lg it's a sticky right rail. */}
        <aside class="sticky top-0 z-20 order-first lg:order-last lg:top-4">
          <div class="rounded-lg border bg-card p-4 shadow-sm">
            <div class="mb-3 flex items-center gap-2">
              <Sun class="h-4 w-4 text-muted-foreground" />
              <h2 class="text-sm font-semibold text-foreground">
                Live preview
              </h2>
            </div>
            <LivePreview />
            <Button
              variant="outline"
              size="sm"
              class="mt-3 w-full"
              onClick={() => appearance.resetAppearance()}
            >
              <RotateCcw class="mr-2 h-4 w-4" />
              Reset to defaults
            </Button>
          </div>
        </aside>

        <div class="flex flex-col gap-5">
          <SettingsGroup title="Language">
            <SettingsSection
              title="App language"
              description="Choose the language Ditto's interface is displayed in."
              icon={Languages}
            >
              <LanguagePicker />
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title="Color & theme">
            <SettingsSection
              title="Theme"
              description="Pick a complete color scheme. System follows your device's light/dark setting."
              icon={Palette}
            >
              <div class="flex flex-col gap-3">
                <ThemeGrid
                  value={current().theme}
                  accentHue={current().accent?.hue ?? null}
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

            <SettingsSection
              title="Accent color"
              description="Recolors primary buttons, links, and focus highlights."
              icon={Contrast}
            >
              <AccentPicker
                hue={current().accent?.hue ?? null}
                onChange={(hue) =>
                  appearance.setAppearance({
                    accent: hue === null ? null : { hue },
                  })
                }
              />
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title="Typography">
            <SettingsSection
              title="Interface font"
              description="The typeface used across the app, menus, and settings."
              icon={Type}
            >
              <SegmentedChoices
                value={current().fontFamily}
                choices={fontFamilyChoices}
                onChange={(fontFamily) =>
                  appearance.setAppearance({ fontFamily })
                }
                ariaLabel="Interface font"
              />
            </SettingsSection>

            <SettingsSection
              title="Chat fonts"
              description="Give your messages and Ditto's replies distinct typefaces."
              icon={Type}
            >
              <div class="flex flex-col gap-4">
                <ChatFontControls
                  label="Your messages"
                  value={current().userChat}
                  onChange={(userChat) =>
                    appearance.setAppearance({ userChat })
                  }
                />
                <ChatFontControls
                  label="Ditto"
                  value={current().agentChat}
                  onChange={(agentChat) =>
                    appearance.setAppearance({ agentChat })
                  }
                />
              </div>
            </SettingsSection>

            <SettingsSection
              title="Global font size"
              description="Scales the entire interface, including conversations."
              icon={Type}
            >
              <SegmentedChoices
                value={current().fontSize}
                choices={fontSizeChoices}
                onChange={(fontSize) => appearance.setAppearance({ fontSize })}
                ariaLabel="Global font size"
              />
            </SettingsSection>

            <SettingsSection
              title="Text spacing"
              description="Line height and letter spacing for comfortable reading."
              icon={Type}
            >
              <SegmentedChoices
                value={current().textSpacing}
                choices={textSpacingChoices}
                onChange={(textSpacing) =>
                  appearance.setAppearance({ textSpacing })
                }
                ariaLabel="Text spacing"
              />
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title="Layout">
            <SettingsSection
              title="Density"
              description="Compact tightens spacing across the whole app to fit more on screen."
              icon={Square}
            >
              <SegmentedChoices
                value={current().density}
                choices={densityChoices}
                onChange={(density) => appearance.setAppearance({ density })}
                ariaLabel="Density"
              />
            </SettingsSection>

            <SettingsSection
              title="Corner radius"
              description="Set how rounded buttons, cards, and inputs appear."
              icon={Square}
            >
              <SegmentedChoices
                value={current().radius}
                choices={radiusChoices}
                onChange={(radius) => appearance.setAppearance({ radius })}
                ariaLabel="Corner radius"
              />
            </SettingsSection>
          </SettingsGroup>

          <SettingsGroup title="Behavior">
            <SettingsSection
              title="Enter key behavior"
              description="Pick the composer behavior that matches your keyboard habits."
              icon={Keyboard}
            >
              <SegmentedChoices
                value={enterKey.enterKeyBehavior()}
                choices={enterKeyChoices}
                onChange={enterKey.setEnterKeyBehavior}
                disabled={enterKey.isPending}
                ariaLabel="Enter key behavior"
              />
            </SettingsSection>
          </SettingsGroup>
        </div>
      </div>
    </div>
  )
}

export default PreferencesTabContent
