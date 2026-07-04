import {
  Contrast,
  Keyboard,
  Palette,
  RotateCcw,
  Square,
  Sun,
  Type,
} from "lucide-solid"
import { Component, For, JSX, Show } from "solid-js"
import { EnterKeyBehavior } from "@/api/getUser"
import { useAppearance } from "@/components/appearance-provider"
import { Button } from "@/components/ui/button"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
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
    <section class="space-y-1">
      <h2 class="px-0.5 text-[11px] font-semibold uppercase leading-none text-muted-foreground">
        {props.title}
      </h2>
      <div class="divide-y divide-border/70 border-y bg-background/35">
        {props.children}
      </div>
    </section>
  )
}

// One setting row: compact label column + control. Avoid nested cards so settings
// read like a dense control surface instead of a presentation page.
function SettingsSection(props: {
  title: string
  description: string
  icon: Component<{ class?: string }>
  children: JSX.Element
}) {
  const Icon = props.icon
  return (
    <div class="grid gap-2 px-1 py-2.5 md:grid-cols-[minmax(132px,0.42fr)_minmax(0,1fr)] md:items-start md:gap-3">
      <div class="flex min-w-0 items-start gap-2">
        <Icon class="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <div class="min-w-0">
          <h3 class="text-[13px] font-semibold leading-tight text-foreground">
            {props.title}
          </h3>
          <p class="mt-1 text-xs leading-snug text-muted-foreground">
            {props.description}
          </p>
        </div>
      </div>
      <div class="min-w-0">{props.children}</div>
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
      class="grid gap-1 rounded-md border bg-background/45 p-0.5 sm:grid-cols-[repeat(var(--choice-count),minmax(0,1fr))]"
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
                "flex min-h-8 items-center justify-center gap-1.5 rounded-[calc(var(--radius-sm)-1px)] px-2 py-1 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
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
      class="grid grid-cols-2 gap-1.5 sm:grid-cols-3"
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
                "flex min-w-0 items-center gap-2 rounded-md border p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected()
                  ? "border-primary ring-1 ring-primary"
                  : "border-border hover:border-border-strong"
              )}
              onClick={() => props.onChange(choice.value)}
            >
              <span
                class="flex h-7 w-12 shrink-0 items-center justify-center rounded-[calc(var(--radius-sm)-1px)] border border-black/10 text-sm font-semibold"
                style={{ background: choice.surface, color: choice.ink }}
                aria-hidden="true"
              >
                <span
                  class="h-2 w-2 rounded-full"
                  style={{ background: dotColor(choice) }}
                />
              </span>
              <span class="min-w-0 truncate text-xs font-medium text-foreground">
                {choice.label}
              </span>
            </button>
          )
        }}
      </For>
    </div>
  )
}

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

function AccentPicker(props: {
  hue: number | null
  onChange: (hue: number | null) => void
}) {
  return (
    <div class="flex flex-col gap-3">
      <div
        class="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label="Accent color"
      >
        <For each={accentPresets}>
          {(preset) => {
            const isSelected = () => props.hue === preset.hue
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
                  background:
                    preset.hue === null
                      ? "var(--primary)"
                      : `oklch(62% 0.15 ${preset.hue})`,
                }}
                onClick={() => props.onChange(preset.hue)}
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
          value={props.hue ?? 75}
          aria-label="Accent hue"
          class="h-2 w-full cursor-pointer appearance-none rounded-full"
          style={{
            background:
              "linear-gradient(to right, oklch(62% 0.15 0), oklch(62% 0.15 60), oklch(62% 0.15 120), oklch(62% 0.15 180), oklch(62% 0.15 240), oklch(62% 0.15 300), oklch(62% 0.15 360))",
          }}
          onInput={(e) => props.onChange(Number(e.currentTarget.value))}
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
  { key: "--primary", label: "Primary", fallback: "#925e18" },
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
    <div class="rounded-md border bg-background/70 p-2.5">
      <div class="flex flex-col gap-2.5">
        <div class="chat-text-user self-end max-w-[80%] rounded-md bg-secondary px-2.5 py-1.5 text-base text-secondary-foreground">
          How does this look? This is your message.
        </div>
        <div class="chat-text-agent self-start max-w-[80%] rounded-md bg-card px-2.5 py-1.5 text-base text-card-foreground">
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
    <div class="flex flex-col gap-1.5">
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

export type ColorThemeSettingsTarget = "all" | "theme" | "accent"

export const ColorThemeSettingsGroup: Component<{
  target?: ColorThemeSettingsTarget
}> = (props) => {
  const appearance = useAppearance()
  const current = () => appearance.appearance()
  const target = () => props.target ?? "all"
  const groupTitle = () => {
    if (target() === "theme") return "Theme"
    if (target() === "accent") return "Accent color"
    return "Color & theme"
  }

  return (
    <SettingsGroup title={groupTitle()}>
      <Show when={target() !== "accent"}>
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
      </Show>

      <Show when={target() !== "theme"}>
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
      </Show>
    </SettingsGroup>
  )
}

type PreferencesSettingsTarget =
  | "all"
  | "theme"
  | "accent"
  | "custom-palette"
  | "interface-font"
  | "chat-fonts"
  | "user-chat-font"
  | "agent-chat-font"
  | "font-size"
  | "text-spacing"
  | "density"
  | "radius"
  | "enter-key"

const preferenceTargetFromSettingsTarget = (
  target: string | undefined
): PreferencesSettingsTarget => {
  const normalized = target?.trim().toLowerCase().replace(/_/g, "-") ?? ""
  if (
    !normalized ||
    normalized === "preferences" ||
    normalized === "personalization"
  )
    return "all"

  const parts = normalized.split(".").filter(Boolean)
  const section =
    parts[0] === "preferences" ? parts.slice(1).join(".") : normalized

  if (!section || section === "personalization") return "all"
  if (section.includes("custom") || section.includes("palette")) {
    return "custom-palette"
  }
  if (section.includes("accent") || section.includes("color")) return "accent"
  if (section.includes("theme") || section.includes("appearance"))
    return "theme"
  if (section.includes("interface-font") || section === "font-family") {
    return "interface-font"
  }
  if (section.includes("user") && section.includes("font")) {
    return "user-chat-font"
  }
  if (
    (section.includes("ditto") ||
      section.includes("assistant") ||
      section.includes("agent")) &&
    section.includes("font")
  ) {
    return "agent-chat-font"
  }
  if (section.includes("chat") && section.includes("font")) return "chat-fonts"
  if (section.includes("font-size") || section === "size") return "font-size"
  if (
    section.includes("text-spacing") ||
    section.includes("line-height") ||
    section === "spacing"
  ) {
    return "text-spacing"
  }
  if (section.includes("density") || section.includes("compact"))
    return "density"
  if (section.includes("radius") || section.includes("corner")) return "radius"
  if (
    section.includes("enter") ||
    section.includes("keyboard") ||
    section.includes("return-key")
  ) {
    return "enter-key"
  }
  return "all"
}

const InterfaceFontSection: Component = () => {
  const appearance = useAppearance()
  const current = () => appearance.appearance()

  return (
    <SettingsSection
      title="Interface font"
      description="The typeface used across the app, menus, and settings."
      icon={Type}
    >
      <SegmentedChoices
        value={current().fontFamily}
        choices={fontFamilyChoices}
        onChange={(fontFamily) => appearance.setAppearance({ fontFamily })}
        ariaLabel="Interface font"
      />
    </SettingsSection>
  )
}

const ChatFontsSection: Component<{
  target?: "all" | "user" | "agent"
}> = (props) => {
  const appearance = useAppearance()
  const current = () => appearance.appearance()
  const target = () => props.target ?? "all"

  return (
    <SettingsSection
      title={
        target() === "user"
          ? "Your message font"
          : target() === "agent"
            ? "Ditto font"
            : "Chat fonts"
      }
      description="Give your messages and Ditto's replies distinct typefaces."
      icon={Type}
    >
      <div class="flex flex-col gap-4">
        <Show when={target() !== "agent"}>
          <ChatFontControls
            label="Your messages"
            value={current().userChat}
            onChange={(userChat) => appearance.setAppearance({ userChat })}
          />
        </Show>
        <Show when={target() !== "user"}>
          <ChatFontControls
            label="Ditto"
            value={current().agentChat}
            onChange={(agentChat) => appearance.setAppearance({ agentChat })}
          />
        </Show>
      </div>
    </SettingsSection>
  )
}

const FontSizeSection: Component = () => {
  const appearance = useAppearance()
  const current = () => appearance.appearance()

  return (
    <SettingsSection
      title="Global font size"
      description="Scales the entire interface — conversations included."
      icon={Type}
    >
      <SegmentedChoices
        value={current().fontSize}
        choices={fontSizeChoices}
        onChange={(fontSize) => appearance.setAppearance({ fontSize })}
        ariaLabel="Global font size"
      />
    </SettingsSection>
  )
}

const TextSpacingSection: Component = () => {
  const appearance = useAppearance()
  const current = () => appearance.appearance()

  return (
    <SettingsSection
      title="Text spacing"
      description="Line height and letter spacing for comfortable reading."
      icon={Type}
    >
      <SegmentedChoices
        value={current().textSpacing}
        choices={textSpacingChoices}
        onChange={(textSpacing) => appearance.setAppearance({ textSpacing })}
        ariaLabel="Text spacing"
      />
    </SettingsSection>
  )
}

const DensitySection: Component = () => {
  const appearance = useAppearance()
  const current = () => appearance.appearance()

  return (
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
  )
}

const RadiusSection: Component = () => {
  const appearance = useAppearance()
  const current = () => appearance.appearance()

  return (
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
  )
}

const EnterKeySection: Component = () => {
  const enterKey = useEnterKeyBehavior()

  return (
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
  )
}

export const PreferencesInlineContent: Component<{ target?: string }> = (
  props
) => {
  const appearance = useAppearance()
  const target = () => preferenceTargetFromSettingsTarget(props.target)

  return (
    <Show when={target() !== "all"} fallback={<PreferencesTabContent />}>
      <div class="settings-preferences-inline flex flex-col gap-3">
        <Show when={target() === "theme"}>
          <ColorThemeSettingsGroup target="theme" />
        </Show>
        <Show when={target() === "accent"}>
          <ColorThemeSettingsGroup target="accent" />
        </Show>
        <Show when={target() === "custom-palette"}>
          <SettingsGroup title="Custom palette">
            <SettingsSection
              title="Custom palette"
              description="Tune the surface, text, and accent colors for your custom theme."
              icon={Palette}
            >
              <CustomPaletteEditor
                palette={appearance.appearance().customPalette}
                onChange={(key, value) =>
                  appearance.setAppearance({
                    customPalette: {
                      ...(appearance.appearance().customPalette ?? {}),
                      [key]: value,
                    },
                    theme: "custom",
                  })
                }
              />
            </SettingsSection>
          </SettingsGroup>
        </Show>
        <Show when={target() === "interface-font"}>
          <SettingsGroup title="Typography">
            <InterfaceFontSection />
          </SettingsGroup>
        </Show>
        <Show when={target() === "chat-fonts"}>
          <SettingsGroup title="Typography">
            <ChatFontsSection />
          </SettingsGroup>
        </Show>
        <Show when={target() === "user-chat-font"}>
          <SettingsGroup title="Typography">
            <ChatFontsSection target="user" />
          </SettingsGroup>
        </Show>
        <Show when={target() === "agent-chat-font"}>
          <SettingsGroup title="Typography">
            <ChatFontsSection target="agent" />
          </SettingsGroup>
        </Show>
        <Show when={target() === "font-size"}>
          <SettingsGroup title="Typography">
            <FontSizeSection />
          </SettingsGroup>
        </Show>
        <Show when={target() === "text-spacing"}>
          <SettingsGroup title="Typography">
            <TextSpacingSection />
          </SettingsGroup>
        </Show>
        <Show when={target() === "density"}>
          <SettingsGroup title="Layout">
            <DensitySection />
          </SettingsGroup>
        </Show>
        <Show when={target() === "radius"}>
          <SettingsGroup title="Layout">
            <RadiusSection />
          </SettingsGroup>
        </Show>
        <Show when={target() === "enter-key"}>
          <SettingsGroup title="Behavior">
            <EnterKeySection />
          </SettingsGroup>
        </Show>
      </div>
    </Show>
  )
}

const PreferencesTabContent: Component = () => {
  const appearance = useAppearance()

  return (
    <div class="settings-preferences-root mx-auto w-full max-w-5xl p-2 md:p-3">
      <div class="settings-preferences-layout grid gap-3 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start">
        {/* Live preview — pinned so it stays visible while any control changes.
            On mobile it sticks to the top; on lg it's a sticky right rail. */}
        <aside class="settings-preferences-preview sticky top-0 z-20 order-first lg:order-last lg:top-3">
          <div class="rounded-md border bg-card/70 p-2.5 shadow-sm">
            <div class="mb-2 flex items-center gap-2">
              <Sun class="h-4 w-4 text-muted-foreground" />
              <h2 class="text-sm font-semibold text-foreground">
                Live preview
              </h2>
            </div>
            <LivePreview />
            <Button
              variant="outline"
              size="sm"
              class="mt-2 w-full"
              onClick={() => appearance.resetAppearance()}
            >
              <RotateCcw class="mr-2 h-4 w-4" />
              Reset to defaults
            </Button>
          </div>
        </aside>

        <div class="flex flex-col gap-3">
          <ColorThemeSettingsGroup />

          <SettingsGroup title="Typography">
            <InterfaceFontSection />
            <ChatFontsSection />
            <FontSizeSection />
            <TextSpacingSection />
          </SettingsGroup>

          <SettingsGroup title="Layout">
            <DensitySection />
            <RadiusSection />
          </SettingsGroup>

          <SettingsGroup title="Behavior">
            <EnterKeySection />
          </SettingsGroup>
        </div>
      </div>
    </div>
  )
}

export default PreferencesTabContent
