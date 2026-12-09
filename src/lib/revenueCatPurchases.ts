import type {
  CustomerInfo,
  MakePurchaseResult,
  PurchasesPackage,
  PurchasesStoreProduct,
  PurchasesStoreTransaction,
  StoreProductChangeInfo,
} from "@revenuecat/purchases-capacitor"
import { isNativeAndroidPlatform, isNativeIOSPlatform } from "@/lib/platform"
import { getErrorCode } from "@/types/errors"

export type NativeV5PlanKey = "solo" | "pro"
export type NativePlanCatalog = "v5" | "legacy"

export interface NativePurchasePlan {
  id: string
  billingPeriod: NativeBillingPeriod
  packageIdentifier: string
  packageType: PurchasesPackage["packageType"]
  productId: string
  price: number
  title: string
  description: string
  priceText: string
  currencyCode?: string
  pricePerMonthText?: string
  periodText: string
  introOfferText?: string
  catalog: NativePlanCatalog
  planKey?: NativeV5PlanKey
  tierNumber: number
}

export type NativeBillingPeriod = "monthly" | "yearly" | "other"

export interface NativePurchaseResult {
  customerInfo: CustomerInfo
  productIdentifier: string
  entitlementActive: boolean
  productActive: boolean
  purchaseActive: boolean
}

export interface NativeCreditProduct {
  productId: string
  price: number
  title: string
  description: string
  priceText: string
  currencyCode?: string
}

export interface NativeCreditPurchaseResult {
  customerInfo: CustomerInfo
  productIdentifier: string
  transactionIdentifier: string
  purchaseDate: string
  purchaseToken?: string | null
}

type RevenueCatPurchases = Awaited<
  ReturnType<typeof getRevenueCatModule>
>["Purchases"]

const DEFAULT_REVENUECAT_ENTITLEMENT_ID = "pro"
const PURCHASE_CANCELLED_ERROR_CODE = "1"
const RECEIPT_ALREADY_IN_USE_ERROR_CODE = "7"
const MISSING_RECEIPT_FILE_ERROR_CODE = "9"
export const REVENUECAT_OWNERSHIP_CONFLICT_CODE =
  "revenuecat_ownership_conflict"
export const REVENUECAT_TRANSACTION_PENDING_CODE =
  "revenuecat_transaction_pending"
export const REVENUECAT_VERIFICATION_UNAVAILABLE_CODE =
  "revenuecat_ownership_verification_unavailable"
export const REVENUECAT_OWNERSHIP_CONFLICT_MESSAGE =
  "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support."
export const REVENUECAT_GOOGLE_PLAY_OWNERSHIP_CONFLICT_MESSAGE =
  "This Google Play purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support."
const REVENUECAT_PURCHASE_ERROR_LABELS: Record<string, string> = {
  "0": "unknown purchase error",
  "1": "purchase cancelled",
  "2": "store problem",
  "3": "purchase not allowed",
  "4": "invalid purchase",
  "5": "product not available for purchase",
  "6": "product already purchased",
  "7": "receipt already in use",
  "8": "invalid receipt",
  "9": "missing receipt file",
  "10": "network error",
  "11": "invalid credentials",
}
const REVENUECAT_PRODUCTS_TIMEOUT_MS = 15_000
const CREDIT_PURCHASE_RECOVERY_GRACE_MS = 60_000
const ENABLE_REVENUECAT_DEBUG =
  import.meta.env.VITE_REVENUECAT_DEBUG === "true" || import.meta.env.DEV

let configuredAppUserID: string | null = null
let configurePromise: Promise<void> | null = null
let latestPackagesByPlanId = new Map<string, PurchasesPackage>()
let latestCreditProductsByProductId = new Map<string, PurchasesStoreProduct>()
let latestOfferingV5ProductPlans: Record<string, NativeV5PlanKey> = {}
let latestOfferingV5EntitlementPlans: Record<string, NativeV5PlanKey> = {}
let revenueCatModulePromise: Promise<
  typeof import("@revenuecat/purchases-capacitor")
> | null = null

function getRevenueCatModule() {
  revenueCatModulePromise ??= import("@revenuecat/purchases-capacitor")
  return revenueCatModulePromise
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  let timeoutID: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutID = setTimeout(() => reject(new Error(message)), timeoutMs)
  })

  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutID) clearTimeout(timeoutID)
  })
}

export function isRevenueCatIOSAvailable(): boolean {
  return isNativeIOSPlatform()
}

export function isRevenueCatAndroidAvailable(): boolean {
  return (
    isNativeAndroidPlatform() &&
    Boolean(import.meta.env.VITE_REVENUECAT_GOOGLE_API_KEY?.trim())
  )
}

export function isRevenueCatNativeAvailable(): boolean {
  return isRevenueCatIOSAvailable() || isRevenueCatAndroidAvailable()
}

export function getRevenueCatStoreName(): "Google Play" | "Apple" {
  return isNativeAndroidPlatform() ? "Google Play" : "Apple"
}

export function getRevenueCatOwnershipConflictMessage(): string {
  return isNativeAndroidPlatform()
    ? REVENUECAT_GOOGLE_PLAY_OWNERSHIP_CONFLICT_MESSAGE
    : REVENUECAT_OWNERSHIP_CONFLICT_MESSAGE
}

export function getRevenueCatEntitlementId(): string {
  return (
    import.meta.env.VITE_REVENUECAT_ENTITLEMENT_PRO ||
    DEFAULT_REVENUECAT_ENTITLEMENT_ID
  )
}

function normalizeV5PlanKey(value: unknown): NativeV5PlanKey | undefined {
  if (typeof value !== "string") return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === "solo" || normalized === "pro") return normalized
  return undefined
}

function parseV5PlanMapJSON(raw: unknown): Record<string, NativeV5PlanKey> {
  if (typeof raw !== "string" || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {}
    }
    const result: Record<string, NativeV5PlanKey> = {}
    for (const [key, value] of Object.entries(parsed)) {
      const normalizedKey = key.trim()
      const planKey = normalizeV5PlanKey(value)
      if (normalizedKey && planKey) {
        result[normalizedKey] = planKey
      }
    }
    return result
  } catch {
    return {}
  }
}

function parseProductList(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return []
  return raw
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseLegacyTierMapJSON(raw: unknown): Record<string, number> {
  if (typeof raw !== "string" || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {}
    }
    const result: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed)) {
      const normalizedKey = key.trim()
      const tier = typeof value === "number" ? value : Number(value)
      if (normalizedKey && Number.isInteger(tier) && tier > 0) {
        result[normalizedKey] = tier
      }
    }
    return result
  } catch {
    return {}
  }
}

export function getRevenueCatV5ProductPlanMap(): Record<
  string,
  NativeV5PlanKey
> {
  const map: Record<string, NativeV5PlanKey> = {}
  for (const id of parseProductList(
    import.meta.env.VITE_REVENUECAT_V5_PLUS_PRODUCT_IDS
  )) {
    map[id] = "solo"
  }
  for (const id of parseProductList(
    import.meta.env.VITE_REVENUECAT_V5_PRO_PRODUCT_IDS
  )) {
    map[id] = "pro"
  }
  return {
    ...latestOfferingV5ProductPlans,
    ...map,
    ...parseV5PlanMapJSON(import.meta.env.VITE_REVENUECAT_V5_PRODUCT_PLAN_MAP),
  }
}

/**
 * Explicit entitlement -> v5 plan key map. Defaults to empty so the legacy
 * default "pro" entitlement is never confused with v5 plan key "pro".
 */
export function getRevenueCatV5EntitlementPlanMap(): Record<
  string,
  NativeV5PlanKey
> {
  return {
    ...latestOfferingV5EntitlementPlans,
    ...parseV5PlanMapJSON(
      import.meta.env.VITE_REVENUECAT_V5_ENTITLEMENT_PLAN_MAP
    ),
  }
}

export function getRevenueCatLegacyProductTierMap(): Record<string, number> {
  return parseLegacyTierMapJSON(
    import.meta.env.VITE_REVENUECAT_LEGACY_PRODUCT_TIER_MAP
  )
}

/**
 * Strips Google Play Billing Library 5+ base-plan suffixes
 * (`<subscription_id>:<base_plan_id>`) so Play identifiers like
 * `ditto_v5_plus_monthly:monthly` match the shared subscription ID map.
 */
export function revenueCatProductBaseId(
  productId: string | null | undefined
): string | null {
  const normalized = productId?.trim()
  if (!normalized) return null
  const colonIdx = normalized.indexOf(":")
  if (colonIdx <= 0) return null
  const baseId = normalized.slice(0, colonIdx).trim()
  return baseId || null
}

function lookupV5PlanForProduct(
  productId: string | null | undefined,
  productPlanMap: Record<string, NativeV5PlanKey>
): NativeV5PlanKey | undefined {
  const normalized = productId?.trim()
  if (!normalized) return undefined
  const exact = productPlanMap[normalized]
  if (exact) return exact
  const baseId = revenueCatProductBaseId(normalized)
  return baseId ? productPlanMap[baseId] : undefined
}

export function revenueCatProductIdsMatch(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  const a = left?.trim()
  const b = right?.trim()
  if (!a || !b) return false
  if (a === b) return true
  const aBase = revenueCatProductBaseId(a)
  const bBase = revenueCatProductBaseId(b)
  if (aBase && !bBase) return aBase === b
  if (bBase && !aBase) return bBase === a
  return false
}

export function resolveNativeV5PlanKeyForProduct(
  productId: string | null | undefined
): NativeV5PlanKey | undefined {
  return lookupV5PlanForProduct(productId, getRevenueCatV5ProductPlanMap())
}

function v5PlanRank(planKey: NativeV5PlanKey | undefined): number {
  if (planKey === "pro") return 2
  if (planKey === "solo") return 1
  return 0
}

export function resolveActiveNativeV5Plan(
  customerInfo: CustomerInfo | null | undefined
): { planKey: NativeV5PlanKey; productId?: string } | null {
  if (!customerInfo) return null

  const productPlanMap = getRevenueCatV5ProductPlanMap()
  const entitlementPlanMap = getRevenueCatV5EntitlementPlanMap()

  let best: { planKey: NativeV5PlanKey; productId?: string } | null = null
  const consider = (
    planKey: NativeV5PlanKey | undefined,
    productId?: string
  ) => {
    if (!planKey) return
    if (!best || v5PlanRank(planKey) > v5PlanRank(best.planKey)) {
      best = { planKey, productId }
    }
  }

  for (const [entitlementId, activeEntitlement] of Object.entries(
    customerInfo.entitlements?.active ?? {}
  )) {
    const productId = stringValue(
      objectRecord(activeEntitlement)?.productIdentifier
    )
    const mappedByProduct = lookupV5PlanForProduct(productId, productPlanMap)
    const mappedByEntitlement = entitlementPlanMap[entitlementId.trim()]
    consider(mappedByProduct ?? mappedByEntitlement, productId || undefined)
  }

  for (const productId of customerInfo.activeSubscriptions ?? []) {
    const normalized = productId.trim()
    consider(
      lookupV5PlanForProduct(normalized, productPlanMap),
      normalized || undefined
    )
  }

  return best
}

function getRevenueCatAPIKey(): string | undefined {
  if (isNativeIOSPlatform()) {
    return import.meta.env.VITE_REVENUECAT_APPLE_API_KEY || undefined
  }
  if (isNativeAndroidPlatform()) {
    return import.meta.env.VITE_REVENUECAT_GOOGLE_API_KEY?.trim() || undefined
  }
  return undefined
}

function getDefaultOfferingIdentifier(): string | undefined {
  return import.meta.env.VITE_REVENUECAT_DEFAULT_OFFERING || undefined
}

function requireNativePurchaseSupport() {
  if (!isRevenueCatNativeAvailable()) {
    throw new Error(
      "RevenueCat purchases are only available in configured native iOS and Android builds."
    )
  }
}

function requireRevenueCatAPIKey(): string {
  const apiKey = getRevenueCatAPIKey()
  if (!apiKey) {
    throw new Error(
      isNativeAndroidPlatform()
        ? "RevenueCat Android API key is not configured."
        : "RevenueCat iOS API key is not configured."
    )
  }
  return apiKey
}

function activeEntitlementIDs(customerInfo: CustomerInfo): string[] {
  return Object.keys(customerInfo.entitlements.active ?? {})
}

function logCustomerInfo(label: string, customerInfo: CustomerInfo) {
  if (!ENABLE_REVENUECAT_DEBUG) return

  console.info(`[RevenueCat] ${label}`, {
    activeEntitlements: activeEntitlementIDs(customerInfo),
    activeSubscriptions: customerInfo.activeSubscriptions,
    allPurchasedProductIdentifiers: customerInfo.allPurchasedProductIdentifiers,
    nonSubscriptionTransactions: customerInfo.nonSubscriptionTransactions,
  })
}

function logRevenueCatDebug(label: string, value?: unknown) {
  if (!ENABLE_REVENUECAT_DEBUG) return

  if (typeof value === "undefined") {
    console.info(`[RevenueCat] ${label}`)
    return
  }
  console.info(`[RevenueCat] ${label}`, value)
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null
}

function stringValue(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number") return String(value)
  return ""
}

function revenueCatErrorMessage(error: unknown): string {
  const candidate = objectRecord(error)
  if (!candidate) return error instanceof Error ? error.message : ""

  const directMessage = stringValue(candidate.message)
  if (directMessage) return directMessage

  for (const nestedKey of ["data", "userInfo"]) {
    const nested = objectRecord(candidate[nestedKey])
    if (!nested) continue
    for (const messageKey of [
      "message",
      "errorMessage",
      "localizedDescription",
      "underlyingErrorMessage",
    ]) {
      const message = stringValue(nested[messageKey])
      if (message) return message
    }
  }

  return ""
}

function revenueCatErrorCode(error: unknown): string {
  const candidate = objectRecord(error)
  if (!candidate) return ""

  const directCode = stringValue(candidate.code)
  if (directCode) return directCode

  for (const nestedKey of ["data", "userInfo"]) {
    const nested = objectRecord(candidate[nestedKey])
    if (!nested) continue
    for (const codeKey of ["code", "errorCode"]) {
      const code = stringValue(nested[codeKey])
      if (code) return code
    }
  }
  return ""
}

export function revenueCatPurchaseErrorSummary(error: unknown): string | null {
  const candidate = objectRecord(error)
  const code = revenueCatErrorCode(error)
  const label = code ? REVENUECAT_PURCHASE_ERROR_LABELS[code] : undefined
  const message = revenueCatErrorMessage(error)
  const messageLower = message.toLowerCase()
  const details: string[] = []

  if (label) {
    details.push(`${label} (code ${code})`)
  } else if (code) {
    details.push(`code ${code}`)
  }

  if (
    candidate?.userCancelled === true &&
    code !== PURCHASE_CANCELLED_ERROR_CODE
  ) {
    details.push("user cancelled")
  }

  if (message && (!label || !messageLower.includes(label))) {
    details.push(message)
  }

  if (details.length === 0) return null

  const summary = details.join(": ")
  return /[.!?]$/.test(summary)
    ? `Store reported ${summary}`
    : `Store reported ${summary}.`
}

export function isRevenueCatReceiptAlreadyInUse(error: unknown): boolean {
  return revenueCatErrorCode(error) === RECEIPT_ALREADY_IN_USE_ERROR_CODE
}

export function isRevenueCatOwnershipConflict(error: unknown): boolean {
  return (
    isRevenueCatReceiptAlreadyInUse(error) ||
    getErrorCode(error) === REVENUECAT_OWNERSHIP_CONFLICT_CODE
  )
}

async function setRevenueCatEmail(
  Purchases: RevenueCatPurchases,
  email: string | undefined
) {
  if (!email) return

  try {
    await Purchases.setEmail({ email })
    logRevenueCatDebug("email attribute synced")
  } catch (error) {
    logRevenueCatDebug("email attribute sync failed", error)
  }
}

async function syncAndReloadCustomerInfo(
  Purchases: RevenueCatPurchases,
  reason: string
): Promise<CustomerInfo | null> {
  logRevenueCatDebug(`syncing purchases after ${reason}`)

  try {
    await Purchases.syncPurchases()
  } catch (error) {
    logRevenueCatDebug("syncPurchases failed", error)
  }

  try {
    await Purchases.invalidateCustomerInfoCache()
  } catch (error) {
    logRevenueCatDebug("customer info cache invalidation failed", error)
  }

  try {
    const { customerInfo } = await Purchases.getCustomerInfo()
    logCustomerInfo(`customer info after ${reason} sync`, customerInfo)
    return customerInfo
  } catch (error) {
    logRevenueCatDebug("customer info reload failed", error)
    return null
  }
}

function purchaseDateMs(transaction: PurchasesStoreTransaction): number {
  const timestamp = Date.parse(transaction.purchaseDate)
  return Number.isFinite(timestamp) ? timestamp : 0
}

function latestCreditTransaction(
  customerInfo: CustomerInfo,
  productIdentifier: string,
  startedAtMs: number
): PurchasesStoreTransaction | null {
  const minPurchaseDateMs = startedAtMs - CREDIT_PURCHASE_RECOVERY_GRACE_MS
  const transactions = (customerInfo.nonSubscriptionTransactions ?? [])
    .filter(
      (transaction) =>
        transaction.productIdentifier === productIdentifier &&
        transaction.transactionIdentifier &&
        purchaseDateMs(transaction) >= minPurchaseDateMs
    )
    .sort((left, right) => purchaseDateMs(right) - purchaseDateMs(left))

  return transactions[0] ?? null
}

async function recoverRevenueCatCreditPurchase(
  Purchases: RevenueCatPurchases,
  productIdentifier: string,
  startedAtMs: number,
  reason: string
): Promise<{
  customerInfo: CustomerInfo
  transaction: PurchasesStoreTransaction
} | null> {
  const customerInfo = await syncAndReloadCustomerInfo(Purchases, reason)
  if (!customerInfo) return null

  const transaction = latestCreditTransaction(
    customerInfo,
    productIdentifier,
    startedAtMs
  )
  if (!transaction) return null

  return { customerInfo, transaction }
}

async function configureRevenueCatForUser(
  appUserID: string,
  email?: string
): Promise<void> {
  requireNativePurchaseSupport()
  const apiKey = requireRevenueCatAPIKey()
  const { LOG_LEVEL, Purchases } = await getRevenueCatModule()

  if (ENABLE_REVENUECAT_DEBUG) {
    await Purchases.setLogHandler((level, message) => {
      console.info(`[RevenueCat:${level}] ${message}`)
    }).catch(() => {})
    await Purchases.setLogLevel({ level: LOG_LEVEL.DEBUG }).catch(() => {})
  }

  const configuration = await Purchases.isConfigured().catch(() => ({
    isConfigured: false,
  }))
  if (configuration.isConfigured) {
    const current = await Purchases.getAppUserID().catch(() => null)
    if (current?.appUserID === appUserID) {
      if (ENABLE_REVENUECAT_DEBUG) {
        console.info("[RevenueCat] already configured", { appUserID })
        const info = await Purchases.getCustomerInfo().catch(() => null)
        if (info)
          logCustomerInfo("customer info after configure", info.customerInfo)
      }
      await setRevenueCatEmail(Purchases, email)
      return
    }

    await Purchases.logIn({ appUserID })
    await setRevenueCatEmail(Purchases, email)
    const info = await Purchases.getCustomerInfo().catch(() => null)
    if (info) logCustomerInfo("customer info after logIn", info.customerInfo)
    return
  }

  await Purchases.configure({
    apiKey,
    appUserID,
    diagnosticsEnabled: ENABLE_REVENUECAT_DEBUG,
  })
  await setRevenueCatEmail(Purchases, email)
  const info = await Purchases.getCustomerInfo().catch(() => null)
  if (info) logCustomerInfo("customer info after configure", info.customerInfo)
}

export async function initRevenueCatPurchases(
  appUserID: string | undefined,
  email?: string | null
): Promise<void> {
  if (!appUserID || !isRevenueCatNativeAvailable()) return
  if (configuredAppUserID === appUserID && configurePromise) {
    return configurePromise
  }

  const nextPromise = configureRevenueCatForUser(appUserID, email ?? undefined)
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
  if (!isRevenueCatNativeAvailable()) return

  configuredAppUserID = null
  configurePromise = null
  latestPackagesByPlanId = new Map()
  latestCreditProductsByProductId = new Map()
  latestOfferingV5ProductPlans = {}
  latestOfferingV5EntitlementPlans = {}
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

function billingPeriodForPackage(
  aPackage: PurchasesPackage
): NativeBillingPeriod {
  const subscriptionPeriod = aPackage.product.subscriptionPeriod
  if (subscriptionPeriod === "P1M") return "monthly"
  if (subscriptionPeriod === "P1Y") return "yearly"

  switch (aPackage.packageType) {
    case "MONTHLY":
      return "monthly"
    case "ANNUAL":
      return "yearly"
    default:
      break
  }

  const productText = [
    aPackage.identifier,
    aPackage.product.identifier,
    aPackage.product.title,
  ]
    .join(" ")
    .toLowerCase()

  if (
    productText.includes("annual") ||
    productText.includes("yearly") ||
    productText.includes("year")
  ) {
    return "yearly"
  }
  if (productText.includes("monthly") || productText.includes("month")) {
    return "monthly"
  }

  return "other"
}

function pricePerMonthTextForPackage(
  aPackage: PurchasesPackage,
  billingPeriod: NativeBillingPeriod
): string | undefined {
  if (billingPeriod !== "yearly") return undefined
  return aPackage.product.pricePerMonthString ?? undefined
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

function extractOfferingV5PlanMaps(offering: unknown): {
  productPlans: Record<string, NativeV5PlanKey>
  packagePlans: Record<string, NativeV5PlanKey>
  entitlementPlans: Record<string, NativeV5PlanKey>
} {
  const metadata = objectRecord(objectRecord(offering)?.metadata)
  const parseRecord = (candidate: unknown): Record<string, NativeV5PlanKey> => {
    const record = objectRecord(candidate)
    if (!record) return {}
    const out: Record<string, NativeV5PlanKey> = {}
    for (const [key, value] of Object.entries(record)) {
      const normalizedKey = key.trim()
      const planKey = normalizeV5PlanKey(value)
      if (normalizedKey && planKey) {
        out[normalizedKey] = planKey
      }
    }
    return out
  }
  return {
    productPlans: {
      ...parseRecord(metadata?.productPlans),
      ...parseRecord(metadata?.v5ProductPlans),
    },
    packagePlans: {
      ...parseRecord(metadata?.packagePlans),
      ...parseRecord(metadata?.v5PackagePlans),
    },
    entitlementPlans: {
      ...parseRecord(metadata?.entitlementPlans),
      ...parseRecord(metadata?.v5EntitlementPlans),
    },
  }
}

function mapPackageToPlan(
  aPackage: PurchasesPackage,
  v5ProductPlans: Record<string, NativeV5PlanKey>,
  v5PackagePlans: Record<string, NativeV5PlanKey>,
  legacyProductTiers: Record<string, number>
): NativePurchasePlan {
  const product = aPackage.product
  const billingPeriod = billingPeriodForPackage(aPackage)
  const v5PlanKey =
    lookupV5PlanForProduct(product.identifier, v5ProductPlans) ??
    v5PackagePlans[aPackage.identifier.trim()]
  const legacyTier = v5PlanKey
    ? 0
    : (legacyProductTiers[product.identifier.trim()] ?? 0)

  return {
    id: planIdForPackage(aPackage),
    billingPeriod,
    packageIdentifier: aPackage.identifier,
    packageType: aPackage.packageType,
    productId: product.identifier,
    price: product.price,
    title: cleanProductTitle(product.title || aPackage.identifier),
    description: product.description || "Ditto subscription access",
    priceText: product.priceString,
    currencyCode: product.currencyCode,
    pricePerMonthText: pricePerMonthTextForPackage(aPackage, billingPeriod),
    periodText: formatPeriodText(aPackage),
    introOfferText: formatIntroOfferText(aPackage),
    catalog: v5PlanKey ? "v5" : "legacy",
    ...(v5PlanKey ? { planKey: v5PlanKey } : {}),
    tierNumber: legacyTier,
  }
}

function mapStoreProductToCreditProduct(
  product: PurchasesStoreProduct
): NativeCreditProduct {
  return {
    productId: product.identifier,
    price: product.price,
    title: cleanProductTitle(product.title || product.identifier),
    description: product.description || "Ditto credits",
    priceText: product.priceString,
    currencyCode: product.currencyCode,
  }
}

function comparePlans(a: NativePurchasePlan, b: NativePurchasePlan): number {
  if (a.catalog !== b.catalog) {
    return a.catalog === "v5" ? -1 : 1
  }

  const periodOrder: Record<NativeBillingPeriod, number> = {
    monthly: 0,
    yearly: 1,
    other: 2,
  }
  const periodDelta =
    periodOrder[a.billingPeriod] - periodOrder[b.billingPeriod]
  if (periodDelta !== 0) return periodDelta

  if (a.catalog === "v5" && b.catalog === "v5") {
    const rankDelta = v5PlanRank(a.planKey) - v5PlanRank(b.planKey)
    if (rankDelta !== 0) return rankDelta
  }

  if (a.tierNumber > 0 && b.tierNumber > 0 && a.tierNumber !== b.tierNumber) {
    return a.tierNumber - b.tierNumber
  }

  const priceDelta = a.price - b.price
  if (priceDelta !== 0) return priceDelta

  return a.title.localeCompare(b.title)
}

export async function loadRevenueCatPlans(
  appUserID: string | undefined
): Promise<NativePurchasePlan[]> {
  await initRevenueCatPurchases(appUserID)
  requireNativePurchaseSupport()

  const { Purchases } = await getRevenueCatModule()
  const offerings = await Purchases.getOfferings()
  const defaultOfferingIdentifier = getDefaultOfferingIdentifier()
  const preferredOffering = defaultOfferingIdentifier
    ? offerings.all[defaultOfferingIdentifier]
    : undefined
  const offering =
    (preferredOffering && preferredOffering.availablePackages.length > 0
      ? preferredOffering
      : undefined) ?? offerings.current
  const packages = offering?.availablePackages ?? []

  if (ENABLE_REVENUECAT_DEBUG) {
    console.info("[RevenueCat] offerings loaded", {
      currentOffering: offerings.current?.identifier,
      selectedOffering: offering?.identifier,
      defaultOfferingIdentifier,
      packageCount: packages.length,
      productIds: packages.map((aPackage) => aPackage.product.identifier),
    })
  }

  const offeringMaps = extractOfferingV5PlanMaps(offering)
  const discoveredOfferingProductPlans: Record<string, NativeV5PlanKey> = {
    ...offeringMaps.productPlans,
  }
  for (const aPackage of packages) {
    const pkgPlan = offeringMaps.packagePlans[aPackage.identifier.trim()]
    const prodId = aPackage.product.identifier.trim()
    if (pkgPlan && prodId && !discoveredOfferingProductPlans[prodId]) {
      discoveredOfferingProductPlans[prodId] = pkgPlan
    }
  }
  // Keep the last discovered maps when a reload (preferred or fallback) carries
  // no v5 metadata, so an active entitlement known only through that metadata
  // stays recognized. The cache is per session; env maps remain authoritative.
  const hasDiscoveredV5Maps =
    Object.keys(discoveredOfferingProductPlans).length > 0 ||
    Object.keys(offeringMaps.entitlementPlans).length > 0
  if (hasDiscoveredV5Maps) {
    latestOfferingV5ProductPlans = discoveredOfferingProductPlans
    latestOfferingV5EntitlementPlans = offeringMaps.entitlementPlans
  }

  const v5ProductPlans = getRevenueCatV5ProductPlanMap()
  const v5PackagePlans = offeringMaps.packagePlans
  const legacyProductTiers = getRevenueCatLegacyProductTierMap()

  const packagesByPlanId = new Map<string, PurchasesPackage>()
  const plans = packages
    .map((aPackage) => {
      const plan = mapPackageToPlan(
        aPackage,
        v5ProductPlans,
        v5PackagePlans,
        legacyProductTiers
      )
      packagesByPlanId.set(plan.id, aPackage)
      return plan
    })
    .sort(comparePlans)

  latestPackagesByPlanId = new Map(
    plans
      .map((plan) => [plan.id, packagesByPlanId.get(plan.id)] as const)
      .filter(
        (entry): entry is readonly [string, PurchasesPackage] =>
          typeof entry[1] !== "undefined"
      )
  )

  return plans
}

export async function loadRevenueCatCreditProducts(
  appUserID: string | undefined,
  productIdentifiers: string[]
): Promise<NativeCreditProduct[]> {
  await initRevenueCatPurchases(appUserID)
  requireNativePurchaseSupport()

  const identifiers = [...new Set(productIdentifiers.filter(Boolean))]
  if (identifiers.length === 0) {
    latestCreditProductsByProductId = new Map()
    return []
  }

  const { PRODUCT_CATEGORY, Purchases } = await getRevenueCatModule()
  const { products } = await withTimeout(
    Purchases.getProducts({
      productIdentifiers: identifiers,
      type: PRODUCT_CATEGORY.NON_SUBSCRIPTION,
    }),
    REVENUECAT_PRODUCTS_TIMEOUT_MS,
    isNativeAndroidPlatform()
      ? "Timed out loading Google Play credit products."
      : "Timed out loading App Store credit products."
  )

  const productsById = new Map(
    products.map((product) => [product.identifier, product] as const)
  )
  latestCreditProductsByProductId = productsById

  if (ENABLE_REVENUECAT_DEBUG) {
    console.info("[RevenueCat] credit products loaded", {
      requestedProductIds: identifiers,
      productIds: products.map((product) => product.identifier),
    })
  }

  return identifiers
    .map((identifier) => productsById.get(identifier))
    .filter(
      (product): product is PurchasesStoreProduct =>
        typeof product !== "undefined"
    )
    .map(mapStoreProductToCreditProduct)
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

async function getCreditProduct(
  appUserID: string | undefined,
  productIdentifier: string
): Promise<PurchasesStoreProduct> {
  const cachedProduct = latestCreditProductsByProductId.get(productIdentifier)
  if (cachedProduct) return cachedProduct

  await loadRevenueCatCreditProducts(appUserID, [productIdentifier])
  const reloadedProduct = latestCreditProductsByProductId.get(productIdentifier)
  if (!reloadedProduct) {
    throw new Error("Selected credit pack is no longer available.")
  }

  return reloadedProduct
}

export function hasActiveRevenueCatEntitlement(
  customerInfo: CustomerInfo
): boolean {
  const active = customerInfo.entitlements.active ?? {}
  if (typeof active[getRevenueCatEntitlementId()] !== "undefined") {
    return true
  }
  return Object.keys(getRevenueCatV5EntitlementPlanMap()).some(
    (entitlementId) => typeof active[entitlementId] !== "undefined"
  )
}

export function hasActiveRevenueCatProduct(
  customerInfo: CustomerInfo,
  productIdentifier: string
): boolean {
  return (customerInfo.activeSubscriptions ?? []).some((activeId) =>
    revenueCatProductIdsMatch(activeId, productIdentifier)
  )
}

export function hasActiveRevenueCatPurchase(
  customerInfo: CustomerInfo,
  productIdentifier?: string
): boolean {
  if (hasActiveRevenueCatEntitlement(customerInfo)) return true

  const activeSubscriptions = customerInfo.activeSubscriptions ?? []
  if (productIdentifier) {
    return hasActiveRevenueCatProduct(customerInfo, productIdentifier)
  }
  return activeSubscriptions.length > 0
}

export function hasRevenueCatCancelledRenewal(
  customerInfo: CustomerInfo
): boolean {
  return (customerInfo.activeSubscriptions ?? []).some((productIdentifier) => {
    const subscription =
      customerInfo.subscriptionsByProductIdentifier?.[productIdentifier]
    return (
      subscription?.willRenew === false || !!subscription?.unsubscribeDetectedAt
    )
  })
}

export async function loadRevenueCatCustomerInfo(
  appUserID: string | undefined
): Promise<CustomerInfo> {
  if (!appUserID) {
    throw new Error("A signed-in Ditto account is required to load purchases.")
  }

  await initRevenueCatPurchases(appUserID)
  requireNativePurchaseSupport()

  const { Purchases } = await getRevenueCatModule()
  const { customerInfo } = await Purchases.getCustomerInfo()
  logCustomerInfo("customer info loaded", customerInfo)
  return customerInfo
}

export async function syncRevenueCatCustomerInfo(
  appUserID: string | undefined,
  reason: string
): Promise<CustomerInfo> {
  await initRevenueCatPurchases(appUserID)
  requireNativePurchaseSupport()

  const { Purchases } = await getRevenueCatModule()
  const customerInfo = await syncAndReloadCustomerInfo(Purchases, reason)
  if (customerInfo) return customerInfo

  const fallback = await Purchases.getCustomerInfo()
  logCustomerInfo(
    `customer info after ${reason} fallback`,
    fallback.customerInfo
  )
  return fallback.customerInfo
}

export async function preflightRevenueCatSubscriptionPurchase(
  appUserID: string | undefined
): Promise<void> {
  if (!appUserID) {
    throw new Error("A signed-in Ditto account is required to subscribe.")
  }

  await initRevenueCatPurchases(appUserID)
  requireNativePurchaseSupport()

  const { Purchases } = await getRevenueCatModule()
  logRevenueCatDebug(
    `checking ${getRevenueCatStoreName()} receipt ownership before subscription`
  )
  try {
    await Purchases.syncPurchases()
  } catch (error) {
    logRevenueCatDebug("subscription ownership preflight failed", error)
    if (revenueCatErrorCode(error) === MISSING_RECEIPT_FILE_ERROR_CODE) return
    throw error
  }
}

export interface PurchaseRevenueCatPlanOptions {
  oldProductIdentifier?: string | null
  replacementMode?: "immediate" | "deferred"
}

export async function purchaseRevenueCatPlan(
  appUserID: string | undefined,
  planId: string,
  options?: PurchaseRevenueCatPlanOptions
): Promise<NativePurchaseResult> {
  await initRevenueCatPurchases(appUserID)
  const aPackage = await getPackageForPlan(appUserID, planId)
  const { Purchases } = await getRevenueCatModule()
  const oldProductId = options?.oldProductIdentifier?.trim()
  const useAndroidProductChange =
    isNativeAndroidPlatform() &&
    Boolean(oldProductId) &&
    oldProductId !== aPackage.product.identifier.trim()
  const replacementMode = (
    options?.replacementMode === "deferred"
      ? "DEFERRED"
      : "CHARGE_PRORATED_PRICE"
  ) as NonNullable<StoreProductChangeInfo["replacementMode"]>
  const result: MakePurchaseResult = await Purchases.purchasePackage(
    useAndroidProductChange && oldProductId
      ? {
          aPackage,
          storeProductChangeInfo: {
            oldProductIdentifier:
              revenueCatProductBaseId(oldProductId) ?? oldProductId,
            replacementMode,
          },
        }
      : { aPackage }
  )
  const productIdentifier =
    result.productIdentifier || aPackage.product.identifier
  let customerInfo = result.customerInfo
  logCustomerInfo("customer info after purchase", customerInfo)

  if (
    !hasActiveRevenueCatProduct(customerInfo, productIdentifier) &&
    !hasActiveRevenueCatEntitlement(customerInfo)
  ) {
    customerInfo =
      (await syncAndReloadCustomerInfo(Purchases, "purchase")) ?? customerInfo
  }
  const productActive = hasActiveRevenueCatProduct(
    customerInfo,
    productIdentifier
  )

  return {
    customerInfo,
    productIdentifier,
    entitlementActive: hasActiveRevenueCatEntitlement(customerInfo),
    productActive,
    purchaseActive: hasActiveRevenueCatPurchase(
      customerInfo,
      productIdentifier
    ),
  }
}

export async function purchaseRevenueCatCreditProduct(
  appUserID: string | undefined,
  productIdentifier: string
): Promise<NativeCreditPurchaseResult> {
  await initRevenueCatPurchases(appUserID)
  const product = await getCreditProduct(appUserID, productIdentifier)
  const { Purchases } = await getRevenueCatModule()
  const purchaseStartedAtMs = Date.now()
  let result: MakePurchaseResult
  try {
    result = await Purchases.purchaseStoreProduct({
      product,
    })
  } catch (error) {
    logRevenueCatDebug("credit purchase rejected", error)
    if (isRevenueCatPurchaseCancelled(error)) throw error

    const recovered = await recoverRevenueCatCreditPurchase(
      Purchases,
      product.identifier,
      purchaseStartedAtMs,
      "credit purchase rejection"
    )
    if (!recovered) throw error

    return {
      customerInfo: recovered.customerInfo,
      productIdentifier:
        recovered.transaction.productIdentifier || product.identifier,
      transactionIdentifier: recovered.transaction.transactionIdentifier,
      purchaseDate: recovered.transaction.purchaseDate,
      purchaseToken: recovered.transaction.purchaseToken,
    }
  }

  let transaction = result.transaction
  let customerInfo = result.customerInfo
  const purchasedProductIdentifier =
    result.productIdentifier ||
    transaction.productIdentifier ||
    product.identifier

  logCustomerInfo("customer info after credit purchase", customerInfo)

  if (!transaction.transactionIdentifier) {
    const recovered = await recoverRevenueCatCreditPurchase(
      Purchases,
      purchasedProductIdentifier,
      purchaseStartedAtMs,
      "credit purchase without transaction identifier"
    )
    if (recovered) {
      customerInfo = recovered.customerInfo
      transaction = recovered.transaction
    }
  }

  if (!transaction.transactionIdentifier) {
    throw new Error(
      `${getRevenueCatStoreName()} completed the purchase, but Ditto could not find a transaction identifier.`
    )
  }

  return {
    customerInfo,
    productIdentifier: purchasedProductIdentifier,
    transactionIdentifier: transaction.transactionIdentifier,
    purchaseDate: transaction.purchaseDate,
    purchaseToken: transaction.purchaseToken,
  }
}

export async function restoreRevenueCatPurchases(
  appUserID: string | undefined
): Promise<NativePurchaseResult> {
  await initRevenueCatPurchases(appUserID)
  const { Purchases } = await getRevenueCatModule()
  const result = await Purchases.restorePurchases()
  let customerInfo = result.customerInfo
  logCustomerInfo("customer info after restore", customerInfo)

  if (!hasActiveRevenueCatPurchase(customerInfo)) {
    customerInfo =
      (await syncAndReloadCustomerInfo(Purchases, "restore")) ?? customerInfo
  }

  return {
    customerInfo,
    productIdentifier:
      customerInfo.activeSubscriptions?.[0] ??
      customerInfo.allPurchasedProductIdentifiers?.[0] ??
      "",
    entitlementActive: hasActiveRevenueCatEntitlement(customerInfo),
    productActive: (customerInfo.activeSubscriptions ?? []).length > 0,
    purchaseActive: hasActiveRevenueCatPurchase(customerInfo),
  }
}

export function isRevenueCatPurchaseCancelled(error: unknown): boolean {
  const candidate = objectRecord(error)
  if (!candidate) return false

  return (
    candidate.userCancelled === true ||
    candidate.code === PURCHASE_CANCELLED_ERROR_CODE
  )
}

export function resetRevenueCatPurchasesForTests(): void {
  if (!import.meta.env.DEV) return

  configuredAppUserID = null
  configurePromise = null
  latestPackagesByPlanId = new Map()
  latestCreditProductsByProductId = new Map()
  latestOfferingV5ProductPlans = {}
  latestOfferingV5EntitlementPlans = {}
  revenueCatModulePromise = null
}
