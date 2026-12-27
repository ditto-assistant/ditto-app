import { queryData } from "@/lib/queryData"
import "./UsageSettings.css"
import { useQuery } from "@tanstack/solid-query"
import {
  Check,
  Coins,
  CreditCard,
  ExternalLink,
  Loader2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  type CreditPack,
  getCreditPacks,
  refreshRevenueCatCreditPurchase,
} from "@/api/creditPacks"
import {
  DEFAULT_TOKEN_TOPUP_USD,
  estimateCreditCheckoutTotalCents,
  estimateCreditProcessingFeeCents,
  estimateTokenTopUpTokens,
  MAX_TOKEN_TOPUP_USD,
  MIN_TOKEN_TOPUP_USD,
  setupCreditFunding,
  startTokenCheckout,
} from "@/api/buyTokens"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { formatCredits, formatTokenBalance } from "@/lib/billingFormat"
import {
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"
import {
  getRevenueCatOwnershipConflictMessage,
  getRevenueCatStoreName,
  isRevenueCatOwnershipConflict,
  isRevenueCatPurchaseCancelled,
  loadRevenueCatCreditProducts,
  type NativeCreditProduct,
  purchaseRevenueCatCreditProduct,
  REVENUECAT_TRANSACTION_PENDING_CODE,
  REVENUECAT_VERIFICATION_UNAVAILABLE_CODE,
  revenueCatPurchaseErrorSummary,
} from "@/lib/revenueCatPurchases"
import { DITTO_WEB_USAGE_URL } from "@/lib/urls"
import { cn } from "@/lib/utils"
import { notifyError } from "@/lib/errors"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import { track } from "@/lib/analytics"
import PayWithTaoSection from "./PayWithTaoCard"
import type { JSX } from "@solidjs/web"

const CREDIT_PACK_STALE_TIME_MS = 5 * 60 * 1000
const CREDIT_PURCHASE_REFRESH_ATTEMPTS = 4
const CREDIT_PURCHASE_REFRESH_DELAY_MS = 1250
const WEB_TOP_UP_AMOUNTS_USD = [5, 25, 50, 100, 250, 500, 1000] as const

function formatUsdCents(cents: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    style: "currency",
  }).format(cents / 100)
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function shouldRetryCreditPurchaseRefresh(error: unknown) {
  const status = getErrorStatus(error)
  const code = getErrorCode(error)
  return (
    status === undefined ||
    code === REVENUECAT_TRANSACTION_PENDING_CODE ||
    status === 429 ||
    (typeof status === "number" && status >= 500)
  )
}

function creditPurchaseFailureMessage(
  t: ReturnType<typeof useT>,
  error: unknown,
  purchaseCompleted: boolean
): string {
  const storeName = getRevenueCatStoreName()
  if (isRevenueCatOwnershipConflict(error)) {
    return purchaseCompleted
      ? t(
          msg(
            "{{store}} completed the purchase, but this receipt is linked to another Ditto account. No Ditto credits were added. Sign in to the original Ditto account or contact support."
          ),
          { store: storeName }
        )
      : getRevenueCatOwnershipConflictMessage()
  }

  const code = getErrorCode(error)
  if (purchaseCompleted && code === REVENUECAT_TRANSACTION_PENDING_CODE) {
    return t(
      msg(
        "{{store}} completed the purchase, but RevenueCat is still publishing the transaction. No Ditto credits have been added yet. Open Billing settings again in a moment."
      ),
      { store: storeName }
    )
  }
  if (purchaseCompleted && code === REVENUECAT_VERIFICATION_UNAVAILABLE_CODE) {
    return t(
      msg(
        "{{store}} completed the purchase, but Ditto could not verify receipt ownership. No Ditto credits were added. Try again later or contact support."
      ),
      { store: storeName }
    )
  }

  const purchaseErrorSummary = revenueCatPurchaseErrorSummary(error)
  if (purchaseCompleted) {
    return t(
      msg(
        "{{store}} completed the purchase, but Ditto could not confirm the credits yet. Open Billing settings again in a moment."
      ),
      { store: storeName }
    )
  }
  if (purchaseErrorSummary)
    return t(msg("Unable to buy credits. {{summary}}"), {
      summary: purchaseErrorSummary,
    })
  return error instanceof Error
    ? error.message
    : t(msg("Unable to buy credits"))
}

async function refreshRevenueCatCreditPurchaseWithRetry(
  params: Parameters<typeof refreshRevenueCatCreditPurchase>[0]
) {
  let lastError: unknown

  for (
    let attempt = 0;
    attempt < CREDIT_PURCHASE_REFRESH_ATTEMPTS;
    attempt += 1
  ) {
    try {
      return await refreshRevenueCatCreditPurchase(params)
    } catch (error) {
      lastError = error
      if (
        attempt === CREDIT_PURCHASE_REFRESH_ATTEMPTS - 1 ||
        !shouldRetryCreditPurchaseRefresh(error)
      ) {
        throw error
      }
      await wait(CREDIT_PURCHASE_REFRESH_DELAY_MS)
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Unable to confirm credit purchase")
}

export type CreditBalanceSnapshot = {
  balance?: number | null
  testBalance?: number | null
}

function finiteBalance(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function balanceMeetsTarget(value: number | null | undefined, target: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= target
}

function latestDefinedBalance(...values: Array<number | null | undefined>) {
  const finiteValues = values.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value)
  )
  return finiteValues.length > 0 ? Math.max(...finiteValues) : undefined
}

function confirmedCreditBalanceSnapshot(
  refresh: Awaited<ReturnType<typeof refreshRevenueCatCreditPurchase>>,
  refetchedUser: CreditBalanceSnapshot | null | undefined
): CreditBalanceSnapshot {
  return {
    balance: latestDefinedBalance(refresh.balance, refetchedUser?.balance),
    testBalance: latestDefinedBalance(
      refresh.testBalance,
      refetchedUser?.testBalance
    ),
  }
}

function creditPurchaseConfirmed(
  refresh: Awaited<ReturnType<typeof refreshRevenueCatCreditPurchase>>,
  refetchedUser: CreditBalanceSnapshot | null | undefined,
  startingBalance: number,
  startingTestBalance: number
) {
  const creditedTokens = refresh.creditedTokens ?? 0
  if (creditedTokens <= 0) return false

  const productionTarget = startingBalance + creditedTokens
  const testTarget = startingTestBalance + creditedTokens

  return (
    balanceMeetsTarget(refresh.balance, productionTarget) ||
    balanceMeetsTarget(refresh.testBalance, testTarget) ||
    balanceMeetsTarget(refetchedUser?.balance, productionTarget) ||
    balanceMeetsTarget(refetchedUser?.testBalance, testTarget)
  )
}

function sortCreditPacks(a: CreditPack, b: CreditPack) {
  const sortDelta = (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  if (sortDelta !== 0) return sortDelta

  return a.tokens - b.tokens
}

export const NativeCreditTopUpSection: Component<{
  footer?: JSX.Element
  onPurchaseConfirmed?: (snapshot: CreditBalanceSnapshot) => void
  showWebPurchaseLink?: boolean
}> = (props) => {
  const t = useT()
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const [purchasingProductId, setPurchasingProductId] = createSignal<
    string | null
  >(null)
  const [selectedProductId, setSelectedProductId] = createSignal<string | null>(
    null
  )

  const packsQuery = useQuery(() => ({
    queryKey: ["creditPacks"],
    queryFn: getCreditPacks,
    staleTime: CREDIT_PACK_STALE_TIME_MS,
    enabled: true,
  }))

  const creditPacks = createMemo(() => {
    if (packsQuery.isPending) return []
    return [...(queryData(packsQuery)?.packs ?? [])].sort(sortCreditPacks)
  })
  const productIds = createMemo(() =>
    creditPacks().map((pack) => pack.revenueCatProductId)
  )
  const hasProductIds = createMemo(() => productIds().length > 0)

  const productsQuery = useQuery(() => {
    const ids = productIds()
    const appUserID = authUser()?.uid
    return {
      queryKey: ["revenuecat-credit-products", appUserID, ...ids],
      queryFn: () => loadRevenueCatCreditProducts(appUserID, ids),
      staleTime: CREDIT_PACK_STALE_TIME_MS,
      enabled: !!appUserID && !packsQuery.isPending && ids.length > 0,
    }
  })

  const nativeProducts = createMemo(() => {
    if (productsQuery.isPending) return []
    return queryData(productsQuery) ?? []
  })
  const productsById = createMemo(() => {
    const entries = nativeProducts().map(
      (product) => [product.productId, product] as const
    )
    return new Map<string, NativeCreditProduct>(entries)
  })
  const visiblePacks = createMemo(() =>
    creditPacks().filter((pack) => productsById().has(pack.revenueCatProductId))
  )
  const selectedPack = createMemo(
    () =>
      visiblePacks().find(
        (pack) => pack.revenueCatProductId === selectedProductId()
      ) ??
      visiblePacks()[0] ??
      null
  )
  const isNativeCreditPackLoading = createMemo(
    () => packsQuery.isPending || (hasProductIds() && productsQuery.isPending)
  )
  const isNativeCreditPackError = createMemo(
    () => packsQuery.isError || (hasProductIds() && productsQuery.isError)
  )
  const isBusy = () => purchasingProductId() !== null

  const handleNativePurchase = async (pack: CreditPack) => {
    const appUserID = authUser()?.uid
    if (!appUserID) {
      toast.error(t(msg("You must be signed in to buy credits")))
      return
    }
    if (userQuery.isPending || userQuery.isError || !queryData(userQuery)) {
      toast.error(t(msg("Your billing profile is not available yet")))
      return
    }

    const productId = pack.revenueCatProductId
    setPurchasingProductId(productId)
    let purchaseCompleted = false
    const startingBalance = finiteBalance(queryData(userQuery)?.balance)
    const startingTestBalance = finiteBalance(queryData(userQuery)?.testBalance)
    try {
      const purchase = await purchaseRevenueCatCreditProduct(
        appUserID,
        productId
      )
      purchaseCompleted = true
      toast.info(t(msg("Purchase received. Confirming credits.")))
      const refresh = await refreshRevenueCatCreditPurchaseWithRetry({
        productIdentifier: purchase.productIdentifier,
        transactionIdentifier: purchase.transactionIdentifier,
        purchaseDate: purchase.purchaseDate,
        purchaseToken: purchase.purchaseToken,
      })
      const refetchedUser = await userQuery.refetch()
      if (
        !creditPurchaseConfirmed(
          refresh,
          refetchedUser.data,
          startingBalance,
          startingTestBalance
        )
      ) {
        throw new Error("Ditto did not return an increased credit balance")
      }
      props.onPurchaseConfirmed?.(
        confirmedCreditBalanceSnapshot(refresh, refetchedUser.data)
      )
      toast.success(
        refresh.alreadyProcessed
          ? t(msg("Credits already added"))
          : t(msg("Credits added"))
      )
    } catch (error) {
      if (isRevenueCatPurchaseCancelled(error)) {
        const summary = revenueCatPurchaseErrorSummary(error)
        toast.info(
          summary
            ? t(msg("Purchase was not completed. {{summary}}"), { summary })
            : t(msg("Purchase was not completed."))
        )
        return
      }
      toast.error(creditPurchaseFailureMessage(t, error, purchaseCompleted))
    } finally {
      setPurchasingProductId(null)
    }
  }

  return (
    <div class="space-y-3">
      <Show
        when={!isNativeCreditPackLoading()}
        fallback={
          <div class="-mx-4 flex gap-3 overflow-hidden px-4 pb-1">
            <Skeleton class="h-44 w-[min(76vw,18rem)] shrink-0 rounded-lg sm:w-72" />
            <Skeleton class="h-44 w-[min(76vw,18rem)] shrink-0 rounded-lg sm:w-72" />
            <Skeleton class="h-44 w-[min(76vw,18rem)] shrink-0 rounded-lg sm:w-72" />
          </div>
        }
      >
        <Show
          when={!isNativeCreditPackError()}
          fallback={
            <div class="rounded-md border bg-background/60 p-4 text-sm text-muted-foreground">
              <T>Credit packs are not available right now.</T>
            </div>
          }
        >
          <Show
            when={visiblePacks().length > 0}
            fallback={
              <div class="rounded-md border bg-background/60 p-4 text-sm text-muted-foreground">
                <T>Credit packs are not available right now.</T>
              </div>
            }
          >
            <div class="-mx-4 overflow-x-auto px-4 pb-2">
              <div class="flex gap-3">
                <For each={visiblePacks()}>
                  {(pack) => {
                    const product = () =>
                      productsById().get(pack.revenueCatProductId)
                    const isSelected = () =>
                      selectedPack()?.revenueCatProductId ===
                      pack.revenueCatProductId
                    const isPurchasing = () =>
                      purchasingProductId() === pack.revenueCatProductId
                    return (
                      <button
                        type="button"
                        class={cn(
                          "flex min-h-44 w-[min(78vw,18rem)] shrink-0 flex-col rounded-lg border bg-background/60 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-72",
                          isSelected()
                            ? "border-primary bg-primary/10 text-foreground"
                            : "hover:bg-muted/45",
                          isBusy() && !isPurchasing()
                            ? "cursor-not-allowed opacity-60"
                            : ""
                        )}
                        disabled={isBusy()}
                        aria-pressed={isSelected() ? "true" : "false"}
                        onClick={() =>
                          setSelectedProductId(pack.revenueCatProductId)
                        }
                      >
                        <div class="flex items-start justify-between gap-3">
                          <div>
                            <div class="text-xs font-medium uppercase text-muted-foreground">
                              <T>Credit pack</T>
                            </div>
                            <div class="mt-2 text-2xl font-semibold tracking-tight">
                              {product()?.priceText ?? ""}
                            </div>
                          </div>
                          <Show when={isPurchasing()}>
                            <Loader2 class="h-4 w-4 animate-spin text-primary" />
                          </Show>
                        </div>
                        <div class="mt-3">
                          <div class="text-xs font-medium uppercase text-muted-foreground">
                            <T>Credits</T>
                          </div>
                          <div class="mt-0.5 text-sm font-semibold text-foreground">
                            {formatTokenBalance(pack.tokens, t)}
                          </div>
                        </div>
                        <Show when={isSelected() || isPurchasing()}>
                          <span class="mt-auto flex items-center gap-1 pt-4 text-xs font-medium text-primary">
                            <Show
                              when={isPurchasing()}
                              fallback={<Check class="h-3.5 w-3.5" />}
                            >
                              <Loader2 class="h-3.5 w-3.5 animate-spin" />
                            </Show>
                            {isPurchasing() ? (
                              <T>Purchasing</T>
                            ) : (
                              <T>Selected</T>
                            )}
                          </span>
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
            </div>
            <Button
              class="w-full"
              disabled={
                isBusy() ||
                !selectedPack() ||
                userQuery.isPending ||
                userQuery.isError ||
                !untrack(() => queryData(userQuery))
              }
              onClick={() => {
                const pack = selectedPack()
                if (pack) void handleNativePurchase(pack)
              }}
            >
              <Show
                when={isBusy()}
                fallback={
                  <>
                    <CreditCard class="h-4 w-4" />
                    <Show
                      when={isNativeAndroidPlatform()}
                      fallback={<T>Purchase with Apple</T>}
                    >
                      <T>Purchase with Google Play</T>
                    </Show>
                  </>
                }
              >
                <Loader2 class="h-4 w-4 animate-spin" />
                <T>Purchasing</T>
              </Show>
            </Button>
          </Show>
        </Show>
      </Show>

      <Show when={props.showWebPurchaseLink}>
        <Button
          as="a"
          href={DITTO_WEB_USAGE_URL}
          target="_blank"
          rel="noopener noreferrer"
          class="w-full"
          variant="outline"
        >
          <ExternalLink class="h-4 w-4" />
          <T>Buy credits on web</T>
        </Button>
      </Show>

      {props.footer}
    </div>
  )
}

const CreditTopUpCard: Component<{
  showBalance?: boolean
  companyId?: string
  embedded?: boolean
}> = (props) => {
  const t = useT()
  const userQuery = useUser()
  const [webTopUpUsdInput, setWebTopUpUsdInput] = createSignal(
    String(props.embedded ? WEB_TOP_UP_AMOUNTS_USD[0] : DEFAULT_TOKEN_TOPUP_USD)
  )
  const [isStartingWebCheckout, setIsStartingWebCheckout] = createSignal(false)
  const [needsBillingDetails, setNeedsBillingDetails] = createSignal(false)
  const [fundingUnavailable, setFundingUnavailable] = createSignal(false)
  const isNativeIOS = isNativeIOSPlatform()
  const isOtherNative = isNativePlatform() && !isNativeIOS

  const balance = createMemo(() => {
    if (userQuery.isPending || userQuery.isError) return undefined
    void userQuery.dataUpdatedAt
    return untrack(() => queryData(userQuery))?.balance
  })
  const isUserReady = (): boolean => {
    if (props.companyId) return true
    if (userQuery.isPending || userQuery.isError) return false
    void userQuery.dataUpdatedAt
    return !!untrack(() => queryData(userQuery))
  }
  const webTopUpUsd = createMemo(() => {
    const value = webTopUpUsdInput().trim()
    if (!/^\d+$/.test(value)) return null
    const amount = Number(value)
    return Number.isSafeInteger(amount) ? amount : null
  })
  const webTopUpError = createMemo(() => {
    const amount = webTopUpUsd()
    if (amount === null || amount < MIN_TOKEN_TOPUP_USD) {
      return t(msg("Enter a whole-dollar amount of at least ${{min}}."), {
        min: MIN_TOKEN_TOPUP_USD,
      })
    }
    if (amount > MAX_TOKEN_TOPUP_USD) {
      return t(msg("Enter a whole-dollar amount of at most ${{max}}."), {
        max: MAX_TOKEN_TOPUP_USD.toLocaleString("en-US"),
      })
    }
    return null
  })
  const estimatedWebTopUpTokens = createMemo(() => {
    const amount = webTopUpUsd()
    if (
      amount === null ||
      amount < MIN_TOKEN_TOPUP_USD ||
      amount > MAX_TOKEN_TOPUP_USD
    )
      return null
    return estimateTokenTopUpTokens(amount)
  })
  // Show credit packs in B credits (no dollar-value conversion on credits).
  const estimatedWebTopUpLabel = createMemo(() => {
    const tokens = estimatedWebTopUpTokens()
    return tokens === null ? t(msg("Select amount")) : formatCredits(tokens, t)
  })
  const estimatedCheckoutSummary = createMemo(() => {
    const amount = webTopUpUsd()
    const tokens = estimatedWebTopUpTokens()
    if (
      amount === null ||
      tokens === null ||
      amount < MIN_TOKEN_TOPUP_USD ||
      amount > MAX_TOKEN_TOPUP_USD
    )
      return null
    const feeCents = estimateCreditProcessingFeeCents(amount)
    const totalCents = estimateCreditCheckoutTotalCents(amount)
    return {
      creditsLabel: formatCredits(tokens, t),
      packPriceLabel: formatUsdCents(amount * 100),
      feeLabel: formatUsdCents(feeCents),
      subtotalLabel: formatUsdCents(totalCents),
    }
  })
  const isBusy = () => isStartingWebCheckout()

  const handleWebCheckout = async () => {
    if (!isUserReady()) {
      toast.error(t(msg("Your billing profile is not available yet")))
      return
    }
    const amount = webTopUpUsd()
    const error = webTopUpError()
    if (amount === null || error) {
      toast.error(error ?? t(msg("Enter a valid credit top-up amount")))
      return
    }

    setFundingUnavailable(false)
    setIsStartingWebCheckout(true)
    try {
      track("credit_top_up", {
        action: "checkout",
        method: "card",
        amount_usd: amount,
      })
      // false: the simulator opened the demo handoff instead of leaving.
      if (
        (await (props.companyId
          ? startTokenCheckout(amount, props.companyId)
          : startTokenCheckout(amount))) === false
      )
        setIsStartingWebCheckout(false)
    } catch (error) {
      const code = getErrorCode(error)
      if (code === "billing_details_required") setNeedsBillingDetails(true)
      else if (
        code === "funding_policy_unavailable" ||
        code === "unsupported_payment_rail"
      )
        setFundingUnavailable(true)
      else
        notifyError(error, t, {
          operation: t(msg("Unable to start credit checkout")),
          where: "Settings › Billing",
        })
      setIsStartingWebCheckout(false)
    }
  }

  const prepareFunding = async () => {
    if (isStartingWebCheckout()) return
    if (!isUserReady()) {
      toast.error(t(msg("Your billing profile is not available yet")))
      return
    }
    setIsStartingWebCheckout(true)
    try {
      if (import.meta.env.VITE_SIMULATOR) {
        const { showDemoHandoff } = await import("@/simulator/demoHandoff")
        showDemoHandoff()
        setIsStartingWebCheckout(false)
        return
      }
      const result = await (props.companyId
        ? setupCreditFunding(props.companyId)
        : setupCreditFunding())
      setNeedsBillingDetails(false)
      window.location.assign(result.url)
    } catch (error) {
      setIsStartingWebCheckout(false)
      const code = getErrorCode(error)
      if (
        code === "funding_policy_unavailable" ||
        code === "unsupported_payment_rail"
      ) {
        setNeedsBillingDetails(false)
        setFundingUnavailable(true)
      } else
        notifyError(error, t, {
          operation: t(msg("Unable to prepare billing details")),
          where: "Settings › Billing",
        })
    }
  }

  const content = () => (
    <>
      <Show when={!props.companyId && props.showBalance !== false}>
        <SettingsRow
          title={<T>Current balance</T>}
          action={
            <Show
              when={!userQuery.isPending}
              fallback={<Skeleton class="h-4 w-16 rounded" />}
            >
              <span class="text-sm font-medium tabular-nums">
                {userQuery.isError
                  ? t(msg("Unavailable"))
                  : formatCredits(balance(), t)}
              </span>
            </Show>
          }
        />
      </Show>

      <Show when={!props.companyId && userQuery.isError}>
        <SettingsRow
          tone="warning"
          role="alert"
          title={<T>Balance unavailable</T>}
          description={
            <T>
              Ditto could not verify your credit balance. Purchases stay
              disabled until it loads.
            </T>
          }
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="min-h-11"
              onClick={() => void userQuery.refetch()}
            >
              <T>Try again</T>
            </Button>
          }
        />
      </Show>

      <div class="credit-top-up-body p-4">
        <Switch>
          <Match when={!isNativePlatform()}>
            <div class="space-y-3">
              <div class="space-y-3">
                <div class="grid grid-cols-4 gap-2 sm:grid-cols-7">
                  <For each={WEB_TOP_UP_AMOUNTS_USD}>
                    {(amount) => (
                      <Button
                        type="button"
                        aria-pressed={
                          webTopUpUsd() === amount ? "true" : "false"
                        }
                        variant={
                          webTopUpUsd() === amount ? "default" : "outline"
                        }
                        class="min-h-11 rounded-full px-1 font-semibold tabular-nums"
                        onClick={() => {
                          setWebTopUpUsdInput(String(amount))
                          track("credit_top_up", {
                            action: "preset",
                            amount_usd: amount,
                          })
                        }}
                      >
                        ${amount.toLocaleString("en-US")}
                      </Button>
                    )}
                  </For>
                </div>
                <div class="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div class="min-w-0 flex-1">
                    <Label for="credit-top-up-usd">
                      <T>Pack price (USD)</T>
                    </Label>
                    <div class="relative mt-2">
                      <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                        $
                      </span>
                      <Input
                        id="credit-top-up-usd"
                        type="number"
                        min={MIN_TOKEN_TOPUP_USD}
                        max={MAX_TOKEN_TOPUP_USD}
                        step="1"
                        inputmode="numeric"
                        value={webTopUpUsdInput()}
                        class="pl-7"
                        aria-invalid={webTopUpError() ? "true" : undefined}
                        aria-describedby={
                          webTopUpError() ? "credit-top-up-error" : undefined
                        }
                        onInput={(event) =>
                          setWebTopUpUsdInput(event.currentTarget.value)
                        }
                      />
                    </div>
                  </div>
                  <div class="shrink-0 sm:min-w-32 sm:text-right">
                    <div class="text-xs font-medium text-muted-foreground">
                      <T>You get</T>
                    </div>
                    <div class="mt-1 text-sm font-semibold tabular-nums">
                      {estimatedWebTopUpLabel()}
                    </div>
                  </div>
                </div>
                <Show when={webTopUpError()}>
                  {(error) => (
                    <div
                      id="credit-top-up-error"
                      role="alert"
                      class="text-xs text-destructive"
                    >
                      {error()}
                    </div>
                  )}
                </Show>
                <Show when={estimatedCheckoutSummary()}>
                  {(summary) => (
                    <div
                      data-testid="credit-top-up-fee-summary"
                      class="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs tabular-nums"
                    >
                      <Show
                        when={props.embedded}
                        fallback={
                          <>
                            {" "}
                            <div class="flex items-center justify-between text-muted-foreground">
                              <span>
                                <T>You receive</T>
                              </span>
                              <span class="font-semibold text-foreground">
                                {summary().creditsLabel}
                              </span>
                            </div>
                            <div class="flex items-center justify-between text-muted-foreground">
                              <span>
                                <T>Pack price</T>
                              </span>
                              <span class="font-medium text-foreground">
                                {summary().packPriceLabel}
                              </span>
                            </div>
                            <div class="flex items-center justify-between text-muted-foreground">
                              <span>
                                <T>Payment processing fee (Stripe)</T>
                              </span>
                              <span class="font-medium text-foreground">
                                {summary().feeLabel}
                              </span>
                            </div>
                            <div class="flex items-center justify-between border-t pt-1.5 font-medium text-foreground">
                              <span>
                                <T>Checkout total (before tax)</T>
                              </span>
                              <span>{summary().subtotalLabel}</span>
                            </div>
                            <p class="pt-0.5 text-pretty text-[11px] text-muted-foreground">
                              <T>
                                One-time charge only — does not enable
                                auto-refill. Processing fees and sales tax do
                                not add credits.
                              </T>
                            </p>
                          </>
                        }
                      >
                        <div class="flex flex-wrap items-baseline justify-between gap-1">
                          <span class="font-medium">
                            <T>Card total before tax</T>
                          </span>
                          <span class="text-sm font-semibold">
                            {summary().subtotalLabel}
                          </span>
                        </div>
                        <p class="text-muted-foreground">
                          <T>
                            Includes a <Var>{summary().feeLabel}</Var> Stripe
                            fee. This one-time payment won’t enable auto-refill.
                          </T>
                        </p>
                      </Show>
                    </div>
                  )}
                </Show>
              </div>
              <Show when={needsBillingDetails()}>
                <p role="status" class="text-sm">
                  <T>
                    Save your billing address and supported payment method with
                    Stripe, then return to buy credits. This does not enable
                    auto-refill.
                  </T>
                </p>
                <Button
                  variant="outline"
                  disabled={isBusy()}
                  onClick={prepareFunding}
                >
                  <T>Prepare billing details</T>
                </Button>
              </Show>
              <Show when={fundingUnavailable()}>
                <p role="alert" class="text-sm">
                  <T>
                    Credit purchases are paused because the payment or tax
                    policy could not be verified. No credits or charges were
                    created. Try again after billing support confirms
                    availability.
                  </T>
                </p>
              </Show>
              <Button
                class="w-full"
                disabled={
                  isBusy() ||
                  !!webTopUpError() ||
                  !isUserReady() ||
                  needsBillingDetails()
                }
                onClick={handleWebCheckout}
              >
                <Show
                  when={isStartingWebCheckout()}
                  fallback={
                    <>
                      <CreditCard class="h-4 w-4" />
                      <Show when={props.embedded} fallback={<T>Buy credits</T>}>
                        <T>Pay by card</T>
                      </Show>
                    </>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                  <T>Opening checkout</T>
                </Show>
              </Button>
              <Show when={props.embedded && !props.companyId}>
                <PayWithTaoSection
                  usd={webTopUpError() ? null : webTopUpUsd()}
                />
              </Show>
            </div>
          </Match>

          <Match when={isNativePlatform() && !!props.companyId}>
            <p role="status">
              <T>
                Org credit purchases are available in the web billing controls.
              </T>
            </p>
          </Match>

          <Match when={isOtherNative}>
            <Button
              as="a"
              href={DITTO_WEB_USAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              class="w-full"
              variant="outline"
            >
              <ExternalLink class="h-4 w-4" />
              <T>Buy credits on web</T>
            </Button>
          </Match>
          <Match when={isNativeIOS}>
            <NativeCreditTopUpSection />
          </Match>
        </Switch>
      </div>
    </>
  )

  return (
    <Show
      when={!props.embedded}
      fallback={<div class="credit-top-up-settings">{content()}</div>}
    >
      <SettingsGroup
        class="credit-top-up-settings"
        title={
          <span class="flex items-center gap-2">
            <Coins class="h-4 w-4 text-muted-foreground" />
            <T>Buy credits</T>
          </span>
        }
        description={
          // App Store packs can cost less than the web minimum.
          <Show
            when={!isNativeIOS}
            fallback={
              <T>
                A one-time purchase. It does not start a subscription or
                auto-refill.
              </T>
            }
          >
            <T>
              A one-time credit pack from $<Var>{MIN_TOKEN_TOPUP_USD}</Var> plus
              a Stripe processing fee. It does not start a subscription or
              auto-refill.
            </T>
          </Show>
        }
      >
        {content()}
      </SettingsGroup>
    </Show>
  )
}

export default CreditTopUpCard
