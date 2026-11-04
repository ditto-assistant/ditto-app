/**
 * Appearance model — the single source of truth for all user-facing theme and
 * styling preferences. Everything maps to CSS variables / attributes on the
 * <html> element; the design system's token cascade in `variables.css` does the
 * rest.
 *
 * `theme` is one merged axis ("which complete color scheme is active") covering
 * the light/dark/system trio plus named presets. The retained `accent` field is
 * read-only compatibility data; kit palettes supply the complete role pairs.
 *
 * NOTE: the pre-hydration bootstrap in `index.html` mirrors the core of
 * `applyAppearance` (class, data-theme, data-density, --radius, --accent-hue,
 * --font-ui) to avoid a flash of default styling. Keep the two in sync.
 */

export const APPEARANCE_THEME_VALUES = [
  "system",
  "light",
  "dark",
  "carbon-light",
  "carbon-dark",
  "parchment-light",
  "parchment-dark",
  "signal-light",
  "signal-dark",
  "vermilion-light",
  "vermilion-dark",
  "tide-light",
  "tide-dark",
  "sepia",
  "high-contrast",
  "midnight",
  "custom",
] as const

export type Theme = (typeof APPEARANCE_THEME_VALUES)[number]
export type BrandPalette =
  | "carbon"
  | "parchment"
  | "signal"
  | "vermilion"
  | "tide"

export function brandPaletteFor(theme: Theme): BrandPalette {
  const palette = theme.split("-")[0]
  return ["carbon", "parchment", "signal", "vermilion", "tide"].includes(
    palette
  )
    ? (palette as BrandPalette)
    : "carbon"
}

export type FontFamily = "system" | "serif" | "mono"
/** Global UI font scale (root font-size); chat scales proportionally with it. */
export type FontSize = "small" | "medium" | "large"
/** Reading comfort — line-height + subtle letter-spacing, applied app-wide. */
export type TextSpacing = "tight" | "normal" | "relaxed"
export type FontStyle = "normal" | "italic"
export type Density = "compact" | "comfortable"
export type Radius = "sharp" | "default" | "rounded"

export interface Accent {
  /** oklch hue angle, 0–360. */
  hue: number
}

/** Per-role chat typography (user bubbles vs agent messages). */
export interface ChatFont {
  family: FontFamily
  style: FontStyle
}

export interface Appearance {
  theme: Theme
  accent: Accent | null
  /** Font for the rest of the UI (chrome, settings, sidebar). */
  fontFamily: FontFamily
  /**
   * Global font size preset. Retained so stored appearances keep parsing and
   * the segmented control has labelled stops; `textScale` is what gets applied.
   */
  fontSize: FontSize
  /**
   * Continuous text scale (see TEXT_SCALE_MIN/MAX) applied to the root
   * font-size. Set by the segmented presets, the Settings slider, and the
   * pinch gesture, which all write the same value.
   */
  textScale: number
  textSpacing: TextSpacing
  density: Density
  radius: Radius
  /** Typography for user chat bubbles. */
  userChat: ChatFont
  /** Typography for agent chat messages. */
  agentChat: ChatFont
  /**
   * Allowlisted token overrides (hex, or a CSS colour function from older saved
   * palettes), only honored when theme === "custom". See sanitizePalette.
   */
  customPalette: Record<string, string> | null
}

/**
 * A partial appearance update. Top-level fields are optional, and the per-role
 * chat-font sub-objects may themselves be partial (e.g. change only the family).
 * `setAppearance` merges this over the current appearance and re-normalizes.
 */
export type AppearancePatch = Partial<
  Omit<Appearance, "userChat" | "agentChat">
> & {
  userChat?: Partial<ChatFont>
  agentChat?: Partial<ChatFont>
}

/** Light/dark base a theme renders against + its optional data-theme palette. */
interface ThemeMeta {
  base: "light" | "dark"
  dataTheme: string | null
  /** PWA/mobile status-bar color for this scheme. */
  metaColor: string
}

export const THEMES: Record<Exclude<Theme, "system">, ThemeMeta> = {
  light: { base: "light", dataTheme: null, metaColor: "#f1f2f4" },
  dark: { base: "dark", dataTheme: null, metaColor: "#08090c" },
  "carbon-light": {
    base: "light",
    dataTheme: "carbon-light",
    metaColor: "#f1f2f4",
  },
  "carbon-dark": {
    base: "dark",
    dataTheme: "carbon-dark",
    metaColor: "#08090c",
  },
  "parchment-light": {
    base: "light",
    dataTheme: "parchment-light",
    metaColor: "#f7eddf",
  },
  "parchment-dark": {
    base: "dark",
    dataTheme: "parchment-dark",
    metaColor: "#170d06",
  },
  "signal-light": {
    base: "light",
    dataTheme: "signal-light",
    metaColor: "#dcf2e3",
  },
  "signal-dark": {
    base: "dark",
    dataTheme: "signal-dark",
    metaColor: "#08090c",
  },
  "vermilion-light": {
    base: "light",
    dataTheme: "vermilion-light",
    metaColor: "#f4edeb",
  },
  "vermilion-dark": {
    base: "dark",
    dataTheme: "vermilion-dark",
    metaColor: "#060f14",
  },
  "tide-light": {
    base: "light",
    dataTheme: "tide-light",
    metaColor: "#e0eef5",
  },
  "tide-dark": { base: "dark", dataTheme: "tide-dark", metaColor: "#00132a" },
  sepia: { base: "light", dataTheme: "sepia", metaColor: "#f0e6d2" },
  "high-contrast": {
    base: "light",
    dataTheme: "high-contrast",
    metaColor: "#ffffff",
  },
  midnight: { base: "dark", dataTheme: "midnight", metaColor: "#101011" },
  custom: { base: "light", dataTheme: "custom", metaColor: "#f7f7f8" },
}

export const FONT_FAMILIES: Record<FontFamily, string> = {
  system:
    "'Ditto Brand Local', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  serif:
    "'Ditto Brand Local', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  mono: "'Ditto Brand Local', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
}

/**
 * Global font size maps to the root <html> font-size as a percentage of the
 * browser default. Because the UI is rem-based (Tailwind) and chat font sizes
 * are rem too, this one knob scales the entire app — conversations included —
 * while honoring the user's own browser font-size preference. `medium` is 100%
 * (no change), so the default appearance is layout-neutral.
 */
export const FONT_SIZE_SCALE: Record<FontSize, string> = {
  small: "90%",
  medium: "100%",
  large: "115%",
}

/**
 * The same three presets as multipliers, which is what the app actually
 * applies. `textScale` below is the continuous value; these are the labelled
 * stops the segmented control offers on top of it.
 *
 * These sit on the slider's TEXT_SCALE_STEP grid, which the older percentages
 * (93.75% / 112.5%) did not — off-grid presets could never be re-selected by
 * dragging, and the segmented control would drop its selection the moment the
 * slider moved. Aligning them costs an existing small/large reader under 3% of
 * a size change, less than one step of the slider they now share.
 */
export const FONT_SIZE_SCALE_VALUE: Record<FontSize, number> = {
  small: 0.9,
  medium: 1,
  large: 1.15,
}

/**
 * Bounds for the continuous text scale.
 *
 * The ceiling is 2 because WCAG 1.4.4 (Resize Text) asks that text reach 200%
 * without assistive technology. Native browser zoom is disabled app-wide — the
 * pinch gesture drives this value instead — so this range, and the Settings
 * slider that shares it, is the whole of our 1.4.4 story. It has to reach 200%.
 *
 * The floor is 0.85 rather than something smaller because the layout stops
 * being legible below it, and 1.4.4 makes no demand about shrinking.
 */
export const TEXT_SCALE_MIN = 0.85
export const TEXT_SCALE_MAX = 2
/** Slider granularity, and the quantum the pinch gesture settles onto. */
export const TEXT_SCALE_STEP = 0.05

export function clampTextScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, value))
}

/**
 * The named preset a scale corresponds to, or null when the user has landed
 * somewhere between the stops — which pinching makes easy and which the
 * segmented control renders as "no preset selected" rather than lying about it.
 */
export function fontSizePresetFor(scale: number): FontSize | null {
  for (const [name, value] of Object.entries(FONT_SIZE_SCALE_VALUE)) {
    if (Math.abs(scale - value) < 0.001) return name as FontSize
  }
  return null
}

/** Line-height + letter-spacing pairs for the text-spacing axis. */
export const TEXT_SPACING: Record<
  TextSpacing,
  { lineHeight: string; letterSpacing: string }
> = {
  tight: { lineHeight: "1.4", letterSpacing: "-0.02em" },
  normal: { lineHeight: "1.6", letterSpacing: "0em" },
  relaxed: { lineHeight: "1.9", letterSpacing: "0.05em" },
}

export const FONT_STYLES: Record<FontStyle, string> = {
  normal: "normal",
  italic: "italic",
}

export const RADIUS_VALUES: Record<Radius, string> = {
  sharp: "0.25rem",
  default: "0.5rem",
  rounded: "0.875rem",
}

/**
 * Allowlist of CSS variables a custom palette may override. Constrains custom
 * themes to known design tokens so we never inject arbitrary CSS, and lets us
 * deterministically clear stale overrides when switching away from "custom".
 */
export const CUSTOM_PALETTE_KEYS = [
  "--background",
  "--foreground",
  "--card",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--muted",
  "--accent",
  "--border",
] as const

export const DEFAULT_APPEARANCE: Appearance = {
  theme: "system",
  accent: null,
  fontFamily: "system",
  fontSize: "medium",
  textScale: 1,
  textSpacing: "normal",
  density: "comfortable",
  radius: "default",
  userChat: { family: "system", style: "normal" },
  agentChat: { family: "system", style: "normal" },
  customPalette: null,
}

export const APPEARANCE_STORAGE_KEY = "ditto-appearance"
export const APPEARANCE_META_STORAGE_KEY = "ditto-appearance-meta"

export interface AppearanceStorageMeta {
  /** Server write time for the appearance blob currently cached locally. */
  serverUpdatedAt?: string
  /** True when a local appearance change has not been confirmed by the server. */
  pendingLocal?: boolean
}

/** Legacy keys we migrate from on first run. */
const LEGACY_THEME_KEY = "ditto-ui-theme"
const LEGACY_FONT_SIZE_KEY = "fontSizePreference"

const THEME_VALUES = new Set<Theme>(APPEARANCE_THEME_VALUES)

/** Coerce an unknown/partial object into a complete, valid Appearance. */
export function normalizeAppearance(input: unknown): Appearance {
  const a = (input ?? {}) as Partial<Appearance>
  const theme =
    typeof a.theme === "string" && THEME_VALUES.has(a.theme as Theme)
      ? (a.theme as Theme)
      : DEFAULT_APPEARANCE.theme
  const accent =
    a.accent && typeof a.accent.hue === "number"
      ? { hue: clampHue(a.accent.hue) }
      : null
  const fontFamily: FontFamily = "system"
  const fontSize =
    a.fontSize && a.fontSize in FONT_SIZE_SCALE
      ? a.fontSize
      : DEFAULT_APPEARANCE.fontSize
  // An appearance saved before the scale went continuous has no `textScale`.
  // Derive it from the preset it did store so nobody's text jumps on upgrade.
  const textScale =
    typeof a.textScale === "number" && Number.isFinite(a.textScale)
      ? clampTextScale(a.textScale)
      : FONT_SIZE_SCALE_VALUE[fontSize]
  const textSpacing =
    a.textSpacing && a.textSpacing in TEXT_SPACING
      ? a.textSpacing
      : DEFAULT_APPEARANCE.textSpacing
  const density: Density = a.density === "compact" ? "compact" : "comfortable"
  const radius =
    a.radius && a.radius in RADIUS_VALUES ? a.radius : DEFAULT_APPEARANCE.radius
  const userChat = normalizeChatFont(a.userChat, DEFAULT_APPEARANCE.userChat)
  const agentChat = normalizeChatFont(a.agentChat, DEFAULT_APPEARANCE.agentChat)
  const customPalette =
    a.customPalette && typeof a.customPalette === "object"
      ? sanitizePalette(a.customPalette)
      : null
  return {
    theme,
    accent,
    fontFamily,
    fontSize,
    textScale,
    textSpacing,
    density,
    radius,
    userChat,
    agentChat,
    customPalette,
  }
}

function normalizeChatFont(
  _input: Partial<ChatFont> | undefined,
  _fallback: ChatFont
): ChatFont {
  return { family: "system", style: "normal" }
}

export function clampHue(hue: number): number {
  if (!Number.isFinite(hue)) return 0
  return ((hue % 360) + 360) % 360
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const COLOR_FUNCTION =
  /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([-+0-9a-z.%\s,/]*\)$/i

/**
 * Normalize one custom-palette value, or return null when it is not a colour.
 *
 * Every palette token feeds `background`/`color` declarations app-wide, so an
 * empty or malformed value (one that is not a colour) does not fall back by
 * itself: it makes those declarations invalid and the UI paints transparent,
 * which reads as a blank white screen (ditto-app#3001). Hex is lowercased and
 * `#rgb` expanded, because `<input type="color">` only displays `#rrggbb`.
 * Colour functions (older saved oklch palettes) are kept when the engine
 * accepts them.
 */
export function normalizePaletteColor(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (HEX_COLOR.test(trimmed)) {
    const hex = trimmed.slice(1).toLowerCase()
    return hex.length === 3
      ? `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
      : `#${hex}`
  }
  if (!COLOR_FUNCTION.test(trimmed)) return null
  if (typeof CSS !== "undefined" && typeof CSS.supports === "function") {
    return CSS.supports("color", trimmed) ? trimmed : null
  }
  return trimmed
}

/** The `#rrggbb` form a colour picker can show, or null for other values. */
export function paletteHexValue(value: unknown): string | null {
  const color = normalizePaletteColor(value)
  return color && color.startsWith("#") ? color : null
}

export function sanitizePalette(
  palette: Record<string, unknown>
): Record<string, string> | null {
  const out: Record<string, string> = {}
  for (const key of CUSTOM_PALETTE_KEYS) {
    const value = normalizePaletteColor(palette[key])
    if (value) out[key] = value
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Resolve the concrete light/dark scheme a theme renders against. */
export function resolveBase(
  theme: Theme,
  prefersDark: boolean
): "light" | "dark" {
  if (theme === "system") return prefersDark ? "dark" : "light"
  return THEMES[theme].base
}

export function appearanceMetaColor(
  appearance: Appearance,
  prefersDark: boolean
): string {
  const base = resolveBase(appearance.theme, prefersDark)
  if (appearance.theme === "system") {
    return THEMES[base].metaColor
  }
  if (appearance.theme === "custom") {
    return (
      normalizePaletteColor(appearance.customPalette?.["--background"]) ??
      THEMES.custom.metaColor
    )
  }
  return THEMES[appearance.theme].metaColor
}

/** Manifest twin for a base scheme (see darkManifestPlugin in vite.config.ts). */
export function manifestHrefFor(base: "light" | "dark"): string {
  return base === "dark"
    ? "/manifest-dark.webmanifest"
    : "/manifest.webmanifest"
}

/**
 * Apply an appearance to a root element (normally document.documentElement).
 * Pure with respect to its inputs — the single source of truth for DOM mutation.
 */
export function applyAppearance(
  root: HTMLElement,
  appearance: Appearance,
  prefersDark: boolean
): void {
  const base = resolveBase(appearance.theme, prefersDark)

  // Light/dark class (drives the `.dark` token block + dark: variant)
  root.classList.remove("light", "dark")
  root.classList.add(base)

  // Named palette block for supported accessibility or custom modes.
  const dataTheme =
    appearance.theme === "system" ? null : THEMES[appearance.theme].dataTheme
  if (dataTheme) root.setAttribute("data-theme", dataTheme)
  else root.removeAttribute("data-theme")

  root.setAttribute("data-ditto-theme", brandPaletteFor(appearance.theme))
  root.setAttribute("data-ditto-mode", base)

  // Clear any hue left by a retired saved appearance.
  root.style.removeProperty("--accent-hue")

  // Global font size — scale the root font-size so every rem-based surface
  // (UI chrome + chat) grows together. `medium` resolves to 100% (no change).
  root.style.fontSize = `${(appearance.textScale * 100).toFixed(4)}%`

  // UI and chat roles share the bundled Ditto body face. Older stored family
  // values remain parseable but resolve to the same V2 typography.
  root.style.setProperty("--font-ui", FONT_FAMILIES[appearance.fontFamily])
  root.style.setProperty(
    "--font-user",
    FONT_FAMILIES[appearance.userChat.family]
  )
  root.style.setProperty(
    "--font-user-style",
    FONT_STYLES[appearance.userChat.style]
  )
  root.style.setProperty(
    "--font-agent",
    FONT_FAMILIES[appearance.agentChat.family]
  )
  root.style.setProperty(
    "--font-agent-style",
    FONT_STYLES[appearance.agentChat.style]
  )

  // Text spacing — line-height + letter-spacing, inherited app-wide via body.
  const spacing = TEXT_SPACING[appearance.textSpacing]
  root.style.setProperty("--line-height-base", spacing.lineHeight)
  root.style.setProperty("--letter-spacing-base", spacing.letterSpacing)

  // Density + radius
  root.setAttribute("data-density", appearance.density)
  root.style.setProperty("--radius", RADIUS_VALUES[appearance.radius])

  // Keep the Custom picker preview honest even while another theme is active.
  // These preview-only aliases never feed active UI colors.
  for (const key of ["--background", "--primary"]) {
    const previewKey = `--appearance-preview-custom-${key.slice(2)}`
    root.style.removeProperty(previewKey)
    const value = normalizePaletteColor(appearance.customPalette?.[key])
    if (value) root.style.setProperty(previewKey, value)
  }

  // Custom palette overrides (clear allowlist first, then apply)
  for (const key of CUSTOM_PALETTE_KEYS) {
    root.style.removeProperty(key)
    root.style.removeProperty(`--appearance-custom-${key.slice(2)}`)
  }
  // Re-sanitized here so a caller that skipped normalizeAppearance still cannot
  // write a non-colour (or a non-allowlisted key) onto the root.
  const customPalette =
    appearance.theme === "custom" && appearance.customPalette
      ? sanitizePalette(appearance.customPalette)
      : null
  if (customPalette) {
    for (const [key, value] of Object.entries(customPalette)) {
      root.style.setProperty(key, value)
      root.style.setProperty(`--appearance-custom-${key.slice(2)}`, value)
    }
  }

  // Tell the UA which scheme we render in so form controls, scrollbars and —
  // on Android PWAs — the system bars follow the app theme rather than the OS
  // preference. Without this, an explicit "dark" theme on a light-mode phone
  // (or vice versa) leaves the status bar on the OS scheme.
  root.style.colorScheme = base

  // PWA/mobile status-bar color
  const metaColor = appearanceMetaColor(appearance, prefersDark)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute("content", metaColor)

  // Android bakes the manifest's theme/background colors into the installed
  // WebAPK and paints the status-bar strip with them, ignoring the meta above.
  // Point the manifest link at the twin whose colors match the base scheme so
  // Chrome re-mints the app with the right strip on its next update check.
  const manifestLink = document.querySelector('link[rel="manifest"]')
  if (manifestLink) manifestLink.setAttribute("href", manifestHrefFor(base))
}

/**
 * Read the stored appearance, migrating legacy theme / font-size keys on first
 * run. Returns the default appearance when nothing is stored.
 */
export function readStoredAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY)
    if (raw) return normalizeAppearance(JSON.parse(raw))
  } catch {
    // fall through to legacy migration / defaults
  }

  // Migrate from the old standalone keys, if present.
  const legacyTheme = localStorage.getItem(LEGACY_THEME_KEY)
  const legacyFontSize = localStorage.getItem(LEGACY_FONT_SIZE_KEY)
  if (legacyTheme || legacyFontSize) {
    const migrated = normalizeAppearance({
      ...DEFAULT_APPEARANCE,
      theme: (legacyTheme as Theme) ?? DEFAULT_APPEARANCE.theme,
      fontSize: (legacyFontSize as FontSize) ?? DEFAULT_APPEARANCE.fontSize,
    })
    writeStoredAppearance(migrated)
    return migrated
  }

  return DEFAULT_APPEARANCE
}

export function writeStoredAppearance(appearance: Appearance): void {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance))
  } catch {
    // ignore quota / privacy-mode errors
  }
}

export function readStoredAppearanceMeta(): AppearanceStorageMeta {
  try {
    const raw = localStorage.getItem(APPEARANCE_META_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Partial<AppearanceStorageMeta>
    return {
      serverUpdatedAt:
        typeof parsed.serverUpdatedAt === "string"
          ? parsed.serverUpdatedAt
          : undefined,
      pendingLocal: parsed.pendingLocal === true,
    }
  } catch {
    return {}
  }
}

export function writeStoredAppearanceMeta(meta: AppearanceStorageMeta): void {
  try {
    localStorage.setItem(APPEARANCE_META_STORAGE_KEY, JSON.stringify(meta))
  } catch {
    // ignore quota / privacy-mode errors
  }
}
