import { useQueryClient } from "@tanstack/solid-query"
import { FirebaseError } from "firebase/app"
import {
  type AuthProvider,
  GithubAuthProvider,
  GoogleAuthProvider,
  linkWithPopup,
  OAuthProvider,
  TwitterAuthProvider,
  unlink,
} from "firebase/auth"
import {
  AlertCircle,
  Check,
  CreditCard,
  Edit3,
  Info,
  Link,
  Loader2,
  LogOut,
  Mail,
  Unlink,
  X,
} from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  JSX,
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import type { User } from "@/api/userSchema"
import {
  type BillingPortalTarget,
  createBillingPortalSession,
  createSubscriptionCheckoutSession,
  type DodoPlanCode,
} from "@/api/v5/billing"
import AutoTopupSettings from "@/components/billing/AutoTopupSettings"
import BillingHistory from "@/components/billing/BillingHistory"
import MonthlyCreditPlanPicker from "@/components/billing/MonthlyCreditPlanPicker"
import UsageReceipts from "@/components/billing/UsageReceipts"
import { EnterKeyBehaviorSelector } from "@/components/EnterKeyBehaviorSelector"
import { updateUserName } from "@/api/updateUserName"
import { ModeToggle } from "@/components/mode-toggle"
import ManageSubscriptionForm from "@/components/subscription/ManageSubscriptionForm"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAuth } from "@/hooks/useAuth"
import { useBillingUsage } from "@/hooks/useBillingUsage"
import { getErrorMessage } from "@/types/errors"
import { useFontSize } from "@/hooks/useFontSize"
import { ModalId, useModal } from "@/hooks/useModal"
import { useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import useWhatsNew from "@/hooks/useWhatsNew"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup as billingHasPayAsYouGoSetup } from "@/lib/billing-state"
import { SiApple, SiGithub, SiGoogle, SiTwitter } from "@/lib/brand-icons"
import { APP_VERSION } from "@/lib/deviceId"
import { isNativePlatform } from "@/lib/platform"
import { DITTO_SUBSCRIBE_URL } from "@/lib/urls"

// Name edit form component that uses form actions
const NameEditForm: Component<{
  user: User & {
    uid: string
    displayName: string | null
  }
  onCancel: () => void
  onSuccess: () => void
}> = ({ user, onCancel, onSuccess }) => {
  const queryClient = useQueryClient()
  const [pending, setPending] = createSignal(false)

  const updateNameAction = async (e: Event) => {
    e.preventDefault()
    const formData = new FormData(e.target as HTMLFormElement)

    if (!user?.uid) {
      toast.error("User not authenticated")
      return
    }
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
      queryClient.setQueryData(["user", user.uid], result.ok)
      toast.success("Name updated successfully!")
      onSuccess()
    } finally {
      setPending(false)
    }
  }

  // Extract current names, fallback to display name if needed
  const currentFirstName =
    user?.firstName || user?.displayName?.split(" ")[0] || ""
  const currentLastName =
    user?.lastName || user?.displayName?.split(" ")[1] || ""

  return (
    <form onSubmit={updateNameAction} class="space-y-3">
      <div class="grid grid-cols-2 gap-3">
        <Input
          name="firstName"
          placeholder="First Name"
          aria-label="First name"
          value={currentFirstName}
          required
          class="h-9"
        />
        <Input
          name="lastName"
          placeholder="Last Name"
          aria-label="Last name"
          value={currentLastName}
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
                <Check class="h-4 w-4 mr-1" />
                Save
              </>
            }
          >
            <Skeleton class="h-3 w-3 rounded-full mr-1" />
            Saving...
          </Show>
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          <X class="h-4 w-4 mr-1" />
          Cancel
        </Button>
      </div>
    </form>
  )
}

const BillingInfoTooltip: Component<{ children: JSX.Element }> = (props) => (
  <Tooltip>
    <TooltipTrigger
      as="span"
      class="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      tabindex="0"
    >
      <Info class="h-3.5 w-3.5" />
    </TooltipTrigger>
    <TooltipContent side="top" class="max-w-72">
      {props.children}
    </TooltipContent>
  </Tooltip>
)

const LinkedAccountsCard: Component = () => {
  const { user } = useAuth()
  const [linkingProvider, setLinkingProvider] = createSignal<string | null>(
    null
  )
  // Firebase mutates the User object in place when providers are linked/unlinked,
  // but doesn't fire onAuthStateChanged, so the user() signal reference stays the same.
  // Bump this counter after each operation to force SolidJS to re-evaluate derived signals.
  const [providerVersion, setProviderVersion] = createSignal(0)

  const linkedProviderIds = () => {
    providerVersion() // subscribe to version changes
    return user()?.providerData.map((p) => p.providerId) ?? []
  }

  const isLinked = (providerId: string) =>
    linkedProviderIds().includes(providerId)

  // Email/password is always shown separately and counts toward the minimum
  const hasPasswordProvider = () => isLinked("password")

  // Total linked providers (including password)
  const totalLinkedProviders = () => linkedProviderIds().length

  const handleLink = async (
    providerId: string,
    providerFactory: () => AuthProvider
  ) => {
    const currentUser = user()
    if (!currentUser) return

    setLinkingProvider(providerId)
    try {
      await linkWithPopup(currentUser, providerFactory())
      setProviderVersion((v) => v + 1)
      toast.success("Account linked successfully!")
    } catch (error) {
      if (error instanceof FirebaseError) {
        // User dismissed the provider popup; not a real error, stay quiet.
        if (
          error.code === "auth/popup-closed-by-user" ||
          error.code === "auth/cancelled-popup-request"
        ) {
          return
        }

        if (error.code === "auth/provider-already-linked") {
          toast.info("This provider is already linked to your account.")
          return
        }

        // The provider credential (e.g. Apple ID, Google account) is already
        // linked to a *different* Ditto user; commonly happens when Apple
        // Private Relay created a phantom account on a prior sign-in.
        if (error.code === "auth/credential-already-in-use") {
          const providerName =
            AUTH_PROVIDERS.find((p) => p.id === providerId)?.name ??
            "this account"
          const conflictEmail = error.customData?.email as string | undefined
          const message = conflictEmail
            ? `${providerName} (${conflictEmail}) is already linked to another Ditto account. Sign out and sign in with it instead.`
            : `This ${providerName} account is already linked to another Ditto account. Sign out and sign in with it instead.`
          // The Apple + Private Relay case has a dedicated troubleshooting
          // guide; link to it so users know how to merge accounts.
          const action =
            providerId === "apple.com"
              ? {
                  label: "Learn more",
                  onClick: () =>
                    window.open(
                      "https://heyditto.ai/docs/apple-private-relay",
                      "_blank",
                      "noopener"
                    ),
                }
              : undefined
          toast.error(message, { duration: 20000, action })
          return
        }
      }
      console.error("Error linking provider:", error)
      toast.error("Failed to link account. Please try again.")
    } finally {
      setLinkingProvider(null)
    }
  }

  const handleUnlink = async (providerId: string) => {
    const currentUser = user()
    if (!currentUser) return

    if (totalLinkedProviders() <= 1) {
      toast.error("You must have at least one sign-in method linked.")
      return
    }

    try {
      await unlink(currentUser, providerId)
      setProviderVersion((v) => v + 1)
      toast.success("Account unlinked successfully!")
    } catch (error) {
      console.error("Error unlinking provider:", error)
      toast.error("Failed to unlink account. Please try again.")
    }
  }

  return (
    <section class="border-t pt-6">
      <div class="mb-5 flex items-center justify-between">
        <h3 class="text-sm font-semibold">Linked Accounts</h3>
      </div>
      <div class="divide-y divide-border/70">
        {/* Email/password provider */}
        <Show when={hasPasswordProvider()}>
          <div class="flex items-center justify-between gap-4 py-3">
            <div class="flex items-center gap-3">
              <Mail class="h-5 w-5 text-muted-foreground" />
              <div>
                <div class="text-sm font-medium">Email & Password</div>
                <div class="text-xs text-muted-foreground">{user()?.email}</div>
              </div>
            </div>
            <Badge variant="secondary" class="text-xs">
              Linked
            </Badge>
          </div>
        </Show>

        {/* OAuth providers */}
        <For each={AUTH_PROVIDERS}>
          {(provider) => {
            const Icon = provider.icon
            return (
              <div class="flex items-center justify-between gap-4 py-3">
                <div class="flex items-center gap-3">
                  <Icon class="h-5 w-5" />
                  <div>
                    <div class="text-sm font-medium">{provider.name}</div>
                    <Show when={isLinked(provider.id)}>
                      <div class="text-xs text-muted-foreground">
                        {user()?.providerData.find(
                          (p) => p.providerId === provider.id
                        )?.email || "Connected"}
                      </div>
                    </Show>
                  </div>
                </div>
                <Show
                  when={isLinked(provider.id)}
                  fallback={
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={linkingProvider() !== null}
                      onClick={() => handleLink(provider.id, provider.provider)}
                      aria-label={`Link ${provider.name} account`}
                    >
                      <Link class="h-3 w-3 mr-1" />
                      {linkingProvider() === provider.id
                        ? "Linking..."
                        : "Link"}
                    </Button>
                  }
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={totalLinkedProviders() <= 1}
                    onClick={() => handleUnlink(provider.id)}
                    title={
                      totalLinkedProviders() <= 1
                        ? "Cannot unlink your only sign-in method"
                        : `Unlink ${provider.name} account`
                    }
                    aria-label={`Unlink ${provider.name} account`}
                  >
                    <Unlink class="h-3 w-3 mr-1" />
                    Unlink
                  </Button>
                </Show>
              </div>
            )
          }}
        </For>
      </div>
    </section>
  )
}

const FONT_SIZE_OPTIONS = ["small", "medium", "large"] as const

// Supported auth providers for account linking
const AUTH_PROVIDERS = [
  {
    id: "apple.com",
    name: "Apple",
    icon: SiApple,
    provider: () => {
      const p = new OAuthProvider("apple.com")
      p.addScope("email")
      p.addScope("name")
      return p
    },
  },
  {
    id: "google.com",
    name: "Google",
    icon: SiGoogle,
    provider: () => new GoogleAuthProvider(),
  },
  {
    id: "twitter.com",
    name: "X",
    icon: SiTwitter,
    provider: () => new TwitterAuthProvider(),
  },
  {
    id: "github.com",
    name: "GitHub",
    icon: SiGithub,
    provider: () => new GithubAuthProvider(),
  },
] as const

interface SubscriptionTabContentProps {
  section?: "all" | "account" | "appearance" | "billing"
}

const SubscriptionTabContent: Component<SubscriptionTabContentProps> = (
  props
) => {
  // Don't destructure solid-query results - access properties directly to maintain reactivity
  const userQuery = useUser()
  const billingUsageQuery = useBillingUsage()
  const [isEditingName, setIsEditingName] = createSignal(false)
  const [settingUpPayAsYouGo, setSettingUpPayAsYouGo] =
    createSignal<DodoPlanCode | null>(null)
  const [openingBillingPortal, setOpeningBillingPortal] =
    createSignal<BillingPortalTarget | null>(null)
  const auth = useAuth()
  const userAvatar = useUserAvatar()
  const { createCloseHandler } = useModal()
  const closeSettingsModal = createCloseHandler(ModalId.settings)
  const { fontSize, setFontSize } = useFontSize()
  const { openWhatsNew } = useWhatsNew()

  const handleLogout = () => {
    auth.signOut()
    closeSettingsModal()
  }

  // Compute derived values as functions for reactivity
  const userData = () => userQuery.data
  const billingData = () => userQuery.data?.billing
  const isLegacySubscriber = () => billingData()?.mode === "legacy_subscription"
  const hasPayAsYouGoSetup = () => billingHasPayAsYouGoSetup(billingData())
  const autoTopupPending = () => !!billingData()?.autoTopupPending
  const currentCycleUsageCents = createMemo(() => {
    const fallback = billingData()?.overageUsedCents ?? 0
    if (billingUsageQuery.isLoading) return fallback
    return billingUsageQuery.data?.estimatedMeterCents ?? fallback
  })
  const billingUsagePeriodLabel = createMemo(() => {
    if (billingUsageQuery.isLoading) return "Current billing cycle"
    const start = billingUsageQuery.data?.periodStart
    const end = billingUsageQuery.data?.periodEnd
    if (!start || !end) return "Current billing cycle"
    return `${new Date(start).toLocaleDateString()} - ${new Date(
      end
    ).toLocaleDateString()}`
  })
  const formatUsd = (amount: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount)

  const handleRetry = () => {
    userQuery.refetch?.()
  }

  const startPayAsYouGoSetup = async (plan: DodoPlanCode) => {
    if (settingUpPayAsYouGo()) return

    setSettingUpPayAsYouGo(plan)
    try {
      const session = await createSubscriptionCheckoutSession(plan)
      track("billing", {
        action: "legacy_pay_as_you_go_checkout",
        plan,
        provider: session.provider,
      })
      window.location.href = session.checkoutUrl
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to start pay as you go checkout."
      )
      setSettingUpPayAsYouGo(null)
    }
  }

  const openPayAsYouGoManagement = async (
    target: BillingPortalTarget = "subscription"
  ) => {
    if (openingBillingPortal()) return
    setOpeningBillingPortal(target)
    try {
      const session = await createBillingPortalSession(target)
      window.location.href = session.url
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to open billing."
      )
      setOpeningBillingPortal(null)
    }
  }

  const errorMessage = () => {
    const error = userQuery.error
    if (error instanceof Error) {
      return error.message
    }
    return "An error occurred while loading your billing information. Please try again."
  }
  const showAccount = () =>
    !props.section || props.section === "all" || props.section === "account"
  const showAppearance = () =>
    !props.section || props.section === "all" || props.section === "appearance"
  const showBilling = () =>
    !props.section || props.section === "all" || props.section === "billing"

  return (
    <Switch>
      <Match when={userQuery.error}>
        <div class="p-4">
          <ErrorState
            icon={<AlertCircle class="h-8 w-8 text-destructive" />}
            title="Unable to Load Billing Details"
            message={errorMessage()}
            onRetry={handleRetry}
            retryLabel="Retry"
          />
        </div>
      </Match>
      <Match when={auth.isLoading() || userQuery.isLoading}>
        <div class="p-4 space-y-6">
          <Card>
            <CardHeader>
              <Skeleton class="h-6 w-32" />
            </CardHeader>
            <CardContent class="space-y-4">
              <Skeleton class="h-12 w-full" />
              <Skeleton class="h-12 w-full" />
            </CardContent>
          </Card>
        </div>
      </Match>
      <Match when={!auth.user()}>
        <div data-subscription-section class="p-4">
          Please log in to manage your billing.
        </div>
      </Match>
      <Match when={auth.user()}>
        {(authUser) => {
          const uid = authUser().uid
          const email = authUser().email
          const displayName = authUser().displayName

          return (
            <div class="p-4 h-full flex flex-col">
              <Show when={showAccount()}>
                <div class="mx-auto flex w-full max-w-5xl flex-1 flex-col px-2">
                  {/* Profile Section */}
                  <section class="pb-6 pt-2">
                    <h3 class="mb-5 text-sm font-semibold">Profile</h3>
                    <div class="flex flex-wrap items-center justify-between gap-4">
                      <div class="flex min-w-0 items-center gap-3">
                        <img
                          src={userAvatar || undefined}
                          alt="User Avatar"
                          class="h-10 w-10 shrink-0 rounded-full"
                        />
                        <div class="min-w-0">
                          <Show
                            when={isEditingName() && userData()}
                            fallback={
                              <div class="flex items-center gap-2">
                                <span class="truncate font-medium">
                                  {userData()?.firstName && userData()?.lastName
                                    ? `${userData()!.firstName} ${userData()!.lastName}`
                                    : displayName || "No Name"}
                                </span>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setIsEditingName(true)}
                                  class="h-6 w-6 p-0"
                                  title="Edit Name"
                                  aria-label="Edit display name"
                                >
                                  <Edit3 class="h-3 w-3" />
                                </Button>
                              </div>
                            }
                          >
                            <NameEditForm
                              user={{ ...userData()!, uid, displayName }}
                              onCancel={() => setIsEditingName(false)}
                              onSuccess={() => setIsEditingName(false)}
                            />
                          </Show>
                          <Show when={!isEditingName()}>
                            <span class="block truncate text-sm text-muted-foreground">
                              {email}
                            </span>
                          </Show>
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleLogout}
                      >
                        <LogOut class="h-4 w-4 mr-2" />
                        Log Out
                      </Button>
                    </div>
                  </section>

                  {/* Linked Accounts Section */}
                  <LinkedAccountsCard />
                </div>
              </Show>

              {/* Display Section */}
              <Show when={showAppearance()}>
                <Card>
                  <CardHeader>
                    <CardTitle>Display</CardTitle>
                  </CardHeader>
                  <CardContent class="space-y-6">
                    <div class="flex items-center justify-between">
                      <span class="font-medium">Theme</span>
                      <ModeToggle />
                    </div>
                    <div class="flex flex-col gap-2">
                      <span class="font-medium">Font Size</span>
                      <div class="flex gap-2">
                        <For each={FONT_SIZE_OPTIONS}>
                          {(size) => (
                            <button
                              onClick={() =>
                                setFontSize(
                                  size as "small" | "medium" | "large"
                                )
                              }
                              aria-pressed={fontSize() === size}
                              class={`px-3 py-1.5 rounded-md text-sm transition-colors ${
                                fontSize() === size
                                  ? "bg-(--font-size-selector-selected) text-(--font-size-selector-selected-text) hover:opacity-90"
                                  : "bg-(--font-size-selector-unselected) text-(--font-size-selector-unselected-text) hover:bg-(--font-size-selector-unselected-hover)"
                              }`}
                            >
                              {size.charAt(0).toUpperCase() + size.slice(1)}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                    <EnterKeyBehaviorSelector />
                  </CardContent>
                </Card>
              </Show>

              <Show when={showBilling()}>
                <Card>
                  <CardHeader>
                    <CardTitle>Billing</CardTitle>
                  </CardHeader>
                  <CardContent class="space-y-5">
                    <section class="rounded-md border bg-muted/20 p-4">
                      <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div class="flex items-center gap-2 text-sm font-medium text-foreground">
                            <Show
                              when={hasPayAsYouGoSetup()}
                              fallback="Credit balance"
                            >
                              Usage this cycle
                            </Show>
                            <BillingInfoTooltip>
                              <Show
                                when={hasPayAsYouGoSetup()}
                                fallback="Credits are dollar-denominated and deducted as you chat. Free messages are used before paid credits."
                              >
                                Usage billing is measured from receipt-backed
                                usage for the current cycle.
                              </Show>
                            </BillingInfoTooltip>
                          </div>
                          <div class="mt-1 text-3xl font-semibold font-mono tabular-nums">
                            <Show
                              when={hasPayAsYouGoSetup()}
                              fallback={formatUsd(
                                billingData()?.creditBalanceUsd ?? 0
                              )}
                            >
                              {formatUsd(currentCycleUsageCents() / 100)}
                            </Show>
                          </div>
                          <Show when={hasPayAsYouGoSetup()}>
                            <div class="mt-1 text-xs text-muted-foreground">
                              {billingUsagePeriodLabel()}
                            </div>
                          </Show>
                          <Show when={autoTopupPending()}>
                            <div class="mt-2 flex items-center gap-1.5 text-xs text-primary">
                              <Loader2 class="h-3.5 w-3.5 animate-spin" />
                              Topping up{" "}
                              {formatUsd(
                                (billingData()?.autoTopupPendingAmountCents ??
                                  0) / 100
                              )}
                            </div>
                          </Show>
                        </div>
                        <Show when={!isNativePlatform()}>
                          <Show
                            when={hasPayAsYouGoSetup()}
                            fallback={
                              <Button
                                variant="default"
                                size="sm"
                                onClick={() => {
                                  track("subscription", {
                                    action: "view",
                                    context: "usage_billing",
                                    entry: "settings",
                                  })
                                  startPayAsYouGoSetup("usage")
                                }}
                              >
                                Set up billing
                              </Button>
                            }
                          >
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                openPayAsYouGoManagement("usage_summary")
                              }
                              disabled={openingBillingPortal() !== null}
                            >
                              <Show
                                when={
                                  openingBillingPortal() === "usage_summary"
                                }
                                fallback="Usage history"
                              >
                                Opening...
                              </Show>
                            </Button>
                          </Show>
                        </Show>
                      </div>

                      <div class="mt-4 grid gap-3 sm:grid-cols-2">
                        <div class="rounded-md border bg-background/70 p-3">
                          <div class="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground">
                            Free messages
                            <BillingInfoTooltip>
                              New accounts start with 30 free chat messages.
                            </BillingInfoTooltip>
                          </div>
                          <div class="mt-1 text-lg font-semibold">
                            {billingData()?.freeMessagesRemaining ?? 30} left
                          </div>
                          <div class="mt-1 text-xs text-muted-foreground">
                            {billingData()?.freeMessagesUsed ?? 0} of{" "}
                            {billingData()?.freeMessageLimit ?? 30} used
                          </div>
                        </div>
                        <div class="rounded-md border bg-background/70 p-3">
                          <div class="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground">
                            Model access
                            <BillingInfoTooltip>
                              Usage billing unlocks paid model access. Legacy
                              subscriptions keep their existing tier until they
                              are cancelled.
                            </BillingInfoTooltip>
                          </div>
                          <div class="mt-1 text-lg font-semibold">
                            Tier {billingData()?.modelAccessTier ?? 0}
                          </div>
                          <div class="mt-1 text-xs text-muted-foreground">
                            {hasPayAsYouGoSetup()
                              ? "Usage billing active"
                              : billingData()?.planName || "No billing plan"}
                          </div>
                        </div>
                      </div>
                    </section>

                    <Show when={isLegacySubscriber()}>
                      <div class="rounded-md border border-amber-500/40 bg-amber-500/8 p-4">
                        <div class="flex flex-col gap-3">
                          <div>
                            <div class="mb-1 flex items-center gap-2">
                              <span class="font-medium">
                                Legacy Subscription
                              </span>
                              <Badge class="rounded px-2 bg-amber-500/20 text-amber-700 dark:text-amber-300">
                                Tier {userData()?.planTier ?? 0}
                              </Badge>
                            </div>
                            <p class="text-sm text-muted-foreground">
                              <Show
                                when={hasPayAsYouGoSetup()}
                                fallback="Move to pay as you go when you are ready. Your legacy subscription stays active until you cancel it."
                              >
                                You&apos;ve set up pay as you go. You can now
                                cancel your legacy subscription when you&apos;re
                                ready.
                              </Show>
                            </p>
                            <Show
                              when={
                                userData()?.cancelAtPeriodEnd &&
                                userData()?.currentPeriodEnd &&
                                new Date(userData()!.currentPeriodEnd!) >
                                  new Date()
                              }
                            >
                              <div class="mt-2 text-xs text-amber-700 dark:text-amber-300">
                                Ends on{" "}
                                {new Date(
                                  userData()!.currentPeriodEnd!
                                ).toLocaleDateString()}
                              </div>
                            </Show>
                          </div>
                          <div class="flex flex-wrap items-center gap-2">
                            <Show
                              when={hasPayAsYouGoSetup()}
                              fallback={
                                <div class="w-full space-y-2">
                                  <div class="flex items-center gap-2 text-sm font-medium text-foreground">
                                    <CreditCard class="h-4 w-4 text-primary" />
                                    Set up pay as you go
                                  </div>
                                  <MonthlyCreditPlanPicker
                                    startingPlan={settingUpPayAsYouGo()}
                                    onSelectPlan={startPayAsYouGoSetup}
                                  />
                                </div>
                              }
                            >
                              <Badge class="rounded px-2 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                Pay as you go ready
                              </Badge>
                            </Show>
                            <ManageSubscriptionForm>
                              <Button type="submit" variant="outline" size="sm">
                                <Show
                                  when={hasPayAsYouGoSetup()}
                                  fallback="Manage subscription"
                                >
                                  Cancel legacy subscription
                                </Show>
                              </Button>
                            </ManageSubscriptionForm>
                          </div>
                        </div>
                      </div>
                    </Show>

                    <Show when={!isNativePlatform()}>
                      <div class="space-y-3">
                        <div class="flex items-center justify-between gap-3">
                          <div>
                            <div class="font-medium">Usage billing</div>
                            <p class="mt-1 text-sm text-muted-foreground">
                              Connect usage billing and choose whether paid work
                              stops at zero.
                            </p>
                          </div>
                          <Show when={hasPayAsYouGoSetup()}>
                            <div class="flex shrink-0 flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  openPayAsYouGoManagement("subscription")
                                }
                                disabled={openingBillingPortal() !== null}
                              >
                                <Show
                                  when={
                                    openingBillingPortal() === "subscription"
                                  }
                                  fallback="Manage plan"
                                >
                                  Opening...
                                </Show>
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  openPayAsYouGoManagement("usage_summary")
                                }
                                disabled={openingBillingPortal() !== null}
                              >
                                <Show
                                  when={
                                    openingBillingPortal() === "usage_summary"
                                  }
                                  fallback="Usage history"
                                >
                                  Opening...
                                </Show>
                              </Button>
                            </div>
                          </Show>
                        </div>
                        <AutoTopupSettings embedded />
                      </div>
                    </Show>

                    <BillingLedgerTabs
                      showPayments={
                        billingData()?.billingProvider === "dodo" ||
                        billingData()?.checkoutProvider === "dodo"
                      }
                    />

                    <div class="rounded-md border p-4">
                      <div class="font-medium">Need Help?</div>
                      <p class="mt-1 text-sm text-muted-foreground">
                        Questions about charges, credits, or account access
                        should go to{" "}
                        <a
                          href="mailto:support@heyditto.ai"
                          class="underline underline-offset-4"
                        >
                          support@heyditto.ai
                        </a>
                        .
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </Show>

              <Show when={isNativePlatform()}>
                <div class="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/40 px-4 py-3 text-center">
                  <p class="text-sm font-medium text-blue-800 dark:text-blue-300">
                    Visit{" "}
                    <a
                      href={DITTO_SUBSCRIBE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="font-semibold underline"
                    >
                      heyditto.ai
                    </a>{" "}
                    in your browser to manage billing.
                  </p>
                </div>
              </Show>

              <div class="border-t my-2"></div>

              <footer class="mt-auto pt-4">
                <div class="text-center">
                  <button
                    onClick={() => openWhatsNew(APP_VERSION, true)}
                    class="text-muted-foreground text-sm hover:text-foreground transition-colors duration-200 cursor-pointer hover:underline focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1 rounded px-2 py-1"
                    title="Click to see what's new in this version"
                  >
                    Version: {APP_VERSION}
                  </button>
                </div>
              </footer>
            </div>
          )
        }}
      </Match>
    </Switch>
  )
}

export default SubscriptionTabContent

type BillingLedgerTab = "payments" | "usage"

const BillingLedgerTabs: Component<{ showPayments: boolean }> = (props) => {
  const [activeTab, setActiveTab] = createSignal<BillingLedgerTab>(
    props.showPayments ? "payments" : "usage"
  )
  const hasPayments = () => props.showPayments
  const tabCount = () => (hasPayments() ? 2 : 1)

  return (
    <section class="rounded-md border">
      <Show
        when={tabCount() > 1}
        fallback={
          <>
            <div class="border-b px-4 py-3">
              <BillingLedgerHeader />
            </div>
            <UsageReceipts framed={false} embedded />
          </>
        }
      >
        <Tabs
          value={activeTab()}
          onChange={(value) => setActiveTab(value as BillingLedgerTab)}
        >
          <div class="border-b px-4 py-3">
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <BillingLedgerHeader />
              <TabsList class="inline-flex shrink-0 rounded-md border bg-muted/30 p-0.5">
                <TabsTrigger
                  value="payments"
                  class="h-8 rounded px-3 text-sm text-muted-foreground transition-colors hover:text-foreground data-selected:bg-background data-selected:text-foreground data-selected:shadow-sm"
                >
                  Payments
                </TabsTrigger>
                <TabsTrigger
                  value="usage"
                  class="h-8 rounded px-3 text-sm text-muted-foreground transition-colors hover:text-foreground data-selected:bg-background data-selected:text-foreground data-selected:shadow-sm"
                >
                  Usage
                </TabsTrigger>
              </TabsList>
            </div>
          </div>
          <TabsContent value="payments" class="focus-visible:outline-none">
            <Show when={activeTab() === "payments"}>
              <BillingHistory framed={false} embedded />
            </Show>
          </TabsContent>
          <TabsContent value="usage" class="focus-visible:outline-none">
            <Show when={activeTab() === "usage"}>
              <UsageReceipts framed={false} embedded />
            </Show>
          </TabsContent>
        </Tabs>
      </Show>
    </section>
  )
}

const BillingLedgerHeader: Component = () => (
  <div>
    <h3 class="text-sm font-medium">Billing activity</h3>
    <p class="mt-1 text-sm text-muted-foreground">
      Separate payment and usage histories.
    </p>
  </div>
)
