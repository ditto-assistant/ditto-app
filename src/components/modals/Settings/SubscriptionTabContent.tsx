import React from "react"
import { useFormStatus } from "react-dom"
import { Skeleton } from "@/components/ui/skeleton"
import { useBalance } from "@/hooks/useBalance"
import { useAuth, useAuthToken } from "@/hooks/useAuth"
import { routes } from "@/firebaseConfig"
import { useSubscriptionTiers } from "@/hooks/useSubscriptionTiers"
import { useUser } from "@/hooks/useUser"
import SubscriptionToggle from "@/components/subscription/SubscriptionToggle"
import SubscriptionCard from "@/components/subscription/SubscriptionCard"
import { CreditCard, LogOut, Edit3, Check, X } from "lucide-react"
import { useModal } from "@/hooks/useModal"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { ModeToggle } from "@/components/mode-toggle"
import { cn } from "@/lib/utils"
import { formatLargeNumber } from "@/lib/formatNumber"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { updateUserName } from "@/api/updateUserName"
import { toast } from "sonner"
import { useQueryClient } from "@tanstack/react-query"
import { User } from "@/api/getUser"
import { useFontSize } from "@/hooks/useFontSize"
import packageJson from "../../../../package.json"
import useWhatsNew from "@/hooks/useWhatsNew"

// Name edit form component that uses React 19 form actions
const NameEditForm: React.FC<{
  user: User & {
    uid: string
    displayName: string | null
  }
  onCancel: () => void
  onSuccess: () => void
}> = ({ user, onCancel, onSuccess }) => {
  const queryClient = useQueryClient()

  const updateNameAction = async (formData: FormData) => {
    const firstName = formData.get("firstName") as string
    const lastName = formData.get("lastName") as string

    if (!firstName.trim() || !lastName.trim()) {
      toast.error("Both first and last name are required")
      return
    }

    if (!user?.uid) {
      toast.error("User not authenticated")
      return
    }

    const result = await updateUserName(user.uid, {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
    })

    if (result.err) {
      toast.error(`Failed to update name: ${result.err}`)
      return
    }

    // Update the cache with the new user data
    queryClient.setQueryData(["user"], result.ok)
    toast.success("Name updated successfully!")
    onSuccess()
  }

  // Extract current names, fallback to display name if needed
  const currentFirstName =
    user?.firstName || user?.displayName?.split(" ")[0] || ""
  const currentLastName =
    user?.lastName || user?.displayName?.split(" ")[1] || ""

  return (
    <form action={updateNameAction} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Input
          name="firstName"
          placeholder="First Name"
          defaultValue={currentFirstName}
          required
          className="h-9"
        />
        <Input
          name="lastName"
          placeholder="Last Name"
          defaultValue={currentLastName}
          required
          className="h-9"
        />
      </div>
      <div className="flex gap-2">
        <NameFormSubmitButton />
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          <X className="h-4 w-4 mr-1" />
          Cancel
        </Button>
      </div>
    </form>
  )
}

// Separate component for submit button to use useFormStatus
const NameFormSubmitButton: React.FC = () => {
  const { pending } = useFormStatus()

  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? (
        <>
          <Skeleton className="h-3 w-3 rounded-full mr-1" />
          Saving...
        </>
      ) : (
        <>
          <Check className="h-4 w-4 mr-1" />
          Save
        </>
      )}
    </Button>
  )
}

const FONT_SIZE_OPTIONS = ["small", "medium", "large"] as const

const SubscriptionTabContent: React.FC = () => {
  const { data: user, isLoading: isUserLoading } = useUser()
  const [isYearly, setIsYearly] = React.useState(false)
  const [isEditingName, setIsEditingName] = React.useState(false)
  const balance = useBalance()
  const auth = useAuth()
  const userAvatar = useUserAvatar()
  const token = useAuthToken()
  const { data: subscriptionData, isLoading: isLoadingSubscriptions } =
    useSubscriptionTiers()
  const [selectedPlan, setSelectedPlan] = React.useState<string>("")
  const { createOpenHandler, createCloseHandler } = useModal()
  const openTokenModal = createOpenHandler("tokenCheckout")
  const closeSettingsModal = createCloseHandler("settings")
  const { fontSize, setFontSize } = useFontSize()
  const { openWhatsNew } = useWhatsNew()

  React.useEffect(() => {
    if (subscriptionData?.tiers) {
      // Select the first available plan of the current interval
      const defaultTier = subscriptionData.tiers[0]
      const defaultPrice = defaultTier.prices.find(
        (p) => p.interval === (isYearly ? "year" : "month")
      )
      if (defaultPrice) {
        setSelectedPlan(defaultPrice.lookupKey)
      }
    }
  }, [subscriptionData, isYearly])

  if (
    auth.isLoading ||
    token.isLoading ||
    balance.isLoading ||
    isLoadingSubscriptions ||
    isUserLoading
  ) {
    return (
      <div className="p-4 space-y-6">
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-32" />
          </CardHeader>
          <CardContent className="space-y-4">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!auth.user) {
    return (
      <div data-subscription-section className="p-4">
        Please log in to manage your subscription.
      </div>
    )
  }

  const { uid, email, displayName } = auth.user
  const isSubscribed =
    user &&
    user.subscriptionStatus !== "free" &&
    user.subscriptionStatus !== "canceled"

  const handleIntervalChange = (yearly: boolean) => {
    setIsYearly(yearly)
    if (selectedPlan && subscriptionData) {
      // Find the corresponding plan for the new interval
      const currentTier = subscriptionData.tiers.find((tier) =>
        tier.prices.some((price) => price.lookupKey === selectedPlan)
      )
      if (currentTier) {
        const newPrice = currentTier.prices.find(
          (p) => p.interval === (yearly ? "year" : "month")
        )
        if (newPrice) {
          setSelectedPlan(newPrice.lookupKey)
        }
      }
    }
  }

  const handleLogout = () => {
    auth.signOut()
    closeSettingsModal()
  }

  return (
    <div className="p-4 space-y-6 h-full flex flex-col">
      {/* Profile Section */}
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <img
                src={userAvatar || undefined}
                alt="User Avatar"
                className="h-10 w-10 rounded-full"
              />
              <div className="flex flex-col">
                {isEditingName && user ? (
                  <NameEditForm
                    user={{ ...user, uid, displayName }}
                    onCancel={() => setIsEditingName(false)}
                    onSuccess={() => setIsEditingName(false)}
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="font-medium">
                      {user?.firstName && user?.lastName
                        ? `${user.firstName} ${user.lastName}`
                        : displayName || "No Name"}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setIsEditingName(true)}
                      className="h-6 w-6 p-0"
                      title="Edit Name"
                    >
                      <Edit3 className="h-3 w-3" />
                    </Button>
                  </div>
                )}
                {!isEditingName && (
                  <span className="text-sm text-muted-foreground">{email}</span>
                )}
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={handleLogout}>
              <LogOut className="h-4 w-4 mr-2" />
              Log Out
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Subscription Section */}
      <Card>
        <CardHeader>
          <CardTitle>Subscription</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="font-medium">Plan:</span>
                <Badge
                  className={cn(
                    "rounded px-2",
                    user && user.subscriptionStatus !== "free"
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-secondary-foreground"
                  )}
                >
                  {subscriptionData?.tiers.find(
                    (tier) => tier.planTier === (user?.planTier || 0)
                  )?.name || "Free"}
                </Badge>
              </div>
              {user?.cancelAtPeriodEnd && user.currentPeriodEnd && (
                <div className="text-xs text-amber-500">
                  Ends on {user.currentPeriodEnd.toLocaleDateString()}
                </div>
              )}
            </div>
            {isSubscribed && (
              <form
                action={routes.createPortalSession}
                method="POST"
                className="inline-block"
              >
                <input
                  type="hidden"
                  name="stripe_customer_id"
                  value={user?.stripeCustomerID || ""}
                />
                <input
                  type="hidden"
                  name="base_url"
                  value={window.location.origin}
                />
                <input type="hidden" name="user_id" value={uid} />
                <input
                  type="hidden"
                  name="authorization"
                  value={`Bearer ${token.data}`}
                />
                <Button type="submit" variant="outline" size="sm">
                  Manage Subscription
                </Button>
              </form>
            )}
          </div>

          {/* Pricing Grid if NOT subscribed (or canceled) */}
          {!isSubscribed && (
            <div className="mt-6 border-t pt-6">
              <SubscriptionToggle
                isYearly={isYearly}
                onChange={handleIntervalChange}
                className="mb-6"
              />
              <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {subscriptionData?.tiers.map((tier) => (
                  <SubscriptionCard
                    key={tier.name}
                    tier={tier}
                    isYearly={isYearly}
                    isSelected={tier.prices.some(
                      (p) => p.lookupKey === selectedPlan
                    )}
                    authToken={token.data || ""}
                    userID={uid}
                    email={email}
                    checkoutURL={routes.checkoutSession}
                  />
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Billing & Payments Section */}
      <Card>
        <CardHeader>
          <CardTitle>Billing & Payments</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-muted-foreground" />
              <span className="font-medium">Balance:</span>
              <span>
                {formatLargeNumber(balance.data?.balance ?? 0)} tokens
              </span>
            </div>
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                closeSettingsModal()
                openTokenModal()
              }}
            >
              Buy Tokens
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Display Section */}
      <Card>
        <CardHeader>
          <CardTitle>Display</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <span className="font-medium">Theme</span>
            <ModeToggle />
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-medium">Font Size</span>
            <div className="flex gap-2">
              {FONT_SIZE_OPTIONS.map((size) => (
                <button
                  key={size}
                  onClick={() =>
                    setFontSize(size as "small" | "medium" | "large")
                  }
                  aria-pressed={fontSize === size}
                  className={`px-3 py-1.5 rounded-md text-sm transition-colors ${
                    fontSize === size
                      ? "bg-[var(--font-size-selector-selected)] text-[var(--font-size-selector-selected-text)] hover:opacity-90"
                      : "bg-[var(--font-size-selector-unselected)] text-[var(--font-size-selector-unselected-text)] hover:bg-[var(--font-size-selector-unselected-hover)]"
                  }`}
                >
                  {size.charAt(0).toUpperCase() + size.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="border-t my-2"></div>

      <footer className="mt-auto pt-4">
        <div className="text-center">
          <button
            onClick={() => openWhatsNew(packageJson.version, true)}
            className="text-muted-foreground text-sm hover:text-foreground transition-colors duration-200 cursor-pointer hover:underline focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1 rounded px-2 py-1"
            title="Click to see what's new in this version"
          >
            Version: {packageJson.version}
          </button>
        </div>
      </footer>
    </div>
  )
}

export default SubscriptionTabContent
