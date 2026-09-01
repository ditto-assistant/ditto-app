import {
  Capacitor,
  registerPlugin,
  SystemBars,
  SystemBarsStyle,
} from "@capacitor/core"

interface DittoSystemBarsPlugin {
  setTheme(options: {
    backgroundColor: string
    darkIcons: boolean
  }): Promise<void>
}

const DittoSystemBars = registerPlugin<DittoSystemBarsPlugin>("DittoSystemBars")

export async function syncNativeSystemBars(
  base: "light" | "dark",
  backgroundColor: string
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return

  const style = base === "dark" ? SystemBarsStyle.Dark : SystemBarsStyle.Light
  await SystemBars.setStyle({ style })

  // Modern Android draws edge-to-edge system-bar insets outside the WebView on
  // some WebView versions. Match that native window area to Ditto's selected
  // appearance; CSS and theme-color cannot paint it.
  if (Capacitor.getPlatform() === "android") {
    // Run after the bundled plugin: its Android implementation resets the
    // native decor background from the static launch theme when style changes.
    await DittoSystemBars.setTheme({
      backgroundColor,
      darkIcons: base === "light",
    })
  }
}
