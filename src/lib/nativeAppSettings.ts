import { registerPlugin } from "@capacitor/core"
import { toast } from "sonner-solid"
import { isNativePlatform } from "@/lib/platform"

interface DittoAppSettingsPlugin {
  open(): Promise<{ opened?: boolean }>
}

const DittoAppSettings =
  registerPlugin<DittoAppSettingsPlugin>("DittoAppSettings")

function showSettingsFallback(): void {
  toast.error("Unable to open Settings", {
    description:
      "Open Settings → Apps → Ditto to update notification, camera, or microphone access.",
  })
}

export async function openNativeAppSettings(): Promise<boolean> {
  if (!isNativePlatform()) return false

  try {
    const result = await DittoAppSettings.open()
    const opened = result.opened !== false
    if (!opened) showSettingsFallback()
    return opened
  } catch (error) {
    console.error("Unable to open native app settings:", error)
    showSettingsFallback()
    return false
  }
}
