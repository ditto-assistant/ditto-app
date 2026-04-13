import { useQueryClient } from "@tanstack/solid-query"
import { FirebaseError } from "firebase/app"
import {
  GithubAuthProvider,
  GoogleAuthProvider,
  linkWithPopup,
  unlink,
} from "firebase/auth"
import {
  AlertCircle,
  Check,
  CreditCard,
  Edit3,
  Link,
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
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { User } from "@/api/getUser"
import { EnterKeyBehaviorSelector } from "@/components/EnterKeyBehaviorSelector"
import { updateUserName } from "@/api/updateUserName"
import { updateUserPreferences } from "@/api/userPreferences"
import { ModeToggle } from "@/components/mode-toggle"
import ManageSubscriptionForm from "@/components/subscription/ManageSubscriptionForm"
import SubscriptionCard from "@/components/subscription/SubscriptionCard"
import SubscriptionToggle from "@/components/subscription/SubscriptionToggle"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { routes } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useFontSize } from "@/hooks/useFontSize"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSubscriptionTiers } from "@/hooks/useSubscriptionTiers"
import { useToken } from "@/hooks/useToken"
import { useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import useWhatsNew from "@/hooks/useWhatsNew"
import { track } from "@/lib/analytics"
import { SiGithub, SiGoogle } from "@/lib/brand-icons"
import { APP_VERSION } from "@/lib/deviceId"
import { formatLargeNumber } from "@/lib/formatNumber"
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
        toast.error(`Failed to update name: ${result.err}`)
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
    providerFactory: () => GoogleAuthProvider | GithubAuthProvider
  ) => {
    const currentUser = user()
    if (!currentUser) return

    setLinkingProvider(providerId)
    try {
      await linkWithPopup(currentUser, providerFactory())
      setProviderVersion((v) => v + 1)
      toast.success("Account linked successfully!")
    } catch (error) {
      if (
        error instanceof FirebaseError &&
        error.code === "auth/provider-already-linked"
      ) {
        toast.info("This provider is already linked to your account.")
        return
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
                        : `Unlink ${provider.name}`
                    }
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
  const subscriptionQuery = useSubscriptionTiers()
  const [isYearly, setIsYearly] = createSignal(false)
  const [isEditingName, setIsEditingName] = createSignal(false)
  const [isEditingPreferredName, setIsEditingPreferredName] =
    createSignal(false)
  const [preferredNamePending, setPreferredNamePending] = createSignal(false)
  const auth = useAuth()
  const userAvatar = useUserAvatar()
  const token = useToken()
  const { createOpenHandler, createCloseHandler } = useModal()
  const openTokenModal = createOpenHandler(ModalId.tokenCheckout)
  const closeSettingsModal = createCloseHandler(ModalId.settings)
  const { fontSize, setFontSize } = useFontSize()
  const { openWhatsNew } = useWhatsNew()
  const queryClient = useQueryClient()

  const handleSavePreferredName = async (e: Event) => {
    e.preventDefault()
    const form = e.target as HTMLFormElement
    const value = (
      form.elements.namedItem("preferredName") as HTMLInputElement
    ).value.trim()
    setPreferredNamePending(true)
    try {
      const updated = await updateUserPreferences({ preferredName: value })
      queryClient.setQueryData(["user", auth.user()?.uid], updated)
      toast.success("Preferred name updated!")
      setIsEditingPreferredName(false)
    } catch {
      toast.error("Failed to update preferred name")
    } finally {
      setPreferredNamePending(false)
    }
  }

  const selectedPlan = createMemo(() => {
    if (subscriptionQuery.isLoading || !subscriptionQuery.data?.tiers) return ""
    const defaultTier = subscriptionQuery.data.tiers[0]
    const defaultPrice = defaultTier?.prices.find(
      (p) => p.interval === (isYearly() ? "year" : "month")
    )
    return defaultPrice?.lookupKey ?? ""
  })

  const handleIntervalChange = (yearly: boolean) => {
    setIsYearly(yearly)
  }

  const handleLogout = () => {
    auth.signOut()
    closeSettingsModal()
  }

  // Compute derived values as functions for reactivity
  const userData = () => userQuery.data
  const isSubscribed = () => {
    const u = userQuery.data
    return (
      u &&
      u.subscriptionStatus !== "free" &&
      u.subscriptionStatus !== "canceled"
    )
  }

  const handleRetry = () => {
    subscriptionQuery.refetch?.()
    userQuery.refetch?.()
    token.refetch?.()
  }

  const errorMessage = () => {
    const error = subscriptionQuery.error || userQuery.error || token.error
    if (error instanceof Error) {
      return error.message
    }
    return "An error occurred while loading your subscription information. Please try again."
  }

  return (
    <Switch>
      <Match when={subscriptionQuery.error || userQuery.error || token.error}>
        <div class="p-4">
          <ErrorState
            icon={<AlertCircle class="h-8 w-8 text-destructive" />}
            title="Unable to Load Subscription Details"
            message={errorMessage()}
            onRetry={handleRetry}
            retryLabel="Retry"
          />
        </div>
      </Match>
      <Match
        when={
          auth.isLoading() ||
          token.isLoading ||
          subscriptionQuery.isLoading ||
          userQuery.isLoading
        }
      >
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
          Please log in to manage your subscription.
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
                  {/* Preferred Display Name */}
                  <div class="border-t pt-3">
                    <Show
                      when={isEditingPreferredName()}
                      fallback={
                        <div class="flex items-center justify-between gap-2">
                          <div class="flex flex-col">
                            <span class="text-sm font-medium">
                              Preferred Name
                            </span>
                            <span class="text-xs text-muted-foreground">
                              {userData()?.preferences?.preferredName?.trim() ||
                                "Not set — greeting uses your Google name"}
                            </span>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setIsEditingPreferredName(true)}
                            class="h-6 w-6 p-0 shrink-0"
                            title="Edit preferred name"
                            aria-label="Edit preferred display name for greeting"
                          >
                            <Edit3 class="h-3 w-3" />
                          </Button>
                        </div>
                      }
                    >
                      <form
                        onSubmit={handleSavePreferredName}
                        class="space-y-2"
                      >
                        <label
                          for="preferred-name-input"
                          class="text-sm font-medium"
                        >
                          Preferred Name
                        </label>
                        <p class="text-xs text-muted-foreground">
                          Used in the welcome greeting. Leave blank to use your
                          Google name.
                        </p>
                        <Input
                          id="preferred-name-input"
                          name="preferredName"
                          placeholder="e.g. Alex"
                          aria-label="Preferred display name"
                          value={userData()?.preferences?.preferredName ?? ""}
                          class="h-9"
                          maxLength={100}
                        />
                        <div class="flex gap-2">
                          <Button
                            type="submit"
                            size="sm"
                            disabled={preferredNamePending()}
                          >
                            <Show
                              when={preferredNamePending()}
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
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setIsEditingPreferredName(false)}
                          >
                            <X class="h-4 w-4 mr-1" />
                            Cancel
                          </Button>
                        </div>
                      </form>
                    </Show>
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

              {/* Subscription Section */}
              <Card>
                <CardHeader>
                  <CardTitle>Subscription</CardTitle>
                </CardHeader>
                <CardContent class="space-y-4">
                  <div class="flex items-center justify-between">
                    <div>
                      <div class="flex items-center gap-2 mb-1">
                        <span class="font-medium">Plan:</span>
                        <Badge
                          class={cn(
                            "rounded px-2",
                            userData() &&
                              userData()!.subscriptionStatus !== "free"
                              ? "bg-primary text-primary-foreground"
                              : "bg-secondary text-secondary-foreground"
                          )}
                        >
                          {subscriptionQuery.data?.tiers.find(
                            (tier) =>
                              tier.planTier === (userData()?.planTier || 0)
                          )?.name || "Free"}
                        </Badge>
                      </div>
                      <Show
                        when={
                          userData()?.cancelAtPeriodEnd &&
                          userData()?.currentPeriodEnd &&
                          new Date(userData()!.currentPeriodEnd!) > new Date()
                        }
                      >
                        <div class="text-xs text-amber-500">
                          Ends on{" "}
                          {new Date(
                            userData()!.currentPeriodEnd!
                          ).toLocaleDateString()}
                        </div>
                      </Show>
                    </div>
                    <Show when={isSubscribed()}>
                      <ManageSubscriptionForm>
                        <Button type="submit" variant="outline" size="sm">
                          Manage Subscription
                        </Button>
                      </ManageSubscriptionForm>
                    </Show>
                  </div>

                  {/* Pricing Grid if NOT subscribed (or canceled) */}
                  <Show when={!isSubscribed()}>
                    <div class="mt-6 border-t pt-6">
                      <SubscriptionToggle
                        isYearly={isYearly()}
                        onChange={handleIntervalChange}
                        class="mb-6"
                      />
                      <div class="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                        <For each={subscriptionQuery.data?.tiers}>
                          {(tier) => (
                            <SubscriptionCard
                              tier={tier}
                              isYearly={isYearly()}
                              isSelected={tier.prices.some(
                                (p) => p.lookupKey === selectedPlan()
                              )}
                              authToken={token.data || ""}
                              userID={uid}
                              email={email}
                              checkoutURL={routes.checkoutSession}
                            />
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>
                </CardContent>
              </Card>

              {/* Billing & Payments Section */}
              <Card>
                <CardHeader>
                  <CardTitle>Billing & Payments</CardTitle>
                </CardHeader>
                <CardContent class="space-y-4">
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-2">
                      <CreditCard class="h-5 w-5 text-muted-foreground" />
                      <span class="font-medium">Balance:</span>
                      <span>
                        {formatLargeNumber(userData()?.balance ?? 0)} tokens
                      </span>
                    </div>
                    <Button
                      variant="default"
                      size="sm"
                      onClick={() => {
                        closeSettingsModal()
                        track("subscription", {
                          action: "view",
                          context: "checkout",
                          entry: "settings",
                        })
                        openTokenModal()
                      }}
                    >
                      Buy Tokens
                    </Button>
                  </div>
                </CardContent>
              </Card>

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
