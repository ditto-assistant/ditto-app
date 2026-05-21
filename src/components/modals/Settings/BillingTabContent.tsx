import { useQuery } from "@tanstack/solid-query"
import {
  Check,
  CreditCard,
  ExternalLink,
  Loader2,
  Sparkles,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  createBillingPortalSession,
  createSubscriptionCheckoutSession,
  getSubscriptionTiers,
  type SubscriptionTier,
} from "@/api/subscriptions"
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
import { routes } from "@/firebaseConfig"
import { isNativePlatform } from "@/lib/platform"
import { cn } from "@/lib/utils"

const INFERENCE_TOKENS_PER_DOLLAR = 1_000_000_000
const TOKEN_PURCHASE_AMOUNTS = [5, 10, 25, 50, 100] as const
const dollarFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 0,
  style: "currency",
})

function formatDollarBalance(balance?: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    style: "currency",
  }).format((balance ?? 0) / INFERENCE_TOKENS_PER_DOLLAR)
}

function formatStatus(status?: string) {
  if (!status) return "Free"
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function monthlyPriceForTier(tier?: SubscriptionTier) {
  return tier?.prices.find((item) => item.interval === "month")
}

function normalizeSubscriptionAmount(amount: number) {
  return amount >= 100 ? amount / 100 : amount
}

function formatMonthlyPrice(tier?: SubscriptionTier) {
  const price = monthlyPriceForTier(tier)
  if (!price) return "Unavailable"
  const amount = normalizeSubscriptionAmount(price.amount)

  return `${new Intl.NumberFormat("en-US", {
    currency: price.currency.toUpperCase(),
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    style: "currency",
  }).format(amount)}/mo`
}

function formatTokenPurchaseAmount(amount: number) {
  return dollarFormatter.format(amount)
}

const BillingTabContent: Component<{ embedded?: boolean }> = (props) => {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const tiersQuery = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    staleTime: 5 * 60 * 1000,
  }))
  const [selectedPlanTier, setSelectedPlanTier] = createSignal<number | null>(
    null
  )
  const [selectedTokenAmount, setSelectedTokenAmount] = createSignal<number>(10)
  const [billingAction, setBillingAction] = createSignal<
    "checkout" | "portal" | "tokens" | null
  >(null)

  const user = () => (userQuery.isLoading ? undefined : userQuery.data)
  const paidTiers = createMemo(() => {
    if (tiersQuery.isLoading) return []
    return (tiersQuery.data?.tiers ?? []).filter((tier) =>
      monthlyPriceForTier(tier)
    )
  })
  const fallbackTier = () =>
    paidTiers().find((tier) => tier.mostPopular) ?? paidTiers()[0]
  const selectedTier = () =>
    paidTiers().find((tier) => tier.planTier === selectedPlanTier()) ??
    fallbackTier()

  const canManageSubscription = () => {
    const status = user()?.subscriptionStatus
    return (
      !!user()?.stripeCustomerID ||
      (status && status !== "free" && status !== "canceled")
    )
  }

  const handleSubscribe = async () => {
    const tier = selectedTier()
    const price = monthlyPriceForTier(tier)
    if (!tier || !price) {
      toast.error("Subscription tiers are unavailable")
      return
    }
    setBillingAction("checkout")
    try {
      const session = await createSubscriptionCheckoutSession({
        email: authUser()?.email || user()?.email,
        lookupKey: price.lookupKey,
        planTier: tier.planTier,
      })
      window.location.assign(session.url)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to start subscription checkout"
      )
      setBillingAction(null)
    }
  }

  const handleManageSubscription = async () => {
    setBillingAction("portal")
    try {
      const session = await createBillingPortalSession({
        stripeCustomerID: user()?.stripeCustomerID,
      })
      window.location.assign(session.url)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to open subscription portal"
      )
      setBillingAction(null)
    }
  }

  const submitTokenPurchaseForm = async () => {
    const currentAuthUser = authUser()
    if (!currentAuthUser?.email) {
      toast.error("Sign in with an email address before buying tokens")
      return
    }
    setBillingAction("tokens")
    try {
      const token = await currentAuthUser.getIdToken()
      const baseURL = `${window.location.origin}${window.location.pathname}`
      const successParams = new URLSearchParams({
        openModal: "settings",
        openTab: "usage",
        tokenSuccess: "true",
      })
      const cancelParams = new URLSearchParams({
        openModal: "settings",
        openTab: "usage",
      })
      const fields: Record<string, string> = {
        product_type: "ditto_tokens",
        user_id: currentAuthUser.uid,
        email: currentAuthUser.email,
        success_url: `${baseURL}?${successParams.toString()}`,
        cancel_url: `${baseURL}?${cancelParams.toString()}`,
        usd: String(selectedTokenAmount()),
        authorization: `Bearer ${token}`,
      }
      const form = document.createElement("form")
      form.method = "post"
      form.action = routes.checkoutSession
      form.style.display = "none"
      for (const [name, value] of Object.entries(fields)) {
        const input = document.createElement("input")
        input.type = "hidden"
        input.name = name
        input.value = value
        form.appendChild(input)
      }
      document.body.appendChild(form)
      form.submit()
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to start token checkout"
      )
      setBillingAction(null)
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
            Set up Ditto-managed provider access when you do not want to bring
            your own keys.
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-5">
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="rounded-md border bg-background/60 p-3">
              <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Status
              </div>
              <div class="mt-1 text-sm font-medium">
                {formatStatus(user()?.subscriptionStatus)}
              </div>
            </div>
            <div class="rounded-md border bg-background/60 p-3">
              <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Balance
              </div>
              <div class="mt-1 text-sm font-medium">
                {formatDollarBalance(user()?.balance)}
              </div>
            </div>
          </div>

          <Show
            when={!tiersQuery.isLoading}
            fallback={
              <div class="grid gap-3 md:grid-cols-3">
                <Skeleton class="h-36 rounded-lg" />
                <Skeleton class="h-36 rounded-lg" />
                <Skeleton class="h-36 rounded-lg" />
              </div>
            }
          >
            <Show
              when={paidTiers().length > 0}
              fallback={
                <div class="rounded-md border bg-background/60 p-4 text-sm text-muted-foreground">
                  Subscription tiers are not available right now.
                </div>
              }
            >
              <div class="grid gap-3 md:grid-cols-3">
                <For each={paidTiers()}>
                  {(tier) => {
                    const isSelected = () =>
                      selectedTier()?.planTier === tier.planTier
                    return (
                      <button
                        type="button"
                        class={cn(
                          "flex min-h-36 flex-col rounded-lg border bg-background/60 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          isSelected()
                            ? "border-primary bg-primary/10 text-foreground"
                            : "hover:bg-muted/45"
                        )}
                        onClick={() => setSelectedPlanTier(tier.planTier)}
                        aria-pressed={isSelected()}
                      >
                        <div class="flex items-start justify-between gap-3">
                          <div>
                            <div class="text-sm font-semibold">{tier.name}</div>
                            <div class="mt-1 text-2xl font-semibold tracking-tight">
                              {formatMonthlyPrice(tier)}
                            </div>
                          </div>
                          <Show when={tier.mostPopular}>
                            <span class="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                              <Sparkles class="h-3 w-3" />
                              Recommended
                            </span>
                          </Show>
                        </div>
                        <p class="mt-3 line-clamp-2 text-sm text-muted-foreground">
                          {tier.description}
                        </p>
                        <Show when={isSelected()}>
                          <span class="mt-auto flex items-center gap-1 pt-4 text-xs font-medium text-primary">
                            <Check class="h-3.5 w-3.5" />
                            Selected
                          </span>
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>
          </Show>

          <section class="border-t pt-5">
            <div class="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
              <div>
                <h3 class="text-sm font-semibold">Buy Ditto tokens</h3>
                <p class="mt-1 text-sm text-muted-foreground">
                  Add prepaid balance manually for Ditto-managed usage.
                </p>
              </div>
              <div class="text-sm font-medium text-foreground">
                {formatTokenPurchaseAmount(selectedTokenAmount())}
              </div>
            </div>
            <div
              class="mt-4 grid gap-1 rounded-lg border bg-background/60 p-1 sm:grid-cols-5"
              aria-label="Token purchase amount"
            >
              <For each={TOKEN_PURCHASE_AMOUNTS}>
                {(amount) => {
                  const isSelected = () => selectedTokenAmount() === amount
                  return (
                    <button
                      type="button"
                      class={cn(
                        "min-h-10 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isSelected()
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "text-muted-foreground hover:bg-muted/45 hover:text-foreground"
                      )}
                      aria-pressed={isSelected()}
                      onClick={() => setSelectedTokenAmount(amount)}
                    >
                      {formatTokenPurchaseAmount(amount)}
                    </button>
                  )
                }}
              </For>
            </div>
            <Show
              when={!isNativePlatform()}
              fallback={
                <div class="mt-3 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
                  Token checkout is available on the web app.
                </div>
              }
            >
              <Button
                class="mt-4 w-full"
                disabled={billingAction() !== null}
                onClick={submitTokenPurchaseForm}
              >
                <Show
                  when={billingAction() === "tokens"}
                  fallback={
                    <>
                      <CreditCard class="h-4 w-4" />
                      Buy {formatTokenPurchaseAmount(
                        selectedTokenAmount()
                      )}{" "}
                      tokens
                    </>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                  Opening checkout
                </Show>
              </Button>
            </Show>
          </section>

          <Show
            when={canManageSubscription()}
            fallback={
              <Button
                class="w-full"
                disabled={
                  billingAction() !== null ||
                  tiersQuery.isLoading ||
                  !selectedTier()
                }
                onClick={handleSubscribe}
              >
                <Show
                  when={billingAction() === "checkout"}
                  fallback={
                    <>
                      <CreditCard class="h-4 w-4" />
                      Set up Ditto billing for{" "}
                      {formatMonthlyPrice(selectedTier())}
                    </>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                  Opening checkout
                </Show>
              </Button>
            }
          >
            <Button
              class="w-full"
              variant="outline"
              disabled={billingAction() !== null}
              onClick={handleManageSubscription}
            >
              <Show
                when={billingAction() === "portal"}
                fallback={
                  <>
                    <ExternalLink class="h-4 w-4" />
                    Manage subscription
                  </>
                }
              >
                <Loader2 class="h-4 w-4 animate-spin" />
                Opening portal
              </Show>
            </Button>
          </Show>
        </CardContent>
      </Card>
    </div>
  )
}

export default BillingTabContent
