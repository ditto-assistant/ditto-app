import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  CreditCard,
  Edit3,
  ExternalLink,
  Loader2,
  LogOut,
  UserCircle,
  X,
} from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { User } from "@/api/getUser"
import {
  createBillingPortalSession,
  createSubscriptionCheckoutSession,
  getSubscriptionTiers,
  type SubscriptionTier,
} from "@/api/subscriptions"
import { updateUserName } from "@/api/updateUserName"
import { DittoHandleForm } from "@/components/DittoHandleForm"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { getErrorMessage } from "@/types/errors"

function formatStatus(status?: string) {
  if (!status) return "Free"
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

const INFERENCE_TOKENS_PER_DOLLAR = 1_000_000_000

function formatDollarBalance(balance?: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    style: "currency",
  }).format((balance ?? 0) / INFERENCE_TOKENS_PER_DOLLAR)
}

function formatSubscriptionPrice(tier?: SubscriptionTier) {
  const price = tier?.prices.find((item) => item.interval === "month")
  if (!price) return "Subscribe"
  const amount = price.amount / 100
  return `Subscribe for ${new Intl.NumberFormat("en-US", {
    currency: price.currency.toUpperCase(),
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    style: "currency",
  }).format(amount)}/mo`
}

interface NameEditFormProps {
  user: User & {
    uid: string
    displayName: string | null
  }
  onCancel: () => void
  onSuccess: () => void
}

const NameEditForm: Component<NameEditFormProps> = (props) => {
  const queryClient = useQueryClient()
  const [pending, setPending] = createSignal(false)

  const currentFirstName = () =>
    props.user.firstName || props.user.displayName?.split(" ")[0] || ""
  const currentLastName = () =>
    props.user.lastName || props.user.displayName?.split(" ")[1] || ""

  const updateNameAction = async (event: Event) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget as HTMLFormElement)
    const firstName = (formData.get("firstName") as string).trim()
    const lastName = (formData.get("lastName") as string).trim()
    if (!firstName || !lastName) {
      toast.error("Both first and last name are required")
      return
    }

    setPending(true)
    try {
      const result = await updateUserName({ firstName, lastName })
      if (result.err) {
        toast.error(`Failed to update name: ${getErrorMessage(result.err)}`)
        return
      }
      queryClient.setQueryData(["user", props.user.uid], result.ok)
      toast.success("Name updated")
      props.onSuccess()
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={updateNameAction} class="space-y-3">
      <div class="grid gap-3 sm:grid-cols-2">
        <Input
          name="firstName"
          placeholder="First name"
          aria-label="First name"
          value={currentFirstName()}
          required
          class="h-9"
        />
        <Input
          name="lastName"
          placeholder="Last name"
          aria-label="Last name"
          value={currentLastName()}
          required
          class="h-9"
        />
      </div>
      <div class="flex gap-2">
        <Button type="submit" size="sm" disabled={pending()}>
          <Show
            when={pending()}
            fallback={
              <>
                <Check class="h-4 w-4" />
                Save
              </>
            }
          >
            <Skeleton class="h-3 w-3 rounded-full" />
            Saving
          </Show>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={props.onCancel}
        >
          <X class="h-4 w-4" />
          Cancel
        </Button>
      </div>
    </form>
  )
}

interface AccountTabContentProps {
  onLogout: () => void
}

const AccountTabContent: Component<AccountTabContentProps> = (props) => {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const tiersQuery = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    staleTime: 5 * 60 * 1000,
  }))
  const userAvatar = useUserAvatar()
  const [isEditingName, setIsEditingName] = createSignal(false)
  const [billingAction, setBillingAction] = createSignal<
    "checkout" | "portal" | null
  >(null)
  const user = () => (userQuery.isLoading ? undefined : userQuery.data)
  const username = () => user()?.handle || user()?.username || ""
  const displayName = () => {
    const profile = user()
    if (profile?.firstName && profile.lastName) {
      return `${profile.firstName} ${profile.lastName}`
    }
    return authUser()?.displayName || "No name"
  }
  const hasActiveBilling = () => {
    const status = user()?.subscriptionStatus
    return (
      !!user()?.stripeCustomerID ||
      (status && status !== "free" && status !== "canceled") ||
      (user()?.balance ?? 0) > 0
    )
  }
  const checkoutTier = createMemo(() => {
    const tiers = tiersQuery.data?.tiers ?? []
    const paidTiers = tiers.filter((tier) =>
      tier.prices.some((price) => price.interval === "month")
    )
    return paidTiers.find((tier) => tier.mostPopular) ?? paidTiers[0]
  })
  const checkoutPrice = () =>
    checkoutTier()?.prices.find((price) => price.interval === "month")

  const handleSubscribe = async () => {
    const tier = checkoutTier()
    const price = checkoutPrice()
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

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      <div class="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
        <Card class="rounded-lg border bg-card/80 shadow-sm">
          <CardHeader class="pb-3">
            <CardTitle class="flex items-center gap-2 text-base">
              <UserCircle class="h-4 w-4 text-muted-foreground" />
              Account
            </CardTitle>
            <CardDescription>
              {authUser()?.email || user()?.email || "Signed in"}
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-5">
            <div class="flex flex-wrap items-center justify-between gap-4">
              <div class="flex min-w-0 items-center gap-3">
                <img
                  src={userAvatar || undefined}
                  alt="User avatar"
                  class="h-10 w-10 rounded-full bg-muted"
                />
                <div class="min-w-0">
                  <Show
                    when={isEditingName() && user() && authUser()}
                    fallback={
                      <div class="flex items-center gap-2">
                        <span class="truncate text-sm font-medium">
                          {displayName()}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setIsEditingName(true)}
                          class="h-7 w-7 p-0"
                          title="Edit name"
                          aria-label="Edit display name"
                        >
                          <Edit3 class="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    }
                  >
                    <NameEditForm
                      user={{
                        ...user()!,
                        uid: authUser()!.uid,
                        displayName: authUser()!.displayName,
                      }}
                      onCancel={() => setIsEditingName(false)}
                      onSuccess={() => setIsEditingName(false)}
                    />
                  </Show>
                  <Show when={!isEditingName()}>
                    <p class="truncate text-sm text-muted-foreground">
                      {authUser()?.email || user()?.email}
                    </p>
                  </Show>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={props.onLogout}>
                <LogOut class="h-4 w-4" />
                Log Out
              </Button>
            </div>

            <Show when={user()}>
              <div class="border-t pt-4">
                <div class="mb-3">
                  <p class="text-sm font-medium">Ditto handle</p>
                  <p class="text-xs text-muted-foreground">
                    {username()
                      ? `@${username()}`
                      : "Claim a public handle for shared files."}
                  </p>
                </div>
                <DittoHandleForm
                  initialHandle={username()}
                  submitLabel={username() ? "Change handle" : "Claim handle"}
                  class="max-w-sm"
                />
              </div>
            </Show>
          </CardContent>
        </Card>

        <Card class="rounded-lg border bg-card/80 shadow-sm">
          <CardHeader class="pb-3">
            <CardTitle class="flex items-center gap-2 text-base">
              <CreditCard class="h-4 w-4 text-muted-foreground" />
              Subscription
            </CardTitle>
            <CardDescription>
              Ditto subscription pays for inference through your account
              balance.
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-4">
            <div class="grid grid-cols-2 gap-3">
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
              when={hasActiveBilling()}
              fallback={
                <Button
                  class="w-full"
                  disabled={billingAction() !== null || tiersQuery.isLoading}
                  onClick={handleSubscribe}
                >
                  <Show
                    when={billingAction() === "checkout"}
                    fallback={
                      <>
                        <CreditCard class="h-4 w-4" />
                        {formatSubscriptionPrice(checkoutTier())}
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

      <APIKeysTabContent />
    </div>
  )
}

export default AccountTabContent
