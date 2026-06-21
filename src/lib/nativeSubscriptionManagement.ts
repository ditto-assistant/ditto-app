import { registerPlugin } from "@capacitor/core"
import { isNativeIOSPlatform } from "@/lib/platform"

export type NativeStoreEnvironment =
  | "production"
  | "sandbox"
  | "xcode"
  | "unknown"

interface DittoSubscriptionManagementPlugin {
  showManageSubscriptions(): Promise<void>
  getStorefrontCountryCode(): Promise<{
    countryCode?: string | null
  }>
  getStoreEnvironment(): Promise<{
    environment?: NativeStoreEnvironment | string | null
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

export async function getNativeStoreEnvironment(): Promise<NativeStoreEnvironment> {
  if (!isNativeIOSPlatform()) {
    return "unknown"
  }

  const result = await DittoSubscriptionManagement.getStoreEnvironment()
  const environment = result.environment?.trim().toLowerCase()
  if (environment === "production") return "production"
  if (environment === "sandbox") return "sandbox"
  if (environment === "xcode") return "xcode"
  return "unknown"
}
