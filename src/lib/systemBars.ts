import {
  Capacitor,
  registerPlugin,
  SystemBars,
  SystemBarsStyle,
} from "@capacitor/core"

interface DittoSystemBarsPlugin {
  setKeyboardMotionEnabled(options: { enabled: boolean }): Promise<void>
  setNavigationSurface(options: {
    backgroundColor: string
    darkIcons: boolean
  }): Promise<void>
  setTheme(options: {
    backgroundColor: string
    darkIcons: boolean
  }): Promise<void>
}

const DittoSystemBars = registerPlugin<DittoSystemBarsPlugin>("DittoSystemBars")

/** Opt in only while the shell that consumes the native timeline is mounted.
 * Older installed native builds keep their existing resize behavior. */
export async function setAndroidKeyboardMotionEnabled(enabled: boolean) {
  if (
    !Capacitor.isNativePlatform() ||
    Capacitor.getPlatform() !== "android" ||
    !Capacitor.isPluginAvailable("DittoSystemBars")
  )
    return
  await DittoSystemBars.setKeyboardMotionEnabled({ enabled }).catch(() => {})
}

export async function syncAndroidNavigationSurface(backgroundColor: string) {
  await DittoSystemBars.setNavigationSurface({
    backgroundColor,
    darkIcons: backgroundNeedsDarkIcons(backgroundColor, true),
  })
}

function hexChannel(hex: string): number {
  const channel = Number.parseInt(hex, 16) / 255
  return channel <= 0.04045
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4)
}

/** Whether black system-bar content has better contrast against this color. */
export function backgroundNeedsDarkIcons(
  backgroundColor: string,
  fallback: boolean
): boolean {
  const compact = backgroundColor
    .trim()
    .match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1]
  if (!compact) return fallback
  const hex =
    compact.length === 3
      ? compact
          .split("")
          .map((channel) => channel + channel)
          .join("")
      : compact
  const luminance =
    0.2126 * hexChannel(hex.slice(0, 2)) +
    0.7152 * hexChannel(hex.slice(2, 4)) +
    0.0722 * hexChannel(hex.slice(4, 6))
  // WCAG's black/white maximum-contrast crossover point.
  return luminance > 0.179
}

export async function syncNativeSystemBars(
  base: "light" | "dark",
  backgroundColor: string
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return

  const darkIcons = backgroundNeedsDarkIcons(backgroundColor, base === "light")
  const style = darkIcons ? SystemBarsStyle.Light : SystemBarsStyle.Dark
  await SystemBars.setStyle({ style })

  // Modern Android draws edge-to-edge system-bar insets outside the WebView on
  // some WebView versions. Match that native window area to Ditto's selected
  // appearance; CSS and theme-color cannot paint it.
  if (Capacitor.getPlatform() === "android") {
    // Run after the bundled plugin: its Android implementation resets the
    // native decor background from the static launch theme when style changes.
    await DittoSystemBars.setTheme({
      backgroundColor,
      darkIcons,
    })
  }
}
