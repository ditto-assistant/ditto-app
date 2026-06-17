import type {
  CustomerInfo,
  MakePurchaseResult,
  PurchasesPackage,
} from "@revenuecat/purchases-capacitor"
import { isNativeIOSPlatform } from "@/lib/platform"

export interface NativePurchasePlan {
  id: string
  packageIdentifier: string
  packageType: PurchasesPackage["packageType"]
  productId: string
  title: string
  description: string
  priceText: string
  periodText: string
  introOfferText?: string
}

export interface NativePurchaseResult {
  customerInfo: CustomerInfo
  productIdentifier: string
  entitlementActive: boolean
}

const DEFAULT_REVENUECAT_ENTITLEMENT_ID = "pro"
const PURCHASE_CANCELLED_ERROR_CODE = "1"
const LOG_OUT_ANONYMOUS_USER_ERROR_CODE = "22"

let configuredAppUserID: string | null = null
let configurePromise: Promise<void> | null = null
let latestPackagesByPlanId = new Map<string, PurchasesPackage>()
let revenueCatModulePromise: Promise<
  typeof import("@revenuecat/purchases-capacitor")
> | null = null

function getRevenueCatModule() {
  revenueCatModulePromise ??= import("@revenuecat/purchases-capacitor")
  return revenueCatModulePromise
}

export function isRevenueCatIOSAvailable(): boolean {
  return isNativeIOSPlatform()
}

export function getRevenueCatEntitlementId(): string {
  return (
    import.meta.env.VITE_REVENUECAT_ENTITLEMENT_PRO ||
    DEFAULT_REVENUECAT_ENTITLEMENT_ID
  )
}

function getRevenueCatAPIKey(): string | undefined {
  if (!isRevenueCatIOSAvailable()) return undefined
  return import.meta.env.VITE_REVENUECAT_APPLE_API_KEY || undefined
}

function getDefaultOfferingIdentifier(): string | undefined {
  return import.meta.env.VITE_REVENUECAT_DEFAULT_OFFERING || undefined
}

function requireIOSPurchaseSupport() {
  if (!isRevenueCatIOSAvailable()) {
    throw new Error("RevenueCat purchases are only available in native iOS.")
  }
}

function requireRevenueCatAPIKey(): string {
  const apiKey = getRevenueCatAPIKey()
  if (!apiKey) {
    throw new Error("RevenueCat iOS API key is not configured.")
  }
  return apiKey
}

async function configureRevenueCatForUser(appUserID: string): Promise<void> {
  requireIOSPurchaseSupport()
  const apiKey = requireRevenueCatAPIKey()
  const { LOG_LEVEL, Purchases } = await getRevenueCatModule()

  if (import.meta.env.DEV) {
    await Purchases.setLogLevel({ level: LOG_LEVEL.DEBUG }).catch(() => {})
  }

  const configuration = await Purchases.isConfigured().catch(() => ({
    isConfigured: false,
  }))
  if (configuration.isConfigured) {
    const current = await Purchases.getAppUserID().catch(() => null)
    if (current?.appUserID === appUserID) return

    await Purchases.logIn({ appUserID })
    return
  }

  await Purchases.configure({
    apiKey,
    appUserID,
  })
}

export async function initRevenueCatPurchases(
  appUserID: string | undefined
): Promise<void> {
  if (!appUserID || !isRevenueCatIOSAvailable()) return
  if (configuredAppUserID === appUserID && configurePromise) {
    return configurePromise
  }

  const nextPromise = configureRevenueCatForUser(appUserID)
  configuredAppUserID = appUserID
  configurePromise = nextPromise

  try {
    await nextPromise
  } catch (error) {
    configuredAppUserID = null
    configurePromise = null
    throw error
  }
}

export async function logOutRevenueCatPurchases(): Promise<void> {
  if (!isRevenueCatIOSAvailable()) return

  try {
    const { Purchases } = await getRevenueCatModule()
    const configuration = await Purchases.isConfigured().catch(() => ({
      isConfigured: false,
    }))
    if (configuration.isConfigured) {
      await Purchases.logOut()
    }
  } catch (error) {
    if (!isRevenueCatLogOutAnonymousError(error)) {
      console.warn("[RevenueCat] Unable to log out purchases user", error)
    }
  } finally {
    configuredAppUserID = null
    configurePromise = null
    latestPackagesByPlanId = new Map()
  }
}

function cleanProductTitle(title: string): string {
  return title.replace(/\s*\([^)]*\)\s*$/, "").trim() || title
}

function formatPeriodText(aPackage: PurchasesPackage): string {
  const subscriptionPeriod = aPackage.product.subscriptionPeriod
  if (subscriptionPeriod === "P1W") return "Weekly"
  if (subscriptionPeriod === "P1M") return "Monthly"
  if (subscriptionPeriod === "P2M") return "Every 2 months"
  if (subscriptionPeriod === "P3M") return "Every 3 months"
  if (subscriptionPeriod === "P6M") return "Every 6 months"
  if (subscriptionPeriod === "P1Y") return "Yearly"

  switch (aPackage.packageType) {
    case "WEEKLY":
      return "Weekly"
    case "MONTHLY":
      return "Monthly"
    case "TWO_MONTH":
      return "Every 2 months"
    case "THREE_MONTH":
      return "Every 3 months"
    case "SIX_MONTH":
      return "Every 6 months"
    case "ANNUAL":
      return "Yearly"
    case "LIFETIME":
      return "Lifetime"
    default:
      return "Subscription"
  }
}

function formatIntroOfferText(aPackage: PurchasesPackage): string | undefined {
  const introPrice = aPackage.product.introPrice
  if (!introPrice) return undefined

  const unit = introPrice.periodUnit.toLowerCase()
  const count = introPrice.periodNumberOfUnits
  const unitText = count === 1 ? unit : `${unit}s`

  if (introPrice.price === 0) {
    return `${count} ${unitText} free`
  }

  return `${introPrice.priceString} for ${count} ${unitText}`
}

function planIdForPackage(aPackage: PurchasesPackage): string {
  return [
    aPackage.presentedOfferingContext?.offeringIdentifier ||
      aPackage.offeringIdentifier,
    aPackage.identifier,
    aPackage.product.identifier,
  ]
    .filter(Boolean)
    .join(":")
}

function mapPackageToPlan(aPackage: PurchasesPackage): NativePurchasePlan {
  const product = aPackage.product

  return {
    id: planIdForPackage(aPackage),
    packageIdentifier: aPackage.identifier,
    packageType: aPackage.packageType,
    productId: product.identifier,
    title: cleanProductTitle(product.title || aPackage.identifier),
    description: product.description || "Ditto subscription access",
    priceText: product.priceString,
    periodText: formatPeriodText(aPackage),
    introOfferText: formatIntroOfferText(aPackage),
  }
}

export async function loadRevenueCatPlans(
  appUserID: string | undefined
): Promise<NativePurchasePlan[]> {
  await initRevenueCatPurchases(appUserID)
  requireIOSPurchaseSupport()

  const { Purchases } = await getRevenueCatModule()
  const offerings = await Purchases.getOfferings()
  const defaultOfferingIdentifier = getDefaultOfferingIdentifier()
  const offering =
    (defaultOfferingIdentifier
      ? offerings.all[defaultOfferingIdentifier]
      : undefined) ?? offerings.current
  const packages = offering?.availablePackages ?? []

  latestPackagesByPlanId = new Map()

  return packages.map((aPackage) => {
    const plan = mapPackageToPlan(aPackage)
    latestPackagesByPlanId.set(plan.id, aPackage)
    return plan
  })
}

async function getPackageForPlan(
  appUserID: string | undefined,
  planId: string
): Promise<PurchasesPackage> {
  const cachedPackage = latestPackagesByPlanId.get(planId)
  if (cachedPackage) return cachedPackage

  await loadRevenueCatPlans(appUserID)
  const reloadedPackage = latestPackagesByPlanId.get(planId)
  if (!reloadedPackage) {
    throw new Error("Selected subscription package is no longer available.")
  }

  return reloadedPackage
}

export function hasActiveRevenueCatEntitlement(
  customerInfo: CustomerInfo
): boolean {
  return (
    typeof customerInfo.entitlements.active[getRevenueCatEntitlementId()] !==
    "undefined"
  )
}

export async function purchaseRevenueCatPlan(
  appUserID: string | undefined,
  planId: string
): Promise<NativePurchaseResult> {
  await initRevenueCatPurchases(appUserID)
  const aPackage = await getPackageForPlan(appUserID, planId)
  const { Purchases } = await getRevenueCatModule()
  const result: MakePurchaseResult = await Purchases.purchasePackage({
    aPackage,
  })

  return {
    customerInfo: result.customerInfo,
    productIdentifier: result.productIdentifier,
    entitlementActive: hasActiveRevenueCatEntitlement(result.customerInfo),
  }
}

export async function restoreRevenueCatPurchases(
  appUserID: string | undefined
): Promise<NativePurchaseResult> {
  await initRevenueCatPurchases(appUserID)
  const { Purchases } = await getRevenueCatModule()
  const result = await Purchases.restorePurchases()

  return {
    customerInfo: result.customerInfo,
    productIdentifier:
      result.customerInfo.activeSubscriptions[0] ??
      result.customerInfo.allPurchasedProductIdentifiers[0] ??
      "",
    entitlementActive: hasActiveRevenueCatEntitlement(result.customerInfo),
  }
}

export function isRevenueCatPurchaseCancelled(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false

  const candidate = error as { code?: unknown; userCancelled?: unknown }
  return (
    candidate.userCancelled === true ||
    candidate.code === PURCHASE_CANCELLED_ERROR_CODE
  )
}

function isRevenueCatLogOutAnonymousError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === LOG_OUT_ANONYMOUS_USER_ERROR_CODE
  )
}

export function resetRevenueCatPurchasesForTests(): void {
  if (!import.meta.env.DEV) return

  configuredAppUserID = null
  configurePromise = null
  latestPackagesByPlanId = new Map()
  revenueCatModulePromise = null
}
