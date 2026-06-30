import { registerPlugin } from "@capacitor/core"
import { isNativePlatform } from "@/lib/platform"

interface DittoAppSettingsPlugin {
  open(): Promise<{ opened?: boolean }>
}

const DittoAppSettings =
  registerPlugin<DittoAppSettingsPlugin>("DittoAppSettings")

export async function openNativeAppSettings(): Promise<boolean> {
  if (!isNativePlatform()) return false

  try {
    const result = await DittoAppSettings.open()
    return result.opened !== false
  } catch (error) {
    console.error("Unable to open native app settings:", error)
    return false
  }
}
