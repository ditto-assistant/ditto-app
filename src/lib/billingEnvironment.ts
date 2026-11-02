import {
  getNativeStoreEnvironment,
  type NativeStoreEnvironment,
} from "@/lib/nativeSubscriptionManagement"
import { isNativeIOSPlatform } from "@/lib/platform"

export type BillingStoreEnvironment =
  | NativeStoreEnvironment
  | "development"
  | "staging"
  | "simulator"

export function normalizeBillingStoreEnvironment(
  environment: string | null | undefined
): BillingStoreEnvironment {
  const normalized = environment?.trim().toLowerCase() ?? ""
  if (normalized.includes("sandbox")) return "sandbox"
  if (normalized.includes("xcode")) return "xcode"
  if (normalized === "development" || normalized === "dev") {
    return "development"
  }
  if (normalized === "staging") return "staging"
  if (normalized === "simulator") return "simulator"
  if (normalized.includes("production")) return "production"
  return "unknown"
}

export function getWebBillingStoreEnvironment(
  mode = import.meta.env.MODE,
  isDevServer = import.meta.env.DEV,
  isSimulator: boolean | string | undefined = import.meta.env.VITE_SIMULATOR
): BillingStoreEnvironment {
  if (isSimulator === true || isSimulator === "true" || isSimulator === "1") {
    return "simulator"
  }
  if (isDevServer || mode === "development" || mode === "test") {
    return "development"
  }
  if (mode === "staging") return "staging"
  if (mode === "production") return "production"
  return "unknown"
}

export function getInitialBillingStoreEnvironment(): BillingStoreEnvironment {
  if (isNativeIOSPlatform()) return "unknown"
  return getWebBillingStoreEnvironment()
}

export async function loadBillingStoreEnvironment(): Promise<BillingStoreEnvironment> {
  if (!isNativeIOSPlatform()) return getWebBillingStoreEnvironment()

  try {
    const nativeEnvironment = await getNativeStoreEnvironment()
    if (nativeEnvironment !== "unknown") return nativeEnvironment
  } catch (error) {
    console.warn("[StoreKit] Unable to detect App Store environment", error)
  }

  return getWebBillingStoreEnvironment()
}

export function isTestBillingEnvironment(
  environment: BillingStoreEnvironment | null | undefined
): boolean {
  return (
    environment === "sandbox" ||
    environment === "xcode" ||
    environment === "development" ||
    environment === "staging" ||
    environment === "simulator"
  )
}
