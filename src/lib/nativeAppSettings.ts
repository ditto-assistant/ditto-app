import { registerPlugin } from "@capacitor/core"
import { toast } from "@/lib/toast"
import { isNativePlatform } from "@/lib/platform"

interface DittoAppSettingsPlugin {
  open(): Promise<{ opened?: boolean }>
  /** Android only. */
  openNotifications(): Promise<{ opened?: boolean }>
}

const DittoAppSettings =
  registerPlugin<DittoAppSettingsPlugin>("DittoAppSettings")

function showSettingsFallback(): void {
  toast.error("Unable to open Settings", {
    description:
      "Open Settings → Apps → Ditto to update notification, camera, or microphone access.",
  })
}

/** Android's list of Ditto's notification categories. */
export async function openAndroidNotificationSettings(): Promise<void> {
  try {
    const result = await DittoAppSettings.openNotifications()
    if (result.opened !== false) return
  } catch (error) {
    console.error("Unable to open notification settings:", error)
  }
  await openNativeAppSettings()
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
