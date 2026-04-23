import { useQueryClient } from "@tanstack/solid-query"
import { FirebaseError } from "firebase/app"
import {
  type AuthProvider,
  GithubAuthProvider,
  GoogleAuthProvider,
  linkWithPopup,
  OAuthProvider,
  unlink,
} from "firebase/auth"
import {
  AlertCircle,
  Check,
  Edit3,
  Link,
  LogOut,
  Mail,
  Unlink,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { updateUserBilling } from "@/api/updateUserBilling"
import type { User } from "@/api/userSchema"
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
import { useAuth } from "@/hooks/useAuth"
import { getErrorMessage } from "@/types/errors"
import { useFontSize } from "@/hooks/useFontSize"
import { ModalId, useModal } from "@/hooks/useModal"
import { useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import useWhatsNew from "@/hooks/useWhatsNew"
import { track } from "@/lib/analytics"
import { SiApple, SiGithub, SiGoogle } from "@/lib/brand-icons"
import { APP_VERSION } from "@/lib/deviceId"
import { isNativePlatform } from "@/lib/platform"
import { openStripeCheckout, openStripePortal } from "@/lib/stripeActions"
import { DITTO_SUBSCRIBE_URL } from "@/lib/urls"
import { cn } from "@/lib/utils"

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
    <Card>
      <CardHeader>
        <CardTitle>Linked Accounts</CardTitle>
      </CardHeader>
      <CardContent class="space-y-3">
        {/* Email/password provider */}
        <Show when={hasPasswordProvider()}>
          <div class="flex items-center justify-between">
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
              <div class="flex items-center justify-between">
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
      </CardContent>
    </Card>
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
    id: "github.com",
    name: "GitHub",
    icon: SiGithub,
    provider: () => new GithubAuthProvider(),
  },
] as const

const SubscriptionTabContent: Component = () => {
  // Don't destructure solid-query results - access properties directly to maintain reactivity
  const userQuery = useUser()
  const [isEditingName, setIsEditingName] = createSignal(false)
  const auth = useAuth()
  const userAvatar = useUserAvatar()
  const queryClient = useQueryClient()
  const { createCloseHandler } = useModal()
  const closeSettingsModal = createCloseHandler(ModalId.settings)
  const { fontSize, setFontSize } = useFontSize()
  const { openWhatsNew } = useWhatsNew()
  const [savingBilling, setSavingBilling] = createSignal(false)
  const [autoTopupEnabled, setAutoTopupEnabled] = createSignal(false)
  const [autoTopupAmountCents, setAutoTopupAmountCents] = createSignal(500)
  const [autoTopupThresholdCents, setAutoTopupThresholdCents] =
    createSignal(200)
  const [autoTopupMonthlyBudgetCents, setAutoTopupMonthlyBudgetCents] =
    createSignal(2000)

  const handleLogout = () => {
    auth.signOut()
    closeSettingsModal()
  }

  // Compute derived values as functions for reactivity
  const userData = () => userQuery.data
  const billingData = () => userQuery.data?.billing
  const isLegacySubscriber = () => billingData()?.mode === "legacy_subscription"
  const formatUsd = (amount: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount)
  const formatCents = (amountCents: number) => formatUsd(amountCents / 100)

  createEffect(() => {
    const billing = billingData()
    if (!billing) return
    setAutoTopupEnabled(billing.autoTopupEnabled)
    setAutoTopupAmountCents(billing.autoTopupAmountCents)
    setAutoTopupThresholdCents(billing.autoTopupThresholdCents)
    setAutoTopupMonthlyBudgetCents(billing.autoTopupMonthlyBudgetCents)
  })

  const handleRetry = () => {
    userQuery.refetch?.()
  }

  const errorMessage = () => {
    const error = userQuery.error
    if (error instanceof Error) {
      return error.message
    }
    return "An error occurred while loading your billing information. Please try again."
  }

  const saveBillingPreferences = async () => {
    const authUser = auth.user()
    if (!authUser) return
    setSavingBilling(true)
    try {
      const updated = await updateUserBilling({
        autoTopupEnabled: autoTopupEnabled(),
        autoTopupAmountCents: autoTopupAmountCents(),
        autoTopupThresholdCents: autoTopupThresholdCents(),
        autoTopupMonthlyBudgetCents: autoTopupMonthlyBudgetCents(),
      })
      queryClient.setQueryData(["user", authUser.uid], updated)
      toast.success("Billing preferences saved")
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to save billing settings"
      )
    } finally {
      setSavingBilling(false)
    }
  }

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
            <div class="p-4 space-y-6 h-full flex flex-col">
              {/* Profile Section */}
              <Card>
                <CardHeader>
                  <CardTitle>Profile</CardTitle>
                </CardHeader>
                <CardContent class="space-y-4">
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-3">
                      <img
                        src={userAvatar || undefined}
                        alt="User Avatar"
                        class="h-10 w-10 rounded-full"
                      />
                      <div class="flex flex-col">
                        <Show
                          when={isEditingName() && userData()}
                          fallback={
                            <div class="flex items-center gap-2">
                              <span class="font-medium">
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
                          <span class="text-sm text-muted-foreground">
                            {email}
                          </span>
                        </Show>
                      </div>
                    </div>
                    <Button variant="outline" size="sm" onClick={handleLogout}>
                      <LogOut class="h-4 w-4 mr-2" />
                      Log Out
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Linked Accounts Section */}
              <LinkedAccountsCard />

              {/* Display Section */}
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
                              setFontSize(size as "small" | "medium" | "large")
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

              <Card>
                <CardHeader>
                  <CardTitle>Billing</CardTitle>
                </CardHeader>
                <CardContent class="space-y-5">
                  <div class="grid gap-3 md:grid-cols-3">
                    <div class="rounded-md border p-3">
                      <div class="text-xs uppercase tracking-wide text-muted-foreground">
                        Credit Balance
                      </div>
                      <div class="mt-1 text-2xl font-semibold">
                        {formatUsd(billingData()?.creditBalanceUsd ?? 0)}
                      </div>
                      <div class="mt-1 text-xs text-muted-foreground">
                        Credits are denominated in dollars and deducted as you
                        chat.
                      </div>
                    </div>
                    <div class="rounded-md border p-3">
                      <div class="text-xs uppercase tracking-wide text-muted-foreground">
                        Daily Messages
                      </div>
                      <div class="mt-1 text-2xl font-semibold">
                        <Show
                          when={(billingData()?.dailyMessageLimit ?? 0) > 0}
                          fallback={<>Unlimited</>}
                        >
                          {billingData()?.dailyMessagesUsed ?? 0} /{" "}
                          {billingData()?.dailyMessageLimit ?? 0}
                        </Show>
                      </div>
                      <div class="mt-1 text-xs text-muted-foreground">
                        <Show
                          when={(billingData()?.dailyMessageLimit ?? 0) > 0}
                          fallback={
                            <>Billing is set up, so no daily cap applies.</>
                          }
                        >
                          Rolling 24 hour window. Set up billing to remove the
                          cap.
                        </Show>
                      </div>
                    </div>
                    <div class="rounded-md border p-3">
                      <div class="text-xs uppercase tracking-wide text-muted-foreground">
                        Model Access
                      </div>
                      <div class="mt-1 text-2xl font-semibold">
                        Tier {billingData()?.modelAccessTier ?? 0}
                      </div>
                      <div class="mt-1 text-xs text-muted-foreground">
                        Higher tiers unlock more capable models.
                      </div>
                    </div>
                  </div>

                  <div class="rounded-md border p-4">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div class="space-y-1">
                        <div class="font-medium">How credits work</div>
                        <p class="text-sm text-muted-foreground">
                          Chats cost credits, denominated in dollars. You start
                          with $2 free to try any Tier 0 model. Set up billing
                          to unlock every model and get a $3 bonus on your first
                          deposit.
                        </p>
                        <p class="text-sm text-muted-foreground">
                          Auto top-up keeps your balance full in the background.
                          Turn it off anytime if you prefer manual top-ups.
                        </p>
                      </div>
                      <Show when={!isNativePlatform()}>
                        <Button
                          variant="default"
                          size="sm"
                          onClick={async () => {
                            track("subscription", {
                              action: "view",
                              context: "checkout",
                              entry: "settings",
                            })
                            closeSettingsModal()
                            await openStripeCheckout()
                          }}
                        >
                          Add Credits
                        </Button>
                      </Show>
                    </div>
                  </div>

                  <Show when={isLegacySubscriber()}>
                    <div class="rounded-md border border-amber-500/40 bg-amber-500/8 p-4">
                      <div class="flex flex-col gap-3">
                        <div>
                          <div class="mb-1 flex items-center gap-2">
                            <span class="font-medium">Legacy Subscription</span>
                            <Badge class="rounded px-2 bg-amber-500/20 text-amber-700 dark:text-amber-300">
                              Tier {userData()?.planTier ?? 0}
                            </Badge>
                          </div>
                          <p class="text-sm text-muted-foreground">
                            Your account is still on the older subscription
                            system. Pay as you go with auto top-up. No more
                            running out of tokens, and you only pay for what you
                            use.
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
                          <Show when={!isNativePlatform()}>
                            <Button
                              type="button"
                              variant="default"
                              size="sm"
                              onClick={async () => {
                                track("subscription", {
                                  action: "switch_to_prepaid",
                                  context: "portal",
                                  entry: "settings",
                                })
                                await openStripePortal({
                                  stripeCustomerID:
                                    userData()?.stripeCustomerID ?? undefined,
                                })
                              }}
                            >
                              Switch to simplified billing
                            </Button>
                          </Show>
                          <ManageSubscriptionForm>
                            <Button type="submit" variant="outline" size="sm">
                              Manage Subscription
                            </Button>
                          </ManageSubscriptionForm>
                        </div>
                      </div>
                    </div>
                  </Show>

                  <div class="rounded-md border p-4">
                    <div class="font-medium">Budget Guardrails</div>
                    <p class="mt-1 text-sm text-muted-foreground">
                      These saved values are used for the automatic top-up
                      rollout. The default recommendation is a $5 top-up with a
                      $2 threshold and a $20 monthly budget.
                    </p>
                    <div class="mt-4 grid gap-4 md:grid-cols-2">
                      <label class="space-y-2 text-sm">
                        <span class="font-medium">Auto top-up enabled</span>
                        <button
                          type="button"
                          onClick={() => setAutoTopupEnabled((value) => !value)}
                          class={cn(
                            "flex h-10 w-full items-center justify-between rounded-md border px-3 text-left",
                            autoTopupEnabled()
                              ? "border-primary bg-primary/5"
                              : "border-border"
                          )}
                        >
                          <span>
                            {autoTopupEnabled() ? "Enabled" : "Disabled"}
                          </span>
                          <Badge
                            variant={
                              autoTopupEnabled() ? "default" : "secondary"
                            }
                          >
                            {autoTopupEnabled() ? "On" : "Off"}
                          </Badge>
                        </button>
                      </label>

                      <label class="space-y-2 text-sm">
                        <span class="font-medium">Top-up amount</span>
                        <Input
                          type="number"
                          min="500"
                          step="100"
                          value={String(autoTopupAmountCents())}
                          onInput={(e) =>
                            setAutoTopupAmountCents(
                              Number(e.currentTarget.value)
                            )
                          }
                        />
                        <div class="text-xs text-muted-foreground">
                          {formatCents(autoTopupAmountCents())}
                        </div>
                      </label>

                      <label class="space-y-2 text-sm">
                        <span class="font-medium">Trigger threshold</span>
                        <Input
                          type="number"
                          min="0"
                          step="100"
                          value={String(autoTopupThresholdCents())}
                          onInput={(e) =>
                            setAutoTopupThresholdCents(
                              Number(e.currentTarget.value)
                            )
                          }
                        />
                        <div class="text-xs text-muted-foreground">
                          {formatCents(autoTopupThresholdCents())}
                        </div>
                      </label>

                      <label class="space-y-2 text-sm">
                        <span class="font-medium">Monthly budget</span>
                        <Input
                          type="number"
                          min="0"
                          step="100"
                          value={String(autoTopupMonthlyBudgetCents())}
                          onInput={(e) =>
                            setAutoTopupMonthlyBudgetCents(
                              Number(e.currentTarget.value)
                            )
                          }
                        />
                        <div class="text-xs text-muted-foreground">
                          Saved budget:{" "}
                          {formatCents(autoTopupMonthlyBudgetCents())}
                        </div>
                      </label>
                    </div>
                    <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <p class="text-xs text-muted-foreground">
                        Used this month:{" "}
                        {formatCents(
                          billingData()?.autoTopupMonthlySpentCents ?? 0
                        )}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        onClick={saveBillingPreferences}
                        disabled={savingBilling()}
                      >
                        {savingBilling() ? "Saving..." : "Save Guardrails"}
                      </Button>
                    </div>
                  </div>

                  <div class="rounded-md border p-4">
                    <div class="font-medium">Need Help?</div>
                    <p class="mt-1 text-sm text-muted-foreground">
                      Questions about charges, credits, or account access should
                      go to{" "}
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
                    in your browser to add credits and manage billing.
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
