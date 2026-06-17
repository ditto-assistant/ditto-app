import { useQuery } from "@tanstack/solid-query"
import {
  AlertCircle,
  Check,
  CreditCard,
  Loader2,
  RotateCcw,
  Sparkles,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { refreshRevenueCatSubscription } from "@/api/subscriptions"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import {
  isRevenueCatPurchaseCancelled,
  loadRevenueCatPlans,
  purchaseRevenueCatPlan,
  restoreRevenueCatPurchases,
} from "@/lib/revenueCatPurchases"
import { cn } from "@/lib/utils"

const RECONCILE_ATTEMPTS = 4
const RECONCILE_DELAY_MS = 1250
const TERMS_URL = "https://heyditto.ai/terms"
const PRIVACY_URL = "https://heyditto.ai/privacy"

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function isSubscribed(user: ReturnType<typeof useUser>["data"] | undefined) {
  return (user?.planTier ?? 0) > 0 || user?.subscriptionStatus === "active"
}

const NativeRevenueCatBillingCard: Component<{ embedded?: boolean }> = (
  props
) => {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const plansQuery = useQuery(() => ({
    queryKey: ["revenuecat-plans", authUser()?.uid],
    queryFn: () => loadRevenueCatPlans(authUser()?.uid),
    enabled: !!authUser()?.uid,
    staleTime: 5 * 60 * 1000,
  }))
  const [selectedPlanId, setSelectedPlanId] = createSignal<string | null>(null)
  const [purchasePlanId, setPurchasePlanId] = createSignal<string | null>(null)
  const [isRestoring, setIsRestoring] = createSignal(false)
  const [isReconciling, setIsReconciling] = createSignal(false)

  const plans = createMemo(() =>
    plansQuery.isLoading || plansQuery.isPending ? [] : (plansQuery.data ?? [])
  )
  const selectedPlan = createMemo(
    () =>
      plans().find((plan) => plan.id === selectedPlanId()) ?? plans()[0] ?? null
  )
  const account = () =>
    userQuery.isLoading || userQuery.isPending ? undefined : userQuery.data
  const hasSubscription = () => isSubscribed(account())
  const isBusy = () =>
    purchasePlanId() !== null || isRestoring() || isReconciling()

  const reconcileAccount = async (): Promise<boolean> => {
    let lastError: unknown
    setIsReconciling(true)
    try {
      for (let attempt = 0; attempt < RECONCILE_ATTEMPTS; attempt += 1) {
        try {
          await refreshRevenueCatSubscription()
        } catch (error) {
          lastError = error
        }

        const result = await userQuery.refetch()
        if (isSubscribed(result.data)) return true

        if (attempt < RECONCILE_ATTEMPTS - 1) {
          await wait(RECONCILE_DELAY_MS)
        }
      }
    } finally {
      setIsReconciling(false)
    }

    if (lastError instanceof Error) {
      throw lastError
    }
    return false
  }

  const handlePurchase = async () => {
    const plan = selectedPlan()
    const appUserID = authUser()?.uid
    if (!plan || !appUserID) return

    setPurchasePlanId(plan.id)
    try {
      await purchaseRevenueCatPlan(appUserID, plan.id)
      const confirmed = await reconcileAccount()
      if (confirmed) {
        toast.success("Subscription activated")
      } else {
        toast.info("Purchase received. We are still confirming your account.")
      }
    } catch (error) {
      if (isRevenueCatPurchaseCancelled(error)) return
      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to complete subscription"
      )
    } finally {
      setPurchasePlanId(null)
    }
  }

  const handleRestore = async () => {
    const appUserID = authUser()?.uid
    if (!appUserID) return

    setIsRestoring(true)
    try {
      await restoreRevenueCatPurchases(appUserID)
      const confirmed = await reconcileAccount()
      if (confirmed) {
        toast.success("Purchases restored")
      } else {
        toast.info("No active subscription was found for this account.")
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to restore purchases"
      )
    } finally {
      setIsRestoring(false)
    }
  }

  return (
    <div
      class={
        props.embedded
          ? "flex w-full flex-col"
          : "mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6"
      }
    >
      <Card class="rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-3">
          <CardTitle class="flex items-center gap-2 text-base">
            <CreditCard class="h-4 w-4 text-muted-foreground" />
            Ditto billing
          </CardTitle>
          <CardDescription>
            Subscribe with your Apple account. Ditto unlocks access after your
            account confirms the purchase.
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-5">
          <Show when={hasSubscription()}>
            <div class="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/10 p-3 text-sm">
              <Check class="mt-0.5 h-4 w-4 text-primary" />
              <div>
                <div class="font-medium">Subscription active</div>
                <div class="mt-0.5 text-muted-foreground">
                  Current plan tier: {account()?.planTier ?? 0}
                </div>
              </div>
            </div>
          </Show>

          <Show
            when={!plansQuery.isLoading && !plansQuery.isPending}
            fallback={
              <div class="grid gap-3 md:grid-cols-2">
                <Skeleton class="h-36 rounded-lg" />
                <Skeleton class="h-36 rounded-lg" />
              </div>
            }
          >
            <Show
              when={!plansQuery.isError}
              fallback={
                <div class="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
                  <AlertCircle class="mt-0.5 h-4 w-4 text-destructive" />
                  <div>
                    <div class="font-medium">Subscriptions unavailable</div>
                    <div class="mt-0.5 text-muted-foreground">
                      RevenueCat could not load the current offering.
                    </div>
                  </div>
                </div>
              }
            >
              <Show
                when={plans().length > 0}
                fallback={
                  <div class="rounded-md border bg-background/60 p-4 text-sm text-muted-foreground">
                    Subscription plans are not available right now.
                  </div>
                }
              >
                <div class="grid gap-3 md:grid-cols-2">
                  <For each={plans()}>
                    {(plan) => {
                      const isSelected = () => selectedPlan()?.id === plan.id
                      const isPurchasing = () => purchasePlanId() === plan.id
                      return (
                        <button
                          type="button"
                          class={cn(
                            "flex min-h-40 w-full flex-col rounded-lg border bg-background/60 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            isSelected()
                              ? "border-primary bg-primary/10 text-foreground"
                              : "hover:bg-muted/45"
                          )}
                          onClick={() => setSelectedPlanId(plan.id)}
                          disabled={isBusy()}
                          aria-pressed={isSelected()}
                        >
                          <div class="flex items-start justify-between gap-3">
                            <div>
                              <div class="text-sm font-semibold">
                                {plan.title}
                              </div>
                              <div class="mt-1 text-2xl font-semibold tracking-tight">
                                {plan.priceText}
                              </div>
                              <div class="mt-1 text-xs font-medium uppercase text-muted-foreground">
                                {plan.periodText}
                              </div>
                            </div>
                            <Show when={plan.introOfferText}>
                              <span class="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                                <Sparkles class="h-3 w-3" />
                                {plan.introOfferText}
                              </span>
                            </Show>
                          </div>
                          <p class="mt-3 line-clamp-2 text-sm text-muted-foreground">
                            {plan.description}
                          </p>
                          <Show when={isSelected() || isPurchasing()}>
                            <span class="mt-auto flex items-center gap-1 pt-4 text-xs font-medium text-primary">
                              <Show
                                when={isPurchasing()}
                                fallback={<Check class="h-3.5 w-3.5" />}
                              >
                                <Loader2 class="h-3.5 w-3.5 animate-spin" />
                              </Show>
                              {isPurchasing() ? "Purchasing" : "Selected"}
                            </span>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>

          <div class="flex flex-col gap-2 sm:flex-row">
            <Button
              class="w-full"
              disabled={isBusy() || plans().length === 0 || !selectedPlan()}
              onClick={handlePurchase}
            >
              <Show
                when={purchasePlanId() || isReconciling()}
                fallback={
                  <>
                    <CreditCard class="h-4 w-4" />
                    {hasSubscription()
                      ? "Change subscription"
                      : "Subscribe with Apple"}
                  </>
                }
              >
                <Loader2 class="h-4 w-4 animate-spin" />
                {isReconciling() ? "Finishing setup" : "Opening purchase"}
              </Show>
            </Button>
            <Button
              class="w-full sm:w-auto"
              variant="outline"
              disabled={isBusy()}
              onClick={handleRestore}
            >
              <Show
                when={isRestoring()}
                fallback={
                  <>
                    <RotateCcw class="h-4 w-4" />
                    Restore
                  </>
                }
              >
                <Loader2 class="h-4 w-4 animate-spin" />
                Restoring
              </Show>
            </Button>
          </div>

          <p class="text-xs leading-5 text-muted-foreground">
            Apple handles payment and subscription management. By subscribing,
            you agree to Ditto's{" "}
            <a
              href={TERMS_URL}
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium text-primary underline-offset-4 hover:underline"
            >
              Terms
            </a>{" "}
            and{" "}
            <a
              href={PRIVACY_URL}
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium text-primary underline-offset-4 hover:underline"
            >
              Privacy Policy
            </a>
            .
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

export default NativeRevenueCatBillingCard
