/**
 * Appearance model shared by both consoles, mirroring the Ditto app: one
 * theme axis (the five brand-kit palettes) and one mode axis (system, light or
 * dark). Everything resolves to two attributes on <html>, `data-ditto-theme`
 * and `data-ditto-mode`, which scope the exact kit tokens in
 * `packages/ui/src/themes.css`. The preference itself (which may be "system")
 * is mirrored to `data-ditto-mode-preference` so styles can tell an explicit
 * choice from an inherited one.
 *
 * `apps/<app>/public/appearance-boot.js` applies the stored preference before
 * the bundle loads so a themed page never flashes the baked default. Keep the
 * storage key, attribute names and accepted values in sync with that script.
 */

export const CONSOLE_THEMES = ["carbon", "parchment", "signal", "vermilion", "tide"] as const;
export type ConsoleTheme = (typeof CONSOLE_THEMES)[number];

export const CONSOLE_MODE_PREFERENCES = ["system", "light", "dark"] as const;
export type ConsoleModePreference = (typeof CONSOLE_MODE_PREFERENCES)[number];
/** A mode preference resolved against the operating system. */
export type ConsoleMode = "light" | "dark";

/** Which console a preference belongs to; each has its own default theme. */
export type ConsoleSurface = "admin" | "developer";

export type ConsoleAppearance = {
  theme: ConsoleTheme;
  mode: ConsoleModePreference;
};

export type ThemeInfo = {
  label: string;
  /** One line for the picker. */
  description: string;
  /**
   * sRGB approximations of the theme's canvas, for `<meta name="theme-color">`
   * and other places that cannot read OKLCH custom properties.
   */
  canvas: Record<ConsoleMode, string>;
  /** sRGB approximations of the action colour, for swatches outside the cascade. */
  action: Record<ConsoleMode, string>;
};

export const THEME_INFO: Record<ConsoleTheme, ThemeInfo> = {
  carbon: {
    label: "Carbon",
    description: "Neutral ink and paper.",
    canvas: { light: "#f1f2f4", dark: "#08090c" },
    action: { light: "#15161a", dark: "#cfd1d5" },
  },
  parchment: {
    label: "Parchment",
    description: "Warm cream with burnt sienna.",
    canvas: { light: "#f7eddf", dark: "#170d06" },
    action: { light: "#702e19", dark: "#e5c9a7" },
  },
  signal: {
    label: "Signal",
    description: "Mint canvas, forest green action.",
    canvas: { light: "#dcf2e3", dark: "#08090c" },
    action: { light: "#005016", dark: "#83e499" },
  },
  vermilion: {
    label: "Vermilion",
    description: "Warm grey with a vermilion signal.",
    canvas: { light: "#f4edeb", dark: "#060f14" },
    action: { light: "#a52b21", dark: "#ee705b" },
  },
  tide: {
    label: "Tide",
    description: "Navy and cyan, the brand treatment.",
    canvas: { light: "#e0eef5", dark: "#00132a" },
    action: { light: "#002e56", dark: "#3adaf2" },
  },
};

export const MODE_INFO: Record<ConsoleModePreference, { label: string }> = {
  system: { label: "System" },
  light: { label: "Light" },
  dark: { label: "Dark" },
};

/**
 * Each console ships a different kit theme so the two surfaces read as
 * siblings rather than copies. Either can be re-themed from the picker.
 */
export const DEFAULT_APPEARANCE: Record<ConsoleSurface, ConsoleAppearance> = {
  // Admin is the control room: Tide, the kit's navy-and-cyan brand treatment.
  admin: { theme: "tide", mode: "system" },
  // Developer is the workshop: Vermilion keeps the console's warm-grey-and-signal feel.
  developer: { theme: "vermilion", mode: "system" },
};

export function appearanceStorageKey(surface: ConsoleSurface | string) {
  return `ditto:console:${surface}:appearance`;
}

export function isConsoleTheme(value: unknown): value is ConsoleTheme {
  return typeof value === "string" && (CONSOLE_THEMES as readonly string[]).includes(value);
}

export function isConsoleModePreference(value: unknown): value is ConsoleModePreference {
  return (
    typeof value === "string" && (CONSOLE_MODE_PREFERENCES as readonly string[]).includes(value)
  );
}

/** Coerce anything (storage, query strings) into a valid appearance. */
export function normalizeAppearance(
  input: unknown,
  fallback: ConsoleAppearance,
): ConsoleAppearance {
  const candidate = (input ?? {}) as Partial<Record<keyof ConsoleAppearance, unknown>>;
  return {
    theme: isConsoleTheme(candidate.theme) ? candidate.theme : fallback.theme,
    mode: isConsoleModePreference(candidate.mode) ? candidate.mode : fallback.mode,
  };
}

export function readStoredAppearance(surface: ConsoleSurface): ConsoleAppearance {
  const fallback = DEFAULT_APPEARANCE[surface];
  try {
    const raw = localStorage.getItem(appearanceStorageKey(surface));
    if (!raw) return fallback;
    return normalizeAppearance(JSON.parse(raw), fallback);
  } catch {
    return fallback;
  }
}

export function writeStoredAppearance(surface: ConsoleSurface, appearance: ConsoleAppearance) {
  try {
    localStorage.setItem(appearanceStorageKey(surface), JSON.stringify(appearance));
  } catch {
    // Private mode or full storage: the choice still applies for this page.
  }
}

export function clearStoredAppearance(surface: ConsoleSurface) {
  try {
    localStorage.removeItem(appearanceStorageKey(surface));
  } catch {
    // ignore
  }
}

export function resolveMode(preference: ConsoleModePreference, prefersDark: boolean): ConsoleMode {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

export function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : false;
}

/**
 * Write the appearance onto the document so the token cascade picks it up:
 * the two kit attributes, the preference, `color-scheme` for native controls,
 * and the browser chrome colour.
 */
export function applyAppearance(
  root: HTMLElement,
  appearance: ConsoleAppearance,
  prefersDark: boolean = systemPrefersDark(),
): ConsoleMode {
  const mode = resolveMode(appearance.mode, prefersDark);
  root.setAttribute("data-ditto-theme", appearance.theme);
  root.setAttribute("data-ditto-mode", mode);
  root.setAttribute("data-ditto-mode-preference", appearance.mode);
  root.style.colorScheme = mode;
  const meta = root.ownerDocument?.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_INFO[appearance.theme].canvas[mode]);
  return mode;
}
