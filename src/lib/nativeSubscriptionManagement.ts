import { registerPlugin } from "@capacitor/core"
import { isNativeIOSPlatform } from "@/lib/platform"

interface DittoSubscriptionManagementPlugin {
  showManageSubscriptions(): Promise<void>
  getStorefrontCountryCode(): Promise<{
    countryCode?: string | null
  }>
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

export async function getNativeStorefrontCountryCode(): Promise<string | null> {
  if (!isNativeIOSPlatform()) {
    return null
  }

  const result = await DittoSubscriptionManagement.getStorefrontCountryCode()
  const countryCode = result.countryCode?.trim().toUpperCase()
  return countryCode || null
}
