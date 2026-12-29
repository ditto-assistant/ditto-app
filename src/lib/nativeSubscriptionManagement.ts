import { registerPlugin } from "@capacitor/core"
import { InAppBrowser } from "@capacitor/inappbrowser"
import {
  isDesktopApp,
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"
import type { SubscriptionStore } from "@/lib/storeSubscription"

const APP_STORE_SUBSCRIPTIONS_URL =
  "https://apps.apple.com/account/subscriptions"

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

/**
 * Opens a store's own subscription page from any platform: the sheet in the
 * iPhone and iPad app, the browser or the store app everywhere else.
 */
export async function openStoreSubscriptions(
  store: SubscriptionStore
): Promise<void> {
  if (store === "apple" && isNativeIOSPlatform()) {
    await DittoSubscriptionManagement.showManageSubscriptions()
    return
  }
  const url =
    store === "apple"
      ? APP_STORE_SUBSCRIPTIONS_URL
      : GOOGLE_PLAY_SUBSCRIPTIONS_URL
  if (isNativePlatform()) {
    await InAppBrowser.openInExternalBrowser({ url })
    return
  }
  if (isDesktopApp()) {
    const result = await window.dittoDesktop?.openExternal(url)
    if (!result?.ok) {
      throw new Error(result?.error ?? "Unable to open external URL")
    }
    return
  }
  // "noopener" makes window.open return null even when the window opened.
  window.open(url, "_blank", "noopener,noreferrer")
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
