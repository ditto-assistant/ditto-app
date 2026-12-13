import { registerPlugin } from "@capacitor/core"
import { InAppBrowser } from "@capacitor/inappbrowser"
import { isNativeAndroidPlatform, isNativeIOSPlatform } from "@/lib/platform"

export const GOOGLE_PLAY_SUBSCRIPTIONS_URL =
  "https://play.google.com/store/account/subscriptions?package=ai.omniaura.ditto"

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

function resolveGooglePlayManagementURL(managementURL?: string | null): string {
  const candidate = managementURL?.trim()
  if (candidate) {
    try {
      const parsed = new URL(candidate)
      if (
        parsed.protocol === "https:" &&
        parsed.hostname === "play.google.com"
      ) {
        return parsed.toString()
      }
    } catch {
      // Fall back to the canonical Google Play Subscriptions URL.
    }
  }
  return GOOGLE_PLAY_SUBSCRIPTIONS_URL
}

export async function showNativeSubscriptionManagement(options?: {
  managementURL?: string | null
}): Promise<void> {
  if (isNativeIOSPlatform()) {
    await DittoSubscriptionManagement.showManageSubscriptions()
    return
  }

  if (isNativeAndroidPlatform()) {
    await InAppBrowser.openInExternalBrowser({
      url: resolveGooglePlayManagementURL(options?.managementURL),
    })
    return
  }

  throw new Error(
    "In-app subscription management is only available on iOS and Android."
  )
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
