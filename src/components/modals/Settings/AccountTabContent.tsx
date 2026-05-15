import { CreditCard, UserCircle } from "lucide-solid"
import { Component, Show } from "solid-js"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"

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

const ProfileField: Component<{ label: string; value?: string }> = (props) => (
  <div class="rounded-md border bg-background/60 p-3">
    <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
      {props.label}
    </div>
    <div class="mt-1 truncate text-sm font-medium">
      {props.value || <span class="text-muted-foreground">Not set</span>}
    </div>
  </div>
)

const AccountTabContent: Component = () => {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const user = () => userQuery.data
  const username = () => user()?.handle || user()?.username || ""
  const hasSubscriptionState = () => {
    const status = user()?.subscriptionStatus
    return (
      (status && status !== "free" && status !== "canceled") ||
      (user()?.balance ?? 0) > 0
    )
  }

  return (
    <div class="flex flex-col gap-6 p-4 md:p-6">
      <div class="mx-auto w-full max-w-4xl">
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
          <CardContent class="grid gap-3 sm:grid-cols-3">
            <ProfileField label="First name" value={user()?.firstName} />
            <ProfileField label="Last name" value={user()?.lastName} />
            <ProfileField label="Username" value={username()} />
          </CardContent>
        </Card>
      </div>

      <Show when={hasSubscriptionState()}>
        <div class="mx-auto w-full max-w-4xl">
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
            <CardContent>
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
            </CardContent>
          </Card>
        </div>
      </Show>

      <APIKeysTabContent />
    </div>
  )
}

export default AccountTabContent
