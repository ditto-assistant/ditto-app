import { registerPlugin } from "@capacitor/core"
import { isNativeIOSPlatform } from "@/lib/platform"

interface DittoSubscriptionManagementPlugin {
  showManageSubscriptions(): Promise<void>
}

const DittoSubscriptionManagement =
  registerPlugin<DittoSubscriptionManagementPlugin>(
    "DittoSubscriptionManagement"
  )

export async function showNativeSubscriptionManagement(): Promise<void> {
  if (!isNativeIOSPlatform()) {
    throw new Error("In-app subscription management is only available on iOS.")
  }

  await DittoSubscriptionManagement.showManageSubscriptions()
}
